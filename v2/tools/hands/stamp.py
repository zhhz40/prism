"""Surface detail drawn straight into the height map by paint.py: costs nothing in triangles or bake time, seconds to try.
Weapon scripts do `from stamp import *` and set   STAMPS = [rib(...), pocket(...), *plate(...), stipple(...), ...]
Plane of a mark by side:  'L' 'R' 'B' (left, right, both): (u, v)   'T' 'U' (top, under): (u, x)   'F' (from behind) 'M' (from the muzzle): (x, v)
Common words:  depth (m, + raised, - sunk)   edge (m, how wide the slope is)   on (surface or list of surfaces, None = all)
               facing (0..1: how squarely a texel must face that side; 0.8 flat faces, 0.25 for round grips)   at u, v as in DECALS.
               within=(x0, x1): only texels whose |x| (T/U: v; F/M: u) lies there - picks one of two parallel faces."""
import math
def _s(shape, side, depth, edge=0.0006, on='anod', **k): return dict(shape=shape, side=side, depth=depth, edge=edge, on=on, **k)
def rib(side, a, b, w=0.0040, depth=0.0008, edge=0.0011, **k):
    """A stamped bead from a to b with round ends (depth < 0: a groove)."""
    return _s(dict(line=[a, b], w=w), side, depth, edge, **k)
def ribs(side, a, b, n, step, w=0.0032, depth=0.0008, edge=0.0010, **k):
    """n parallel beads; step = (du, dv) from one to the next."""
    return [rib(side, (a[0] + i * step[0], a[1] + i * step[1]), (b[0] + i * step[0], b[1] + i * step[1]), w, depth, edge, **k) for i in range(n)]
def pocket(side, pts, r=0.003, depth=-0.0012, edge=0.0005, **k):
    """A milled pocket (or, with depth > 0, a raised pad): polygon with rounded corners, flat floor, tool marks on it."""
    return _s(dict(poly=pts, r=r), side, depth, edge, mill=k.pop('mill', 1), **k)
def seam(side, pts, w=0.0007, depth=-0.0006, closed=False, **k):
    """A panel joint: a thin dark line along points."""
    return _s(dict(line=list(pts) + ([pts[0]] if closed else []), w=w), side, depth, 0.00035, dark=0.65, **k)
def rivet(side, at, r=0.0021, depth=0.0006, **k): return _s(dict(circle=at, r=r), side, depth, 0.0009, ring=1, **k)
def hole(side, at, r=0.0015, depth=-0.0018, **k): return _s(dict(circle=at, r=r), side, depth, 0.0004, dark=0.9, **k)
def spot(side, at, r=0.0030, depth=-0.0005, **k):
    """A spot-welded or ground dimple."""
    return _s(dict(circle=at, r=r), side, depth, 0.0016, **k)
def weld(side, a, b, w=0.0030, depth=0.0006, pitch=0.0022, **k):
    """A bead of weld: little overlapping scales along a line."""
    return _s(dict(line=[a, b], w=w), side, depth, 0.0010, scales=pitch, **k)
def region(side, pts=None, at=None, size=None, r=0.004): return dict(poly=pts, r=r) if pts else dict(poly=[(at[0] - size[0] / 2, at[1] - size[1] / 2), (at[0] + size[0] / 2, at[1] - size[1] / 2), (at[0] + size[0] / 2, at[1] + size[1] / 2), (at[0] - size[0] / 2, at[1] + size[1] / 2)], r=r)
def stipple(side, pts, pitch=0.0028, depth=0.0005, kind='dots', r=0.005, facing=0.25, border=0.0008, angle=0.0, **k):
    """Grip texture inside a polygon. kind: 'dots' | 'diamond' | 'pyramid' | 'ribs' | 'cast' (rough, irregular). border: a line round it (0 = none)."""
    out = [_s(dict(poly=pts, r=r), side, depth, 0.0010, pattern=kind, pitch=pitch, angle=angle, facing=facing, **k)]
    if border: out.append(_s(dict(poly=pts, r=r, outline=border), side, -0.0004, 0.0004, facing=facing, dark=0.3, **k))
    return out
def plate(side, at, size, text=None, h=0.0032, on='anod', ink=0.55, sub=None, depth=0.0005):
    """A riveted data plate: a raised pad with a frame and a rivet at each end. Returns (stamps, decals): STAMPS += p[0]; DECALS += p[1]."""
    (u, v), (l, t) = at, size; P = [(u - l / 2, v - t / 2), (u + l / 2, v - t / 2), (u + l / 2, v + t / 2), (u - l / 2, v + t / 2)]
    st = [_s(dict(poly=P, r=0.0012), side, depth, 0.0004, on, bare=0.35), *[rivet(side, (u + s * (l / 2 - 0.0026), v), 0.0011, 0.0004, on=on) for s in (1, -1)]]
    lines = [x for x in (text, sub) if x]; de = [dict(text=x, side=side, at=(u, v + (0.5 * (len(lines) - 1) - i) * h * 1.45), h=h, depth=0.00012, ink=ink, on=on) for i, x in enumerate(lines)]
    return st, de
