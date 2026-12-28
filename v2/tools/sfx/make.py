"""Make assets/sfx-pack.js from CC0 recordings (tools/sfx/SOURCES.txt names every one).

  python make.py --lib <unpacked firearm library> --more <folder of the other recordings> --out ../../assets/sfx-pack.js
                 [--wav <folder for the finished takes>] [--only id,id]

The recordings are not part of the game's source: the pack is. Needs numpy, scipy and ffmpeg."""
import argparse, base64, json, os, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import guns
from aud import *
from scipy import signal

MORE = ''
SFX = {}
cc1, cc2, mw, fall_ = 'cc0-100', 'cc0-100-2', 'cc0-metalwood', 'cc0-fall'
_c = {}


def L(name, ch=1):
    """A recording by the start of its path below the folder (or folder:file)."""
    if (name, ch) not in _c:
        d, f = name.split(':'); hits = sorted(os.path.join(r, n) for r, _, ns in os.walk(os.path.join(MORE, d)) for n in ns if n.rsplit('.', 1)[0] == f and n.rsplit('.', 1)[-1] in ('wav', 'ogg', 'mp3', 'flac'))
        x = load(hits[0], ch); _c[(name, ch)] = x / np.abs(x).max()
    return _c[(name, ch)]


def C(name, at=0, dur=None, k=1.0, lo=70, hi=None, r=.03, a=.0006):
    """Cut `dur` s at `at`, play it `k` times as fast, keep what is above `lo` (and below `hi`), peak at 0 dB."""
    x = L(name); y = x[int(at * SR):int((at + dur) * SR) if dur else None]; y = speed(y, k) if k != 1 else y; y = hp(y, lo)
    if hi: y = lp(y, hi)
    return fades(norm(y, 0), a, min(r, len(y) / SR * .5))


