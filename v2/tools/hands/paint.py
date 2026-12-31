"""Step 2: raw maps + scanned materials -> the three pictures the game uses. No Blender, a few seconds; run it again and again.
   venv/bin/python -I forge/paint.py <weapon> <outdir> [final size=1024 ...]
Writes <outdir>/<weapon>-<size>-{col,orm,nrm}.png:  col sRGB colour | orm R roughness G metal B occlusion | nrm RG tangent
normal, B what a finish does here: 0 = nothing (bare metal, rubber, glass), 0.75 = covers it, 1 = covers it round a printed
mark: the shop's finishes keep the letters there readable. Run after fit.py: the hands leave dark, polished places."""
import sys, os, time, math; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import importlib.util, json, stamp
HERE = os.path.dirname(os.path.abspath(__file__)); DL = os.environ.get('PT_ACG') or os.path.join(HERE, '..', 'dl', 'acg')
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf'
f32 = np.float32
def lin(*c): c = np.array(c, f32) / 255; return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(f32)
def srgb(a): a = np.clip(a, 0, 1); return np.where(a <= 0.0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - 0.055)
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def mix(a, b, t): return a + (b - a) * t

_tex = {}
def tex(mat, kind, grey=True):
    """A scanned map as float; grey maps are centred on their mean so they only vary."""
    k = (mat, kind, grey)
    if k not in _tex:
        im = Image.open(os.path.join(DL, mat, '%s_1K-JPG_%s.jpg' % (mat, kind))); a = np.asarray(im.convert('L' if grey else 'RGB'), f32) / 255
        _tex[k] = a - a.mean() if grey else a
    return _tex[k]
def bil(t, u, v):
    h, w = t.shape[:2]; x = u * w - 0.5; y = v * h - 0.5; x0 = np.floor(x).astype(np.int64); y0 = np.floor(y).astype(np.int64); fx = (x - x0).astype(f32); fy = (y - y0).astype(f32)
    if t.ndim == 3: fx = fx[:, None]; fy = fy[:, None]
    a, b, c, d = t[y0 % h, x0 % w], t[y0 % h, (x0 + 1) % w], t[(y0 + 1) % h, x0 % w], t[(y0 + 1) % h, (x0 + 1) % w]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy

