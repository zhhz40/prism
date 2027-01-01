// Prism Tag - what colour is their top? (SPEC 11.2.1, "The colour of the tops") With three friends or more the phones alone often cannot say who stands in the sights. So everybody says once an evening what
// colour their top is (ui/screens.js); only its number, 0 to 7, goes to the others. The looks read the colour back from the chest in the picture (vision.js), and it is one more weight in who is who
// (sights.js). Nothing in here sees a canvas: numbers in, numbers out.
import { clamp } from '../core/util.js';
import { Store } from '../core/store.js';

const NUM = ['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'], EVENING = 6 * 3600e3;
/** A number from somewhere else -> 0 to 7, or -1: not said. */
export const cleanTop = (v) => (Number.isInteger(v) && v >= 0 && v < 8 ? v : -1);
export const Tops = {
  /** What a player sees, and what it is called in a sentence; orange counts as yellow and purple as pink, for that is how the lamps and the cameras see them. */
  names: ['Black', 'White', 'Grey', 'Red', 'Yellow or orange', 'Green', 'Blue', 'Pink or purple'], words: ['black', 'white', 'grey', 'red', 'yellow or orange', 'green', 'blue', 'pink or purple'],
  /** Three of us or more, and somebody else has said a colour: the looks read it (client.js). */
  on: false,
  /** What I said this evening: 0 to 7; -1: I would not say; null: nobody has asked yet. */
  mine(now = Date.now()) { const s = Store.get('top', null); return s && typeof s === 'object' && now >= s.t && now - s.t < EVENING ? cleanTop(s.c) : null; },
  say(c, now = Date.now()) { Store.set('top', { c: cleanTop(c), t: now }); },
};
/** The one line the lobby says about it: how many wear the same. '': nobody, or there are only two of us. */
export function sameTops(players) {
  const n = new Array(8).fill(0); let all = 0; for (const p of players) if (!p.bot) { all++; const c = cleanTop(p.top); if (c >= 0) n[c]++; }
  const most = Math.max(...n); return all > 2 && most > 1 ? NUM[Math.min(most, 8)] + ' of you wear ' + Tops.words[n.indexOf(most)] + '. A jacket or a cap helps.' : '';
}

/** Where their top is in a box (shares of the cut) -> out [x, y, w, h]: the middle of the width; under the head, which fills the more of a box the wider it is for its height (head and shoulders), and nothing of it where the cut begins below it. */
export function chestOf(x, y, w, h, out) {
  const s = w / h, a = clamp(s - 0.45, 0, 0.5); let y0 = 0.22 + a, y1 = Math.min(0.98, y0 + 0.28); if (y < 0.02 && s < 0.6) { y0 = 0.13; y1 = 0.4; }
  out[0] = Math.max(0, x + 0.3 * w); out[1] = Math.max(0, y + y0 * h); out[2] = Math.min(1, x + 0.7 * w) - out[0]; out[3] = Math.min(1, y + y1 * h) - out[1]; return out;
}

/* A small net, learned from 668 tops in free photographs, each by day, in the shade, by lamp light and at night with a phone's noise. Of every dot of the chest: its colour, the colour and the brightness of the whole cut (that is the light
 * of the place), and where in the chest it is -> eight likelihoods, and how much this dot counts (skin, hair and straps less). */
