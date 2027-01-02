# The points of the body (SPEC 11.2.4) for ONNX Runtime: RTMPose-t as the MMPose authors hand it out (Apache License 2.0), made small for the phone.
#   python -I tools/room-pose.py end2end.onnx net-pose.onnx && gzip -9 -n net-pose.onnx
# end2end.onnx (sha-256 a6c2f6a3896a4d51131d14d7a80a3d08b50f559af5a58a45d5b098aef510a70f) lies in
# https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-t_simcc-body7_pt-body7_420e-256x192-026a1439_20230504.zip
# CHANGED: one person at a time (1 x 3 x 256 x 192, -1..1: the cut of src/client/pose.js); of its 17 points the five of the face (nose, eyes, ears) are never given out; the weights are kept in
# 8 bits with a scale for each channel, those that suffer from it in half numbers, and made whole by the runtime when it starts.
# Out: 1 x 12 x 384 (where across) and 1 x 12 x 512 (where down), in half pixels of the cut. Needs numpy, onnx, onnxruntime.
import sys, os, tempfile, numpy as np, onnx, onnxruntime as ort
from onnx import helper as h, numpy_helper as nh, TensorProto as T
src, out = sys.argv[1:3]; SMALL = 50000; FINE = {'524'}      # fewer numbers than SMALL: half numbers. 524: a large one that suffers (1 x 1, 768 -> 384)
m = onnx.load(src); g = m.graph; g.input[0].type.tensor_type.shape.dim[0].dim_value = 1
mean = np.array([123.675, 116.28, 103.53], np.float32).reshape(1, 3, 1, 1); std = np.array([58.395, 57.12, 57.375], np.float32).reshape(1, 3, 1, 1)
for n in g.node:
    for i, x in enumerate(n.input):
        if x == 'input': n.input[i] = 'in_norm'
g.input[0].name = 'x'; g.node.insert(0, h.make_node('Mul', ['x', 'in_mul'], ['in_scaled'])); g.node.insert(1, h.make_node('Add', ['in_scaled', 'in_add'], ['in_norm']))
g.initializer.extend([nh.from_array(127.5 / std, 'in_mul'), nh.from_array((127.5 - mean) / std, 'in_add')] + [nh.from_array(np.array([a], np.int64), n) for a, n in ((5, 'from5'), (17, 'to17'), (1, 'axis1'))])
for o, l in zip(g.output, (384, 512)):      # the face goes
    g.node.append(h.make_node('Slice', [o.name, 'from5', 'to17', 'axis1'], [o.name + '12'])); o.name += '12'; d = o.type.tensor_type.shape.dim; del d[:]
    for v in (1, 12, l): d.add().dim_value = v
onnx.checker.check_model(m)
with tempfile.TemporaryDirectory() as tmp:      # what is constant for one person is worked out now
    o = ort.SessionOptions(); o.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC; o.optimized_model_filepath = os.path.join(tmp, 'm.onnx'); ort.InferenceSession(m.SerializeToString(), o, providers=['CPUExecutionProvider']); m = onnx.load(o.optimized_model_filepath)
g = m.graph; keep = []; first = []
for i in g.initializer:
    a = nh.to_array(i)
    if a.dtype != np.float32 or a.size <= 16: keep.append(i); continue
    if a.ndim >= 2 and a.size >= SMALL and i.name not in FINE:
        ax = 0 if a.ndim == 4 else a.ndim - 1; s = np.maximum(np.abs(a).max(tuple(k for k in range(a.ndim) if k != ax), keepdims=True), 1e-9) / 127
        keep += [nh.from_array(np.clip(np.round(a / s), -127, 127).astype(np.int8), i.name + '_q'), nh.from_array(s.astype(np.float32), i.name + '_s')]; first += [h.make_node('Cast', [i.name + '_q'], [i.name + '_f'], to=T.FLOAT), h.make_node('Mul', [i.name + '_f', i.name + '_s'], [i.name])]
    else: keep.append(nh.from_array(a.astype(np.float16), i.name + '_h')); first.append(h.make_node('Cast', [i.name + '_h'], [i.name], to=T.FLOAT))
nodes = first + list(g.node); io = {v.name for v in list(g.input) + list(g.output)}; short = {}
nm = lambda x: x if not x or x in io else short.setdefault(x, np.base_repr(len(short), 36).lower() + '_')      # short names: they are packed too
for n in nodes:
    for l in (n.input, n.output):
        for k, i in enumerate(l): l[k] = nm(i)
    n.name = n.doc_string = ''
for i in keep: i.name = nm(i.name)
G = h.make_graph(nodes, 'pose', list(g.input), list(g.output), keep); M = h.make_model(G, opset_imports=[h.make_opsetid('', 11)]); M.ir_version = 8; M.producer_name = ''; onnx.checker.check_model(M, full_check=True); onnx.save(M, out); print(os.path.getsize(out), 'bytes', len(nodes), 'nodes')
