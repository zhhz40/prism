"""The same hand posing as src/render/handpose.js, for fitting and previews (numpy only, no Blender needed).
pose = { curl: [[knuckle, middle, tip] x 4] degrees, spread: [x 4], thumb: { base: [flex, out, twist], bend: [middle, tip] }, arm: [x, y, z] }
Curls are absolute (0 = straight); the thumb's numbers are added to its rest pose. Bones blend as dual quaternions."""
import numpy as np, os, math
DEG = math.pi / 180
def quat(ax, deg): a = deg * DEG / 2; ax = np.asarray(ax) / np.linalg.norm(ax); return np.array([*(ax * math.sin(a)), math.cos(a)])
def qmul(a, b): x, y, z, w = a; X, Y, Z, W = b; return np.array([w * X + x * W + y * Z - z * Y, w * Y - x * Z + y * W + z * X, w * Z + x * Y - y * X + z * W, w * W - x * X - y * Y - z * Z])
def qrot(q, v): v = np.asarray(v, float); u, w = q[:3], q[3]; t = 2 * np.cross(u, v); return v + w * t + np.cross(u, t)
class Hand:
    def __init__(s, path):
        d = np.load(path); s.d = d; s.P = d['pos'].astype(float); s.N = d['nrm'].astype(float); s.T = d['tan'].astype(float); s.B = d['bones'].astype(int); s.W = d['weights'].astype(float); s.J = d['joints'].astype(float); s.tb = d['tback'].astype(float)
        s.tb /= np.linalg.norm(s.tb); s.axes = []; s.rest = []
        for f in range(5):
            J = s.J[f]; D = [(J[k + 1] - J[k]) / np.linalg.norm(J[k + 1] - J[k]) for k in range(3)]
            m = J[3] - J[1 if f == 0 else 0]; X = np.cross(m, s.tb if f == 0 else [0, 0, 1.0]); X /= np.linalg.norm(X); s.axes.append(X)
            ang = lambda a, b: -math.degrees(math.atan2(np.cross(a, b) @ X, a @ b - (a @ X) * (b @ X))); pal = np.cross([0, 0, 1.0], X); s.rest.append([ang(pal, D[0]), ang(D[0], D[1]), ang(D[1], D[2])])
    def bones(s, p):
        """17 rigid moves (quaternion, translation) from rest to pose."""
        out = [(np.array([0, 0, 0, 1.0]), np.zeros(3))]
        def then(par, q, j): Q, t = par; j = np.asarray(j); return qmul(Q, q), t + qrot(Q, j - qrot(q, j))
        b = p['thumb']; X = s.axes[0]; d = s.J[0][1] - s.J[0][0]; q = qmul(quat(d, b['base'][2]), qmul(quat(s.tb, b['base'][1]), quat(X, -b['base'][0]))); t0 = then(out[0], q, s.J[0][0]); t1 = then(t0, quat(X, -b['bend'][0]), s.J[0][1]); out += [t0, t1, then(t1, quat(X, -b['bend'][1]), s.J[0][2])]
        for f in range(1, 5):
            c, r, X = p['curl'][f - 1], s.rest[f], s.axes[f]; q = qmul(quat([0, 0, 1], -p['spread'][f - 1]), quat(X, r[0] - c[0])); a = then(out[0], q, s.J[f][0]); e = then(a, quat(X, r[1] - c[1]), s.J[f][1]); out += [a, e, then(e, quat(X, r[2] - c[2]), s.J[f][2])]
        a = p.get('arm', [0, 0, 0]); q = qmul(quat([0, 0, 1], a[2]), qmul(quat([1, 0, 0], a[0]), quat([0, 1, 0], a[1]))); out.append(then(out[0], q, [0, 0, 0])); return out
    def pose(s, p):
        b = s.bones(p); Q = np.array([x[0] for x in b]); t = np.array([x[1] for x in b]); D = np.array([0.5 * qmul([*t[i], 0], Q[i]) for i in range(17)])
        qr = np.zeros((len(s.P), 4)); qd = np.zeros((len(s.P), 4)); lead = Q[s.B[:, 0]]
        for k in range(4): q = Q[s.B[:, k]]; sg = np.where((q * lead).sum(1) < 0, -1, 1) * s.W[:, k]; qr += q * sg[:, None]; qd += D[s.B[:, k]] * sg[:, None]
        L = np.linalg.norm(qr, axis=1, keepdims=True); qr /= L; qd /= L
        rot = lambda v: v + 2 * np.cross(qr[:, :3], np.cross(qr[:, :3], v) + qr[:, 3:] * v)
        tr = 2 * (qr[:, 3:] * qd[:, :3] - qd[:, 3:] * qr[:, :3] + np.cross(qr[:, :3], qd[:, :3])); T = np.concatenate([rot(s.T[:, :3]), s.T[:, 3:]], 1); return rot(s.P) + tr, rot(s.N), T
    def joints(s, p):
        """Posed joint chains, 5 x 4 x 3."""
        b = s.bones(p); return np.array([[qrot(b[1 + f * 3 + min(k, 2)][0], s.J[f][k]) + b[1 + f * 3 + min(k, 2)][1] for k in range(4)] for f in range(5)])
def basis(y, z): y = np.asarray(y, float) / np.linalg.norm(y); x = np.cross(y, z); x /= np.linalg.norm(x); return np.stack([x, y, np.cross(x, y)], 1)
def anchor(at, on, y, z): R = basis(y, z); return R, np.asarray(at, float) - R @ np.asarray(on, float)

POSES = {     # start values; a weapon may carry its own
    'grip': dict(curl=[[22, 34, 18], [58, 74, 38], [62, 78, 40], [64, 80, 42]], spread=[-4, 0, 2, 5], thumb=dict(base=[28, -8, 0], bend=[22, 26]), arm=[8, 0, 14]),
    'hold': dict(curl=[[44, 46, 24], [48, 50, 26], [50, 52, 28], [52, 54, 30]], spread=[-5, -1, 2, 6], thumb=dict(base=[4, 14, 0], bend=[6, 8]), arm=[-6, 0, 18]),
    'pull': dict(curl=[[52, 62, 34], [54, 64, 34], [58, 66, 36], [62, 68, 38]], spread=[-3, 0, 1, 3], thumb=dict(base=[14, 4, 0], bend=[14, 12]), arm=[-10, 0, 8]),
    'open': dict(curl=[[10, 14, 8], [12, 16, 8], [14, 18, 10], [18, 20, 10]], spread=[-7, -2, 4, 10], thumb=dict(base=[-6, 14, 0], bend=[4, 6]), arm=[-6, 0, 10]),
}