class Paint:
    """Everything is a flat list of the covered texels; img() puts a list back into the square."""
    def __init__(s, raw):
        s.size = raw['hit'].shape[0]; s.hit = raw['hit']; s.ix = np.flatnonzero(s.hit)
        g = lambda k: raw[k].reshape(-1, raw[k].shape[-1])[s.ix].astype(f32)
        s.P = g('pos'); s.id = np.rint(g('id')[:, 0]).astype(int); s.rnd = g('id')[:, 1]; s.accent = g('id')[:, 2] > 0.5
        n = g('nob'); s.N = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6)
        t = g('normal') * 2 - 1; s.T = t / np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-6)
        a = g('ao'); s.wide, s.cave, s.edge = a[:, 0], 1 - a[:, 1], 1 - a[:, 2]
        s.x, s.v, s.u = s.P[:, 0], s.P[:, 1], -s.P[:, 2]; s.h = np.zeros(len(s.ix), f32)
        w = np.abs(s.N) ** 6; s.w = w / w.sum(1, keepdims=True)
    def img(s, a, fill=0.0):
        o = np.full((s.size * s.size,) + a.shape[1:], fill, f32); o[s.ix] = a; return o.reshape((s.size, s.size) + a.shape[1:])
    def tri(s, mat, kind, scale, turn=False, off=0.0, grey=True):
        """Scanned map laid on from three sides; one repeat = scale metres. turn: grain along the other way."""
        t = tex(mat, kind, grey); p = s.P / scale + off; out = 0
        for k, (a, b) in enumerate(((2, 1), (0, 2), (0, 1))):
            q = (b, a) if turn else (a, b); m = s.w[:, k] > 0.02; r = np.zeros((len(p),) + t.shape[2:], f32); r[m] = bil(t, p[m, q[0]] + k * 0.37, p[m, q[1]] + k * 0.11); out = out + r * (s.w[:, k] if t.ndim == 2 else s.w[:, k:k + 1])
        return out
    def noise(s, size, seed=0, oct=3):
        """Soft clouds, about -1 .. 1, `size` metres to a blob."""
        if not hasattr(s, 'lat'): s.lat = np.random.default_rng(77).uniform(-1, 1, 64 ** 3).astype(f32)
        out, amp, tot = 0, 1.0, 0
        for o in range(oct):
            r = np.empty(len(s.P), f32); k = (np.asarray(1.0, f32) / size * 2 ** o).astype(f32); sh = f32((seed * 7.13 + o * 3.7) % 64 + 128)
            for q in range(0, len(r), 1 << 18):
                p = s.P[q:q + (1 << 18)] * k + sh; i = p.astype(np.int32); f = p - i; f = f * f * (3 - 2 * f); i &= 63; j = (i + 1) & 63; L = s.lat
                x0, x1, y0, y1, z0, z1 = i[:, 0], j[:, 0], i[:, 1] * 64, j[:, 1] * 64, i[:, 2] * 4096, j[:, 2] * 4096; fx, fy, fz = f[:, 0], f[:, 1], f[:, 2]
                a, b = y0 + z0, y1 + z0; u = L[x0 + a]; u = u + (L[x1 + a] - u) * fx; v = L[x0 + b]; v = v + (L[x1 + b] - v) * fx; u = u + (v - u) * fy
                a, b = y0 + z1, y1 + z1; w = L[x0 + a]; w = w + (L[x1 + a] - w) * fx; v = L[x0 + b]; v = v + (L[x1 + b] - v) * fx; w = w + (v - w) * fy; r[q:q + (1 << 18)] = u + (w - u) * fz
            out = out + r * amp; tot += amp * 0.6; amp *= 0.5
        return np.clip(out / tot, -1.5, 1.5)
    def side(s, k, facing=0.8, within=None):
        """Texels facing one side, and their two coordinates on it (see stamp.py)."""
        if k in 'TU': m = s.N[:, 1] * (1 if k == 'T' else -1) > facing; a, b, c = s.u, s.x, s.v
        elif k in 'FM': m = s.N[:, 2] * (1 if k == 'F' else -1) > facing; a, b, c = s.x, s.v, s.u
        else: sg = {'L': -1, 'R': 1, 'B': 0}[k]; m = (np.abs(s.N[:, 0]) > facing) if not sg else (s.N[:, 0] * sg > facing) & (s.x * sg > 0); a, b, c = s.u, s.v, np.abs(s.x)
        if within: m = m & (c >= within[0]) & (c <= within[1])
        return m, a, b
    def on(s, what, ids):
        if what is None: return np.ones(len(s.ix), bool)
        return np.isin(s.id, [ids[k] for k in ([what] if isinstance(what, str) else what)])
    def stamps(s, L, ids):
        """Marks of stamp.py: height, dark corners, edges that will wear. Returns (dark 0..1, bare 0..1)."""
        dark = np.zeros(len(s.ix), f32); bare = np.zeros(len(s.ix), f32)
        for q in stamp.flat(L):
            M = s.on(q.get('on'), ids)
            if 'turned' in q:
                (c0, c1), r, u0, u1, ax = q['turned']; X = {'u': (s.x, s.v, s.u), 'x': (s.u, s.v, s.x), 'y': (s.x, s.u, s.v)}[ax]; dx, dy = X[0] - c0, X[1] - c1; R = np.hypot(dx, dy); i = np.flatnonzero(M & (np.abs(R - r) < 0.0009) & (X[2] > u0) & (X[2] < u1)); al = X[2][i]; ro = np.arctan2(dy[i], dx[i]) * r; n = max(6, round(2 * math.pi * r / q['pitch'])); ro = ro * (n * q['pitch'] / (2 * math.pi * r))
                h = 0.5 + 0.5 * np.sin(al * 2 * math.pi / q['pitch']) if q['kind'] == 'rings' else stamp.pattern(q['kind'], al, ro, q['pitch'] * (1.414 if q['kind'] == 'diamond' else 1)); f = ss(u0, u0 + 0.0006, al) * ss(u1, u1 - 0.0006, al); s.h[i] += (h - 1) * f * q['depth']; dark[i] = np.maximum(dark[i], (1 - h) * f * min(0.6, q['depth'] * 1500)); continue
            m, a, b = s.side(q['side'], q.get('facing', 0.8), q.get('within')); m = m & M; sh = q['shape']; pts = sh.get('poly') or sh.get('line') or [sh['circle']]; pad = 0.004 + sh.get('w', 0) + (sh['r'] if 'circle' in sh else 0)
            m &= (a > min(p[0] for p in pts) - pad) & (a < max(p[0] for p in pts) + pad) & (b > min(p[1] for p in pts) - pad) & (b < max(p[1] for p in pts) + pad); i = np.flatnonzero(m)
            if not len(i): print('  stamp touches nothing:', q['side'], pts[0], q.get('on')); continue
            A, B = a[i], b[i]; d = stamp.sdf(sh, A, B).astype(f32); e, h = q['edge'], q['depth']; t = ss(e / 2, -e / 2, d); up = h > 0; big = min(1.0, abs(h) / 0.0010)
            if 'pattern' in q: p = stamp.pattern(q['pattern'], A, B, q['pitch'], q.get('angle', 0)) if q['pattern'] != 'cast' else 0.5 + 0.5 * s.noise(q['pitch'], 9, 2)[i]; s.h[i] += t * h * (p - 1); dark[i] = np.maximum(dark[i], t * (1 - p) * 0.45); s.edge[i] = np.maximum(s.edge[i], t * ss(0.75, 1.0, p) * 0.30); continue
            if 'scales' in q: (x0, y0), (x1, y1) = sh['line'][:2]; l = math.hypot(x1 - x0, y1 - y0); g = ((A - x0) * (x1 - x0) + (B - y0) * (y1 - y0)) / l; k = (g / q['scales'] + (d / 0.003) ** 2) % 1; t = t * (0.65 + 0.35 * np.sin(k * math.pi)); dark[i] = np.maximum(dark[i], ss(e, 0, np.abs(d)) * 0.4)
            s.h[i] += t * h; low = (1 - t) if up else t; near = np.exp(-(np.abs(d) / 0.0013) ** 1.2) * low * big; s.cave[i] = np.maximum(s.cave[i], near * 0.75); s.wide[i] *= 1 - 0.30 * near
            s.edge[i] = np.maximum(s.edge[i], np.exp(-((d + e * 0.5 if up else d - e * 0.5) / 0.00045) ** 2) * 0.55 * big)
            if 'dark' in q: dark[i] = np.maximum(dark[i], t * q['dark'])
            if 'bare' in q: bare[i] = np.maximum(bare[i], t * q['bare'])
            if 'ring' in q: dark[i] = np.maximum(dark[i], np.exp(-((d - e * 0.4) / 0.0004) ** 2) * 0.55)
        return dark, bare
    def reach(s, pts, far=0.03, cell=0.002):
        """Distance of every texel to a cloud of points (a posed hand), up to `far`."""
        lo, hi = pts.min(0) - far, pts.max(0) + far; n = np.ceil((hi - lo) / cell).astype(int) + 1; q = (s.P - lo) / cell; m = ((q > 0) & (q < n - 1.001)).all(1); out = np.full(len(s.ix), far, f32); q = q[m]; i = np.floor(q).astype(int); f = (q - i).astype(f32); g = np.full(n, far, f32)
        need = np.zeros(n, bool)
        for c in range(8): j = i + [c & 1, c >> 1 & 1, c >> 2]; need[j[:, 0], j[:, 1], j[:, 2]] = True
        w = np.argwhere(need); C = (lo + w * cell).astype(f32); pt = pts.astype(f32); v = np.empty(len(C), f32)
        for a in range(0, len(C), 4096): x = C[a:a + 4096]; v[a:a + 4096] = np.sqrt(np.maximum((x * x).sum(1)[:, None] + (pt * pt).sum(1)[None] - 2 * x @ pt.T, 0)).min(1)
        g[w[:, 0], w[:, 1], w[:, 2]] = v; r = 0
        for c in range(8): d = np.array([c & 1, c >> 1 & 1, c >> 2]); j = i + d; r = r + g[j[:, 0], j[:, 1], j[:, 2]] * np.prod(np.where(d, f, 1 - f), axis=1)
        out[m] = np.minimum(r, far); return out
    def proud(s):
        """1 on what sticks out furthest at its place along the weapon: that is what meets tables, slings and door frames."""
        k = np.clip(((s.u - s.u.min()) / 0.012).astype(int), 0, 999); out = np.zeros(len(s.ix), f32)
        for c, sg in ((s.x, 1), (s.x, -1), (s.v, 1), (s.v, -1)): t = np.full(1000, -9.0, f32); np.maximum.at(t, k, c * sg); out = np.maximum(out, ss(0.0045, 0.0005, t[k] - c * sg))
        return out
    def decals(s, L, ids):
        """Engraved and inked marks, drawn from the text itself in gun space. Returns ink cover; engraving goes into s.h."""
        ink = np.zeros(len(s.ix), f32); s.zone = np.zeros(len(s.ix), bool)
        for d in L:
            K = 96; fnt = ImageFont.truetype(FONT % ('-Bold' if d.get('bold') else 'Mono'), K); b = fnt.getbbox(d['text']); W, H = b[2] + 24, K + 40
            im = Image.new('L', (W, H), 0); ImageDraw.Draw(im).text((12, 14), d['text'], font=fnt, fill=255); a = np.asarray(im.filter(ImageFilter.GaussianBlur(2.2)), f32) / 255
            per = d['h'] / (K * 0.73); side = d['side']; c0, c1 = d['at']
            if side in 'TU': m = (s.N[:, 1] * (1 if side == 'T' else -1) > 0.8); px = (s.u - c0) / per; py = (s.x - c1) / per * (1 if side == 'T' else -1)
            elif side in 'FM': sg = 1 if side == 'F' else -1; m = s.N[:, 2] * sg > 0.8; px = sg * (s.x - c0) / per; py = -(s.v - c1) / per
            else: sg = -1 if side == 'L' else 1; m = (s.N[:, 0] * sg > 0.8) & (s.x * sg > 0); px = sg * (s.u - c0) / per; py = -(s.v - c1) / per
            if d.get('tilt'): c, q = math.cos(math.radians(d['tilt'])), math.sin(math.radians(d['tilt'])); px, py = px * c - py * q, px * q + py * c
            m &= s.on(d['on'], ids) & (s.wide > 0.18); m &= (np.abs(px) < W / 2 - 1) & (np.abs(py) < H / 2 - 1)
            k = bil(a, (px[m] + W / 2) / W, (py[m] + H / 2) / H); s.h[m] -= k * d['depth']; ink[m] = np.maximum(ink[m], ss(0.35, 0.7, k) * d['ink'])
            if d['ink'] > 0.2: s.zone[m] |= True
        return ink
    def finish(s, col, rough, metal, ao, paint):
        """Height list s.h -> tangent normals on top of the baked ones; everything as squares with grown edges."""
        P = s.img(s.P, np.nan); H = s.img(s.h, np.nan); S = s.size
        def grad(axis):
            dP = (np.roll(P, -1, axis) - np.roll(P, 1, axis)); dh = (np.roll(H, -1, axis) - np.roll(H, 1, axis)); L = np.linalg.norm(dP, axis=2); g = dh / np.maximum(L, 1e-7); g[~np.isfinite(g) | (L > 0.004)] = 0; return np.clip(g, -1.2, 1.2)
        gx, gy = grad(1), grad(0); T = s.img(s.T); T[..., 0] -= gx; T[..., 1] += gy; T[..., 2] = np.maximum(T[..., 2], 0.05); T /= np.maximum(np.linalg.norm(T, axis=2, keepdims=True), 1e-6)
        out = np.dstack([s.img(col), s.img(rough), s.img(metal), s.img(ao), T, s.img(paint)]); return grow(out, s.hit)
