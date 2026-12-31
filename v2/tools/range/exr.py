# exr.py <in.exr> <out.npy> [below] : an EXR panorama as float16 numbers (rows top to bottom, scene-linear) for photo.py.
# below: only the lower part, from there down (0.5 = from the horizon). Of the 16k picture photo.py needs the ground alone.
# Runs in Blender's Python (bpy): it reads EXR without more to install.
import sys, bpy, numpy as np
args = sys.argv[sys.argv.index(next(a for a in sys.argv if a.endswith('.exr'))):]; src, out, below = args[0], args[1], float(args[2]) if len(args) > 2 else 0.0
i = bpy.data.images.load(src); i.colorspace_settings.name = 'Non-Color'
w, h = i.size; a = np.empty(w * h * 4, np.float32); i.pixels.foreach_get(a)
a = a.reshape(h, w, 4)[::-1, :, :3][int(round(below * h)):]
print(w, h, float(a.max()), float(a.mean()))
np.save(out, np.minimum(a, 60000).astype(np.float16))
