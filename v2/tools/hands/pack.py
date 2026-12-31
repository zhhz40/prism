"""Step 3: mesh + pictures + numbers -> one script file the game loads when it needs the weapon.
   venv/bin/python -I forge/pack.py <weapon|hands> <outdir> <assets dir> [picture size=1024] [quality=82]
gun-<id>.js sets window.PT_GUNS[id] = { v, mesh, col, orm, nrm, def }: mesh = base64 of deflated, delta-coded attributes."""
import sys, os, io, json, zlib, base64, struct; HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np
from PIL import Image
def b64(b): return base64.b64encode(b).decode()
def streams(cols):
    """Every column of every attribute on its own, as differences, bytes split high / low: what deflate likes."""
    out = b''
    for a in cols:
        d = np.diff(a.astype(np.int64), prepend=0); w = a.dtype.itemsize * 8; d = (d + (1 << (w - 1))) % (1 << w) - (1 << (w - 1)); z = np.where(d < 0, -2 * d - 1, 2 * d).astype(np.uint32)
        for s in range(a.dtype.itemsize): out += ((z >> (8 * s)) & 255).astype(np.uint8).tobytes()
    return out
def reorder(m):
    """Vertices in the order the triangles use them, so the index almost codes itself."""
    I = m['index']; _, first = np.unique(I, return_index=True); used = I[np.sort(first)]; new = np.full(len(m['pos']), -1); new[used] = np.arange(len(used)); return {**{k: (m[k][used] if k in ('pos', 'nrm', 'uv', 'tan', 'part', 'kind', 'bones', 'weights') else m[k]) for k in m.files}, 'index': new[I]}
