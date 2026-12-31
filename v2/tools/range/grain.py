# The yard's asphalt as grain that repeats, from the ground of the same photograph as photo.py ("Driving School", CC0), at its full size (16384 x 8192):
#   tile   2048 x 2048  12.8 m of the asphalt round the tripod, seen from above (its mean is 0.5)
#   micro   512 x 512   1.6 m of the sharpest of it: only what is finer than a dot of the tile can hold
# The photograph was taken from 1.5 m up: near the tripod a dot of it is round on the ground, 6 m off it is four times as long as wide, and seen
# from above such dots are streaks that all point at the tripod. So here every place keeps of the photograph only what it holds in every
# direction alike (its cracks, joints, stains, worn places), and what is finer comes from the sharp asphalt round the tripod, out of the same kind of
# lane, in pieces of a hand's breadth or two laid beside each other. The pieces are only moved, never turned or mirrored: every stone of the lot is lit from the south.
# No crack is ever copied to within 6 m of itself. The lot was laid in lanes from west to east; their joints meet at the edges of the tile, so the lanes run through.
# python grain.py <work folder with ground16k.npy> <out folder>      (numpy, scipy, Pillow; ground16k.npy: exr.py <16k.exr> <npy> 0.5)
import sys, numpy as np
from scipy import ndimage as ndi
from scipy.interpolate import PchipInterpolator
from PIL import Image

WORK, OUT = sys.argv[1].rstrip('/') + '/', sys.argv[2].rstrip('/') + '/'
H_CAM, PSI, TILE, MICRO = 1.50, -22.3, 12.8, 1.6        # as in photo.py
N, NM = 2048, 512; PX = TILE / N                         # m a dot
OX, OZ = 0.5, -0.3                                       # the middle of the tile, metres from the tripod: its edges then lie where no crack crosses them
M = 72                                                   # dots beyond the east and the south edge, to fade into (0.45 m)
# The joints of the lanes: [metres south of the tripod, how much further south 12.8 m further east, and how far off that line they lie at BEND metres east]
BEND = (-6.4, -3.0, 0.0, 3.0, 7.0)
JOINT = ((-5.83, 0.42, (0.02, 0.0, -0.10, -0.08, -0.05)), (-0.25, 0.45, (0.0, 0.01, -0.07, -0.10, 0.0)), (2.72, 0.75, (0.0, -0.10, -0.05, 0.0, 0.04)), (5.94, 0.80, (-0.12, -0.13, -0.17, -0.12, 0.04)))
rng = np.random.default_rng(7)
G = np.load(WORK + 'ground16k.npy', mmap_mode='r'); PW = G.shape[1]; PH = PW // 2
gauss = lambda a, s: np.stack([ndi.gaussian_filter(a[..., c], s, mode='nearest') for c in range(3)], -1) if a.ndim == 3 else ndi.gaussian_filter(a, s, mode='nearest')
ease = lambda t: np.clip(t, 0, 1) ** 2 * (3 - 2 * np.clip(t, 0, 1))
def sample(X, Z):
    """the photograph at a place of the ground, metres from the tripod"""
    x = ((np.degrees(np.arctan2(X, -Z)) - PSI) / 360.0 % 1.0) * PW - 0.5; y = np.clip((0.5 + np.degrees(np.arctan2(H_CAM, np.hypot(X, Z))) / 180.0) * PH - 0.5 - (PH - G.shape[0]), 0, G.shape[0] - 1.001)
    x0 = np.floor(x).astype(np.int64); y0 = np.floor(y).astype(np.int64); fx = (x - x0)[..., None].astype(np.float32); fy = (y - y0)[..., None].astype(np.float32); x1 = (x0 + 1) % PW; x0 %= PW
    return ((G[y0, x0] * (1 - fx) + G[y0, x1] * fx) * (1 - fy) + (G[y0 + 1, x0] * (1 - fx) + G[y0 + 1, x1] * fx) * fy).astype(np.float32)
jz = np.array([j[0] for j in JOINT] + [JOINT[0][0] + TILE])
def lean(x, z):
    """how far a lane's line lies off its place in the tile, softly from joint to joint, the same again after one tile: with it every joint is straight and meets itself"""
    j = np.stack([s * (x - OX) / TILE + PchipInterpolator(BEND, o, extrapolate=False)(np.clip(x, BEND[0], BEND[-1])) for _, s, o in JOINT + JOINT[:1]])
    t = (z - jz[0]) % TILE + jz[0]; i = np.clip(np.searchsorted(jz, t, side='right') - 1, 0, 3); w = ease((t - jz[i]) / (jz[i + 1] - jz[i]))
    return (np.take_along_axis(j, i[None], 0) * (1 - w) + np.take_along_axis(j, i[None] + 1, 0) * w)[0]
