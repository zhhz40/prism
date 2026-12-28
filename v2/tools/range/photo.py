# The yard from a photograph. One all-round photograph of a real place (CC0, polyhaven.com: "Driving School" by Sergej
# Majboroda) becomes the four pictures of assets/range-pack.js:
#   pano   4096 x 2048  the whole sky (top half) and, twice as sharp, the ring round the horizon (two rows of 180 degrees)
#                       The ring is cut out along the tops of trees and roofs (alpha; its light is kept times alpha), and
#                       the sky has the sky filled in behind them: the game draws the sky at no distance, the ring on a wall.
#   macro   512 x 512   the lot's ground seen from above, 128 m across: only its slow changes of tone
# Tyres lie about the real place. Those in the yard or within 4 m of it are painted out, in macro and in the ring.
#   tile   2048 x 2048  the 12.8 m of asphalt round the tripod, seen from above, as detail that repeats (its mean is 0.5)
#   micro   512 x 512   1.6 m of the sharpest asphalt, for the ground at one's feet
# python photo.py <work folder with pano8k.npy> <out folder>      (numpy, scipy, Pillow; pano8k.npy: tools/range/exr.py)
# Numbers are scene-linear, times EXPO. Pictures of light hold t = sqrt(L / (L + 1)): the shader reads L = t*t / (1 - t*t).
import sys, json, numpy as np
from scipy import ndimage as ndi
from PIL import Image

WORK, OUT = sys.argv[1].rstrip('/') + '/', sys.argv[2].rstrip('/') + '/'
H_CAM = 1.50          # m, lens over the ground: tyres of 0.60 m at 6.7 and 8.8 m give 1.48
PSI = -22.3           # bearing (clockwise from north = -z) = 360 * column / width + PSI: the kerb runs along the north net
CX, CZ = 0.0, -6.0    # where the tripod stood, in the yard's metres: the kerb begins 4.3 m outside the north net
KERB = 20.3           # m from the tripod north to the kerb, where the asphalt ends
EXPO = 1.0
ES, E0, E1 = -2.0, -4.5, 18.5            # degrees: the sky picture starts at ES; the horizon ring holds E0..E1
GUT, SW, SH = 8, 4096, 2048
MACRO_HALF, TILE, MICRO = 64.0, 12.8, 1.6
VERGE = 30.0          # m from the eye: beyond the kerb the photograph's own ground is shown from there on, nearer the verge's tone and a grain
YW, YD, CLEAN = 32.0, 22.0, 4.0          # half the yard, and how far beyond it nothing lies about
rng = np.random.default_rng(7)

P = np.load(WORK + 'pano8k.npy', mmap_mode='r'); PH, PW, _ = P.shape
def sample(u, v):
    x = (u % 1.0) * PW - 0.5; y = np.clip(v * PH - 0.5, 0, PH - 1.001)
    x0 = np.floor(x).astype(np.int64); y0 = np.floor(y).astype(np.int64); fx = (x - x0)[..., None].astype(np.float32); fy = (y - y0)[..., None].astype(np.float32)
    x1 = (x0 + 1) % PW; x0 %= PW
    return ((P[y0, x0] * (1 - fx) + P[y0, x1] * fx) * (1 - fy) + (P[y0 + 1, x0] * (1 - fx) + P[y0 + 1, x1] * fx) * fy).astype(np.float32) * EXPO
def ground(half, n, cx=0.0, cz=0.0, ss=2):
    """the ground from above: n x n dots, `half` metres either side of (cx, cz), in metres from the tripod"""
    acc = np.zeros((n, n, 3), np.float32)
    for sy in range(ss):
        for sx in range(ss):
            X, Z = np.meshgrid(cx + (np.arange(n) + (sx + 0.5) / ss) / n * 2 * half - half, cz + (np.arange(n) + (sy + 0.5) / ss) / n * 2 * half - half)
            u = ((np.degrees(np.arctan2(X, -Z)) - PSI) / 360.0) % 1.0; v = 0.5 + np.degrees(np.arctan2(H_CAM, np.hypot(X, Z))) / 180.0
            for r in range(0, n, 256): acc[r:r + 256] += sample(u[r:r + 256], v[r:r + 256])
    return acc / (ss * ss)