def mesh(m):
    m = reorder(m); lo = m['pos'].min(0); hi = lo + 65535 * 4e-5; q = lambda a, n: np.clip(np.rint(a), 0, n)      # steps of 0.04 mm: small numbers pack well
    p = q((m['pos'] - lo) / (hi - lo) * 65535, 65535).astype(np.uint16); uv = (q(m['uv'] * 8191, 8191) * 8).astype(np.uint16); assert (m['pos'].max(0) < hi).all(), 'longer than 2.6 m'; n = (q(m['nrm'] * 63 + 63, 126) * 2 + 1).astype(np.uint8)
    flag = (m['part'] | (m['kind'] << 4) | ((m['tan'][:, 3] < 0).astype(np.uint8) << 7)).astype(np.uint8); hw = np.maximum.accumulate(np.concatenate([[-1], m['index']]))[:-1] + 1; ix = (hw - m['index']).astype(np.uint16)       # distance back from the next new vertex
    cols = [p[:, i] for i in range(3)] + [uv[:, i] for i in range(2)] + [n[:, i] for i in range(3)] + [flag]                         # tangents: the game works them out from the uv
    if 'bones' in m: cols += [m['bones'][:, i].astype(np.uint8) for i in range(4)] + [np.rint(m['weights'][:, i] * 255).astype(np.uint8) for i in range(4)]
    raw = streams(cols) + streams([ix]); z = zlib.compress(raw, 9)[2:-4]
    return dict(n=len(p), t=len(ix) // 3, lo=[round(float(a), 6) for a in lo], hi=[round(float(a), 6) for a in hi], names=[str(a) for a in m['names']], skin=int('bones' in m), raw=len(raw), data=b64(z)), m
def shades(d, hands):
    """Light left at every glove point, 0..15, in the vertex order of the hand pack."""
    I = hands['index']; _, first = np.unique(I, return_index=True); used = I[np.sort(first)]; return {'n': len(used), **{k: b64(zlib.compress(streams([np.rint(d[k][used] * 15).astype(np.uint8)]), 9)[2:-4]) for k in d.files}}
def picture(path, q, kind):
    im = Image.open(path).convert('RGB')
    if kind == 'orm': im = im.resize((im.width * 3 // 4,) * 2, 3)                        # roughness, metal and shade carry on less
    b = io.BytesIO(); im.save(b, 'WEBP', quality=q, method=6, **({'use_sharp_yuv': True} if kind != 'col' else {})); return 'data:image/webp;base64,' + b64(b.getvalue()), len(b.getvalue())
def flips(name, m):
    """Where the printed marks lie, so that the game can turn each one round for a left-handed player (the whole weapon is
    mirrored then). One row a mark: [side 0 L 1 R 2 T 3 U 4 F 5 M, centre a, centre b, half a, half b, change of the picture's
    u and v per metre along a]; a = forward (sides L, R) or right (the others)."""
    import importlib.util, math; from PIL import ImageFont; from paint import FONT
    sys.modules.setdefault('lib', type(sys)('lib')); src = importlib.util.spec_from_file_location(name, os.path.join(HERE, name + '.py')); W = importlib.util.module_from_spec(src); src.loader.exec_module(W)
    T = m['index'].astype(int).reshape(-1, 3); P = m['pos'][T].astype(float) * [1, 1, -1]; U = m['uv'][T].astype(float); N = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); N /= -np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-15); out = []      # -: u runs against z
    for d in getattr(W, 'DECALS', []):
        s = d['side']; ax, sg = {'L': (0, -1), 'R': (0, 1), 'T': (1, 1), 'U': (1, -1), 'F': (2, 1), 'M': (2, -1)}[s]; ia, ib = (2, 1) if ax == 0 else (0, 2) if ax == 1 else (0, 1); K = 96
        b = ImageFont.truetype(FONT % ('-Bold' if d.get('bold') else 'Mono'), K).getbbox(d['text']); per = d['h'] / (K * 0.73); hw, hh = (b[2] + 24) / 2 * per, (K + 40) / 2 * per; c = d['at']; t = math.radians(d.get('tilt', 0)); hw, hh = abs(hw * math.cos(t)) + abs(hh * math.sin(t)), abs(hw * math.sin(t)) + abs(hh * math.cos(t))
        a0, b0, ha, hb = (c[0], c[1], hw, hh) if ax != 1 else (c[1], c[0], hh, hw); ok = N[:, ax] * sg > 0.8
        def at(a, b_):
            A = P[:, :, ia]; B = P[:, :, ib]; w = lambda i, j: (A[:, j] - A[:, i]) * (b_ - B[:, i]) - (B[:, j] - B[:, i]) * (a - A[:, i]); e = np.stack([w(0, 1), w(1, 2), w(2, 0)]); i = np.flatnonzero(ok & ((e >= -1e-9).all(0) | (e <= 1e-9).all(0)))
            if not len(i): return None
            i = i[np.argmax(P[i, :, ax].mean(1) * sg)]; J = np.stack([P[i, 1] - P[i, 0], P[i, 2] - P[i, 0]])[:, [ia, ib]]; G = np.linalg.solve(J, np.stack([U[i, 1] - U[i, 0], U[i, 2] - U[i, 0]])); return U[i, 0] + (np.array([a, b_]) - P[i, 0, [ia, ib]]) @ G, G
        r = at(a0, b0)
        if r is None: print('  mark', d['text'], s, 'has no flat ground under its middle'); continue
        bad = [q for q in [(x, y) for x in (-0.7, 0.7) for y in (-0.35, 0.35)] if (lambda z: z is None or np.abs(z[0] - r[0] - np.array([q[0] * ha, q[1] * hb]) @ r[1]).max() > 0.002)(at(a0 + q[0] * ha, b0 + q[1] * hb))]
        if bad: print('  mark', d['text'], s, 'runs over an edge of its surface at', len(bad), 'corners')
        out.append(['LRTUFM'.index(s), *[round(float(x), 5) for x in (a0, b0, ha, hb)], *[round(float(x), 4) for x in r[1][0]]])
    return out
def main(name, out, dst, size=1024, q=78):
    d = np.load(os.path.join(out, name + '.mesh.npz')); M, m = mesh(d); P = {'v': 1, 'mesh': M}; info = {'mesh': len(M['data'])}
    for k, dq in (('col', 0), ('orm', -18), ('nrm', -18)): P[k], n = picture(os.path.join(out, '%s-%d-%s.png' % (name, size, k)), q + dq, k); info[k] = n
    if name == 'hands': P['joints'] = np.round(d['joints'], 5).tolist(); P['tback'] = np.round(d['tback'], 4).tolist(); import pose; P['poses'] = pose.POSES
    else:
        P['def'] = json.load(open(os.path.join(HERE, name + '.def.json'))); f = os.path.join(out, name + '.look.json')
        if os.path.exists(f): P['look'] = json.load(open(f))                            # brightness of the paint, and that printed marks have their own mask
        P.setdefault('look', {})['flip'] = flips(name, d); info['marks'] = len(P['look']['flip'])
        f = os.path.join(out, name + '.shade.npz')
        if os.path.exists(f): P['shade'] = shades(np.load(f), np.load(os.path.join(out, 'hands.mesh.npz'))); info['shade'] = sum(len(v) for v in P['shade'].values() if isinstance(v, str))
    js = '// Prism Tag: %s, made by forge/ (see forge/SOURCES.txt for the CC0 material in it). Do not edit by hand.\n(window.PT_GUNS = window.PT_GUNS || {}).%s = %s;\n' % (name, name, json.dumps(P, separators=(',', ':')))
    f = os.path.join(dst, 'gun-%s.js' % name); open(f, 'w').write(js); print(f, len(js), 'bytes', info, M['n'], 'vertices', M['t'], 'triangles', 'gzip', len(zlib.compress(js.encode(), 9)))
if __name__ == '__main__': a = sys.argv[1:]; main(a[0], a[1], a[2], *[int(x) for x in a[3:]])