def ground(x0, z0, n, px, ss, straight=True):
    """n x n dots of the ground from (x0, z0) on, ss x ss looks a dot"""
    acc = np.zeros((n, n, 3), np.float32)
    for r in range(0, n, 128):
        for sy in range(ss):
            for sx in range(ss):
                X, Z = np.meshgrid(x0 + (np.arange(n) + (sx + 0.5) / ss) * px, z0 + (np.arange(r, min(n, r + 128)) + (sy + 0.5) / ss) * px)
                acc[r:r + 128] += sample(X, Z + lean(X, Z) if straight else Z)
    return acc / (ss * ss)

# ---- what the photograph holds: its light against the light round about, as a logarithm
n = N + M; X0, Z0 = OX - TILE / 2, OZ - TILE / 2
X, Z = np.meshgrid(X0 + (np.arange(n) + 0.5) * PX, Z0 + (np.arange(n) + 0.5) * PX); ZR = Z + lean(X, Z); R = np.hypot(X, ZR)           # ZR: where that is on the real lot
a = ground(X0, Z0, n, PX, 4)
def moved(q, mask, dx, dz, soft=0.03):
    """asphalt from (dx, dz) further on, where the mask says"""
    s = ndi.gaussian_filter(mask.astype(np.float32), soft / PX); s = s[..., None] if q.ndim == 3 else s
    return q * (1 - s) + np.roll(q, (int(round(-dz / PX)), int(round(-dx / PX))), (0, 1)) * s
FIX = [((X < -3.8) & (Z > 3.9), 6.4, 0.0),                                                           # tyres and their shadows: the same lane 6.4 m further east, joint on joint
       ((X > 4.2) & (X < 6.3) & (np.abs(ZR - 1.78 - (X - 4.4) * 0.045) < 0.17), 0.0, 0.42),                # a dash of white paint
       ((X >= 6.3) & (X < 6.85) & (np.abs(ZR - 1.78 - (X - 4.4) * 0.045) < 0.09), 0.0, 0.2),              # and its end, over a crack
       (np.hypot(X - 0.82, ZR - 0.75) < 0.17, 0.42, 0.0), (np.hypot(X - 0.86, ZR - 3.33) < 0.12, 0.35, 0.0), (np.hypot(X - 3.6, ZR + 4.45) < 0.22, -0.5, 0.0)]   # a leaf, a white stone, a blue stain
for mask, dx, dz in FIX: a = moved(a, mask, dx, dz)
D = np.log(np.maximum(a, 1e-4)); D -= np.log(np.maximum(gauss(a, 0.6 / PX), 1e-4))

def sharp(q, reach):
    """how strong the finest grain is round about"""
    return np.sqrt(ndi.gaussian_filter(((q - gauss(q, 1.5)) ** 2).mean(-1), reach))
# ---- how fine the photograph is there, in dots of the tile: the length of its own dot, and the soft places where the tripod was painted out
long_ = (R * R + H_CAM ** 2) / H_CAM * (2 * np.pi / PW) / PX
smooth = ((Z > JOINT[1][0]) & (Z < JOINT[2][0])) | (Z > JOINT[3][0]) | (Z < JOINT[0][0])                 # the lanes of fine asphalt; the others are coarse
crisp = sharp(D, 16); crisp /= np.where(smooth, np.median(crisp[smooth & (R > 1.3) & (R < 3)]), np.median(crisp[~smooth & (R > 1.3) & (R < 3)]))
fine = np.maximum(1.25 * np.maximum(long_ - 0.3, 0), 2.5 * ease((0.9 - crisp) / 0.3) * (R < 2.6)).astype(np.float32)
for mask, dx, dz in FIX[:1]: fine = moved(fine, mask, dx, dz)
STEPS = (0.0, 0.7, 1.0, 1.4, 2.0, 2.8, 4.0, 5.6)
def softened(q, s):
    """q blurred by s dots, a number for every place"""
    out = q.copy(); last = q
    for lo, hi in zip(STEPS[:-1], STEPS[1:]):
        nxt = gauss(q, hi); w = np.clip((s - lo) / (hi - lo), 0, 1)[..., None]; out = np.where(w > 0, last * (1 - w) + nxt * w, out); last = nxt
    return out