enc = lambda L: np.sqrt(np.maximum(L, 0) / (np.maximum(L, 0) + 1.0))
def save(name, a, q, dither=True):
    a = a * 255.0 + (rng.random(a.shape, np.float32) - 0.5 if dither else 0)
    Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8)).save(OUT + name + '.webp', 'WEBP', quality=q, method=6)
    Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8)).save(OUT + name + '.png')
lum = lambda a: a @ np.array([0.2126, 0.7152, 0.0722], np.float32)
blur = lambda a, s: np.stack([ndi.gaussian_filter(a[..., c], s, mode='nearest') for c in range(a.shape[-1])], -1) if a.ndim == 3 else ndi.gaussian_filter(a, s, mode='nearest')

# ---- the ground from above (metres from the tripod), and the tyres to paint out
n = 1280; GH = 80.0; g = ground(GH, n); px = 2 * GH / n
X, Z = np.meshgrid((np.arange(n) + 0.5) * px - GH, (np.arange(n) + 0.5) * px - GH); WX, WZ = X + CX, Z + CZ           # WX, WZ: the yard's metres
l = lum(g); ref = np.exp(ndi.median_filter(np.log(l + 1e-4), size=int(9 / px)))                                    # the asphalt round about
lot = (Z > 0.1 - KERB) & (np.hypot(X, Z) < 78)                                                                     # not the kerb and the grass north of it
odd = ndi.binary_opening(lot & ((l < 0.62 * ref) | (l > 1.9 * ref)))
lab, k = ndi.label(ndi.binary_dilation(odd, iterations=int(0.5 / px)))                                             # tyres of one row are one thing
zone = (np.abs(WX) < YW + CLEAN) & (np.abs(WZ) < YD + CLEAN)
hit = np.unique(lab[zone & (lab > 0)]); bad = np.isin(lab, hit) & (np.hypot(X, Z) < 58)
bad = ndi.binary_dilation(bad, iterations=int(0.9 / px)) & lot
keep = (~(bad | ndi.binary_dilation(odd, iterations=int(1.0 / px)))).astype(np.float32); fill = g.copy(); done = ~bad
for s_ in (1.0, 2.5, 6.0, 14.0):
    w = ndi.gaussian_filter(keep, s_ / px); f = blur(g * keep[..., None], s_ / px) / np.maximum(w, 1e-3)[..., None]
    todo = ~done & (w > 0.2); fill[todo] = f[todo]; done |= todo
soft = ndi.gaussian_filter(bad.astype(np.float32), 0.35 / px); g2 = g * (1 - soft[..., None]) + fill * soft[..., None]
save('ground_before', enc(g), 90, False); save('ground_clean', enc(g2), 90, False)
def at_ground(a, x, z):
    """a (the map above) at metres from the tripod"""
    return ndi.map_coordinates(a, [(z + GH) / px - 0.5, (x + GH) / px - 0.5], order=1, mode='nearest')

