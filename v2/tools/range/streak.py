# streak.py : is the yard's asphalt grain, or smeared into lines?      (numpy, scipy, Pillow)
#   python streak.py assets/range-pack.js                    the pictures of the pack themselves, window by window
#   python streak.py photo.png x0 y0 x1 y1 [x0 y0 x1 y1 ..]   boxes of ground in a photo of the game; without boxes: the near ground of `trainlook`, all of it left of the weapon and right of it
# streak: how much the slopes of a box go one way: 0 = grain (all ways alike), 1 = lines. |the two main slopes' squares' difference| / their sum.
import sys, io, json, base64, numpy as np
from scipy import ndimage as ndi
from PIL import Image

LUM = np.array([0.2126, 0.7152, 0.0722])
def slopes(l):
    gy, gx = np.gradient(l); return gx * gx, gx * gy, gy * gy
def one_way(a, b, c): return np.sqrt((a - c) ** 2 + 4 * b * b) / (a + c + 1e-9)
def tile_of(im, k=16):
    """k x k windows of a picture that repeats: how streaky each is, and how strong its grain"""
    l = np.asarray(im.convert('RGB')).astype(float) @ LUM; w = l.shape[0] // k; p = [q[1:-1, 1:-1].reshape(k, w, k, w).mean((1, 3)) for q in slopes(np.pad(l, 1, mode='wrap'))]
    return one_way(*p), np.sqrt((p[0] + p[2]) / 2)
def twice(im, metres, near=6.0):
    """the same crack again within `near` metres? -> how alike the most alike two pieces of crack are that do not touch, how far apart, and where the piece lies"""
    n = 512; px = metres / n; c = np.asarray(im.convert('RGB').resize((n, n), Image.BOX)).astype(np.float32); c = np.log(c + 8); s = np.stack([c.mean(-1), (c[..., 0] - c[..., 2])], 0)
    s = np.stack([ndi.gaussian_filter(q, 0.6, mode='wrap') - ndi.gaussian_filter(q, 4, mode='wrap') for q in s]); t = np.linspace(-8, 8, 33); line = np.zeros((n, n), np.float32); F = np.fft.rfft2(s)
    for ang in np.arange(16) * np.pi / 16:
        k = np.zeros((n, n), np.float32); np.add.at(k, (np.round(t * np.sin(ang)).astype(int) % n, np.round(t * np.cos(ang)).astype(int) % n), 1 / 33); line = np.maximum(line, np.abs(np.fft.irfft2(F * np.fft.rfft2(k), s=(n, n))).max(0))
    w = 10; best = (0.0, 0.0, None); sq = np.fft.rfft2((s ** 2).sum(0)); box = np.zeros((n, n), np.float32); box[:2 * w, :2 * w] = 1; energy = np.fft.irfft2(sq * np.conj(np.fft.rfft2(box)), s=(n, n)); d = np.minimum(np.arange(n), n - np.arange(n))
    for y in range(0, n, w):
        for x in range(0, n, w):
            piece = np.take(np.take(s, np.arange(y, y + 2 * w) % n, 1), np.arange(x, x + 2 * w) % n, 2); on = np.take(np.take(line, np.arange(y, y + 2 * w) % n, 0), np.arange(x, x + 2 * w) % n, 1)
            if (on > 0.085).mean() < 0.06: continue
            q = np.zeros_like(s); q[:, :2 * w, :2 * w] = piece; r = np.fft.irfft2((F * np.conj(np.fft.rfft2(q))).sum(0), s=(n, n)) / np.sqrt((piece ** 2).sum() * np.maximum(energy, 1e-6))
            far = np.hypot(d[(np.arange(n) - y) % n][:, None], d[(np.arange(n) - x) % n][None]) * px; r[(far < 0.35) | (far > near)] = 0; i = np.unravel_index(r.argmax(), r.shape)
            if r[i] > best[0]: best = (float(r[i]), float(far[i]), (round((x + w) * px - metres / 2, 1), round((y + w) * px - metres / 2, 1)))
    return best
def pack_facts(tile, micro, metres):
    """what yard.test.mjs asks of the pack: the most streaky window of either picture, weakest and strongest grain of the tile, and the crack that comes twice"""
    s, g = tile_of(tile); sm, _ = tile_of(micro, 4); return dict(streak=round(float(s.max()), 2), fine=round(float(sm.max()), 2), grain=[round(float(v), 1) for v in (g.min(), g.max())], twice=round(twice(tile, metres)[0], 2))
def box_streak(l, x0, y0, x1, y1): return float(one_way(*[q.mean() for q in slopes(l[y0:y1, x0:x1])]))

if __name__ == '__main__':
    np.set_printoptions(linewidth=200, precision=2, suppress=True)
    if sys.argv[1].endswith('.js'):
        t = open(sys.argv[1]).read(); p = json.loads(t[t.index('=') + 1:t.rindex(';')]); im = {n: Image.open(io.BytesIO(base64.b64decode(p['i'][n]))) for n in ('tile', 'micro')}
        s, g = tile_of(im['tile']); print(s); print('grain, weakest %.1f, strongest %.1f' % (g.min(), g.max())); print('most alike cracks', twice(im['tile'], p['m']['tile'])); print(pack_facts(im['tile'], im['micro'], p['m']['tile']))
    else:
        l = np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(float) @ LUM; b = [int(v) for v in sys.argv[2:]]; b = [b[i:i + 4] for i in range(0, len(b), 4)]
        if not b: b = [[20, 650, 400, 775], [470, 650, 620, 775], [1500, 650, 1684, 775]] + [[x, y, x + 120, y + 70] for y in (570, 640, 710) for x in (0, 120, 240, 360, 480, 600)] + [[x, y, x + 90, y + 70] for y in (570, 640, 710) for x in (1500, 1594)]
        r = [box_streak(l, *q) for q in b]
        for q, v in zip(b, r): print('(%d,%d)-(%d,%d)  %.2f' % (*q, v))
        print('worst %.2f' % max(r))
