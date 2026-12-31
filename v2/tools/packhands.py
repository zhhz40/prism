"""The hands pack of the game:  python -I tools/packhands.py <forge dir> <outdir> <assets dir> [quality col=84] [quality orm, nrm=70]
gun-hands.js = mesh + pictures + joints + poses, the length of the sleeve, and for every weapon the fitted fingers and the light the gloves keep (out/fit/)."""
import sys, os, io, json, zlib, glob
FORGE, OUT, DST = sys.argv[1:4]; Q = [int(a) for a in sys.argv[4:]] + [84, 70][len(sys.argv[4:]):]; sys.path.insert(0, FORGE)
import numpy as np, pack, pose
from PIL import Image
d = np.load(os.path.join(OUT, 'hands.mesh.npz')); M, m = pack.mesh(d); P = {'v': 1, 'mesh': M}; info = {'mesh': len(M['data'])}
def picture(path, q, kind):
    im = Image.open(path).convert('RGB')
    if kind == 'orm': im = im.resize((im.width * 3 // 4,) * 2, 3)
    b = io.BytesIO(); im.save(b, 'WEBP', quality=q, method=6, **({'use_sharp_yuv': True} if kind != 'col' else {})); return 'data:image/webp;base64,' + pack.b64(b.getvalue()), len(b.getvalue())
for k, q in (('col', Q[0]), ('orm', Q[1]), ('nrm', Q[1])): P[k], n = picture(os.path.join(OUT, 'hands-1024-%s.png' % k), q, k); info[k] = n
P['joints'] = np.round(d['joints'], 5).tolist(); P['tback'] = np.round(d['tback'], 4).tolist(); P['poses'] = pose.POSES; P['sleeve'] = round(float(-d['pos'][:, 1].min()) - 0.015, 3)
fit = {}; r1 = lambda p: {k: v for k, v in p.items() if k in ('curl', 'spread', 'thumb')}
for f in sorted(glob.glob(os.path.join(OUT, 'fit', '*.json'))):
    w = os.path.basename(f)[:-5]; j = json.load(open(f)); sh = pack.shades(np.load(f[:-5] + '.npz'), d); assert sh['n'] == M['n']; del sh['n']; fit[w] = {**{k: r1(p) for k, p in j['poses'].items()}, 'shade': sh}
if fit: P['fit'] = fit; info['fit'] = len(json.dumps(fit, separators=(',', ':')))
js = '// Prism Tag: hands, made by forge/ (CC0 material: MakeHuman base mesh; ambientCG Fabric061, Fabric070, Fabric074, Fabric075, Fabric077, Leather037, Leather039). Do not edit by hand.\n(window.PT_GUNS = window.PT_GUNS || {}).hands = %s;\n' % json.dumps(P, separators=(',', ':'))
f = os.path.join(DST, 'gun-hands.js'); open(f, 'w').write(js); print(f, len(js), 'bytes', info, M['n'], 'vertices', M['t'], 'triangles', 'sleeve', P['sleeve'], 'fitted', len(fit), 'gzip', len(zlib.compress(js.encode(), 9)))