# Cracks and joints stay as sharp as the photograph has them. A crack is a line: along 40 cm of it the tone keeps off that of the ground beside it; along a streak of stones it does not.
half = lambda q: (q[:n // 2 * 2, :n // 2 * 2][::2, ::2] + q[1::2, ::2] + q[::2, 1::2] + q[1::2, 1::2]) / 4
L = half(D - gauss(D, 12)); L = np.stack([L.mean(-1), (L[..., 0] - L[..., 2]) * 1.5], 0); crack = np.zeros(L.shape[1:], np.float32); f = np.fft.rfft2(L, s=[q + 64 for q in L.shape[1:]])
for ang in np.arange(24) * np.pi / 24:
    k = np.zeros((33, 33), np.float32); t = np.linspace(-16, 16, 97); np.add.at(k, (np.round(16 + t * np.sin(ang)).astype(int), np.round(16 + t * np.cos(ang)).astype(int)), 1); k = ndi.gaussian_filter(k, 0.6); k /= k.sum()
    q = np.fft.irfft2(f * np.fft.rfft2(k, s=[v + 64 for v in L.shape[1:]]))[:, 16:16 + L.shape[1], 16:16 + L.shape[2]]; crack = np.maximum(crack, np.sqrt((q ** 2).sum(0)))
crack = ndi.gaussian_filter(ease((ndi.maximum_filter(crack, 3) - 0.13) / 0.10), 1.2); crack = np.pad(np.kron(crack, np.ones((2, 2), np.float32)), ((0, n % 2), (0, n % 2)), mode='edge')
fine *= 1 - 0.65 * crack

# ---- the sharp grain, tile-wide and without an end: pieces of the sharp asphalt round the tripod
hp = D - gauss(D, 8); hue = np.abs(hp[..., 0] - hp[..., 2]); ring = (R < 3.3) & (crisp > 0.85)
odd = ndi.gaussian_filter((np.abs(D - gauss(D, 40)).mean(-1) > 0.9).astype(np.float32), 1) + ndi.binary_dilation(ndi.gaussian_filter(hue, 1.5) > 0.16, iterations=2)
good = {False: ring & (Z > -3.3) & (Z < JOINT[1][0] - 0.28), True: ring & (Z > JOINT[1][0] + 0.14) & (Z < JOINT[2][0] - 0.2) & (((X > 0.35) & (np.abs(X - 2.12) > 0.22)) | ((X < -0.4) & (X > -1.6) & (Z > 1.0)))}
def endless(hp, ok, n_, cells, name):
    """n_ x n_ dots of grain that repeats, laid together from pieces of hp: whole cells of uneven shape, each out of a place where ok holds"""
    cw = n_ / cells; W = int(cw * 2.2); acc = np.zeros((n_, n_, 3), np.float32); den = np.zeros((n_, n_), np.float32); ok = ok.astype(np.float32); ys, xs = np.nonzero(ok[W:-W, W:-W]); yy, xx = np.mgrid[-W:W + 1, -W:W + 1]; worst = 0
    sx_ = (np.arange(cells) + 0.5 + rng.uniform(-0.32, 0.32, (cells, cells))) * cw; sz_ = (np.arange(cells)[:, None] + 0.5 + rng.uniform(-0.32, 0.32, (cells, cells))) * cw
    for j in range(cells):
        for i in range(cells):
            cx, cy = sx_[j, i], sz_[j, i]; bx, by = int(cx), int(cy); best = np.full(yy.shape, 1e9)
            for dj in range(-3, 4):                                                                      # the cell: what is nearer to this seed than to any other
                for di in range(-3, 4):
                    if di or dj:
                        jj, ii = (j + dj) % cells, (i + di) % cells; ox = sx_[jj, ii] + ((i + di) // cells) * n_; oy = sz_[jj, ii] + ((j + dj) // cells) * n_
                        best = np.minimum(best, (xx + bx - ox) ** 2 + (yy + by - oy) ** 2)
            w = ndi.gaussian_filter(((xx + bx - cx) ** 2 + (yy + by - cy) ** 2 < best).astype(np.float32), 1.6); need = w > 0.02; pick = None
            for t in range(400):
                k = rng.integers(len(ys)); py, px_ = ys[k] + W, xs[k] + W; bad = 1 - ok[py - W:py + W + 1, px_ - W:px_ + W + 1][need].mean()
                if pick is None or bad < pick[0]: pick = (bad, py, px_)
                if bad < 0.004: break
            worst = max(worst, pick[0]); _, py, px_ = pick; q = hp[py - W:py + W + 1, px_ - W:px_ + W + 1]
            yi, xi = np.ix_(np.arange(by - W, by + W + 1) % n_, np.arange(bx - W, bx + W + 1) % n_); acc[yi, xi] += q * w[..., None]; den[yi, xi] += w * w
    print('grain', name, 'worst piece %.3f off its lane' % worst); return acc / np.sqrt(np.maximum(den, 1e-6))[..., None]      # where two pieces meet the squares of their shares add up to one: no weaker there
wrap = lambda q: np.take(np.take(q, np.arange(n) % N, 0), np.arange(n) % N, 1)
kind = ndi.gaussian_filter(smooth.astype(np.float32), 4)[..., None]
grain = wrap(endless(hp, good[True] & (odd < 0.5), N, 40, 'smooth')) * kind + wrap(endless(hp, good[False] & (odd < 0.5), N, 40, 'coarse')) * (1 - kind)
# a worn place has less grain than a new one: what the photograph shows of it one size up says how much
band = lambda q: np.sqrt(ndi.gaussian_filter(((gauss(q, 3.0) - gauss(q, 7.0)) ** 2).mean(-1), 0.25 / PX) + 1e-9)
much = np.clip((band(D) / band(grain)) ** 0.7, 0.7, 1.0)[..., None]
E = softened(D, fine) + (grain - softened(grain, fine)) * much

# ---- one tile after the other without an edge: slow tones fade over the margin, fine ones change along a line where both sides are alike
def cut(own, other):
    """own and other: m dots across, any length. The line along which to change from other (before it) to own, the same at both ends"""
    L, m = own.shape[:2]; c = ndi.gaussian_filter(np.abs(own - other).mean(-1), 1.0) + 0.02; c = np.concatenate([c, c, c]); c[:, :6] = c[:, -6:] = 9
    acc = c.copy(); frm = np.zeros(c.shape, np.int64)
    for r in range(1, len(c)):
        p = np.pad(acc[r - 1], 1, constant_values=1e9); q = np.stack([p[:-2], p[1:-1], p[2:]]); k = q.argmin(0); acc[r] += q[k, np.arange(m)]; frm[r] = np.arange(m) + k - 1
    x = int(acc[-1].argmin()); path = np.zeros(len(c), np.int64)
    for r in range(len(c) - 1, -1, -1): path[r] = x; x = frm[r, x]
    return path[L:2 * L]
def closed(q):
    """q reaches M dots beyond its right edge -> without that, and its left edge follows on its right one"""
    slow = gauss(q, 12); fast = q - slow; w = ease((np.arange(M) + 0.5) / M)[None, :, None]; out = q[:, :N].copy()
    p = cut(fast[:, :M], fast[:, N:N + M]); f = ease((np.arange(M)[None] - p[:, None]) / 6 + 0.5)[..., None]
    out[:, :M] = slow[:, :M] * w + slow[:, N:N + M] * (1 - w) + fast[:, :M] * f + fast[:, N:N + M] * (1 - f); return out
E = closed(E); E = closed(E.transpose(1, 0, 2)).transpose(1, 0, 2)
Image.fromarray((np.clip(crack, 0, 1) * 255).astype(np.uint8)).save(OUT + 'v_crack.png'); t = np.exp(E); t /= t.mean((0, 1)); t = np.roll(t, (int(round(OZ / PX)), int(round(OX / PX))), (0, 1))          # back to the tripod in its middle: the shader counts from there
def save(name, a, q):
    p = Image.fromarray(np.clip(a * 127.5 + 0.5, 0, 255).astype(np.uint8)); p.save(OUT + name + '.webp', 'WEBP', quality=q, method=6); p.save(OUT + name + '.png')
save('tile', t, int(sys.argv[3]) if len(sys.argv) > 3 else 58)

# ---- the finest grain: 1.6 m at 3 mm a dot, from the ring where the photograph is sharper than that. No stain and no tone in it, or its 1.6 m would show as a pattern further off
pm = MICRO / NM; half_ = 2.5; b = ground(-half_, -half_, int(2 * half_ / pm), pm, 4, False); b = np.log(np.maximum(b, 1e-4)); b -= gauss(b, 0.007 / pm); r = (np.arange(len(b)) + 0.5) * pm - half_; r2 = np.hypot(r[None], r[:, None])
e = sharp(b, 24); ok = (r2 < 2.3) & (r[:, None] < -0.62); e /= np.median(e[ok & (r2 > 1.3)]); ok &= (e > 0.85) & (e < 1.3) & (np.abs(b).max(-1) < 0.9)
m = np.exp(endless(b, ok, NM, 8, 'fine')); save('micro', m / m.mean((0, 1)), 72)
