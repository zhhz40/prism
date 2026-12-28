"""The seventeen reports. Each is layered from close recordings of real firearms (The Free Firearm Sound Library, CC0):
crack (what is above 2 kHz in the first milliseconds), body (the close take, held up by a compressor), thump (the low
end, tightened), air (a stretch of the same guns heard from in front, with the reflections of the ground), and the
action working. Codes are the file codes of the library. Four to six takes each: different shots, never one shot copied."""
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


def count(code):
    """How many different takes a close recording gives: every shot by both of its microphones."""
    return 2 * len(shots(code))


def near(code, i, dur=0.5):
    """Shot i of a close take (its two microphones count as two different takes). It begins with the blow itself: the
    hiss of the seconds before it is cut, or the compressor would lift it and the shot would come late and soft."""
    s = shots(code); at = s[(i // 2) % len(s)]; x = rec(code)[:, i % 2]
    a = max(0, int((at - 0.012) * SR)); y = x[a:a + int(0.06 * SR)]; k = a + onset(y, 9); lead = int(.0004 * SR)
    y = x[k - lead:k - lead + int(dur * SR)].copy(); y[:lead] *= np.linspace(0, 1, lead) ** 2; return y / np.abs(x[k:k + int(0.05 * SR)]).max()


def answer(code, i, dur=0.7):
    """What the place said to that shot, as it was recorded: from the moment the first wall or treeline is heard."""
    s = shots(code); at = s[(i // 2) % len(s)]; x = rec(code)[:, i % 2]; a = int(at * SR); y = x[a:a + int(1.4 * SR)]
    n = 480; e = np.array([np.mean(y[j:j + n] ** 2) for j in range(0, int(.26 * SR), n)]); lo = 5 + int(np.argmin(e[5:20])); up = lo + int(np.argmax(e[lo:] > e[lo:].max() * .12))
    y = y[up * n:up * n + int(dur * SR)]; return fades(y / np.abs(y).max(), .002, dur * .3)


def reflections(code, i, dur=0.7, skip=0.16):
    """The recorded answer of the place, made flat: air for the recipe to shape."""
    s = shots(code); at = s[(i // 2) % len(s)]; x = rec(code)[:, i % 2]; a = int((at + skip + 0.013 * i) * SR); y = x[a:a + int(dur * SR)]
    e = np.sqrt(signal.fftconvolve(y * y, np.ones(2400) / 2400, 'same')); y = y / np.maximum(e, e.max() * 0.03)
    return y / np.abs(y).max()


def low(f0, f1, tau, n=0.4):
    """A pressure thump: a sine that falls from f0 to f1."""
    t = np.arange(int(n * SR)) / SR; f = f1 + (f0 - f1) * np.exp(-t / (tau * 0.45)); return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / tau) * np.minimum(1, t / 0.0015)


# src: close takes; sp: played this much faster (pitch); crack, body, thump, slap, air: dB; hold/fall: how long the body
# is held and how fast it lets go; th: [from Hz, to Hz, decay]; airs: [take from in front, decay, low-pass]; slap: [s
# after the shot at which the nearest wall answers, dB, decay]; act: [[clip, at, dB, speed]]; eq: [[Hz, dB, q]];
# dr: saturation; dur: seconds; m: loudness (LUFS of the loudest 0.4 s); pk: design peak in the game; n: takes.
GUNS = {
    # rifles, small calibre: hard, dry, forward
    'pulse':    dict(n=6, m=-16.6, src=['D_32P'], sp=1.0, crack=-2, body=0, thump=-7, air=-22, hold=.012, fall=.030, slap=[.052, -13, .070], th=[150, 62, .035], airs=['D_24P', .070, 7500], act=[['bolt_near', .046, -21, 1.0]], eq=[[1500, 3.5, .9], [320, -2, 1]], dr=1.9, dur=.34, pk=-4.5),
    'trident':  dict(n=6, m=-17.6, src=['D_32P', 'T_27P'], sp=1.14, crack=0, body=-1, thump=-11, air=-21, hold=.010, fall=.027, slap=[.040, -14, .050], th=[190, 85, .030], airs=['D_24P', .050, 8500], act=[['bolt_near', .036, -20, 1.2]], eq=[[2300, 5, .9], [250, -3, 1]], dr=1.8, dur=.30, pk=-4.5),
    'meridian': dict(n=6, m=-16.4, src=['D_32P'], sp=.90, crack=-4, body=0, thump=-7, air=-16, hold=.014, fall=.060, slap=[.066, -10, .110], th=[140, 60, .045], airs=['U_19P', .115, 5600], act=[['bolt_near', .052, -23, .92]], eq=[[1350, 6, 1.3], [480, -4, .9], [3200, -2, 1]], dr=1.9, dur=.48, pk=-4.5),
    # rifles, big calibre: a bark, lower and longer
    'forge':    dict(n=6, m=-16.2, src=['C_28P'], sp=.93, crack=-5, body=0, thump=-4, air=-20, hold=.018, fall=.040, slap=[.058, -12, .085], th=[125, 50, .050], airs=['C_31P', .095, 5200], act=[['bolt_near', .055, -20, .82]], eq=[[820, 5.5, .9], [2600, -3, 1], [300, -2, 1]], dr=2.3, dur=.40, pk=-4),
    # submachine guns: short, light, fast
    'volt':     dict(n=6, m=-18, src=['P_30P'], sp=1.06, crack=-2, body=0, thump=-12, air=-25, hold=.009, fall=.024, slap=[.034, -16, .034], th=[210, 95, .018], airs=['P_16P', .036, 9000], act=[['bolt_near', .030, -18, 1.35]], eq=[[2700, 3.5, .9], [300, -4, .8]], dr=1.7, dur=.22, pk=-5.5),
    'cyclone':  dict(n=6, m=-17.6, src=['G_31P'], sp=1.0, crack=-5, body=0, thump=-9, air=-21, hold=.012, fall=.032, slap=[.045, -14, .050], th=[170, 80, .022], airs=['G_20P', .050, 5600], act=[['bolt_near', .034, -15, 1.0], ['rattle', .010, -22, 1.1]], eq=[[1100, 4.5, .9], [4200, -2, 1]], dr=1.9, dur=.27, pk=-5.5),
    # sidearms
    'spark':    dict(n=5, m=-17.3, src=['X_39P'], sp=1.04, crack=-2, body=0, thump=-10, air=-20, hold=.011, fall=.034, slap=[.048, -12, .062], th=[185, 85, .030], airs=['X_31P', .060, 7800], act=[['slide', .040, -17, 1.15]], eq=[[1900, 3.5, .9]], dr=1.7, dur=.32, pk=-5.5),
    'buzz':     dict(n=6, m=-17.6, src=['F_47P'], sp=1.10, crack=-3, body=0, thump=-11, air=-20, hold=.010, fall=.026, slap=[.038, -15, .040], th=[200, 95, .024], airs=['F_41P', .040, 6400], act=[['slide', .030, -16, 1.35]], eq=[[1300, 3, .9], [3600, 3, 1.2]], dr=1.9, dur=.25, pk=-5.5),
    'brute':    dict(n=4, m=-14.8, src=['A_42P', 'V_27P'], sp=.82, crack=-3, body=0, thump=-2, air=-13, hold=.026, fall=.066, slap=[.075, -8, .130], th=[118, 44, .085], airs=['A_34P', .125, 5400], act=[['slide', .070, -18, .85]], eq=[[620, 5, .9], [2400, 2, 1], [1300, -2, 1]], dr=2.4, dur=.60, pk=-3.5),
    # snipers: the crack first, then weight and a long answer
    'longshot': dict(n=4, m=-14.2, src=['M_21P', 'E_25P'], sp=.86, crack=0, body=0, thump=-1, air=-11, hold=.034, fall=.080, slap=[.095, -7, .240], th=[112, 38, .120], airs=['M_26P', .230, 4800], act=[], eq=[[480, 4.5, .8], [2800, 3, .9], [1200, -2.5, 1]], dr=2.6, dur=.86, pk=-3),
    'skylark':  dict(n=4, m=-14.8, src=['T_27P', 'I_22P'], sp=1.08, crack=0, body=0, thump=-7, air=-13, hold=.016, fall=.046, slap=[.080, -9, .170], th=[150, 58, .060], airs=['T_17P', .160, 7200], act=[], eq=[[1700, 4, .9], [350, -2, 1]], dr=2.1, dur=.72, pk=-3.5),
    'cadence':  dict(n=5, m=-14.8, src=['U_14P'], sp=.90, crack=0, body=0, thump=-10, air=-17, hold=.018, fall=.042, slap=[.070, -10, .130], th=[128, 48, .080], airs=['U_19P', .150, 5400], act=[['bolt_near', .058, -11, .78]], eq=[[2300, 6.5, .9], [600, -4, .8]], dr=2.4, dur=.50, pk=-3.5),
    # shotguns: wide and heavy; the fast one slaps
    'scatter':  dict(n=4, m=-13.6, src=['K_22P', 'H_21P'], sp=.86, crack=-6, body=0, thump=0, air=-10, hold=.034, fall=.090, slap=[.085, -7, .170], th=[108, 40, .115], airs=['K_17P', .150, 4200], act=[], eq=[[400, 6, .9], [1500, -3, .8]], dr=2.8, dur=.80, pk=-3),
    'torrent':  dict(n=5, m=-14.8, src=['O_21P', 'N_30P'], sp=1.02, crack=-4, body=0, thump=-5, air=-12, hold=.024, fall=.058, slap=[.062, -9, .095], th=[128, 50, .075], airs=['O_17P', .095, 5800], act=[['bolt_near', .075, -16, .8]], eq=[[430, 5, .9], [1300, -4, .9], [3000, 4, 1]], dr=2.5, dur=.52, pk=-3.5),
    # the belt-fed one: a chug, with the belt running
    'monsoon':  dict(n=6, m=-15.8, src=['M_21P'], sp=.90, crack=-5, body=0, thump=-8, air=-25, hold=.012, fall=.026, slap=[.042, -14, .050], th=[118, 46, .042], airs=['C_31P', .070, 4600], act=[['bolt_near', .044, -12, .72], ['belt', .016, -17, 1.0]], eq=[[360, 4.5, .9], [850, -4, 1], [2300, 3.5, .9]], dr=2.5, dur=.27, pk=-4),
}
CLIPS = {}


def limit(x, ceil=0.94, look=0.0008, rel=0.045):
    """Look-ahead peak limiter: the first needle of a shot is held without folding it over."""
    n = int(look * SR); a = np.abs(x); need = np.minimum(1, ceil / np.maximum(a, 1e-9)); g = np.minimum.reduce([np.roll(need, -k) for k in range(n)]); out = np.empty(len(x)); k = np.exp(-1 / (rel * SR)); v = 1.0
    for i, w in enumerate(g):
        v = w if w < v else w + (v - w) * k; out[i] = v
    return x * out


def fold(x, knee=0.62, ceil=0.94):
    """The needle of a shot is a thousandth of a second long: rounded off as a microphone does it, not turned down, or
    everything behind it would be turned down with it and the shot would swell."""
    a = np.abs(x); u = np.minimum(1, (a - knee) / (4 * (ceil - knee))); return np.where(a <= knee, x, np.sign(x) * (knee + (ceil - knee) * (1 - (1 - np.clip(u, 0, 1)) ** 4)))


def level(x, m, hold=None):
    """Bring a report to `m` LUFS (the loudest 0.4 s): takes of one gun are equally loud, needles are held."""
    hold = hold or limit; x = x / np.abs(x).max(); a, b = .3, 12.0
    for _ in range(12):
        k = (a * b) ** .5; a, b = (k, b) if momentary(hold(x * k)) < m else (a, k)
    return hold(x * a)


SPEED = [0, .018, -.016, .009, -.024, .027]
TILT = [0, 1.2, -1.0, -.4, .8, .3]


def report(name, take):
    g = GUNS[name]; code = g['src'][take % len(g['src'])]; k = take // len(g['src']); n_ = count(code); i = k % n_; j = (k + (1 + k // n_ if k >= n_ else 0)) % n_
    sp = g['sp'] * (1 + SPEED[take % 6]); n = speed(near(code, i, .5), sp); n2 = speed(near(code, j, .5), sp * (1 if i == j else 1.012)); t = np.arange(len(n)) / SR
    crack = hp(n, 2200) * np.exp(-t / .006); crack /= np.abs(crack).max()
    m = min(len(n), len(n2)); mixd = n[:m] * np.minimum(1, np.exp(-(t[:m] - .006) / .002)) + n2[:m] * (1 - np.minimum(1, np.exp(-(t[:m] - .006) / .002)))      # the blow of one shot, the body of another where there are more takes than shots
    body = comp(hp(mixd, 170), -30, 3.0, .0006, .035); tb = t[:m]; body = body * np.where(tb < g['hold'], 1, np.exp(-(tb - g['hold']) / g['fall'])); body /= np.abs(body).max()
    # the pressure of the shot: the recorded low end where the take has one, held together by a falling tone. A phone plays
    # nothing of it: what it does to the air in front (its overtones, 200 to 700 Hz) goes along a little lower
    deep = lp(n, 170, 3) * np.exp(-t / (g['th'][2] * 1.6)); deep /= np.abs(deep).max(); tone = low(*g['th'], n=min(.45, g['dur'])); m = min(len(deep), len(tone)); thump = deep[:m] * .5 + tone[:m] * .6; thump /= np.abs(thump).max()
    over = bp(np.tanh(4 * thump), 200, 700, 2); over /= np.abs(over).max()
    air = speed(reflections(g['airs'][0], take, .9), sp); ta = np.arange(len(air)) / SR; air = lp(hp(air, 230), g['airs'][2] * 1.35) * np.exp(-ta / g['airs'][1]) * np.minimum(1, ta / .003); air /= np.abs(air).max()
    x = mix([(crack, 0, g['crack']), (body, 0, g['body']), (air, .0012, g['air'] + 5)], g['dur'])
    for f, gain, q in g['eq']: x = peq(x, f, gain, q)
    x = drive(x / np.abs(x).max(), g['dr']); x = lp(x, 15500, 1)
    tx = np.arange(len(x)) / SR; x = x + (shelf(x, 4500, CRISP.get(name, 3) + TILT[take % 6], True) - x) * np.exp(-tx / .014); x /= np.abs(x).max()
    # the nearest wall, as recorded: a second, softer blow after a short gap, and what follows it
    s_ = speed(answer(g['airs'][0], take * 3 + 1, .7), sp * 1.05); ts = np.arange(len(s_)) / SR; s_ = lp(hp(s_, 180), g['airs'][2]) * np.exp(-ts / g['slap'][2]); s_ /= np.abs(s_).max(); at = g['slap'][0] * (1 + .10 * TILT[take % 6])
    x = mix([(x, 0, 0), (s_, at, g['slap'][1]), (thump, .0004, g['thump'] - 4), (over, .0004, g['thump'] - 7)], g['dur'])
    for clip, at, gain, k in g['act']:
        c = speed(CLIPS[clip][take % len(CLIPS[clip])], k); x = mix([(x, 0, 0), (norm(c, 0), at + (take % 3) * .0015, gain)], g['dur'])
    x = fades(hp(x, 55), .0001, min(.12, g['dur'] * .4))
    # what comes first is loudest: 80 ms on, the sound is `kick` dB under its first blow
    r = lambda y, a, b: 10 * np.log10(np.mean(y[int(a * SR):int(b * SR)] ** 2) + 1e-12); more = 0; tx = np.arange(len(x)) / SR
    for _ in range(4):
        y = level(x * lin(-more * (1 - np.exp(-np.maximum(0, tx - .020) / .030))), g['m'], fold); lack = g.get('kick', 9.5) - r(y, 0, .020) + r(y, .08, .13)
        if lack < .4 or more > 6: break       # no more than this: a take must not end up softer than its sisters
        more += min(lack, 6.5 - more)
    return y


def quiet(name, take):
    """The two shrouded ones: no crack; gas through baffles, a soft knock, and the action, which is now what you hear."""
    wasp = name == 'wasp'; n = speed(near('G_31P' if wasp else 'R_35P', take, .4), (.92 if wasp else .80) * (1 + SPEED[take % 6])); t = np.arange(len(n)) / SR
    knock = lp(hp(n, 160), 950 if wasp else 760, 4) * np.minimum(1, t / .0025); knock = comp(knock / np.abs(knock).max(), -20, 3, .002, .04) * np.exp(-t / (.030 if wasp else .042)); knock /= np.abs(knock).max()
    gas = hp(lp(speed(reflections('G_20P' if wasp else 'X_31P', take, .6), .9), 2600 if wasp else 1900), 380); tg = np.arange(len(gas)) / SR; gas *= np.exp(-tg / (.026 if wasp else .050)) * np.minimum(1, tg / .003); gas /= np.abs(gas).max()
    clips = CLIPS['bolt_near' if wasp else 'slide']; act = norm(speed(clips[take % len(clips)], (1.05 if wasp else 1.0) * (1 + SPEED[(take + 2) % 6])), 0)
    dur = .26 if wasp else .36
    x = mix([(knock, 0, 0), (low(165 if wasp else 140, 80 if wasp else 66, .024 if wasp else .034, .2), .001, -12), (gas, .002, -8 if wasp else -7), (lp(act, 7500), .024 if wasp else .034, -9 if wasp else -12)], dur)
    x = peq(x, 800 if wasp else 620, 2.5, .8); return level(fades(hp(x, 70), .0008, .09), -21.5)


# how many dB the first 20 ms get above 4.5 kHz: a big gun close by is bright for a moment, then dark
CRISP = {'meridian': 7, 'forge': 8, 'brute': 8, 'longshot': 10, 'cadence': 7, 'scatter': 7, 'torrent': 5, 'monsoon': 7, 'pulse': 5, 'skylark': 5}
GUNS_Q = {'wasp': dict(pk=-13, dur=.26, n=6), 'hush': dict(pk=-13, dur=.36, n=5)}
ALL = list(GUNS) + list(GUNS_Q)


def make(name, take):
    return quiet(name, take) if name in GUNS_Q else report(name, take)


PLACE = {'light': ('X_31P', 1.0, 5200, .30), 'mid': ('D_24P', .95, 4400, .40), 'heavy': ('M_26P', .82, 3200, .55)}


def tail(cls, take, dur):
    """An open place answering, by weight of the gun: the real treeline and ground of the recordings."""
    code, k, cut_, tau = PLACE[cls]; k *= 1 + SPEED[take * 2 + 1]; y = speed(answer(code, take * 3, dur * 1.3), k); y = lp(hp(y, 130), cut_)[:int(dur * SR)]; t = np.arange(len(y)) / SR
    y = comp(y / np.abs(y).max(), -22, 2, .002, .08) * np.minimum(1, t / .012) * np.exp(-t / tau); return level(fades(y, .001, dur * .5), {'light': -23, 'mid': -21.5, 'heavy': -20.5}[cls])


MID = {'light': ('X_31P', 1.02, -21), 'mid': ('D_24P', .96, -20), 'heavy': ('M_26P', .84, -18.5), 'shot': ('K_17P', .88, -18.5)}


BLAST = {'light': ('G_31P', .95), 'mid': ('D_32P', .86), 'heavy': ('N_30P', .78), 'shot': ('K_22P', .74)}


def weight(cls, take, dur, top, tau):
    """The low push of the blast. Air takes the highs of a shot and leaves its weight; the microphones far off were set to keep the wind out and lost it."""
    code, k = BLAST[cls]; x = lp(lp(hp(speed(near(code, take, .4), k), 70), top, 2), top * 1.6, 2)[:int(dur * SR)]; t = np.arange(len(x)) / SR
    return norm(x * np.exp(-t / tau) * np.minimum(1, t / .0015), 0)


def mid(cls, take, dur):
    """The same guns some thirty metres away, as the microphones there heard them: the crack, the blast behind it and the
    ground and trees answering in one piece. Only the empty gap of an open field is filled, with the answer to another shot:
    a yard has something nearer to answer. A shotgun has no crack to speak of: its blast is laid over."""
    code, k, m = MID[cls]; s = shots(code); at = s[(take // 2) % len(s)]; x = rec(code)[:, take % 2]; a = int(at * SR); y = x[max(0, a - 960):a + int(dur * 1.3 * SR)]
    on = onset(y[:4800], 14); y = y[max(0, on - 20):]; y = speed(hp(y, 120), k * (1 + SPEED[take]))[:int(dur * SR)]; t = np.arange(len(y)) / SR
    y = comp(y / np.abs(y).max(), -20, 2.2, .001, .06) * np.exp(-np.maximum(0, t - .045) / (dur * .33))
    fill = lp(speed(answer(code, take + 2, dur), k), 4500)[:len(y)]; tf = np.arange(len(fill)) / SR; parts = [(y / np.abs(y).max(), 0, 0), (norm(fill * np.exp(-tf / (dur * .18)), 0), .032 + .004 * take, -8)]
    if cls == 'shot': n = lp(speed(near('K_22P', take, .3), .84), 5200); parts.append((norm(comp(hp(n, 110), -26, 3, .001, .05) * np.exp(-np.arange(len(n)) / SR / .035), 0), .0005, 1))
    parts.append((weight(cls, take, dur, 330, .055), .001, {'light': -7, 'mid': -4, 'heavy': -3, 'shot': -4}[cls]))
    y = mix(parts, dur); return level(fades(y, .0002, dur * .4), m)


def far(cls, take, dur):
    """The same guns a long way off: the crack is gone, a dull knock and the place are left."""
    code, k, cut_ = {'light': ('X_31P', .92, 1500), 'mid': ('D_24P', .86, 1250), 'heavy': ('M_26P', .74, 950)}[cls]; k *= 1 + SPEED[take]
    n = lp(lp(hp(speed(near(code, take, .3), k), 110), cut_ * 1.3, 2), cut_ * 2.6, 2); t = np.arange(len(n)) / SR; n = norm(comp(n / np.abs(n).max(), -24, 3, .001, .06) * np.exp(-t / .05), 0)
    air = speed(answer(code, take * 2 + 1, dur * 1.2), k)[:int(dur * SR)]; t = np.arange(len(air)) / SR; air = norm(lp(lp(hp(air, 150), cut_, 2), cut_ * 2, 2) * np.exp(-t / (dur * .30)), 0)
    near_ = speed(reflections(code, take, dur), k)[:int(dur * SR)]; t = np.arange(len(near_)) / SR; near_ = norm(lp(lp(hp(near_, 150), cut_, 2), cut_ * 2, 2) * np.exp(-t / .07) * np.minimum(1, t / .004), 0)       # over a long way everything answers a little: no gap is left
    return level(fades(peq(mix([(n, 0, 0), (near_, .004, -9), (air, .05 + .012 * take, -5), (weight(cls, take, dur, 280, .08), .002, {'light': -9, 'mid': -6, 'heavy': -4}[cls])], dur), 650, 3, .8), .001, dur * .45), {'light': -21, 'mid': -19.5, 'heavy': -18}[cls])
