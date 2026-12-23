"""The seventeen reports. Each is layered from close recordings of real firearms (The Free Firearm Sound Library, CC0):
crack (what is above 2 kHz in the first milliseconds), body (the close take, held up by a compressor), thump (the low
end, tightened), air (a stretch of the same guns heard from in front, with the reflections of the ground), and the
action working. Codes are the file codes of the library. Three takes each: different shots, never one shot copied."""
import glob
from aud import *

LIB = ''
_files, _shots = {}, {}


def rec(code):
    if code not in _files:
        _files[code] = load(glob.glob(f'{LIB}/**/{code}.wav', recursive=True)[0], 2)
    return _files[code]


def shots(code):
    """Times of the single shots of a take: the loud ones, each after at least 0.9 s of quiet."""
    if code not in _shots:
        x = np.abs(rec(code)).max(axis=1); n = 480; p = np.array([x[i:i + n].max() for i in range(0, len(x) - n, n)]); top = p.max(); out = []; last = -9e9
        for i, v in enumerate(p):
            if v > top * 0.35:
                if (i - last) * n / SR > 0.9: out.append(i * n / SR)
                last = i
        _shots[code] = out
    return _shots[code]


def near(code, i, dur=0.5):
    """Shot i of a close take (its two microphones count as two different takes)."""
    s = shots(code); at = s[(i // 2) % len(s)]; x = rec(code)[:, i % 2]
    a = max(0, int((at - 0.012) * SR)); y = x[a:a + int(0.06 * SR)]; k = a + onset(y, 22) - 24
    return x[k:k + int(dur * SR)] / np.abs(x[k:k + int(0.05 * SR)]).max()


def reflections(code, i, dur=0.7, skip=0.16):
    """The recorded answer of the place: what follows the shot once the direct sound is over."""
    s = shots(code); at = s[(i // 2) % len(s)]; x = rec(code)[:, i % 2]; a = int((at + skip + 0.013 * i) * SR); y = x[a:a + int(dur * SR)]
    e = np.sqrt(signal.fftconvolve(y * y, np.ones(2400) / 2400, 'same')); y = y / np.maximum(e, e.max() * 0.03)      # flat: the recipe shapes it
    return y / np.abs(y).max()


def low(f0, f1, tau, n=0.4):
    """A pressure thump: a sine that falls from f0 to f1."""
    t = np.arange(int(n * SR)) / SR; f = f1 + (f0 - f1) * np.exp(-t / (tau * 0.45)); return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / tau) * np.minimum(1, t / 0.0015)


# src: close takes; sp: played this much faster (pitch); crack, body, thump, air: dB; hold/fall: how long the body is
# held and how fast it lets go; th: [from Hz, to Hz, decay]; airs: [take, decay, low-pass]; act: [[clip, at, dB, speed]];
# eq: [[Hz, dB, q]]; dr: saturation; dur: seconds; pk: design peak in the game.
GUNS = {
    # rifles, small calibre: hard, dry, forward
    'pulse':    dict(m=-17.8, src=['D_32P'], sp=1.0, crack=-3, body=0, thump=-7, air=-13, hold=.018, fall=.050, th=[150, 62, .045], airs=['D_24P', .075, 7000], act=[['bolt_near', .046, -23, 1.0]], eq=[[1500, 3.5, .9], [320, -2, 1]], dr=2.1, dur=.40, pk=-4.5),
    'trident':  dict(m=-20, src=['D_32P', 'T_27P'], sp=1.14, crack=-1, body=-1, thump=-11, air=-16, hold=.012, fall=.032, th=[190, 85, .030], airs=['D_24P', .050, 8000], act=[['bolt_near', .036, -22, 1.2]], eq=[[2300, 5, .9], [250, -3, 1]], dr=2.0, dur=.30, pk=-5),
    'meridian': dict(m=-17.3, src=['D_32P'], sp=.90, crack=-6, body=0, thump=-7, air=-7, hold=.012, fall=.095, th=[140, 60, .055], airs=['U_19P', .115, 5200], act=[['bolt_near', .052, -24, .92]], eq=[[1350, 6, 1.3], [480, -4, .9], [3200, -2, 1]], dr=2.0, dur=.50, pk=-4.5),
    # rifles, big calibre: a bark, lower and longer
    'forge':    dict(m=-16.2, src=['C_28P'], sp=.93, crack=-7, body=0, thump=-4, air=-11, hold=.030, fall=.075, th=[125, 50, .065], airs=['C_31P', .095, 4800], act=[['bolt_near', .055, -21, .82]], eq=[[820, 5.5, .9], [2600, -3, 1], [300, -2, 1]], dr=2.6, dur=.48, pk=-4),
    # submachine guns: short, light, fast
    'volt':     dict(m=-22.3, src=['P_30P'], sp=1.06, crack=-3, body=0, thump=-13, air=-17, hold=.009, fall=.024, th=[210, 95, .022], airs=['P_16P', .036, 9000], act=[['bolt_near', .030, -20, 1.35]], eq=[[2700, 3.5, .9], [300, -4, .8]], dr=1.7, dur=.22, pk=-6.5),
    'cyclone':  dict(m=-20, src=['G_31P'], sp=1.0, crack=-7, body=0, thump=-9, air=-15, hold=.013, fall=.034, th=[170, 80, .028], airs=['G_20P', .050, 5200], act=[['bolt_near', .034, -16, 1.0], ['rattle', .010, -23, 1.1]], eq=[[1100, 4.5, .9], [4200, -2, 1]], dr=2.0, dur=.27, pk=-6),
    # sidearms
    'spark':    dict(m=-19.8, src=['X_39P'], sp=1.04, crack=-3, body=0, thump=-10, air=-15, hold=.011, fall=.036, th=[185, 85, .030], airs=['X_31P', .060, 7500], act=[['slide', .040, -19, 1.15]], eq=[[1900, 3.5, .9]], dr=1.8, dur=.32, pk=-6),
    'buzz':     dict(m=-20.5, src=['F_47P'], sp=1.10, crack=-5, body=0, thump=-11, air=-16, hold=.010, fall=.026, th=[200, 95, .024], airs=['F_41P', .040, 6000], act=[['slide', .030, -17, 1.35]], eq=[[1300, 3, .9], [3600, 3, 1.2]], dr=2.0, dur=.25, pk=-6),
    'brute':    dict(m=-15, src=['A_42P', 'V_27P'], sp=.82, crack=-5, body=0, thump=-2, air=-9, hold=.030, fall=.080, th=[118, 44, .085], airs=['A_34P', .125, 5200], act=[['slide', .070, -20, .85]], eq=[[620, 5, .9], [2400, 2, 1], [1300, -2, 1]], dr=2.7, dur=.62, pk=-3),
    # snipers: the crack first, then weight and a long answer
    'longshot': dict(m=-14.6, src=['M_21P', 'E_25P'], sp=.86, crack=-2, body=0, thump=-1, air=-7, hold=.042, fall=.110, th=[112, 38, .120], airs=['M_26P', .230, 4600], act=[], eq=[[480, 4.5, .8], [2800, 3, .9], [1200, -2.5, 1]], dr=3.0, dur=.95, pk=-2.5),
    'skylark':  dict(m=-17, src=['T_27P', 'I_22P'], sp=1.08, crack=-1, body=0, thump=-7, air=-9, hold=.018, fall=.055, th=[150, 58, .060], airs=['T_17P', .160, 6800], act=[], eq=[[1700, 4, .9], [350, -2, 1]], dr=2.3, dur=.72, pk=-3.5),
    'cadence':  dict(m=-15.6, src=['U_14P'], sp=.90, crack=-1, body=0, thump=-11, air=-14, hold=.020, fall=.045, th=[128, 48, .080], airs=['U_19P', .150, 5200], act=[['bolt_near', .058, -10, .78]], eq=[[2300, 6.5, .9], [600, -4, .8]], dr=2.7, dur=.50, pk=-3),
    # shotguns: wide and heavy; the fast one slaps
    'scatter':  dict(m=-14, src=['K_22P', 'H_21P'], sp=.86, crack=-9, body=0, thump=0, air=-6, hold=.040, fall=.110, th=[108, 40, .115], airs=['K_17P', .150, 3800], act=[], eq=[[400, 6, .9], [1500, -3, .8]], dr=3.2, dur=.80, pk=-2.5),
    'torrent':  dict(m=-15.4, src=['O_21P', 'N_30P'], sp=1.02, crack=-6, body=0, thump=-5, air=-8, hold=.028, fall=.070, th=[128, 50, .075], airs=['O_17P', .095, 5600], act=[['bolt_near', .075, -17, .8]], eq=[[430, 5, .9], [1300, -4, .9], [3000, 4, 1]], dr=2.9, dur=.52, pk=-3),
    # the belt-fed one: a chug, with the belt running
    'monsoon':  dict(m=-16.3, src=['M_21P'], sp=.90, crack=-8, body=0, thump=-5, air=-15, hold=.018, fall=.040, th=[118, 46, .070], airs=['C_31P', .070, 4200], act=[['bolt_near', .040, -9, .72], ['belt', .016, -14, 1.0]], eq=[[360, 4.5, .9], [850, -4, 1], [2300, 3.5, .9]], dr=2.8, dur=.36, pk=-4.5),
}
CLIPS = {}


def limit(x, ceil=0.94, look=0.0008, rel=0.045):
    """Look-ahead peak limiter: the first needle of a shot is held without folding it over."""
    n = int(look * SR); a = np.abs(x); need = np.minimum(1, ceil / np.maximum(a, 1e-9)); g = np.minimum.reduce([np.roll(need, -k) for k in range(n)]); out = np.empty(len(x)); k = np.exp(-1 / (rel * SR)); v = 1.0
    for i, w in enumerate(g):
        v = w if w < v else w + (v - w) * k; out[i] = v
    return x * out


def level(x, m):
    """Bring a report to `m` LUFS (the loudest 0.4 s) into the limiter: takes of one gun are equally loud, needles are held."""
    x = x / np.abs(x).max(); a, b = .8, 9.0
    if momentary(limit(x * a)) > m: return x * a * lin(m - momentary(x * a))
    for _ in range(9):
        k = (a * b) ** .5; a, b = (k, b) if momentary(limit(x * k)) < m else (a, k)
    return limit(x * a)


def report(name, take):
    g = GUNS[name]; code = g['src'][take % len(g['src'])]; i = take if len(g['src']) == 1 else take // len(g['src']) * 2 + take % 2; sp = g['sp'] * (1 + [0, .018, -.016][take % 3])
    n = speed(near(code, i, .5), sp); t = np.arange(len(n)) / SR
    crack = hp(n, 2200) * np.exp(-t / .007); crack /= np.abs(crack).max()
    body = comp(hp(n, 190), -34, 3.2, .0004, .03); body *= np.where(t < g['hold'], 1, np.exp(-(t - g['hold']) / g['fall'])); body /= np.abs(body).max()
    # the pressure of the shot: the recorded low end where the take has one, held together by a falling tone
    deep = lp(n, 170, 3) * np.exp(-t / (g['th'][2] * 1.6)); deep /= np.abs(deep).max(); tone = low(*g['th'], n=min(.45, g['dur'])); m = min(len(deep), len(tone)); thump = deep[:m] * .5 + tone[:m] * .6; thump /= np.abs(thump).max()
    air = speed(reflections(g['airs'][0], take, .9), sp); ta = np.arange(len(air)) / SR; air = lp(hp(air, 230), g['airs'][2] * 1.35) * np.exp(-ta / g['airs'][1]) * np.minimum(1, ta / .003); air /= np.abs(air).max()
    x = mix([(crack, 0, g['crack']), (body, 0, g['body']), (air, .0012, g['air'] + g.get('aup', 5))], g['dur'])
    for f, gain, q in g['eq']: x = peq(x, f, gain, q)
    x = drive(x / np.abs(x).max(), g['dr'] * 1.25); x = lp(x, 15000, 1)
    tx = np.arange(len(x)) / SR; x = x + (shelf(x, 4500, CRISP.get(name, 0), True) - x) * np.exp(-tx / .020); x = drive(x / np.abs(x).max(), 1.6) if name in CRISP else x
    x = drive(mix([(x, 0, 0), (thump, .0006, g['thump'] - 4)], g['dur']), .8)
    for clip, at, gain, k in g['act']:
        c = speed(CLIPS[clip][take % len(CLIPS[clip])], k); x = mix([(x, 0, 0), (norm(c, 0), at + take * .0015, gain)], g['dur'])
    x = fades(hp(x, 55), .0002, min(.12, g['dur'] * .4))
    # what comes first is loudest: 80 ms on, the sound is `kick` dB under its first blow, after the limiter
    r = lambda y, a, b: 10 * np.log10(np.mean(y[int(a * SR):int(b * SR)] ** 2) + 1e-12); more = 0; tx = np.arange(len(x)) / SR
    for _ in range(4):
        y = level(x * lin(-more * (1 - np.exp(-np.maximum(0, tx - .024) / .030))), g['m']); lack = g.get('kick', 8.5) - r(y, 0, .025) + r(y, .08, .13)
        if lack < .4 or more > 5: break       # no more than this: a take must not end up softer than its sisters
        more += min(lack, 5.5 - more)
    return y


def quiet(name, take):
    """The two shrouded ones: no crack; gas through baffles, a soft knock, and the action, which is now what you hear."""
    wasp = name == 'wasp'; n = speed(near('G_31P' if wasp else 'R_35P', take, .4), (.92 if wasp else .80) * (1 + [0, .02, -.02][take % 3])); t = np.arange(len(n)) / SR
    knock = lp(hp(n, 160), 950 if wasp else 760, 4) * np.minimum(1, t / .0025); knock = comp(knock / np.abs(knock).max(), -20, 3, .002, .04) * np.exp(-t / (.030 if wasp else .042)); knock /= np.abs(knock).max()
    gas = hp(lp(speed(reflections('G_20P' if wasp else 'X_31P', take, .6), .9), 2600 if wasp else 1900), 380); tg = np.arange(len(gas)) / SR; gas *= np.exp(-tg / (.026 if wasp else .050)) * np.minimum(1, tg / .003); gas /= np.abs(gas).max()
    act = norm(speed(CLIPS['bolt_near' if wasp else 'slide'][take % 3], 1.05 if wasp else 1.0), 0)
    dur = .26 if wasp else .36
    x = mix([(knock, 0, 0), (low(165 if wasp else 140, 80 if wasp else 66, .024 if wasp else .034, .2), .001, -12), (gas, .002, -8 if wasp else -7), (lp(act, 6500), .024 if wasp else .034, -11 if wasp else -14)], dur)
    x = peq(x, 800 if wasp else 620, 2.5, .8); return level(fades(hp(x, 70), .0008, .09), -21.5)


# how many dB the first 20 ms get above 4.5 kHz: a big gun close by is bright for a moment, then dark
CRISP = {'meridian': 6, 'forge': 7, 'brute': 6, 'longshot': 9, 'cadence': 7, 'scatter': 4, 'monsoon': 7}
GUNS_Q = {'wasp': dict(pk=-13, dur=.26), 'hush': dict(pk=-13, dur=.36)}
ALL = list(GUNS) + list(GUNS_Q)


def make(name, take):
    return quiet(name, take) if name in GUNS_Q else report(name, take)


def tail(cls, dur):
    """An open place answering, in stereo, by weight of the gun: the real treeline and ground of the recordings."""
    code, k, cut_, tau = {'light': ('X_31P', 1.0, 5200, .30), 'mid': ('D_24P', .95, 4400, .40), 'heavy': ('M_26P', .82, 3200, .55)}[cls]
    s = shots(code)[0]; a = int((s + .13) * SR); X = rec(code)[a:a + int(dur * 1.3 * SR)]; out = []
    for c in range(2):
        y = speed(X[:, c], k); y = lp(hp(y, 130), cut_)[:int(dur * SR)]; t = np.arange(len(y)) / SR
        y = comp(y / np.abs(y).max(), -22, 2, .002, .08) * np.minimum(1, t / .012) * np.exp(-t / tau); out.append(fades(y, .001, dur * .5))
    X = np.stack(out, 1); return X / np.abs(X).max() * .9


def far(cls, take, dur):
    """The same guns a long way off: the crack is gone, a dull knock and the place are left."""
    code, k, cut_ = {'light': ('X_31P', .92, 1500), 'mid': ('D_24P', .86, 1250), 'heavy': ('M_26P', .74, 950)}[cls]
    i = take; n = lp(lp(hp(speed(near(code, i, .3), k), 110), cut_ * 1.3, 2), cut_ * 2.6, 2); t = np.arange(len(n)) / SR; n = norm(comp(n / np.abs(n).max(), -24, 3, .001, .06) * np.exp(-t / .05), 0)
    air = speed(reflections(code, i, dur * 1.2), k)[:int(dur * SR)]; t = np.arange(len(air)) / SR; air = norm(lp(lp(hp(air, 150), cut_, 2), cut_ * 2, 2) * np.exp(-t / (dur * .22)) * np.minimum(1, t / .006), 0)
    return level(fades(peq(mix([(n, 0, 0), (air, .004, -3)], dur), 650, 3, .8), .001, dur * .45), {'light': -21, 'mid': -19.5, 'heavy': -18}[cls])
