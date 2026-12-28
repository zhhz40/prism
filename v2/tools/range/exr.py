# exr.py <in.exr> <out.npy> : an EXR panorama as float16 numbers (rows top to bottom, scene-linear) for photo.py.
# Runs in Blender's Python (bpy): it reads EXR without more to install.
import sys, bpy, numpy as np
src, out = sys.argv[-2], sys.argv[-1]
i = bpy.data.images.load(src); i.colorspace_settings.name = 'Non-Color'
w, h = i.size; a = np.empty(w * h * 4, np.float32); i.pixels.foreach_get(a)
a = a.reshape(h, w, 4)[::-1, :, :3]
print(w, h, float(a.max()), float(a.mean()))
np.save(out, np.minimum(a, 60000).astype(np.float16))