def grow(a, hit, steps=24):
    """Bleed colours past the edges of the islands so small mip levels do not show seams."""
    S = hit.shape[0]; c = a.shape[2]; a = a.reshape(-1, c).copy(); h = hit.ravel().copy(); new = np.flatnonzero(hit); near = [1, -1, S, -S, S + 1, S - 1, 1 - S, -1 - S]
    for _ in range(steps):
        q = np.unique(np.concatenate([(new + d) % (S * S) for d in near])); q = q[~h[q]]
        if not len(q): break
        acc = np.zeros((len(q), c), f32); n = np.zeros(len(q), f32)
        for d in near: j = (q + d) % (S * S); w = h[j]; acc[w] += a[j[w]]; n += w
        a[q] = acc / n[:, None]; h[q] = True; new = q
    a[~h] = a[hit.ravel()].mean(0); return a.reshape(S, S, c)
def shrink(a, size):
    k = a.shape[0] // size; return a.reshape(size, k, size, k, -1).mean((1, 3)) if k > 1 else a
def save(a, base, sizes):
    """a: colour 0-2 (linear) | rough 3 | metal 4 | ao 5 | normal 6-8 | paint 9"""
    for z in sizes:
        q = shrink(a, z); n = q[..., 6:9]; n = n / np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-6)
        out = {'col': srgb(q[..., :3]), 'orm': np.dstack([q[..., 3], q[..., 4], q[..., 5]]), 'nrm': np.dstack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, q[..., 9]])}
        for k, v in out.items(): Image.fromarray((np.clip(v, 0, 1) * 255 + 0.5).astype(np.uint8)).save('%s-%d-%s.png' % (base, z, k))