# ---- what stands against the sky is cut out, and the sky filled in behind it: so the sky can stay still when one walks
TOP = 19.5; r0 = int((0.5 - TOP / 180.0) * PH); r1 = int((0.5 - (E0 - 0.6) / 180.0) * PH) + 1; bh = r1 - r0; dpp = PH / 180.0     # dpp: dots a degree
B = np.asarray(P[r0:r1], np.float32) * EXPO; ev = (0.5 - (np.arange(r0, r1) + 0.5) / PH) * 180.0
bl = lum(B); mxc = B.max(-1); sat = (mxc - B.min(-1)) / (mxc + 1e-4)
ref = ndi.uniform_filter1d(np.percentile(bl[ev > 12.0], 60, axis=0), int(20 * dpp), mode='wrap')[None]             # how bright the sky is, column by column
uu = (np.arange(PW) + 0.5) / PW; glare = (np.abs((uu - 0.6003 + 0.5) % 1.0 - 0.5) < 0.09)[None]                       # round the sun the sky is white and warm
sky0 = (ev[:, None] > -0.2) & (((B[..., 2] > 1.12 * B[..., 0]) & (bl > 0.3 * ref)) | ((bl > 0.6 * ref) & (sat < 0.2) & (B[..., 2] > 0.86 * B[..., 0])) | (glare & (bl > 0.3 * ref) & (sat < 0.3)))  # blue; or white, bright and not yellow as leaves are; near the sun all that is not dark
# one cloud in full sun sits on the willows in the north-east: far brighter and paler than a leaf, but warm, so the rule above misses it
bear = (uu * 360.0 + PSI + 180.0) % 360.0 - 180.0
sky0 |= (bl > 1.5 * ref) & (sat < 0.34) & (np.abs(bear - 59.0) < 5.0)[None] & (np.abs(ev - 6.6) < 1.9)[:, None]
# the solid line of each column: below it things stand close (houses, crowns); above it are only tops and twigs
full = ndi.uniform_filter((~sky0).astype(np.float32), (int(0.8 * dpp), int(1.2 * dpp)), mode='wrap') > 0.8      # wide: a lamp post is no wall
fl, _ = ndi.label(full); full &= np.isin(fl, np.unique(fl[ev < 5.0]))           # a dark patch high in the sky is cloud; lower down it may be a roof over a pale wall
top = ndi.median_filter(np.where(full.any(0), full.argmax(0), bh - 1), int(0.3 * dpp), mode='wrap')
solid = np.arange(bh)[:, None] > top[None] + int(0.3 * dpp)
# what does not hang together with the solid part floats in the sky: a pale bit is cloud, a dark or green one a loose twig (left out)
lab, _ = ndi.label(~sky0 | solid, structure=np.ones((3, 3))); stand = np.isin(lab, np.unique(lab[-1]))
loose = ~sky0 & ~stand; cloud = loose & (bl > 0.45 * ref) & (sat < 0.22); gone = loose & ~cloud
# sky that reaches down beside a tree from the open sky is sky too (not lower than the roofs: a white wall is no cloud)
lab, _ = ndi.label(ndi.binary_erosion(sky0, iterations=2)); wide = ndi.binary_dilation(np.isin(lab, np.unique(lab[0][lab[0] > 0])), iterations=2) & sky0
valid = (sky0 & ~solid) | cloud | (sky0 & solid & wide & (ev[:, None] > 4.0)); solid &= ~valid
# The sky behind must be clean: no twig may be left in it, or it shows beside the tree when one walks. Inside a crown, and
# beside one wherever a dot is darker than the sky round it, the sky is filled in; such dots stay with the tree (keyed below).
fg = (stand | solid) & ~valid; crown = ndi.binary_closing(fg, structure=np.ones((int(0.7 * dpp),) * 2)); env = ndi.maximum_filter(bl, size=9)
valid &= ~crown & ~(ndi.binary_dilation(fg, iterations=int(1.0 * dpp)) & (bl < 0.92 * env)) & ~ndi.binary_dilation(fg | gone, iterations=3)
S = B.copy(); done = valid.copy(); kv = valid.astype(np.float32)                                                   # S: the sky, also where something stands before it
for sx, sy in ((0.4, 0.2), (1.2, 0.5), (4.0, 1.2), (12.0, 2.5), (40.0, 5.0)):
    sg = (sy * dpp, sx * dpp); w = ndi.gaussian_filter(kv, sg, mode=('nearest', 'wrap'))
    fl = np.stack([ndi.gaussian_filter(B[..., c] * kv, sg, mode=('nearest', 'wrap')) for c in range(3)], -1) / np.maximum(w, 1e-4)[..., None]
    todo = ~done & (w > 0.12); S[todo] = fl[todo]; done |= todo
S[~done] = fl[~done]; h0 = int(np.argmin(np.abs(ev - 0.4)))
# What is left of twigs is thin and dark: closed up, in the filled-in part (wider there: it is made up anyway) and in the open sky beside a tree
ease = lambda t: np.clip(t, 0, 1) ** 2 * (3 - 2 * np.clip(t, 0, 1))
def closed(a, n):
    q = np.pad(a, ((0, 0), (n, n), (0, 0)), mode='wrap'); return np.stack([ndi.grey_closing(q[..., c], size=(n, n)) for c in range(3)], -1)[:, n:-n]
