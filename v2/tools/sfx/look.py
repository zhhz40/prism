"""Look at sounds instead of listening to them: numbers for every take of a pack, and pictures (wave, spectrogram).

  python look.py --pack ../../assets/sfx-pack.js [--only id,id] [--png <folder>] [--zoom 0.06]
  python look.py --wav a.wav,b.wav --png <folder>

att   ms from a tenth of the peak to the peak           crest  peak over the level of the first 60 ms, dB
M     loudness of the loudest 0.4 s, LUFS at full volume   phone  the same through a phone's small speaker
d20   ms until it stays 20 dB under its loudest 10 ms, below 400 Hz / 400 to 3000 / above 3000
bands share of the energy per band, dB                   apart  how far the takes of an id are from each other, dB
Needs numpy, scipy, ffmpeg; matplotlib for the pictures."""
import argparse, base64, json, os, re, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from aud import *


def read_pack(path):
    s = open(path).read(); return json.loads(s[s.index('{'):s.rindex('}') + 1])


def mp3(b64):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'mp3', '-i', '-', '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], input=base64.b64decode(b64), capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(np.float64)


def cut_take(x, t):
    """The take as the game cuts it out of what the decoder gives (addSfx of src/audio/audio.js)."""
    y = np.abs(x); a = max(0, int(np.argmax(y >= y.max() * (t[3] if len(t) > 3 else .5))) - int(round(t[2] / 1000 * SR))); x = x[a:a + int(t[0] * SR)].copy(); x[:12] *= np.linspace(0, 1, 12); return x


def phone(x):
    """A phone's speaker held in landscape: nothing below 250 Hz to speak of, a hump at 1 to 3 kHz, tired above 12."""
    return peq(lp(hp(hp(x, 320, 2), 220, 2), 14000, 2), 2200, 3, .7)


def attack(x):
    a = np.abs(x); p = int(np.argmax(a)); i = int(np.argmax(a > a[p] * .1)); return (p - i) / SR * 1000


def crest(x):
    i = onset(x, 24); y = x[i:i + int(.06 * SR)]; return float(db(np.abs(y).max()) - 10 * np.log10(np.mean(y * y) + 1e-12))


def fingerprint(x, n=1024):
    x = np.pad(x[onset(x, 24):], (0, n)); f, t, S = signal.stft(x, SR, nperseg=n, noverlap=n * 3 // 4); P = 10 * np.log10(np.abs(S) ** 2 + 1e-9)
    e = np.geomspace(120, 16000, 25); b = np.stack([P[(f >= a) & (f < c) if ((f >= a) & (f < c)).any() else [int(np.argmin(np.abs(f - a)))]].mean(0) for a, c in zip(e[:-1], e[1:])]); return b


def apart(a, b):
    A, B = fingerprint(a), fingerprint(b); m = min(A.shape[1], B.shape[1], 40); A, B = A[:, :m], B[:, :m]; A, B = A - A.max(), B - B.max(); w = np.maximum(A, B) > -45
    return float(np.sqrt(np.mean((np.maximum(A, -50) - np.maximum(B, -50))[w] ** 2)))


def row(id, pk, x):
    g = lin(pk) / max(1e-9, np.abs(x).max()) if pk is not None else 1; y = x * g
    d = [t_down(f(y)) * 1000 for f in (lambda v: lp(v, 400, 4), lambda v: bp(v, 400, 3000, 4), lambda v: hp(v, 3000, 4))]
    return dict(id=id, pk=pk if pk is not None else float(db(np.abs(x).max())), sec=len(x) / SR, att=attack(y), crest=crest(y), M=momentary(y), ph=momentary(phone(y)), d=d, bands=bands(y), c=centroid(y))


def show(r):
    return f"{r['id']:16} pk{r['pk']:6.1f} {r['sec']:5.2f}s att{r['att']:6.2f} crest{r['crest']:5.1f} M{r['M']:6.1f} phone{r['ph']:6.1f} d20 {r['d'][0]:4.0f}/{r['d'][1]:4.0f}/{r['d'][2]:4.0f}  bands " + ' '.join(f'{b:6.1f}' for b in r['bands']) + f"  c{r['c']:5.0f}"


def draw(rows, out, zoom=.06, cols=6, sec=None):
    """rows: [(name, signal)]. For each: the first `zoom` s of the wave, the whole wave in dB, the spectrogram."""
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    n = len(rows); R = -(-n // cols); fig, ax = plt.subplots(R * 3, cols, figsize=(cols * 3.6, R * 5.2), squeeze=False, gridspec_kw=dict(height_ratios=[1, .8, 1.7] * R))
    for a in ax.flat: a.axis('off')
    for i, (name, x) in enumerate(rows):
        r, c = i // cols * 3, i % cols; k = max(0, onset(x, 30) - int(.002 * SR)); x = x[k:]; t = np.arange(len(x)) / SR * 1000; top = np.abs(x).max(); s = sec or len(x) / SR
        a = ax[r][c]; a.axis('on'); m = int(zoom * SR); a.plot(t[:m], x[:m] / top, lw=.5, color='#1f4e79'); a.set_ylim(-1, 1); a.set_xlim(0, zoom * 1000); a.set_title(name, fontsize=8, pad=2); a.tick_params(labelsize=6, pad=1); a.set_yticks([])
        a = ax[r + 1][c]; a.axis('on'); e = db(np.sqrt(np.convolve((x / top) ** 2, np.ones(96) / 96, 'same'))); a.plot(t[::24], e[::24], lw=.7, color='#8a3b12'); a.set_ylim(-60, 0); a.set_xlim(0, s * 1000); a.tick_params(labelsize=6, pad=1); a.grid(alpha=.3)
        a = ax[r + 2][c]; a.axis('on'); f, tt, Sx = signal.stft(np.pad(x / top, (0, 1024)), SR, nperseg=768, noverlap=672); P = 10 * np.log10(np.abs(Sx) ** 2 + 1e-12); a.pcolormesh(tt * 1000, np.maximum(f, 40), P, vmin=P.max() - 70, vmax=P.max(), cmap='magma', shading='auto', rasterized=True); a.set_yscale('log'); a.set_ylim(60, 20000); a.set_xlim(0, s * 1000); a.tick_params(labelsize=6, pad=1)
    fig.tight_layout(pad=.4, h_pad=.3, w_pad=.3); os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True); fig.savefig(out, dpi=100); plt.close(fig)


def main():
    p = argparse.ArgumentParser(); [p.add_argument('--' + n) for n in ('pack', 'wav', 'only', 'png', 'zoom', 'cols', 'sec')]; a = p.parse_args(); rows = []
    if a.pack:
        P = read_pack(a.pack); only = a.only and re.compile('^(' + a.only.replace(',', '|') + ')$')
        for id, (pk, soft, tk) in P.items():
            if only and not only.match(id): continue
            xs = [cut_take(mp3(t[1]), t) for t in tk]
            for i, x in enumerate(xs): print(show(row(f'{id}.{i}', pk, x))); rows.append((f'{id}.{i}', x))
            if len(xs) > 1: print(f"{'':16} apart " + ' '.join(f'{apart(xs[i], xs[j]):.1f}' for i in range(len(xs)) for j in range(i)))
    for f in (a.wav or '').split(','):
        if f: x = load(f); rows.append((os.path.basename(f), x)); print(show(row(os.path.basename(f), None, x)))
    if a.png: draw(rows, a.png, float(a.zoom or .06), int(a.cols or 6), a.sec and float(a.sec))


if __name__ == '__main__': main()