# ------------------------------------------------------------------ the surfaces of a weapon: the same for all eighteen
IDS = {'anod': 1, 'poly': 2, 'tone': 3, 'phos': 4, 'steel': 5, 'rubber': 6, 'hole': 7, 'lens': 8, 'lamp': 9, 'brass': 10, 'paint': 11, 'blue': 12, 'comp': 13}
COL = {'anod': lin(50, 52, 55), 'poly': lin(33, 34, 35), 'tone': lin(98, 92, 76), 'phos': lin(33, 34, 36), 'steel': lin(168, 167, 164), 'rubber': lin(24, 24, 24), 'hole': lin(9, 9, 10), 'lens': lin(14, 18, 26), 'lamp': lin(70, 220, 110), 'brass': lin(196, 158, 92), 'paint': lin(82, 87, 76), 'blue': lin(38, 41, 48), 'comp': lin(74, 54, 41)}
DUST = lin(128, 118, 100); BARE = lin(150, 151, 153); PRIMER = lin(104, 98, 92)

def surfaces(s, W):
    n = len(s.ix); is_ = {k: s.id == v for k, v in IDS.items()}; C = {**COL, **getattr(W, 'COLOURS', {})}
    col = np.zeros((n, 3), f32); rough = np.full(n, 0.5, f32); metal = np.zeros(n, f32); paint = np.zeros(n, f32)
    clouds, blot = s.noise(0.030, 1), s.noise(0.0075, 2)
    grime = s.tri('Metal038', 'Roughness', 0.16) * 4; prints = s.tri('Fingerprints002', 'Opacity', 0.11) * 2.2; scr = np.clip(s.tri('Scratches005', 'Opacity', 0.13, off=0.31) + 0.06, 0, 1) * 1.2
    fine = s.tri('Metal046B', 'Color', 0.055) * 3; grain = s.tri('Plastic012A', 'Displacement', 0.045); brush = s.tri('Metal009', 'Roughness', 0.09) * 2
    for k, m in is_.items(): col[m] = C[k]
    tone = 1 + (s.rnd - 0.5) * 0.22
    # hard-anodised aluminium: even satin, a hint of the blasting under it
    m = is_['anod']; col[m] *= (tone + 0.10 * fine + 0.05 * clouds)[m][:, None]; rough[m] = (0.47 + 0.05 * grime + 0.035 * clouds - 0.05 * prints)[m]; metal[m] = 0.35; paint[m] = 1; s.h[m] += (0.000014 * fine + 0.000010 * brush)[m]
    # polymers: moulded grain
    for k in ('poly', 'tone'):
        m = is_[k]; col[m] *= (1 + 0.10 * clouds + 0.9 * grain + (s.rnd - 0.5) * 0.12)[m][:, None]; rough[m] = (0.62 + 0.05 * grime + 0.5 * grain - 0.07 * prints)[m]; s.h[m] += (0.00016 * grain)[m]
    paint[is_['tone']] = 1
    # phosphated steel: mottled, a little sparkle
    m = is_['phos']; col[m] *= (tone + 0.22 * fine + 0.10 * blot)[m][:, None]; rough[m] = (0.50 + 0.07 * grime + 0.05 * blot)[m]; metal[m] = 0.60; s.h[m] += (0.000016 * fine)[m]
    m = is_['steel']; col[m] *= (1 + 0.10 * brush + 0.10 * clouds)[m][:, None]; rough[m] = (0.30 + 0.10 * grime + 0.10 * brush)[m]; metal[m] = 1; s.h[m] += (0.000012 * brush)[m]
    m = is_['brass']; col[m] *= (1 + 0.10 * clouds)[m][:, None]; rough[m] = (0.30 + 0.10 * grime)[m]; metal[m] = 1
    m = is_['rubber']; r = s.tri('Rubber004', 'Displacement', 0.05); col[m] *= (1 + 0.8 * r)[m][:, None]; rough[m] = (0.88 + 0.05 * grime)[m]; s.h[m] += (0.00010 * r)[m]
    m = is_['hole']; rough[m] = 0.9
    m = is_['lens']; rough[m] = 0.08
    m = is_['lamp']; rough[m] = 0.4
    # thick service paint: slight orange peel; blued steel: deep, even, brushed under it; layered composite: long fibres, waxed
    m = is_['paint']; col[m] *= (tone + 0.09 * clouds + 0.05 * blot + 0.05 * grime)[m][:, None]; rough[m] = (0.56 + 0.05 * grime + 0.04 * clouds)[m]; metal[m] = 0.0; paint[m] = 1; s.h[m] += (0.000045 * s.noise(0.0022, 6, 2) + 0.00002 * grain)[m]
    m = is_['blue']; col[m] *= (tone + 0.14 * brush + 0.10 * clouds)[m][:, None]; rough[m] = (0.27 + 0.06 * grime + 0.07 * brush + 0.03 * clouds - 0.03 * prints)[m]; metal[m] = 0.85; s.h[m] += (0.000008 * brush)[m]
    m = is_['comp']
    if m.any(): fib = s.noise(np.array([0.0030, 0.0030, 0.030], f32), 8, 3); lay = np.sin((s.x + 0.0006 * fib) * 2 * math.pi / 0.0042); col[m] *= (tone + 0.20 * fib + 0.10 * lay + 0.08 * clouds)[m][:, None]; rough[m] = (0.46 + 0.05 * grime + 0.06 * fib - 0.05 * prints)[m]; paint[m] = 1; s.h[m] += (0.000030 * fib)[m]
    dark, bare = s.stamps(getattr(W, 'STAMPS', []), IDS); col *= (1 - 0.62 * dark)[:, None]; rough = mix(rough, 0.85, 0.5 * dark)
    if hasattr(W, 'paint'): W.paint(s, col, rough, metal, paint, is_)                     # what only this weapon has
    # where hands hold it, what sticks out, and what the weapon itself asks for (WEAR_AT: [(x, v, u), radius, strength]): only there it wears
    K = {'edge': 1.0, 'chips': 1.0, 'scratch': 1.0, 'dust': 1.0, 'hands': 1.0, **getattr(W, 'WEAR', {})}; worn = getattr(W, 'wear', lambda s: 1.0)(s); zone = 0.42 + 0.50 * s.proud()
    for p, r, k in getattr(W, 'WEAR_AT', []): zone = zone + k * ss(r, r * 0.3, np.sqrt((s.x - p[0]) ** 2 + (s.v - p[1]) ** 2 + (s.u - p[2]) ** 2))
    near = {k: s.reach(v) for k, v in getattr(s, 'hands', {}).items()}; grip = np.zeros(n, f32)
    for k, d in near.items(): grip = np.maximum(grip, ss(0.024, 0.002, d) * (1 if k == 'R' else 0.6))
    zone = np.clip(zone + 0.45 * grip * K['hands'], 0, 1.7) * worn; e = np.clip(s.edge, 0, 1) * ss(0.25, 0.7, s.wide) * (1 - 0.75 * ss(0.85, 1.0, s.edge))      # all edge = a thin part, not a corner
    chip = s.noise(0.0026, 11, 3); hard = is_['anod'] | is_['phos'] | is_['blue']; plast = is_['poly'] | is_['tone'] | is_['comp']; ptd = is_['paint']
    soft = ss(0.10, 0.48, e * (0.55 + 0.65 * zone) + 0.10 * blot) * (hard | ptd)                                         # rubbed thin: paler, smoother
    w1 = ss(0.40, 0.56, e * (0.30 + 0.72 * zone) * K['edge'] + 0.15 * blot + 0.13 * chip + 0.05 * clouds) * hard          # through to the metal, in broken runs
    line = ss(0.16, 0.42, scr * (0.35 + 0.9 * np.clip(zone - 0.35, 0, 1)) * (0.75 + 0.6 * clouds)) * K['scratch']                                             # scratches where it is handled
    fleck = ss(0.78, 0.90, 0.55 * chip + 0.35 * blot + 0.42 * np.clip(zone - 0.5, 0, 1)) * K['chips']
    w1 = np.maximum(w1, np.maximum(line * 0.38, fleck * 0.45 * ss(0.5, 1.0, zone)) * hard)
    pc = ss(0.47, 0.53, e * (0.42 + 0.62 * zone) * K['edge'] + 0.20 * blot + 0.24 * chip + 0.05 * clouds) * ptd; pc = np.maximum(pc, ss(0.80, 0.86, 0.5 * chip + 0.4 * blot + 0.42 * np.clip(zone - 0.5, 0, 1)) * K['chips'] * ptd); prim = np.clip(ss(0.37, 0.45, e * (0.42 + 0.62 * zone) * K['edge'] + 0.20 * blot + 0.24 * chip + 0.05 * clouds) * ptd - pc, 0, 1)
    wp = np.maximum(ss(0.16, 0.60, e * (0.45 + 0.6 * zone) + 0.12 * blot), 0.55 * line) * plast
    col = mix(col, col * 1.42 + 0.004, (soft * 0.55)[:, None]); rough -= 0.10 * soft
    shine = np.clip(np.maximum(w1, bare * (0.7 + 0.3 * blot)), 0, 1); col = mix(col, BARE * (0.60 + 0.15 * blot[:, None]), shine[:, None] * 0.88); metal = mix(metal, 1.0, shine); rough = mix(rough, 0.33 + 0.06 * chip, shine); paint = paint * (1 - w1)
    col = mix(col, PRIMER * (1 + 0.1 * blot[:, None]), prim[:, None] * 0.8); rough = mix(rough, 0.75, prim); paint = paint * (1 - 0.8 * prim)
    col = mix(col, BARE * (0.46 + 0.14 * clouds + 0.10 * chip)[:, None], pc[:, None] * 0.92); metal = mix(metal, 0.95, pc); rough = mix(rough, 0.42 + 0.08 * blot, pc); paint = paint * (1 - pc); s.h -= pc * 0.00007
    col = mix(col, col * 1.5 + 0.006, wp[:, None] * 0.6); rough -= 0.12 * wp                                    # plastic only polishes
    # the hands themselves: skin oil and shade close to the palm and the fingers, the surface rubbed smooth round them
    for k, d in near.items():
        q = 1.0 if k == 'R' else 0.45; t = ss(0.0075, 0.0004, d) * q * K['hands']; col *= (1 - 0.46 * t)[:, None]; s.wide *= 1 - 0.40 * t; rough -= 0.09 * ss(0.022, 0.004, d) * q * K['hands'] * (0.7 + 0.5 * clouds) * (hard | plast | ptd)
    # dust and old oil in the corners
    c = np.clip(ss(0.16, 0.62, s.cave) * (0.75 + 0.45 * clouds), 0, 1) * ~is_['hole']; up = ss(-0.2, 0.9, s.N[:, 1])
    col = mix(col, col * 0.55, c[:, None] * 0.5); d = np.clip(ss(0.35, 0.95, s.cave + 0.25 * blot) * 0.30 + ss(0.55, 1.1, up + 0.45 * grime) * 0.07, 0, 0.4) * K['dust'] * ~is_['hole']; col = mix(col, DUST, d[:, None]); rough = mix(rough, 0.86, d)
    ink = s.decals(getattr(W, 'DECALS', []), IDS); col = mix(col, lin(214, 214, 208), ink[:, None] * (0.86 + 0.12 * blot[:, None])); rough = mix(rough, 0.62, ink); metal *= 1 - ink
    lum = [float(col[(paint > 0.8) & (s.accent == k) & (ink < 0.05)].mean() if ((paint > 0.8) & (s.accent == k)).sum() > 50 else f) for k, f in ((False, 0.040), (True, 0.105))]; s.look = dict(lum=[round(x, 4) for x in lum], mask=2)   # mean of the paint: another finish is laid over it
    ao = np.clip(s.wide, 0, 1) ** 1.15 * (1 - 0.35 * np.clip(s.cave, 0, 1)); col *= (0.78 + 0.22 * ao)[:, None]
    return s.finish(np.clip(col, 0.0015, 0.95), np.clip(rough, 0.06, 0.98), np.clip(metal, 0, 1), ao, np.clip(paint, 0, 1) * np.where(s.zone, 1.0, 0.75))