hole = ~valid; c7 = closed(S, 7); thin = ease((1 - lum(S) / np.maximum(lum(c7), 1e-4) - 0.03) / 0.05) * (ndi.binary_dilation(fg | gone, iterations=int(2.5 * dpp)) & valid)
S = S * (1 - thin[..., None]) + c7 * thin[..., None]; S[hole] = blur(closed(S, 15), 1.5)[hole]
S[h0:] = blur(S[h0 - 3:h0], (0, 2 * dpp)).mean(0)[None]   # below the horizon: its haze
# the filled-in sky is smooth, and real sky has cloud in it: it borrows the small shapes of the open sky some way further round
sg = (2.5 * dpp, 2.5 * dpp); lw = np.maximum(ndi.gaussian_filter(kv, sg, mode=('nearest', 'wrap')), 1e-4)
low = np.stack([ndi.gaussian_filter(B[..., c] * kv, sg, mode=('nearest', 'wrap')) for c in range(3)], -1) / lw[..., None]
shape = np.where(valid[..., None], np.clip(B / np.maximum(low, 1e-4), 0.9, 1.6), 1.0).astype(np.float32)        # a cloud's bright shape; a dark one reads as a stain
src = ndi.binary_erosion(valid, iterations=4).astype(np.float32); acc = np.zeros_like(B); cov = np.zeros(B.shape[:2], np.float32)   # whole pieces of sky only, with soft edges
for deg in (28, -28, 55, -55, 83, -83, 14, -14):
    k = int(deg * dpp); w = np.clip(ndi.gaussian_filter(np.roll(src, k, axis=1), 0.35 * dpp, mode=('nearest', 'wrap')) * 2 - 1, 0, 1) * (1 - cov)
    acc += w[..., None] * np.roll(shape, k, axis=1); cov += w
deep = np.clip(ndi.distance_transform_edt(hole) / (0.5 * dpp), 0, 1).astype(np.float32)                           # no shape ends on the outline of a tree
acc += (1 - cov)[..., None]; S[hole] *= (1 + (acc - 1) * (np.clip((ev - 2.0) / 3.0, 0, 1)[:, None] * deep)[..., None])[hole]   # not down in the haze: it is smooth
# How much of a dot is the thing before the sky? A dot of another colour than the sky: by how far it is from the sky behind.
# A dot of the sky's own colours: only by how much darker it is (a thin twig); a brighter one is a cloud's edge, and sky.
ls = lum(S) + 1e-4
al = np.where(sky0 | ((bl > 0.45 * ref) & (sat < 0.22)), ease(((ls - bl) / ls - 0.10) / 0.25), ease((np.abs(B - S).max(-1) / (S.max(-1) + 1e-4) - 0.07) / 0.21))
al[valid | gone] = 0; al[solid] = 1; al[ev < 0.0] = 1; al = ndi.gaussian_filter(al, 0.6) * np.clip((E1 - 0.1 - ev) / 0.4, 0, 1)[:, None]
# the ring: light times alpha, alpha. Where the guessed sky is darker than the real one the rest would be light with no thing to
# it, a pale ghost that walks with the trees: a thing is taken to be no brighter than 1.25 times what the photograph shows there
RB = np.concatenate([np.minimum(np.maximum(B - (1 - al)[..., None] * S, 0), 1.25 * al[..., None] * B), al[..., None]], -1)
def tap(arr, u, v):
    x = (u % 1.0) * PW - 0.5; y = np.clip(v * PH - 0.5 - r0, 0, bh - 1.001)
    x0 = np.floor(x).astype(np.int64); y0 = np.floor(y).astype(np.int64); fx = (x - x0)[..., None].astype(np.float32); fy = (y - y0)[..., None].astype(np.float32)
    x1 = (x0 + 1) % PW; x0 %= PW
    return (arr[y0, x0] * (1 - fx) + arr[y0, x1] * fx) * (1 - fy) + (arr[y0 + 1, x0] * (1 - fx) + arr[y0 + 1, x1] * fx) * fy
def sky_src(u, v):
    w = np.clip((v * PH - 0.5 - r0) / (0.5 * dpp), 0, 1)[..., None].astype(np.float32); return sample(u, v) * (1 - w) + tap(S, u, v) * w
view = lambda a: np.clip(a / (a + 0.6), 0, 1) ** (1 / 2.2)
Image.fromarray((view((RB[..., :3] + (1 - RB[..., 3:]) * np.array([1.2, 0.0, 1.2], np.float32))[:int(21 * dpp), ::2]) * 255).astype(np.uint8)).save(OUT + 'v_cut.jpg', quality=88)
Image.fromarray((view(S[:int(21 * dpp), ::2]) * 255).astype(np.uint8)).save(OUT + 'v_sky.jpg', quality=88)