const IN = 10, H = 10, E = 0.04;
const W1 = [1.63, -1.32, -.75, .29, -.59, 1.28, -.55, -.14, .1, -.04, 1.05, .7, .26, .45, -.08, -.25, -.25, -.83, .06, .41, -1.65, -1.87, .17, .36, -.01, .64, .15, .97, .1, .29, -1.23, -.88, -.68, -.61, 1.07, 1.31, .72, -.36, .37, .4, .43, 1.62, .74, -.42, .41, 1.11, .29, -.01, .33, .42, -2.31, -.15, .51, .47, .13, -1.4, .22, -.05, -.34, -.03, -1.93, .83, .51, -.96, -.27, -1.12, -.18, .24, -.14, -.25, -.42, 2.39, .3, -.45, .37, .38, -.09, -.11, -.13, -.39, 2.45, -.15, -.71, .33, -.59, 1.01, .21, 1.32, -.08, -.19, 0, 2.34, 1.56, -.62, .44, -.71, .3, .27, -.21, -.34], B1 = [-1.53, -1.13, -.63, 1.1, -.43, -.53, -.75, -.09, .3, .51];
const W2 = [.16, 1.98, -1.04, -1.19, -1.5, 1, 1.37, -2.33, -1.87, .06, -1.52, -1.26, .86, 1.59, 2.42, -1.35, -1.65, 1.3, -.93, -.64, -.99, -.8, -1.5, 2.07, -1.36, -.28, .32, .04, -.15, 1.59, 1.63, 1.56, -.92, -2.15, .66, -1.24, -1.15, -1.45, 1.08, 1.41, 2.03, .71, 1.12, .6, -1.21, -1.75, -1.15, -1.45, 1.8, -2.7, -.53, -1.77, 2.13, -.87, -1.4, 2.41, -.26, -1.42, -1.37, -.57, -.76, -.91, -.46, .04, 1.22, 1.85, 2.28, 2.97, -1.94, .96, -2.14, 1.06, -1.41, .18, 1.54, -1.93, -.27, 2.05, 2.91, .47, 1.54, 2.05, 1.22, .67, 1.07, .95, .92, .14, .3, -.12], B2 = [.31, .06, -.04, -.49, .14, -.16, -.01, -.45, 0];
const X = new Float64Array(IN), Z = new Float64Array(9), Y = new Float64Array(H), LU = new Float64Array(64), P = new Float64Array(8), lu = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** px: 16 x 8 dots (RGBA), the chest left and the whole cut right -> out: how likely each of the eight is (they add up to 1). */
export function readTop(px, out) {
  let mr = 0, mg = 0, mb = 0; for (let i = 0; i < 64; i++) { const o = ((i >> 3) * 16 + 8 + i % 8) * 4, r = px[o] / 255, g = px[o + 1] / 255, b = px[o + 2] / 255; mr += r / 64; mg += g / 64; mb += b / 64; LU[i] = lu(r, g, b); }
  LU.sort(); const su = Math.log((mr + E) / (mg + E)), sv = Math.log((mb + E) / (mg + E)), sy = Math.log(lu(mr, mg, mb) + E), sx = Math.log(LU[57] + E); let all = 0; P.fill(0);
  for (let i = 0; i < 64; i++) {
    const o = ((i >> 3) * 16 + i % 8) * 4, r = px[o] / 255, g = px[o + 1] / 255, b = px[o + 2] / 255, y = Math.log(lu(r, g, b) + E);
    X[0] = 2 * Math.log((r + E) / (g + E)); X[1] = 2 * Math.log((b + E) / (g + E)); X[2] = 2 * su; X[3] = 2 * sv; X[4] = y - sy; X[5] = y - sx; X[6] = y + 1; X[7] = sy + 1; X[8] = (i >> 3) / 3.5 - 1; X[9] = Math.abs(i % 8 / 3.5 - 1);
    for (let j = 0; j < H; j++) { let v = B1[j]; for (let k = 0; k < IN; k++) v += W1[j * IN + k] * X[k]; Y[j] = Math.tanh(v); }
    let sum = 0; for (let j = 0; j < 9; j++) { let v = B2[j]; for (let k = 0; k < H; k++) v += W2[j * H + k] * Y[k]; Z[j] = Math.exp(v); if (j < 8) sum += Z[j]; }
    all += Z[8]; for (let j = 0; j < 8; j++) P[j] += Z[8] * Z[j] / sum;
  }
  for (let j = 0; j < 8; j++) out[j] = P[j] / all; return out;
}

const TRUST = 1.3, ERR = 0.12;      // tried on whole matches played in numbers, with the mistakes the readings of the photographs made; ERR: so often a reading says nothing at all
/** How much more likely (logarithm) does what the looks have read (dye) make somebody who said `top`? Nothing read, or nothing said: 0. */
export const wears = (dye, top) => (dye && cleanTop(top) >= 0 ? TRUST * Math.log((1 - ERR) * 8 * dye[top] + ERR) : 0);