def holding(name, out):
    """The posed glove of each hand that holds the weapon, as points on it."""
    import pose; D = json.load(open(os.path.join(HERE, name + '.def.json'))); f = os.path.join(out, 'hands.mesh.npz'); res = {}
    if not os.path.exists(f): return res
    H = pose.Hand(f); I = H.d['index'].astype(int).reshape(-1, 3); I = I[H.B[I[:, 0], 0] != 16]
    for k, p, sx in (('R', 'grip', 1), ('hold', 'hold', -1)):
        a = D.get('hands', {}).get(k)
        if not a or p not in D.get('poses', {}): continue
        P = H.pose({**pose.POSES[p], **D['poses'][p]})[0] * [sx, 1, 1]; R, t = pose.anchor(a['at'], a['on'], a['y'], a['z']); P = P @ R.T + t; res[k] = np.concatenate([P[np.unique(I)], P[I].mean(1)])
    return res
if __name__ == '__main__':
    name, out = sys.argv[1:3]; sizes = [int(a) for a in sys.argv[3:]] or [1024]; t = time.time()
    sys.modules.setdefault('lib', type(sys)('lib')); src = importlib.util.spec_from_file_location(name, os.path.join(HERE, name + '.py')); W = importlib.util.module_from_spec(src); src.loader.exec_module(W)
    s = Paint(np.load(os.path.join(out, name + '.raw.npz'))); s.dir = out; s.look = {}
    if name != 'hands': s.hands = holding(name, out)
    a = getattr(W, 'surfaces', surfaces)(s, W); save(a, os.path.join(out, name), sizes); json.dump(s.look, open(os.path.join(out, name + '.look.json'), 'w'))
    print('painted in %.1f s' % (time.time() - t))