def knurl(at, r, u0, u1, pitch=0.0016, depth=0.0003, axis='u', kind='diamond', on='phos'):
    """Knurling round a turned part: at = (x, v) for axis 'u', (u, v) for 'x', (x, u) for 'y'; from u0 to u1 along the axis, radius r."""
    return dict(turned=(at, r, u0, u1, axis), pitch=pitch, depth=depth, kind=kind, on=on)
def turned(at, r, u0, u1, pitch=0.0010, depth=0.00006, axis='u', on='phos'):
    """Fine lathe rings on a barrel or knob."""
    return dict(turned=(at, r, u0, u1, axis), pitch=pitch, depth=depth, kind='rings', on=on)

# ------------------------------------------------------------------ used by paint.py
def flat(L):
    for x in L:
        if isinstance(x, (list, tuple)): yield from flat(x)
        else: yield x
def sdf(shape, a, b):
    """Signed distance (m) to a shape: below 0 inside."""
    import numpy as np
    if 'circle' in shape: return np.hypot(a - shape['circle'][0], b - shape['circle'][1]) - shape['r']
    def seg(p, q): dx, dy = q[0] - p[0], q[1] - p[1]; t = np.clip(((a - p[0]) * dx + (b - p[1]) * dy) / max(dx * dx + dy * dy, 1e-12), 0, 1); return np.hypot(a - p[0] - t * dx, b - p[1] - t * dy)
    if 'line' in shape:
        L = shape['line']; d = seg(L[0], L[1])
        for p, q in zip(L[1:], L[2:]): d = np.minimum(d, seg(p, q))
        return d - shape['w'] / 2
    P = shape['poly']; r = shape.get('r', 0); n = len(P); d = np.full(a.shape, 9.0); ins = np.zeros(a.shape, bool)
    if r:                                                               # shrink by r, then grow with round corners
        c = (sum(p[0] for p in P) / n, sum(p[1] for p in P) / n); area = sum(P[i][0] * P[(i + 1) % n][1] - P[(i + 1) % n][0] * P[i][1] for i in range(n)); sg = 1 if area > 0 else -1; Q = []
        for i in range(n):
            p, q, s = P[i - 1], P[i], P[(i + 1) % n]; e1, e2 = (q[0] - p[0], q[1] - p[1]), (s[0] - q[0], s[1] - q[1]); l1, l2 = math.hypot(*e1), math.hypot(*e2); n1, n2 = (-e1[1] / l1 * sg, e1[0] / l1 * sg), (-e2[1] / l2 * sg, e2[0] / l2 * sg)
            k = 1 + n1[0] * n2[0] + n1[1] * n2[1]; Q.append((q[0] + r * (n1[0] + n2[0]) / max(k, 0.3), q[1] + r * (n1[1] + n2[1]) / max(k, 0.3)))
        P = Q
    for i in range(n):
        p, q = P[i], P[(i + 1) % n]; d = np.minimum(d, seg(p, q)); ins ^= ((p[1] > b) != (q[1] > b)) & (a < (q[0] - p[0]) * (b - p[1]) / ((q[1] - p[1]) or 1e-12) + p[0])
    d = np.where(ins, -d, d) - r
    return np.abs(d) - shape['outline'] / 2 if 'outline' in shape else d
def pattern(kind, a, b, pitch, angle=0.0):
    """Height 0..1 of a repeating grip texture."""
    import numpy as np
    c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle)); a, b = a * c + b * s, b * c - a * s; tri = lambda t: 1 - 2 * np.abs(t - np.floor(t) - 0.5)
    sm = lambda t: t * t * (3 - 2 * t)
    if kind == 'ribs': return sm(tri(a / pitch))
    if kind == 'diamond': return np.minimum(1, 1.5 * np.minimum(tri((a + b) / pitch / 1.414), tri((a - b) / pitch / 1.414)))
    if kind == 'pyramid': return np.minimum(1, 1.4 * np.minimum(tri(a / pitch), tri(b / pitch)))
    row = np.floor(b / (pitch * 0.866)); x = a / pitch + 0.5 * (row % 2); d = np.hypot(x - np.floor(x) - 0.5, (b / (pitch * 0.866) - row - 0.5) * 0.866); return sm(np.clip(1.5 - d * 3.6, 0, 1))
