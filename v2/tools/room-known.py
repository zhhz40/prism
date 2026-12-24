# The known answer of the phone check of real cover (src/room/known.js): runs the drawn room through a network and prints the patches as base64.
#   node tools/room-known.mjs out.rgba 322 182 ; python tools/room-known.py model.onnx out.rgba 322 182 [answer.f32]
# Needs onnxruntime and numpy. The shipped answer comes from the full network (model.onnx, 32-bit) of the page named in assets/room/NOTICE.txt.
import base64, sys
import numpy as np
import onnxruntime as ort
model, pic, w, h = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
px = np.fromfile(pic, np.uint8).reshape(h, w, 4)[:, :, :3].astype(np.float32) / 255
x = ((px - np.array([0.485, 0.456, 0.406], np.float32)) / np.array([0.229, 0.224, 0.225], np.float32)).transpose(2, 0, 1)[None]
d = ort.InferenceSession(model, providers=['CPUExecutionProvider']).run(None, {'pixel_values': x})[0].reshape(h, w)
if len(sys.argv) > 5: d.astype(np.float32).tofile(sys.argv[5])
jj, ii = np.minimum(12, np.arange(h) * 13 // h), np.minimum(22, np.arange(w) * 23 // w)
p = np.array([[d[jj == j][:, ii == i].mean() for i in range(23)] for j in range(13)])
print(base64.b64encode(np.round((p - p.min()) / (p.max() - p.min()) * 255).astype(np.uint8).tobytes()).decode())
