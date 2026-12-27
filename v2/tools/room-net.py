# Makes the two networks of real cover (assets/room/net-*.onnx.gz) out of the published files of Depth Anything V2 Small (Apache-2.0; page and commit in assets/room/NOTICE.txt). Same network, same
# size, same speed; two things are put right (SPEC 17.10):
# 1. The table of positions. The network was trained on 37 x 37 patches and keeps one row of numbers for each. Its graph shrinks that table to the patches of the picture by taking single points of
#    it (Resize, cubic, without a filter). At 23 x 13 patches it skips over most rows, and the answer turns to blur in every sixth to third picture. The table is smoothed here beforehand, by a
#    triangle about as wide as the step: 2.85 rows by 1.6 columns.
# 2. The 4-bit file for the graphics chip was rounded number by number. With --pictures it is rounded anew from the full file, group by group, so that what one number loses the next ones make good
#    (GPTQ, https://arxiv.org/abs/2210.17323), weighted by what the network sees in those pictures. Only the numbers change, not the format.
#   python tools/room-net.py model_quantized.onnx net-cpu.onnx
#   python tools/room-net.py model_q4f16.onnx net-gpu.onnx --full model.onnx --pictures folder
# then gzip -9 -n, the sums into NOTICE.txt, and tools/room-known.py to see that the known answer still fits. Needs onnx and numpy; for the second also onnxruntime, torch and opencv.
import glob, sys
import numpy as np
import onnx
from onnx import numpy_helper as nh
TABLE, W, H, ROWS, COLUMNS = '/Transpose_output_0', 322, 182, 2.85, 1.6

def triangle(w):
    r = int(np.ceil(w)); s = np.linspace(-r - .5, r + .5, (2 * r + 1) * 40 + 1); m = (s[1:] + s[:-1]) / 2; v = np.maximum(0, 1 - abs(m) / w).reshape(2 * r + 1, 40).mean(1); return v / v.sum()
def smooth(model):
    def one(a, k, axis):
        r = len(k) // 2; p = np.pad(a, [(r, r) if i == axis else (0, 0) for i in range(a.ndim)], mode='edge'); return sum(k[i] * np.take(p, range(i, i + a.shape[axis]), axis) for i in range(len(k)))
    i = next(i for i in model.graph.initializer if i.name == TABLE); t = nh.to_array(i); assert t.shape == (1, 384, 37, 37), t.shape
    i.CopyFrom(nh.from_array(one(one(t.astype(np.float64), triangle(ROWS), 2), triangle(COLUMNS), 3).astype(t.dtype), i.name)); return model

def inputs(folder):
    import cv2
    for f in sorted(glob.glob(folder + '/*')):
        im = cv2.imread(f); h, w = im.shape[:2]; t = min(h, w * 9 // 16); y = (h - t) // 2; im = cv2.resize(im[y:y + t, :t * 16 // 9], (W, H), interpolation=cv2.INTER_AREA) if (w, h) != (W, H) else im
        yield ((im[:, :, ::-1].astype(np.float32) / 255 - np.array([.485, .456, .406], np.float32)) / np.array([.229, .224, .225], np.float32)).transpose(2, 0, 1)[None]
def scales(w, d):      # w: rows x 32 numbers -> the signed step of each row that loses least, weighted by d
    import torch
    m = w.abs().max(1).values; at = w.abs().argmax(1); sign = -torch.sign(w[torch.arange(len(w)), at]); sign[sign == 0] = 1; least = torch.full((len(w),), 1e30, dtype=w.dtype); out = torch.ones(len(w), dtype=w.dtype)
    for s, tops in ((1, (8., 7.)), (-1, (8.,))):
        for f in torch.linspace(.6, 1.05, 24):
            for top in tops:
                q = sign * s * (m * f / top).clamp_min(1e-9); e = ((w - torch.clamp(torch.round(w / q[:, None]), -8, 7) * q[:, None]) ** 2 * d).sum(1); b = e < least; least[b] = e[b]; out[b] = q[b]
    return out
def requantise(small, full, folder):
    import onnxruntime as ort, torch
    fi, si = {i.name: i for i in full.graph.initializer}, {i.name: i for i in small.graph.initializer}; nodes = [n for n in small.graph.node if n.op_type == 'MatMulNBits']
    for a in dict.fromkeys(n.input[0] for n in nodes): full.graph.output.append(onnx.helper.make_empty_tensor_value_info(a))
    run = ort.InferenceSession(full.SerializeToString(), providers=['CPUExecutionProvider']); names = [o.name for o in run.get_outputs()]; seen, count = {}, 0
    for x in inputs(folder):
        count += 1
        for n, v in zip(names[1:], run.run(None, {run.get_inputs()[0].name: x})[1:]): v = torch.from_numpy(v.reshape(-1, v.shape[-1])).double(); seen[n] = seen.get(n, 0) + v.T @ v
    was = now = 0
    for n in nodes:
        w = torch.from_numpy(nh.to_array(fi[n.input[1][:-3]]).astype(np.float64)).T.clone(); k = w.shape[1]; h = seen[n.input[0]].clone(); h += torch.eye(k, dtype=h.dtype) * h.diag().mean() * .01; d = h.diag().clone()
        u = torch.linalg.cholesky(torch.cholesky_inverse(torch.linalg.cholesky(h)), upper=True); w0 = w.clone(); q = torch.zeros_like(w); v = torch.zeros_like(w); steps = torch.zeros(w.shape[0], k // 32, dtype=w.dtype)
        for a in range(0, k, 32):
            b = a + 32; s = scales(w[:, a:b], d[a:b]).to(torch.float16).double(); steps[:, a // 32] = s; left = torch.zeros(w.shape[0], 32, dtype=w.dtype)
            for i in range(a, b):
                r = torch.clamp(torch.round(w[:, i] / s), -8, 7); v[:, i] = r + 8; q[:, i] = r * s; e = (w[:, i] - q[:, i]) / u[i, i]; w[:, i + 1:b] -= e[:, None] * u[i, i + 1:b][None]; left[:, i - a] = e
            w[:, b:] -= left @ u[a:b, b:]
        old = nh.to_array(si[n.input[1]]); g = v.to(torch.uint8).numpy().reshape(w.shape[0], k // 32, 32); new = (g[..., 0::2] | (g[..., 1::2] << 4)).astype(np.uint8); assert new.shape == old.shape
        s0 = nh.to_array(si[n.input[2]]).reshape(old.shape[:2]).astype(np.float64); q0 = torch.from_numpy(((np.stack([old & 15, old >> 4], -1).reshape(*old.shape[:2], 32).astype(np.float64) - 8) * s0[..., None]).reshape(old.shape[0], -1))
        loss = lambda m: float((((m - w0) @ seen[n.input[0]]) * (m - w0)).sum() / ((w0 @ seen[n.input[0]]) * w0).sum()); was += loss(q0) / len(nodes); now += loss(q) / len(nodes)
        si[n.input[1]].CopyFrom(nh.from_array(new, n.input[1])); si[n.input[2]].CopyFrom(nh.from_array(steps.numpy().astype(np.float16).reshape(-1), n.input[2]))
    print(f'{count} pictures, {len(nodes)} layers: they lost {was * 100:.2f} % of what they say, now {now * 100:.2f} %')

args = sys.argv[1:]; opt = lambda k: args[args.index(k) + 1] if k in args else None
if len(args) < 2: sys.exit('see the head of this file')
net = smooth(onnx.load(args[0]))
if opt('--pictures'): requantise(net, smooth(onnx.load(opt('--full'))), opt('--pictures'))
onnx.save(net, args[1])
