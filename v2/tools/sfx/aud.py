"""Shared audio helpers for the sound pack: load anything through ffmpeg, filter, measure, encode. Only numpy and scipy."""
import subprocess
import numpy as np
from scipy import signal

SR = 48000


def load(path, ch=1, sr=SR):
    """Decode any file to float32 at `sr`; ch = 1 returns a vector, 2 an (n, 2) array."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', str(ch), '-ar', str(sr), '-'],
                         capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32).astype(np.float64)
    return x if ch == 1 else x.reshape(-1, ch)


def db(v):
    return 20 * np.log10(np.maximum(np.abs(v), 1e-9))


def lin(d):
    return 10 ** (d / 20)


def hp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, 'high', fs=SR, output='sos'), x)


def lp(x, f, order=2):
    return signal.sosfilt(signal.butter(order, f, 'low', fs=SR, output='sos'), x)


def bp(x, lo, hi, order=2):
    return hp(lp(x, hi, order), lo, order)


def peq(x, f, gain, q=1.0):
    """One peaking band (gain in dB)."""
    a = lin(gain / 2); w = 2 * np.pi * f / SR; al = np.sin(w) / (2 * q); c = np.cos(w)
    b, d = np.array([1 + al * a, -2 * c, 1 - al * a]), np.array([1 + al / a, -2 * c, 1 - al / a])
    return signal.lfilter(b / d[0], d / d[0], x)


def shelf(x, f, gain, high):
    a = lin(gain / 2); w = 2 * np.pi * f / SR; c = np.cos(w); al = np.sin(w) / 2 * np.sqrt(2); s = 2 * np.sqrt(a) * al; k = -1 if high else 1
    b = np.array([a * ((a + 1) - k * (a - 1) * c + s), k * 2 * a * ((a - 1) - k * (a + 1) * c), a * ((a + 1) - k * (a - 1) * c - s)])
    d = np.array([(a + 1) + k * (a - 1) * c + s, -k * 2 * ((a - 1) + k * (a + 1) * c), (a + 1) + k * (a - 1) * c - s])
    return signal.lfilter(b / d[0], d / d[0], x)


def onset(x, below=26):
    """First sample within `below` dB of the peak."""
    a = np.abs(x); return int(np.argmax(a > a.max() * lin(-below))) if len(a) else 0


def onsets(x, gap=0.08, below=30, win=0.004):
    """Starts of separate events: the short-time level rises 12 dB over what came just before."""
    n = int(SR * win); e = np.sqrt(np.convolve(x * x, np.ones(n) / n, 'same')); hop = n // 2; lv = db(e[::hop]); top = lv.max(); out = []
    back = max(1, int(0.03 / (hop / SR)))
    for i in range(1, len(lv)):
        prev = lv[max(0, i - back):i].min()
        if lv[i] > top - below and lv[i] - prev > 12 and (not out or i * hop / SR - out[-1] > gap):
            out.append(i * hop / SR)
    return out


def fades(x, a=0.0005, r=0.02):
    x = x.copy(); n = min(len(x), max(1, int(a * SR))); m = min(len(x), max(1, int(r * SR)))
    x[:n] *= np.linspace(0, 1, n); x[-m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
    return x


def cut(x, at, dur, a=0.0005, r=0.03):
    i = max(0, int(at * SR)); return fades(x[i:i + int(dur * SR)], a, r)


def speed(x, k):
    """Play x k times as fast (pitch follows)."""
    n = int(len(x) / k); f = lp(x, min(23000, 23000 / k)) if k > 1.02 else x
    return np.interp(np.arange(n) * k, np.arange(len(x)), f)


def decay(x, hold, tau):
    """Shorten a tail: full level for `hold` s, then an extra exponential fall."""
    t = np.arange(len(x)) / SR; return x * np.where(t < hold, 1, np.exp(-(t - hold) / tau))


def norm(x, peak_db=-1.0):
    p = np.abs(x).max(); return x * (lin(peak_db) / p) if p > 0 else x


def mix(parts, dur=None):
    """parts: [(signal, start s, gain dB)]"""
    n = int(SR * dur) if dur else max(int(at * SR) + len(x) for x, at, _ in parts); out = np.zeros(n)
    for x, at, g in parts:
        i = int(at * SR); m = min(len(x), n - i)
        if m > 0: out[i:i + m] += x[:m] * lin(g)
    return out


def drive(x, amount):
    """Soft saturation: tames the needle peak of a report so that its body can be louder."""
    return np.tanh(x * amount) / np.tanh(amount)


def envelope(x, attack=0.0002, release=0.03):
    a, r = np.exp(-1 / (SR * attack)), np.exp(-1 / (SR * release)); y = np.abs(x); out = np.empty(len(y)); e = 0.0
    for i, v in enumerate(y):
        e = v + (a if v > e else r) * (e - v); out[i] = e
    return out


def comp(x, thresh, ratio, attack=0.0005, release=0.06):
    e = db(envelope(x, attack, release)); over = np.maximum(0, e - thresh); return x * lin(-over * (1 - 1 / ratio))


BANDS = [(20, 120), (120, 300), (300, 1000), (1000, 4000), (4000, 9000), (9000, 18000)]


def bands(x):
    """Energy share per band in dB below the whole."""
    f = np.abs(np.fft.rfft(x, max(len(x), 4096))) ** 2; hz = np.fft.rfftfreq(max(len(x), 4096), 1 / SR); tot = f.sum() + 1e-20
    return [round(float(10 * np.log10(f[(hz >= a) & (hz < b)].sum() / tot + 1e-9)), 1) for a, b in BANDS]


def centroid(x):
    f = np.abs(np.fft.rfft(x)) ** 2; hz = np.fft.rfftfreq(len(x), 1 / SR); return float((f * hz).sum() / (f.sum() + 1e-20))


def t_down(x, d=20):
    """Seconds from the peak until the 10 ms level stays `d` dB under it."""
    n = int(SR * 0.01); e = db(np.sqrt(np.convolve(x * x, np.ones(n) / n, 'same'))); p = int(np.argmax(e)); a = np.where(e > e[p] - d)[0]
    return (a[-1] - p) / SR if len(a) else 0


def lufs(x):
    """Integrated loudness of a short sound (K-weighting, no gate): BS.1770 without the blocks."""
    y = shelf(x, 1500, 4, True); y = hp(y, 38); return float(-0.691 + 10 * np.log10(np.mean(y * y) + 1e-12))


def momentary(x, win=0.4):
    y = hp(shelf(x, 1500, 4, True), 38); n = int(SR * win); y = np.pad(y, (0, n)); c = np.cumsum(y * y)
    return float(-0.691 + 10 * np.log10(np.max(c[n:] - c[:-n]) / n + 1e-12))