# ---- pano: the sky and the horizon ring
def block(el, u, src, ch=3):
    """rows of elevation `el` (degrees), columns of `u` -> src there; averaged over what one dot covers in the source"""
    U, E = np.meshgrid(u, el); out = np.zeros(U.shape + (ch,), np.float32)
    du = (u[1] - u[0]) * PW; de = abs(el[1] - el[0]) / 180.0 * PH; kx = max(1, int(round(du))); ky = max(1, int(round(de)))
    for j in range(ky):
        for i in range(kx):
            uu = U + ((i + 0.5) / kx - 0.5) * (u[1] - u[0]); vv = 0.5 - (E + ((j + 0.5) / ky - 0.5) * (el[1] - el[0])) / 180.0
            for r in range(0, U.shape[0], 128): out[r:r + 128] += src(uu[r:r + 128], vv[r:r + 128])
    out /= kx * ky
    low = E < -0.35                                                               # ground: where a tyre was painted out, the asphalt put in its place
    if ch == 4 and low.any():
        r = H_CAM / np.tan(np.radians(-E[low])); b = np.radians(360.0 * U[low] + PSI); x = r * np.sin(b); z = -r * np.cos(b)
        m = at_ground(soft, x, z)[..., None]; f = np.stack([at_ground(fill[..., c], x, z) for c in range(3)], -1)
        f *= 1 + (rng.random(f.shape[:1] + (1,), np.float32) - 0.5) * 0.07       # a little grain
        o = out[low]; o[:, :3] = o[:, :3] * (1 - m) + f * m; out[low] = o
    return out
pano = np.ones((SH, SW, 4), np.float32)
rows = np.arange(1024) + 0.5
pano[:1024, :, :3] = enc(block(90.0 - rows * (90.0 - ES) / 1016.0, (np.arange(SW) + 0.5) / SW, sky_src))
for b in range(2):
    q = np.arange(512) + 0.5; x = np.arange(SW) + 0.5
    o = block(E1 - (q - GUT) / 496.0 * (E1 - E0), (b + (x - GUT) / (SW - 2 * GUT)) * 0.5, lambda u, v: tap(RB, u, v), 4)
    pano[1024 + b * 512:1536 + b * 512] = np.concatenate([enc(o[..., :3]), o[..., 3:]], -1)
p8 = pano * 255.0; p8[..., :3] += rng.random(p8.shape[:2] + (3,), np.float32) - 0.5; p8 = np.clip(p8 + 0.5, 0, 255).astype(np.uint8); p8[p8[..., 3] == 0] = 0
Image.fromarray(p8, 'RGBA').save(OUT + 'pano.webp', 'WEBP', quality=84, method=6, exact=True); Image.fromarray(p8, 'RGBA').save(OUT + 'pano.png')

# ---- macro: the yard's ground, slow changes only
mn = 512; mx_, mz_ = np.meshgrid((np.arange(mn) + 0.5) / mn * 2 * MACRO_HALF - MACRO_HALF - CX, (np.arange(mn) + 0.5) / mn * 2 * MACRO_HALF - MACRO_HALF - CZ)
lf = lot.astype(np.float32); gb = blur(g2 * lf[..., None], 0.6 / px) / np.maximum(blur(lf, 0.6 / px), 0.02)[..., None]     # asphalt only: the kerb does not run into it
vf = 1.0 - lf; gv = blur(g2 * vf[..., None], 1.0 / px) / np.maximum(blur(vf, 1.0 / px), 0.02)[..., None]                # beyond the kerb: the verge's tone, no more (the photograph is thin there)
gb = np.where(lot[..., None], gb, gv)
macro = np.stack([at_ground(gb[..., c], mx_, mz_) for c in range(3)], -1)
save('macro', enc(macro), 88)

# ---- the asphalt round the tripod as detail that repeats
def seamless(a, n, m):
    """a holds n + 2m dots a side: the middle n, and m more all round to fade into"""
    t = a[m:m + n, m:m + n].copy(); r = (np.arange(m) + 0.5) / m; r = (r * r * (3 - 2 * r)).astype(np.float32)
    t[:, :m] = t[:, :m] * r[None, :, None] + a[m:m + n, m + n:m + n + m] * (1 - r)[None, :, None]            # the left edge fades from what lies beyond the right one
    top = a[m + n:m + n + m, m:m + n].copy(); top[:, :m] = top[:, :m] * r[None, :, None] + a[m + n:m + n + m, m + n:m + n + m] * (1 - r)[None, :, None]
    t[:m] = t[:m] * r[:, None, None] + top * (1 - r)[:, None, None]
    return t