def rush(dur, f0, f1, peak, q=1.1, seed=1, sharp=2.0):
    """Air parted by something passing: recorded hiss through a band that falls from f0 to f1, loudest at `peak` s."""
    n = int(dur * SR); src = L('steam:steam hisses - Marker #1'); s = src[SR // 4 * (seed % 5):][:n]; t = np.arange(n) / SR; out = np.zeros(n); f = f1 + (f0 - f1) / (1 + np.exp((t - peak) / (dur * .07)))
    # a state-variable band-pass that follows f
    lo = bp_ = 0.0; g = np.tan(np.pi * np.minimum(f, 20000) / SR); k = 1 / q
    for i in range(n):
        h = (s[i] - (k + g[i]) * bp_ - lo) / (1 + g[i] * (g[i] + k)); b = g[i] * h + bp_; l = g[i] * b + lo; bp_ = g[i] * h + b; lo = g[i] * b + l; out[i] = b
    e = np.where(t < peak, np.exp(-(peak - t) / (dur * .11)), np.exp(-(t - peak) / (dur * .11 * sharp))); return fades(norm(out * e, 0), .003, dur * .2)


def sfx(id, pk, soft=0, note=''):
    """Register a sound: design peak in dB (0 = full scale at the listener), soft: its start is not a click."""
    def deco(fn): SFX[id] = (pk, soft, fn); return fn
    return deco


def heard(x, k=.5, lo=240, hi=900, deep=-4):
    """A deep sound made audible on a phone: a small speaker plays nothing under some 250 Hz, but the ear hears the deep
    note in its overtones, so they are made here as a loud speaker would make them, and laid in at `k`. What no phone plays
    is turned down by `deep` dB: it only takes the room of what is heard."""
    d = lp(x, 260, 2); d = d / np.abs(d).max(); o = bp(np.tanh(3.5 * d + .35) - np.tanh(.35), lo, hi, 2); x = hp(x, 45); x = x - lp(x, 190, 1) * (1 - lin(deep)); return x / np.abs(x).max() + k * o / np.abs(o).max()


def firm(x, k): return drive(x / np.abs(x).max(), k)
def blow(x):
    """From the blow on: what a clip has before it (a finger, air) goes, so that layers strike together."""
    a = np.abs(x); i = int(np.argmax(a > .3 * a.max())); return fades(x[max(0, i - int(.0005 * SR)):], .0003, .01)
def takes(id, pk, parts, soft=0, end=None, fin=None, tight=0):
    """parts: per take a list for mix(). end: total seconds."""
    def fn():
        out = []
        for p in parts():
            x = mix([(blow(y), at, db) for y, at, db in p] if tight else p, end); x = fin(x) if fin else x; out.append(fades(norm(x, -1), .0004, min(.06, len(x) / SR * .35)))
        return out
    SFX[id] = (pk, soft, fn)


# ---- the guns --------------------------------------------------------------------------------------------------------
for g_ in guns.ALL:
    SFX['shot_' + g_] = ((guns.GUNS.get(g_) or guns.GUNS_Q[g_])['pk'], 0, lambda g_=g_: [guns.make(g_, t) for t in range((guns.GUNS.get(g_) or guns.GUNS_Q[g_])['n'])])
# the place answering outdoors, and the same guns a long way off
for i_, (c_, d_, p_) in enumerate((('light', .9, -19), ('mid', 1.2, -16.5), ('heavy', 1.6, -13.5))):
    SFX['tail_' + c_] = (p_, 1, lambda c_=c_, d_=d_: [guns.tail(c_, t, d_) for t in range(2)])
    SFX['far_' + c_] = (-9 + i_ * 1.5, 1, lambda c_=c_, d_=d_: [guns.far(c_, t, .5 + .25 * d_) for t in range(3)])
for c_, p_, d_ in (('light', -6, .48), ('mid', -5.5, .55), ('heavy', -4.5, .70), ('shot', -4.5, .62)):
    SFX['mid_' + c_] = (p_, 0, lambda c_=c_, d_=d_: [guns.mid(c_, t, d_) for t in range(3)])

R, A, GF, PU = 'handgun-reload:reload', 'gun-reload-airsoft:assaultriflereload1_0', 'gun-reload-fx:', 'gun-reload-airsoft:shotguncock_0'
SH = 'shotgun-reload:'
E3 = 'equip3:equipment_clicks3'


def clips():
    """Pieces of recorded actions that go into the shots."""
    def near_bolt(code, i): n = guns.near(code, i, .2); a = int(.066 * SR); return fades(norm(hp(n[a:a + int(.07 * SR)], 700), 0), .002, .03)
    guns.CLIPS.update(bolt_near=[near_bolt('G_31P', 0), near_bolt('G_31P', 1), near_bolt('C_28P', 2)],
                      slide=[C(R, 1.10, .07), C(R, 1.185, .10), C(R, .655, .09)],
                      rattle=[C('mech:rattle1', .02 + .1 * k, .1) for k in range(3)],
                      belt=[C(mw + ':keys_01', .01 + .09 * k, .09, lo=900) for k in range(3)])


# ---- hands -----------------------------------------------------------------------------------------------------------
takes('mag_out', -12, lambda: [
    [(C(R, .09, .13, .72, lo=250), 0, -3), (C('mech:lightclunk1', .10, .10, .95), .012, -2), (C(A, .14, .25, .92, lo=300), .02, -1), (C('cloth202:Cloth_05', .03, .22, lo=700), .05, -14)],
    [(C(A, .145, .25, .82, lo=300), 0, 0), (C('mech:lightclunk1', .205, .12, .85), .02, -3), (C('cloth202:Cloth_05', .1, .22, lo=700), .05, -14)],
    [(C(R, .09, .13, .78, lo=250), 0, -2), (C(A, .16, .24, .86, lo=300), .012, 0), (C('cloth202:Plastic_08', .015, .10, .7, lo=300, hi=4000), .06, -10)]], end=.30)
takes('mag_in', -9, lambda: [
    [(C(R, .575, .09, .75, lo=250), 0, -7), (C(GF + 'clipload1', .075, .18, .86), .062, 0), (C(R, .645, .13, .72), .060, -3)],
    [(C('gun-reloads-2:gun_reload.1', .585, .16, .92, lo=160), 0, -2), (C(GF + 'clipload2', .068, .12, .8), .05, -1), (C('mech:lightclunk1', .205, .12, .8), .052, -5)],
    [(C('cloth202:Plastic_08', .015, .09, .65, lo=350, hi=4500), 0, -9), (C(R, .575, .09, .7, lo=250), .01, -8), (C(GF + 'clipload1', .075, .18, .8), .066, 0), (C(GF + 'clipload2', .068, .12, .85), .062, -4)]], end=.30)
takes('pmag_out', -14, lambda: [[(C(R, .092, .13), 0, 0), (C(E3, 5.09, .07), 0, -6)]], end=.16)
takes('pmag_in', -11, lambda: [[(C(R, .575, .23), 0, 0), (C(GF + 'clipload2', .098, .09, 1.05), .112, -4)]], end=.26)
takes('bolt_back', -12, lambda: [[(C(A, 1.035, .13, .92, lo=200), 0, 0), (C(R, 1.025, .13, .8, lo=300), .008, -6)]], end=.15)
takes('bolt_fwd', -8, lambda: [[(C(A, 1.195, .33, .94, lo=90), 0, 0), (C('mech:lightclunk1', .205, .12, .75), .085, -7)]], end=.34)
takes('slide_back', -13, lambda: [[(C(R, 1.025, .14, lo=250), 0, 0)]], end=.15)
takes('slide_fwd', -10, lambda: [[(C(R, 1.183, .22, .98, lo=90), 0, 0)]], end=.22)
# the last round of a magazine: the action goes back and stays there
takes('bolt_lock', -13, lambda: [[(C(A, 1.035, .10, 1.0, lo=300), 0, -4), (C('mech:lightclunk1', .205, .10, 1.05, lo=300), .018, 0), (C(E3, 8.63, .06, 1.1, lo=900), .020, -7)]], end=.13)
takes('slide_lock', -13, lambda: [[(C(R, 1.025, .08, 1.12, lo=400), 0, -4), (C(R, .655, .07, 1.15, lo=500), .016, 0), (C(E3, 4.33, .05, 1.1, lo=1200), .018, -6)]], end=.11)
# the strap of a long gun with its two rings, and the thumb on the safety
takes('sling', -21, lambda: [
    [(C('cloth202:Cloth_05', .02, .30, .85, lo=500, hi=7000), 0, 0), (C(mw + ':keys_01', .02, .10, 1.1, lo=1600), .07, -11), (C(mw + ':keys_01', .19, .08, 1.0, lo=1600), .19, -15)],
    [(C('cloth202:Cloth_07', .06, .30, .9, lo=500, hi=7000), 0, 0), (C(mw + ':keys_01', .11, .10, 1.05, lo=1600), .10, -12)],
    [(C('cloth202:Velcro_03', .06, .10, .8, lo=600, hi=5000), .02, -9), (C('cloth202:Cloth_04', .08, .28, .88, lo=500, hi=7000), 0, 0), (C(mw + ':keys_01', .28, .09, 1.15, lo=1600), .14, -12)]], end=.34, soft=1)
takes('safety', -20, lambda: [[(C(E3, 4.33, .05, .85, lo=700), 0, 0), (C('zippo:zipclick', .075, .04, 1.3, lo=1200), .002, -8)]], end=.05)
takes('pump', -7, lambda: [
    [(C(PU, .045, .13, .95), 0, -1), (C(PU, .198, .25, .95), .180, 0)],
    [(C(SH + 'Rack', .632, .16, .97), 0, -1), (C(SH + 'Rack', .822, .25, .97), .154, 0)]], end=.44)
takes('shell_in', -12, lambda: [
    [(C(SH + 'First Shell', .67, .25, 1.0), 0, 0)], [(C(SH + 'Subsequent Shells', 1.02, .24, .97), 0, 0)], [(C(SH + '4 Shell Reload', 1.49, .27, 1.03), 0, 0)]], end=.28)
takes('bolt', -11, lambda: [
    [(C(E3, 20.86, .10, .9), 0, -3), (C(E3, 21.97, .15, .85), .085, -2), (C(R, 1.03, .10, .7, lo=300), .10, -9), (C(E3, 21.29, .16, .85), .245, 0), (C(E3, 22.53, .12, .85), .37, -3)]], end=.56)
takes('cover_open', -12, lambda: [[(C(E3, 11.42, .10, .85), 0, 0), (C(mw + ':metal_open_01', .05, .28, .9, lo=140), .02, -6)]], end=.32)
takes('cover_shut', -7, lambda: [[(C('mech:clank1', .165, .24, .85), 0, 0), (C(GF + 'clipload1', .098, .10, .7), .004, -3), (C(PU, .24, .12, .8), .002, -5)]], end=.30)
takes('belt', -14, lambda: [[(C(mw + ':keys_01', 0, .40, .8, lo=600), 0, -2), (C('mech:rattle1', 0, .55, .95, lo=300), .02, 0), (C(mw + ':metal_spring_02', 0, .4, .85, lo=700), .05, -10)]], end=.52, soft=1)
takes('dry', -13, lambda: [[(C(E3, 5.095, .06), 0, 0), (C(R, 1.105, .05, .8), .001, -9)], [(C(E3, 4.33, .06, 1.05), 0, 0)]], end=.075)
takes('cloth', -17, lambda: [
    [(C('cloth202:Cloth_04', .08, .34, lo=700), 0, 0)], [(C('cloth202:Cloth_05', .02, .32, .95, lo=700), 0, 0)], [(C('cloth202:Cloth_07', .06, .34, lo=700), 0, 0)]], end=.34, soft=1)
# a grenade by hand: the ring catches, the pin scrapes out and is free; the lever springs off and rings for a moment
takes('pin', -9, lambda: [[(C(mw + ':keys_04', .02, .07, 1.15, lo=1800), 0, -13), (C('cloth202:Velcro_02', .08, .07, 1.5, lo=2200, hi=9000), .03, -16), (C('clasp:small_metal_clasp', .125, .06, .95, lo=900), .10, 0), (C(mw + ':keys_02', .02, .10, 1.3, lo=2500), .125, -12)]], end=.26)
takes('lever', -14, lambda: [[(C('clasp:small_metal_clasp', .125, .05, .8, lo=600), 0, -2), (C(mw + ':metal_spring_02', .0, .24, 1.25, lo=700), .012, -3)]], end=.26)
takes('grip', -15, lambda: [[(C(E3, 8.63, .12, .9), 0, 0), (C('gun-reloads-2:gun_reload.2', .19, .12, 1, lo=160), .004, -4)], [(C(E3, 3.71, .16, .92), 0, 0)]], end=.16)
takes('heave', -10, lambda: [[(C('metal-impact:thud3', .015, .25, .7), 0, 0), (C('mech:clank1', .17, .22, .75), .01, -4), (C(mw + ':keys_01', .02, .3, .75, lo=700), .03, -13)]], end=.34)
takes('draw_blade', -14, lambda: [[(C('cloth202:Velcro_03', .06, .12, lo=700), 0, -7), (C(mw + ':metal_hit_02', .008, .3, .8, lo=1500), .10, -8), (rush(.24, 6200, 3400, .11, 2.2), .02, 0)]], end=.40, soft=1)
takes('scope_in', -15, lambda: [[(C('cloth202:Cloth_05', .03, .1, lo=700), 0, -8), (C('zippo:zipclick', .075, .09, .9), .055, 0), (C(E3, 7.98, .06, 1.1), .058, -4)]], end=.15, soft=1)
takes('scope_step', -17, lambda: [[(C('clicks87:click77', 0, .08), 0, 0)]], end=.07)
takes('scope_out', -17, lambda: [[(C('zippo:zipclick', .075, .08, .75), 0, 0), (C('cloth202:Cloth_05', .1, .1, lo=700), .02, -9)]], end=.12)

# ---- cases, boots, things that fall ------------------------------------------------------------------------------------
CS = [(mw + ':metal_hit_02', .004), (cc2 + ':sfx100v2_metal_hit_02', 0), (mw + ':hammer_03', .004), (mw + ':misc_13', .004)]
def brass(i, soft=0):
    a, b = CS[i % 4], CS[(i + 1) % 4]; k = [1.12, 1.0, 1.2][i % 3]; gap = [.115, .14, .10][i % 3]; hi = 4200 if soft else 13000; lo_ = 900 if soft else 2200
    c = lambda s, kk, d: C(s[0], s[1], d, kk, lo=lo_, hi=hi, r=d * .6)
    return [(c(a, k, .10), 0, 0), (c(b, k * 1.07, .08), gap, -5), (c(a, k * 1.02, .07), gap * 1.62, -10), (c(b, k * 1.1, .05), gap * 1.98, -14)]
takes('case_stone', -20, lambda: [brass(i) for i in range(3)], end=.32)
takes('case_floor', -21, lambda: [brass(i, 1)[:3] + [(C('coin:coin_drop', .47, .07, 1.3, lo=200, hi=2500), 0, -6)] for i in (0, 2)], end=.26)
takes('case_soft', -25, lambda: [[(C('coin:coin_drop', k0, .06, 1.2, lo=250, hi=1900), 0, 0), (C('cloth202:Cloth_05', .1, .08, 1.1, lo=500, hi=4000), 0, -7), (C('coin:coin_drop', k0, .05, 1.35, lo=300, hi=1700), .09, -9)] for k0 in (.47, .56)], end=.16)
takes('case_hull', -20, lambda: [[(C('cloth202:Plastic_08', .015, .08, .9, lo=250), 0, 0), (C('cloth202:Plastic_08', .095, .1, 1.05, lo=300), .13, -5), (C('cloth202:Plastic_08', .015, .06, 1.15, lo=300), .21, -11)]], end=.28)
ST = ['StoneL1', 'StoneR1', 'StoneL2', 'StoneR3']
def boot(x): return heard(x, .35, 220, 700)
takes('step', -9, lambda: [[(C('fantozzi:Fantozzi-' + s, 0, .16, .92, lo=110, hi=7500, r=.08), 0, 0), (C('metalsteps:metal_steps_%02d' % (3 + i * 3), 0, .08, .8, lo=90, hi=1400), 0, -5)] for i, s in enumerate(ST)], end=.17, fin=boot)
takes('step_in', -10, lambda: [[(C(cc2 + ':sfx100v2_footstep_wood_0%d' % (3 + i % 2), .03, .16, [1, 1.05, .92, .95][i], lo=70, hi=2800, r=.08), 0, 0), (C('fantozzi:Fantozzi-' + ST[i], 0, .12, 1, lo=400, hi=6000, r=.07), 0, -9)] for i in range(4)], end=.17, fin=boot)
takes('step_grass', -12, lambda: [[(C('fantozzi:Fantozzi-Sand' + s, 0, .20, k, lo=250, hi=6500, r=.10), 0, 0), (C('punch:qubodupPunch02', 0, .10, .9, hi=700), 0, -5), (C('steps-tiny:' + l, a, .16, 1, lo=900), .012, -7)] for s, k, l, a in (('L1', .92, 'leaves01', .05), ('R1', .95, 'leaves02', .02), ('L2', .9, 'leaves01', .15), ('R2', .93, 'gravel', .17))], end=.22)
# somebody who stands or turns: gear and a strap, no step
takes('gear', -13, lambda: [
    [(C('mech:rattle1', .02, .22, .95, lo=350), 0, 0), (C('cloth202:Cloth_04', .08, .30, .9, lo=500), .02, -6), (C('fantozzi:Fantozzi-StoneL1', 0, .12, .8, lo=200, hi=4000), .16, -8)],
    [(C('cloth202:Cloth_07', .06, .30, .9, lo=500), 0, -5), (C('mech:lightclunk1', .10, .16, 1.05, lo=300), .05, 0), (C('mech:rattle1', .2, .2, 1.0, lo=350), .10, -4)],
    [(C('mech:rattle1', .31, .24, .9, lo=350), .03, 0), (C('cloth202:Velcro_03', .06, .08, .9, lo=600, hi=6000), 0, -10), (C('gun-reloads-2:gun_reload.2', .19, .12, 1, lo=200), .15, -5)]], end=.36, soft=1)
takes('fall', -9, lambda: [
    [(C(cc2 + ':sfx100v2_wood_hit_02', 0, .2, .7, hi=900), .04, -1), (C('punch:qubodupPunch02', 0, .25, .8, hi=1200), .05, -3), (C('cloth202:Cloth_04', .08, .34, .9, lo=700), 0, -9), (C('mech:clank1', .165, .3, .9), .20, 0), (C(mw + ':metal_hit_03', .01, .25, .9, lo=300), .37, -6), (C(E3, 3.71, .16, .8), .46, -9)],
    [(C('cloth202:Cloth_07', .06, .34, .9, lo=700), 0, -8), (C('punch:qubodupPunch03', 0, .3, .75, hi=1000), .06, 0), (C('metal-impact:thud3', .015, .3, .85), .17, -1), (C('mech:lightclunk1', .10, .25, .8), .30, -3), (C(mw + ':metal_hit_04', .01, .2, .7, lo=500), .33, -13)]], end=.72)
takes('drop', -6, lambda: [[(C(cc1 + ':slam_02', .015, .5, .85), 0, 0), (C('metal-impact:thud3', .015, .3, .7), .004, -4), (C('mech:clank1', .165, .35, .8), .03, -8), (C(fall_ + ':bfh1_rock_falling_08', 0, .35, lo=700), .05, -14)]], end=.62)
takes('pickup', -12, lambda: [[(C('cloth202:Cloth_05', .03, .25, lo=700), 0, -7), (C(R, .645, .14, .95), .09, 0)]], end=.26, soft=1)

# ---- what hits -----------------------------------------------------------------------------------------------------------
takes('hit', -6, lambda: [
    [(C('impact:qubodupImpactMeat02', 0, .11, 1.15, lo=350, hi=7500, r=.06), 0, 0), (C('punch:qubodupPunch04', 0, .08, 1.5, lo=180), 0, -3), (C('clicks87:click86', 0, .03, .9, lo=900), 0, -9)],
    [(C('impact:qubodupImpactMeat01', .015, .10, 1.0, lo=350, hi=7000, r=.06), 0, 0), (C('punch:qubodupPunch01', 0, .08, 1.4, lo=180), 0, -3), (C('clicks87:click86', 0, .03, .8, lo=900), 0, -9)]], end=.12, fin=lambda x: firm(decay(x, .016, .028), 2), tight=1)
# a shot that ends on something of the player's own: plaster and brick, the stone and render outside, wood, cloth over foam
RK = fall_ + ':bfh1_rock_'
def grit(n, at, k): return (C(RK + 'falling_0%d' % n, 0, .36, k, lo=1100, hi=9000, r=.2) * np.exp(-np.arange(len(C(RK + 'falling_0%d' % n, 0, .36, k, lo=1100, hi=9000, r=.2))) / SR / .20), at, -4)
takes('wall_hard', -10, lambda: [
    [(C(RK + 'hit_01', .013, .10, 1.0, lo=250), 0, -1), (C(mw + ':wood_hit_08', .017, .10, 1.25, lo=160, hi=2600, r=.07), 0, 0), grit(8, .03, 1.0)],
    [(C(RK + 'falling_04', .008, .09, .92, lo=250), 0, -1), (C(mw + ':wood_hit_09', .02, .10, 2.0, lo=160, hi=2600, r=.07), 0, 0), grit(3, .02, 1.1)],
    [(C(cc2 + ':sfx100v2_stones_01', .012, .08, .85, lo=250), 0, -1), (C(mw + ':wood_hit_07', .012, .09, 1.1, lo=160, hi=2400, r=.06), 0, 0), grit(1, .03, 1.15)],
    [(C(RK + 'falling_02', 0, .12, 1.05, lo=250), 0, 0), (C(mw + ':wood_hit_08', .017, .10, 1.4, lo=160, hi=2600, r=.07), 0, -1), grit(5, .04, .95)]], end=.36)
takes('wall_stone', -9, lambda: [
    [(C(RK + 'hit_01', .013, .10, 1.18, lo=350), 0, 0), (C('impact:qubodupImpactStone', 0, .12, 1.35, lo=180), 0, -2), grit(9, .02, 1.1)],
    [(C(RK + 'breaking_03', .01, .14, 1.15, lo=350), 0, 0), (C('impact:qubodupImpactStone', 0, .12, 1.5, lo=180), 0, -2), grit(3, .05, 1.2)],
    [(C(RK + 'falling_08', 0, .10, 1.1, lo=350), 0, 0), (C('impact:qubodupImpactStone', 0, .12, 1.2, lo=180), 0, -3), (C('metal-impact:clink1_0', .02, .20, 1.5, lo=1500), .002, -16), grit(4, .04, 1.0)]], end=.36)
takes('wall_wood', -10, lambda: [
    [(C(fall_ + ':bfh1_wood_hit_01', .008, .14, 1.2, lo=140), 0, 0), (C(fall_ + ':bfh1_wood_breaking_02', .025, .12, 1.0, lo=700), 0, -4)],
    [(C(mw + ':wood_hit_06', .005, .16, .9, lo=200), 0, 0), (C(mw + ':wood_hit_05', .055, .12, 1.2, lo=140), 0, -1), (C(mw + ':wood_cracking_04', .008, .14, 1.0, lo=700), .002, -6)],
    [(C(mw + ':wood_hit_08', .017, .14, 1.05, lo=140), 0, 0), (C(mw + ':wood_cracking_01', .018, .12, .9, lo=700), .001, -3)]], end=.22)
takes('wall_soft', -12, lambda: [
    [(C('punch:qubodupPunch0%d' % n, 0, .14, k, lo=90, hi=1500, r=.08), 0, 0), (C('cloth202:Cloth_0%d' % c, a, .20, .9, lo=500, hi=6000, r=.12), .003, -8), (C('impact:qubodupImpactMeat02', 0, .06, .8, lo=300, hi=2500), 0, -6)] for n, k, c, a in ((2, 1.1, 4, .1), (3, 1.0, 5, .05), (5, 1.05, 7, .08))], end=.24, fin=lambda x: heard(x, .5))
def helmet(x): x = peq(peq(x, 1750, 5, 2.5), 3300, 3, 2); return decay(drive(x / np.abs(x).max(), 1.3), .03, .06)
takes('hit_head', -7, lambda: [
    [(C(fall_ + ':bfh1_metal_hit_01', .001, .14, .8, lo=500), 0, 0), (C(mw + ':metal_hit_04', .019, .20, .62, lo=700, hi=9000, r=.14), 0, -3), (C('metal-impact:thud3', .012, .10, 1.35, lo=200), 0, -3), (C('metal-impact:clink1_0', .02, .16, 1.35, lo=500), .001, -6)],
    [(C(fall_ + ':bfh1_metal_hit_01', .001, .14, .86, lo=500), 0, 0), (C(mw + ':metal_hit_04', .019, .20, .66, lo=700, hi=9000, r=.14), 0, -3), (C('metal-impact:thud3', .012, .10, 1.45, lo=200), 0, -3), (C('metal-impact:clink3', .02, .16, 1.0, lo=500), .001, -7)]], end=.22, fin=helmet, tight=1)
takes('hit_shield', -8, lambda: [
    [(C('metal-impact:thud3', .012, .13, 1.35, lo=200), 0, 0), (C(cc2 + ':sfx100v2_stones_01', .012, .06, .9, lo=900), 0, -3)],
    [(C('metal-impact:clink1_0', .02, .12, .95, lo=200, hi=5000), 0, 0), (C('impact:qubodupImpactStone', 0, .10, 1.5, lo=250), 0, -2)]], end=.14, tight=1)
takes('hit_break', -7, lambda: [[(C(fall_ + ':bfh1_rock_breaking_03', .01, .36, 1.05, lo=250), 0, 0), (C('metal-impact:thud3', .012, .2, 1.0), 0, -1), (C(fall_ + ':bfh1_wood_breaking_04', .02, .2, 1.1, lo=500), .005, -5)]], end=.40)
takes('kill', -7, lambda: [[(C(mw + ':wood_hit_09', .01, .12, 2.1), 0, 0), (C('mech:lightclunk1', .205, .14, 1.0, lo=400), .002, -2), (C(mw + ':wood_hit_09', .01, .2, 1.5), .095, 0), (C('mech:lightclunk1', .205, .14, .78, lo=300), .096, -1), (C(mw + ':metal_hit_04', .012, .28, .5, lo=600, hi=5000, r=.2), .097, -4)]], end=.36, tight=1)
# I tagged somebody: one dry blow on a steel target and the latch behind it. It leads; nothing else of mine sounds with it.
def plate(dur, k, tau, lo=350):
    ns = [('metal-impact:bing1', 1, 1.0), ('metal-impact:bing1', 1.47, .5), ('metal-impact:bing1', .61, .4), ('cc0-100:metal_04', 1.35, .75), ('metal-impact:clink1_0', 1.5, .8)]
    x = np.sum([g * struck(C(n, 0, None, k * m, lo=lo, hi=9000, r=.05), dur) for n, m, g in ns], 0); return x * np.exp(-np.arange(len(x)) / SR / tau)
def struck(x, dur): x = x / np.abs(x).max(); a = int(np.argmax(np.abs(x) > .5)); y = np.zeros(int(dur * SR)); z = x[max(0, a - 12):][:len(y)]; y[:len(z)] = z; return y
takes('tagged', -6, lambda: [
    [(plate(.22, k, .05, 500), .0005, -4), (C(fall_ + ':bfh1_metal_hit_04', 0, .12, k3, lo=250), 0, 0), (C('metal-impact:thud3', .012, .10, 1.5, lo=200), 0, -4), (C('mech:lightclunk1', .205, .14, k2, lo=400), .085, -3), (C(E3, 8.63, .05, 1.0, lo=1000), .087, -7)] for k, k2, k3 in ((.80, 1.0, 1.0), (.85, 1.05, 1.06))], end=.30, fin=lambda x: decay(x, .10, .08), tight=1)
# I am out: made for the garden and not for my ears. Three blows on a steel plate, each lower, where a phone is loudest (1 to 3.5 kHz), then gear going down.
def out():
    x = mix([(plate(.45, k, .16, 500), t, g) for k, t, g in ((.86, 0, 0), (.72, .19, 0), (.60, .38, 0))] + [(C('metal-impact:thud3', .012, .14, k, lo=250), t, -3) for k, t in ((1.2, 0), (1.05, .19), (.9, .38))]
            + [(C('mech:clank1', .165, .3, .9, lo=300), .70, -5), (C(mw + ':metal_hit_03', .01, .3, .85, lo=400), .84, -9), (C('metal-impact:thud3', .015, .3, .85, lo=250), .70, -5), (C(E3, 3.71, .16, .8), .98, -10)], 1.45)
    x = comp(x / np.abs(x).max(), -24, 4, .0008, .12); return [guns.level(fades(peq(x, 2200, 3, .8), .0004, .3), -12.5)]
SFX['out'] = (-3, 0, out)
# back in: the action worked once, and two bright strokes that climb
takes('back', -8, lambda: [[(C(A, 1.035, .13, 1.0, lo=250), 0, -3), (C(A, 1.195, .25, 1.0, lo=150), .13, -1), (plate(.29, .95, .09, 700), .27, -5), (plate(.29, 1.26, .12, 900), .40, -4), (C('cloth202:Cloth_05', .03, .25, lo=700), .02, -13)]], end=.74)
# my own heart when little is left: a muffled double blow; on a phone it is the 250 to 600 Hz of it that is heard
takes('heartbeat', -11, lambda: [[(C('punch:qubodupPunch02', 0, .20, .62, lo=45, hi=650, r=.12), 0, 0), (C(mw + ':wood_hit_09', .02, .10, .95, lo=45, hi=700, r=.08), 0, -6), (C('punch:qubodupPunch02', 0, .20, .72, lo=45, hi=600, r=.12), .215, -4)]], end=.42, soft=1, fin=lambda x: firm(heard(x, 4, 420, 1300, -14), 3) * np.exp(-np.maximum(0, (lambda t: np.where(t < .215, t, t - .215))(np.arange(len(x)) / SR) - .03) / .045))
takes('hurt', -7, lambda: [
    [(C('punch:qubodupPunch03', 0, .24, .9, hi=2600), 0, 0), (C('impact:qubodupImpactMeat02', 0, .12, .8, lo=150, hi=3000), 0, -3), (C('cloth202:Cloth_05', .03, .18, lo=700), .02, -13)],
    [(C('punch:qubodupPunch05', 0, .24, .85, hi=2600), 0, 0), (C('impact:qubodupImpactMeat01', .015, .12, .8, lo=150, hi=3000), 0, -4), (C('cloth202:Cloth_07', .06, .18, lo=700), .02, -13)],
    [(C('punch:qubodupPunch02', 0, .24, .95, hi=2600), 0, 0), (C('impact:qubodupImpactMeat02', 0, .12, .9, lo=150, hi=3000), 0, -4), (C('cloth202:Cloth_04', .1, .18, lo=700), .02, -13)]], end=.26, fin=lambda x: firm(heard(x, 2.4, 420, 1700, -9), 1.8), tight=1)
takes('shield_on', -13, lambda: [[(C('cloth202:Velcro_03', .06, .20, lo=500, hi=9000), 0, -5), (C('metal-impact:thud3', .012, .14, .8, hi=3000), .27, 0), (C('cloth202:Velcro_02', .06, .12, lo=500, hi=9000), .36, -9), (C('clasp:small_metal_clasp', .13, .05), .50, -5)]], end=.58, soft=1)
takes('shield_break', -9, lambda: [[(C(fall_ + ':bfh1_rock_breaking_02', .01, .5, .95, lo=200), 0, 0), (C('metal-impact:thud3', .012, .25, .8), 0, 0), (C('cloth202:Cloth_04', .08, .3, lo=700), .05, -12)]], end=.52)
SFX['whiz'] = (-9, 1, lambda: [norm(rush(d, a, b, p, q, s), -1) for d, a, b, p, q, s in ((.20, 6800, 1500, .06, 1.6, 0), (.17, 7600, 1900, .05, 1.9, 1), (.23, 5600, 1200, .075, 1.4, 2))])
SFX['snap'] = (-9, 0, lambda: [fades(norm(hp(guns.near(c, i, .14), 1300) * np.exp(-np.arange(int(.14 * SR)) / SR / .02) + .10 * hp(guns.reflections('D_24P', i, .14), 900)[:int(.14 * SR)], -1), .0002, .07) for c, i in (('T_27P', 0), ('D_32P', 1), ('T_27P', 3))])

# ---- grenades and big things -----------------------------------------------------------------------------------------------
takes('throw', -15, lambda: [[(C('zippo:zipclick', .075, .08, 1.15), 0, -2), (C(mw + ':metal_hit_02', .008, .12, 1.3, lo=3000), .012, -13), (rush(.26, 1500, 700, .13, .9, 3), .08, 0), (C('cloth202:Cloth_04', .08, .2, lo=700), .09, -6)]], end=.36)
takes('bounce', -13, lambda: [
    [(C('metal-impact:clink1_0', .02, .2, .78, lo=200), 0, 0), (C('coin:coin_drop', .47, .08, .7), 0, -3)], [(C('metal-impact:clink3', .02, .18, .75, lo=200), 0, 0), (C('coin:coin_drop', .56, .06, .75), 0, -4)]], end=.20)
def blast(i):
    big = guns.near(('B_24P', 'M_21P')[i], i, .5); big = speed(comp(hp(big, 60), -28, 3, .001, .08), .45); t = np.arange(len(big)) / SR; big = norm(lp(big, 3800) * np.exp(-t / .16), 0)
    roll = C('chunky:Chunky_Explosion', .02 + .3 * i, 1.9, .95, lo=45, hi=3200, r=1.2); tr = np.arange(len(roll)) / SR; roll = norm(roll * np.exp(-tr / .42), 0)
    air = guns.reflections('M_26P', i, 1.4); ta = np.arange(len(air)) / SR; air = norm(lp(hp(speed(air, .7), 180), 3600)[:len(ta)] * np.exp(-ta / .30), 0)
    bits = C(fall_ + (':bfh1_rock_falling_01', ':bfh1_rock_falling_03')[i], 0, .8, .85, lo=900, hi=8000, r=.4)
    snap = guns.near('K_22P', i, .2); snap = norm(comp(hp(snap, 300), -30, 4, .0004, .05) * np.exp(-np.arange(len(snap)) / SR / .05), 0)
    x = mix([(big, 0, 0), (snap, 0, -2), (C('bang25:cannon_02', 0, 1.2, .75, lo=45, hi=5000, r=.8), 0, -3), (roll, .012, -7), (air, .004, -1), (guns.low(78, 30, .20, 1.0), .002, -6), (bits, .42, -21), (bits[::1], .74, -26)], 1.7)
    return guns.level(fades(heard(drive(x / np.abs(x).max(), 2.4), 1.0, 340, 1400, -5), .0003, .8), -11.5)
SFX['boom'] = (-2, 0, lambda: [blast(0), blast(1)])
def flash():
    n = guns.near('K_22P', 0, .4); n = comp(hp(n, 200), -30, 4, .0005, .06); t = np.arange(len(n)) / SR; x = mix([(norm(n * np.exp(-t / .05), 0), 0, 0), (C('flashbang:flash_bang', .01, .8, 1, lo=250, r=.6) * np.exp(-np.arange(int(.8 * SR)) / SR / .15), 0, -4), (guns.low(140, 55, .07, .4), 0, -7)], .85)
    return [guns.level(fades(drive(x / np.abs(x).max(), 2.2), .0002, .4), -12.5)]
SFX['flash'] = (-3, 0, flash)
def smoke():
    x = lp(hp(L('steam:steam hisses - Marker #3')[:int(.95 * SR)], 500), 6500, 1); x = x / np.abs(x).max(); t = np.arange(len(x)) / SR
    return [fades(norm(mix([(x * (np.exp(-t / .5) * .4 + .6), .03, 0), (C('metal-impact:clink2', .015, .08, 1.0), 0, -4)], .95), -1), .001, .45)]
def rocket():
    n = int(1.25 * SR); t = np.arange(n) / SR; x = L('steam:steam hisses - Marker #1'); x = np.resize(x, n); body = lp(hp(x, 140), 2600, 1); body /= np.abs(body).max(); r = C('chunky:Chunky_Explosion', .3, 1.2, 1.2, lo=70, hi=1200, r=.6)
    return [guns.level(fades(drive(norm(mix([(C(cc1 + ':slam_02', .015, .3, 1.2, lo=120, r=.2), 0, -2), (body * np.minimum(1, t / .03) * np.exp(-t / .33), 0, 0), (r * np.exp(-np.arange(len(r)) / SR / .3), .01, -5)], 1.25), 0), 1.8), .0004, .5), -17)]
SFX['rocket'] = (-9, 0, rocket)
SFX['smoke'] = (-13, 0, smoke)
takes('turret_place', -10, lambda: [[(C('metal-impact:thud3', .012, .3, .75), 0, 0), (C('mech:mechanical1', .10, .4, 1.1, lo=120), .14, -2), (C(A, 1.195, .2, 1.05), .50, -4)]], end=.72)
def sentry(i):
    n = guns.near('F_47P', i, .16); t = np.arange(len(n)) / SR; a = guns.reflections('F_41P', i, .16); a = lp(hp(a, 300), 6000) * np.exp(-t / .028)
    return guns.level(fades(drive(norm(peq(mix([(norm(comp(hp(n, 240), -30, 3, .0004, .03) * np.exp(-t / .03), 0), 0, 0), (norm(a, 0), .001, -7), (guns.CLIPS['bolt_near'][i], .03, -24)], .16), 1700, 4, 1), 0), 2), .0002, .06), -22)
SFX['turret_fire'] = (-10, 0, lambda: [sentry(0), sentry(1)])
takes('respawn', -14, lambda: [[(C('cloth202:Cloth_07', .06, .34, lo=700), 0, -5), (C(E3, 13.1, .3, .95), .22, 0), (C('cloth202:Cloth_05', .03, .25, lo=700), .38, -9)]], end=.60, soft=1)

# the strike: somebody beats an iron bar as a warning, then each one is heard coming down
def alarm():
    x = mix([(plate(.30, .78 * (1 + [0, .006, -.005][i % 3]), .10, 500), i * .19 + (.01 if i % 3 == 1 else 0), [-1, 0, -2][i % 3]) for i in range(15)], 2.95); return [norm(fades(x, .0004, .1), -1)]
SFX['strike_siren'] = (-8, 0, alarm)
takes('strike_fall', -8, lambda: [[(rush(.92, 3000, 900, .74, 5.0, s, .5), 0, 0), (rush(.92, 2300, 700, .76, 1.2, 1 - s, .5), 0, -7)] for s in (0, 1)], end=.92, soft=1)

# ---- the blade ---------------------------------------------------------------------------------------------------------------
takes('blade_quick', -13, lambda: [[(rush(.24, 3400, 1100, .07, 1.0, s), 0, 0), (C('swishes:swish-' + n, 0, None, 1.7, lo=200), .02, -5), (C(mw + ':metal_hit_02', .008, .18, k, lo=3500), .06, -21)] for s, n, k in ((0, '9', .9), (3, '7', 1.0))], end=.27, soft=1)
takes('blade_hit', -8, lambda: [
    [(C('impact:qubodupImpactMeat01', .015, .2, .95, lo=120, r=.1), 0, 0), (C('punch:qubodupPunch04', 0, .15, .95), 0, -2), (C(mw + ':metal_hit_02', .008, .15, .85, lo=2500), 0, -13)],
    [(C('impact:qubodupImpactMeat02', 0, .2, .95, lo=120, r=.1), 0, 0), (C('punch:qubodupPunch03', 0, .15, 1.0), 0, -3), (C('cloth202:Velcro_03', .06, .08, lo=700), .01, -8)]], end=.24, fin=lambda x: decay(x, .03, .045))
WIND = .22        # WEAPONS.edge.heavy.wind of core/const.js: the arm goes back, then the cut
takes('blade_heavy', -10, lambda: [[(C('cloth202:Cloth_07', .06, .26, .9, lo=500), 0, -13), (rush(.34, 2300, 600, .10, .9, s), WIND - .10, 0), (C('swishes:swish-' + n, 0, None, 1.15, lo=130), WIND - .07, -4), (C(mw + ':metal_hit_02', .008, .2, k, lo=2500), WIND + .02, -22)] for s, n, k in ((1, '9', .8), (4, '7', .86))], end=WIND + .32, soft=1)
takes('blade_miss', -16, lambda: [[(C(cc2 + ':sfx100v2_stones_03', 0, .10, 1, lo=500), 0, 0), (C(mw + ':hammer_03', .004, .16, .95, lo=1200, r=.12), 0, -5)]], end=.20)

# ---- the interface: small, dry, mechanical -----------------------------------------------------------------------------------
takes('ui_tap', -17, lambda: [[(C('clicks87:click86', 0, .05, .8, lo=300, hi=9000), 0, 0)]], end=.05)
takes('ui_back', -17, lambda: [[(C('clicks87:click26', 0, .07, .85, lo=250, hi=7000), 0, 0)]], end=.07)
takes('ui_buy', -13, lambda: [[(C(R, .645, .12, .95), 0, -5), (C(R, 1.183, .2, .98, lo=150), .10, 0)]], end=.30)
takes('ui_cash', -19, lambda: [[(C('clicks87:click4', 0, .06, 1.0, lo=700), 0, 0)]], end=.055)
takes('ui_deny', -14, lambda: [[(C(mw + ':wood_hit_09', .01, .09, 2.2), 0, 0), (C('clicks87:click26', 0, .07, .7, lo=300), 0, -2), (C(mw + ':wood_hit_09', .01, .11, 1.9), .10, -1), (C('clicks87:click26', 0, .07, .62, lo=300), .10, -3)]], end=.22)
takes('ui_claim', -13, lambda: [[(C('clasp:small_metal_clasp', .13, .05), 0, -5), (C(E3, 13.1, .10, 1), .07, -4), (C(A, 1.195, .25, 1.05, lo=150), .17, 0)]], end=.40)
# the gold button: the same finger, more behind it; a small switch: less
takes('ui_go', -12, lambda: [[(C(R, 1.196, .15, 1.05, lo=150), 0, 0), (C(mw + ':wood_hit_09', .01, .09, 2.0), 0, -4)]], end=.18, tight=1)
takes('ui_switch', -21, lambda: [[(C(cc1 + ':switch_01', .015, .04, 1.1, lo=500, hi=8000), 0, 0)]], end=.04)
# the counting on the results page ends on this
takes('ui_done', -13, lambda: [[(bar(587.3, .55, .20), 0, 0), (bar(880, .5, .14), .004, -9), (C(E3, 8.63, .06, 1.0, lo=900), 0, -8)]], end=.55)
# the lobby: somebody knocks and comes in; ready: a latch goes home; the link is on its way: a sheet of paper leaves
takes('friend_in', -13, lambda: [[(C(cc1 + ':wooden_02', .055, .16, .80, lo=180, hi=5000), 0, 0), (C(cc1 + ':wooden_02', .055, .20, .89, lo=180, hi=5000), .15, -1), (C(mw + ':wood_hit_05', .055, .14, 1.1, lo=160), 0, -5), (C(mw + ':wood_hit_05', .055, .14, 1.22, lo=160), .15, -5)]], end=.40)
takes('friend_ready', -14, lambda: [[(C(cc1 + ':wooden_02', .055, .16, 1.06, lo=200, hi=6000), 0, -3), (C(E3, 8.63, .08, 1.05, lo=300), .085, -2), (C(cc1 + ':wooden_02', .055, .18, 1.33, lo=200, hi=6000), .09, 0)]], end=.30)
takes('link_sent', -19, lambda: [[(C(cc1 + ':paper_02', .01, .24, 1.1, lo=400, hi=9000, r=.12), 0, 0)]], end=.22, soft=1)
takes('beep', -13, lambda: [[(C(mw + ':wood_hit_09', .01, .12, 1.9, lo=200), 0, 0), (C('clicks87:click79', .01, .08, 1, lo=400), 0, -3)]], end=.12, tight=1)


# ---- news of the match: drums and struck wood and metal, no melody ------------------------------------------------------------
def bar(f, dur, tau=.18, bright=.35):
    """A struck wooden bar: the note, its fourth partial, and the recorded knock of the stick."""
    t = np.arange(int(dur * SR)) / SR; x = np.sin(2 * np.pi * f * t) * np.exp(-t / tau) + bright * np.sin(2 * np.pi * f * 3.93 * t) * np.exp(-t / (tau * .25)) + .12 * np.sin(2 * np.pi * f * 2 * t) * np.exp(-t / (tau * .6))
    return norm(x * np.minimum(1, t / .0012) * np.clip((dur - t) / .10, 0, 1) + .5 * mix([(C(mw + ':wood_hit_09', .01, .08, 2.0), 0, 0)], dur), 0)
def drum(k=.62, dur=.8):
    return norm(mix([(C('punch:qubodupPunch02', 0, .4, k, lo=45, r=.3), 0, 0), (C(cc2 + ':sfx100v2_wood_hit_02', 0, .3, k * 1.1, lo=50, r=.2), 0, -2), (C(mw + ':wood_hit_09', .01, .2, k * 2.2, r=.15), 0, -7), (C(cc1 + ':slam_02', .015, .5, .8, lo=300, hi=2500, r=.4), .002, -10)], dur), 0)
def air_chord(fs, dur, rise, tau, cut_):
    """Bowed air: soft, slightly beating partials that swell and close."""
    t = np.arange(int(dur * SR)) / SR; x = sum(np.sin(2 * np.pi * f * (1 + d) * t + i) * (1 / (h ** 1.6)) for i, f in enumerate(fs) for d in (-.0016, .0019) for h in (1,)) + sum(.30 * np.sin(2 * np.pi * f * 2 * t + i) + .16 * np.sin(2 * np.pi * f * 3 * t + 2 * i) for i, f in enumerate(fs))
    return norm(lp(x * np.minimum(1, t / rise) * np.exp(-np.maximum(0, t - rise) / tau), cut_), 0)
takes('go', -8, lambda: [[(drum(.7, .6), 0, 0), (C('metal-impact:bong1', .02, .6, .8, lo=250, r=.5), .002, -9)]], end=.62)
takes('zone_cap', -12, lambda: [[(bar(440, .5), 0, -2), (bar(587.3, .5), .13, 0)]], end=.55)
takes('zone_lost', -12, lambda: [[(bar(392, .5), 0, 0), (bar(293.7, .6), .15, 0)]], end=.65)
takes('level_up', -11, lambda: [[(drum(.8, .5), 0, -3), (bar(587.3, .5), .0, -4), (bar(880, .8, .26), .16, -3), (air_chord((293.7, 440, 587.3), .95, .12, .35, 2600), .05, -8)]], end=.95)
takes('win', -8, lambda: [[(drum(.62, .8), 0, 0), (drum(.7, .7), .20, -4), (air_chord((293.7, 440, 587.3, 740, 880), 1.5, .16, .34, 3600), .20, -2), (bar(587.3, .8, .3), .20, -10), (C('metal-impact:bong1', .02, .9, .7, lo=300, r=.7), .20, -14)]], end=1.7, fin=lambda x: heard(x, 1.0, 380, 1400, -5))
takes('lose', -9, lambda: [[(drum(.55, .9), 0, 0), (air_chord((293.7, 349.2, 440, 587.3), 1.5, .10, .36, 2400), .03, -2)]], end=1.55, fin=lambda x: heard(x, 1.3, 380, 1300, -6))
# the menu: night air over the yard, a long way from anything, and once in a while a door in the distance. The game
# lays the end of it over the beginning.
def bed():
    n = int(12.4 * SR); x = speed(L(cc2 + ':sfx100v2_loop_ambient_04'), .78)[:n]; w = speed(L(cc2 + ':sfx100v2_loop_highway'), .8)[int(4.2 * SR):][:n]
    x = lp(hp(x, 170), 1500, 2); w = lp(hp(w, 260), 1900, 2); r = lambda y: y / np.sqrt(np.mean(y ** 2)); far_ = lp(C(cc1 + ':door_close_03', .01, .4, .7, lo=90, hi=700, r=.3), 600)
    return [norm(mix([(r(x) * .1, 0, 0), (r(w) * .1, 0, -9), (far_, 3.1, -13), (far_, 3.42, -17), (far_, 8.8, -16)], 12.4), -1)]
SFX['mus_menu'] = (-12, 1, bed)


def coding(id, soft):
    """Kilobits and samples a second of an id: what there is in it to keep. takes.js decodes the dull ones at the same rate."""
    if id == 'mus_menu': return 24, 16000
    if id[:4] in ('tail', 'far_') or id == 'heartbeat': return 32, 22050
    if id.startswith('shot_'): return (96 if id[5:] in guns.GUNS_Q else 112), 44100
    return (40 if id in ('lose', 'win', 'strike_siren') else 48 if id in ('boom', 'drop', 'go') else 64 if soft or id[:4] == 'mid_' else 80), 44100
def encode(x, path, rate, sr=44100):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-ar', str(sr), '-c:a', 'libmp3lame', '-b:a', f'{rate}k', '-compression_level', '0', '-write_xing', '0', '-id3v2_version', '0', '-map_metadata', '-1', path], input=x.astype(np.float32).tobytes(), check=True)
    return open(path, 'rb').read()


RATE = (44100, 32000, 22050, 16000)
def head(x, b):
    """[milliseconds from the first sample of a take to the first that comes within half of its peak, in the decoded MP3].
    Every decoder puts its own silence in front, and the coder smears an attack over the milliseconds before it: with
    this the game finds the true start to the sample and throws the smear away. Where half of the peak is a near thing (one
    wave just under it, a later one just over it: another decoder or rate might pick the other) a surer share is taken and written behind."""
    y = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'mp3', '-i', '-', '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], input=b, capture_output=True, check=True).stdout; y = np.frombuffer(y, np.float32).astype(np.float64)
    n = min(len(x), int(1.2 * SR)); c = signal.fftconvolve(y[:n + 9600], x[:n][::-1]); at = int(np.argmax(c[n - 1:n - 1 + 9600])); ys = [np.abs(signal.resample_poly(y, r, SR)) if r != SR else np.abs(y) for r in RATE]
    def when(f): v = [int(np.argmax(z >= f * g * z.max())) / r * 1000 for z, r in zip(ys, RATE) for g in (.88, 1, 1.12) if f * g < 1]; return max(v) - min(v), v[1]
    w = {f: when(f) for f in (.5, .4, .3, .22, .62, .75, .16)}; f = next((f for f in w if w[f][0] < .4), min(w, key=lambda k: w[k][0])); r = [round(w[f][1] - at / SR * 1000, 2)]; return r if f == .5 else r + [f]


def main():
    global MORE
    p = argparse.ArgumentParser(); [p.add_argument('--' + n) for n in ('lib', 'more', 'out', 'wav', 'only')]; a = p.parse_args(); MORE, guns.LIB = a.more, a.lib; clips()
    out, secs, size = {}, 0, 0; only = a.only and a.only.split(',')
    with tempfile.TemporaryDirectory() as d:
        for id, (pk, soft, fn) in SFX.items():
            if only and id not in only: continue
            tk = fn(); row = []; loud = [momentary(x) for x in tk]
            if not id.startswith('shot_'): tk = [x * lin(min(0, min(loud) + 1 - m)) for x, m in zip(tk, loud)]              # takes of one sound are about equally loud
            if not id.startswith('shot_'): top = max(np.abs(x).max() for x in tk); tk = [x * lin(-1) / top for x in tk]             # the loudest one meets the design peak
            for i, x in enumerate(tk):
                assert np.isfinite(x).all() and np.abs(x).max() <= 1, id
                if a.wav: os.makedirs(a.wav, exist_ok=True); x.astype(np.float32).tofile(d + '/x'); subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', d + '/x', f'{a.wav}/{id}_{i}.wav'], check=True)
                b = encode(np.concatenate([x, np.zeros(1400)]), d + '/x.mp3', *coding(id, soft)); row.append([round(len(x) / SR, 3), base64.b64encode(b).decode(), *head(x, b)]); secs += len(x) / SR; size += len(b)
            out[id] = [pk, soft, row]; print(f'{id:13} pk {pk:6.1f}  ' + '  '.join(f'{len(x) / SR:.2f}s M{momentary(x):6.1f} c{centroid(x):5.0f}' for x in tk))
    if a.out:
        body = ',\n'.join(f'{json.dumps(k)}:{json.dumps(v, separators=(",", ":"))}' for k, v in out.items())
        js = '// Made by tools/sfx/make.py from CC0 recordings (tools/sfx/SOURCES.txt). id: [design peak dB, soft start, [[seconds, mp3, ms to the first sample of half the peak (or of the share that follows)], ...]]\nwindow.PT_SFX = {\n' + body + '\n};\nif (window.PT_SFX_READY) window.PT_SFX_READY();\n'
        open(a.out, 'w').write(js); print(f'{len(out)} ids, {secs:.1f} s, mp3 {size / 1e6:.3f} MB, pack {len(js) / 1e6:.3f} MB, decoded {secs * 44100 * 4 / 1e6:.1f} MB')


if __name__ == '__main__': main()