def detail(half, n, margin, sigma, cx, cz, fix=None):
    m = int(round(margin / (2 * half) * n)); a = ground(half + margin, n + 2 * m, cx, cz); px = 2 * half / n
    rel = a / np.maximum(blur(a, sigma / px), 1e-4)
    if fix: rel = fix(rel, px, half + margin, cx, cz)
    return seamless(rel, n, m)
def fix_tile(rel, px, half, cx, cz):
    """tyres, their shadows, the paint dash, a leaf and the blurred spot under the tripod: asphalt from beside them instead"""
    n = rel.shape[0]; X, Z = np.meshgrid(cx + (np.arange(n) + 0.5) * px - half, cz + (np.arange(n) + 0.5) * px - half)
    def patch(mask, dx, dz):
        s = ndi.gaussian_filter(mask.astype(np.float32), 0.06 / px)[..., None]; sh = np.roll(rel, (int(round(-dz / px)), int(round(-dx / px))), (0, 1)); return rel * (1 - s) + sh * s
    r = rel
    r = rel = patch(np.hypot(X, Z) < 1.35, 3.0, -2.4)                                   # under the tripod
    r = rel = patch((X < -3.9) & (Z > 3.9) & (Z < 7.6), 3.6, -4.4)                      # the tyres in the south-west and their shadows
    r = rel = patch((X > 0.6) & (X < 7.6) & (Z > 1.3) & (Z < 2.3), 0.0, -1.6)           # the paint dash
    r = rel = patch((X > 0.45) & (X < 1.15) & (Z > 0.4) & (Z < 1.05), 0.0, -1.4)        # a leaf
    return r
tile = detail(TILE / 2, 2048, 1.0, 0.6, 0.0, 0.0, fix_tile)
save('tile', tile * 0.5, 80, False)
micro = detail(MICRO / 2, 512, 0.2, 0.10, -1.6, -1.6)
save('micro', micro * 0.5, 84, False)

# ---- the light of the place
a = np.asarray(P, np.float32); el = (0.5 - (np.arange(PH) + 0.5) / PH) * np.pi; az = (np.arange(PW) + 0.5) / PW * 2 * np.pi
dw = (np.pi / PH) * (2 * np.pi / PW) * np.cos(el); L = lum(a[:PH // 2]); ys, xs = np.nonzero(L > 2000); wgt = L[ys, xs]
v = np.stack([np.cos(el[ys]) * np.cos(az[xs]), np.sin(el[ys]), np.cos(el[ys]) * np.sin(az[xs])], 1); c = (v * wgt[:, None]).sum(0); c /= np.linalg.norm(c)
sel = np.degrees(np.arcsin(c[1])); sb = np.radians(np.degrees(np.arctan2(c[2], c[0])) % 360 + PSI)          # elevation, bearing of the sun
cosang = np.cos(el)[:, None] * (np.cos(az)[None] * c[0] + np.sin(az)[None] * c[2]) + np.sin(el)[:, None] * c[1]; near = cosang > np.cos(np.radians(2.0))
Esun = (a * (near * dw[:, None])[..., None]).sum((0, 1)) * EXPO; up = (np.sin(el)[:, None] > 0) & ~near
Esky = (a * (up * dw[:, None] * np.sin(el)[:, None])[..., None]).sum((0, 1)) * EXPO; Eh = Esun * np.sin(np.radians(sel)) + Esky
gm = np.median(g2[(np.abs(WX) < 30) & (np.abs(WZ) < 20)], 0)
meta = dict(v=2, src='polyhaven.com/a/driving_school (CC0)', h=H_CAM, c=[CX, CZ], kerb=KERB, psi=PSI, es=ES, e0=E0, e1=E1, gut=GUT, half=MACRO_HALF, tile=TILE, micro=MICRO, verge=VERGE,
            far=[42, 60, 85, 85, 46, 56, 85, 60],                 # metres from the tripod to where things begin to stand up, every 45 degrees from north

            sun=[round(float(q), 4) for q in (np.cos(np.radians(sel)) * np.sin(sb), np.sin(np.radians(sel)), -np.cos(np.radians(sel)) * np.cos(sb))],
            sunE=[round(float(q) / np.pi, 4) for q in Esun], skyE=[round(float(q) / np.pi, 4) for q in Esky], shade=[round(float(q), 4) for q in Esky / Eh], ground=[round(float(q), 4) for q in gm])
json.dump(meta, open(OUT + 'meta.json', 'w')); print(meta)
