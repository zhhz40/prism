// Who gives way when a phone gets hot or slow (SPEC 14.13). Pure logic, no page. Three things take most of the work in the real world: the search for friends (client/vision.js), the picture (its
// sharpness, the effects, the picture at night) and real cover (src/room). Each has its own way to need less; when, is decided here and nowhere else.
//   What matters most gives way last: finding friends, then the picture, then real cover.
//   Hot: one thing for every step of the governor's heat, and with the first one the last touch over the camera picture. Real cover looks a quarter as often; it rests for this match; the picture gets smaller and the night picture simple; the search looks half as often; a quarter.
//   Nothing here leaves a frame out: every one the browser hands out is drawn, and what gives way is work, never pictures.
//   Slow: who makes the frames late gives way. A frame in which the depth network worked is judged by its own pace alone (room/pace.js), every other one by the governor and the night picture. Before those
//   take away what one sees at once (the last effects, the night picture's canvas), and when the governor has no step left, real cover goes, whoever is at fault.
//   60 a second is what everybody is measured by. What a faster screen shows beyond that is never paid for with real cover.
//   After a step of the governor real cover measures anew, after a step of the night picture both do: the frames from before it count against nobody else. Without real cover the governor
//   does not wait for the night picture; and the night picture's canvas, which does not come back in the match, waits until a step of the governor has shown what it helps (canvas).
const JUDGED = 3;                                                     // s after a step until it is known what it helped
const WHOLE = 8, FEW = 1.04, GAIN = 0.25;                             // real cover at work: s over which all beats are looked at, those with the network's work among them; so much longer than wanted are too few; the share of what was missing that a step has to bring
const LEFT = 2;                                                       // steps real cover has: less, none
export function makeOrder() {
  let works = false, was = false, gone = false, told = false, why = '', G = null, clock = 0, stepAt = -99, all = [0, 0], tried = null, gave = null;      // gave: the steps of the picture that went for the network: { from, to }
  const O = {
    cover: 0,                        // 0 as it is | 1 it looks a quarter as often | 2 it rests for this match
    picture: 0,                      // 0 | 1 a tenth fewer pixels, the night picture in its simple way | 2 two tenths fewer
    finder: 0,                       // 0 | 1 | 2: Vision.calm
    plain: false,                    // the last touch over the camera picture (finish.js: a copy of the whole picture and four passes in every frame, for a softness one has to look for) rests at the first sign of heat
    own: true,                       // this frame says something about the picture: the network did not work in it, and the governor is not trying something out
    /** A match begins: what rested in the last one may try again. */
    start() { gone = told = false; why = ''; stepAt = -99; all = [0, 0]; tried = gave = null; },
    /** Asked right before the picture loses what one sees at once. -> true: real cover went instead, look again */
    spare() { if (!works || gone) return false; gone = true; why = 'slow'; return true; },
    /** The same for the night picture before its canvas goes for the plain filter: also true while the governor's first steps, fewer pixels that hardly show, are still being tried */
    canvas() { return O.spare() || clock - stepAt < JUDGED && G.tier < 2; },
    /** Every drawn frame: ms its length, work the script's share of it. room: { works, busy, calm, wish, give(why), settle() } or null (it is told rate: what the game aims for, and hush: no look just now, the governor is trying something out); wish: the player has just switched it on again himself, that is another try. -> what changed, or '' */
    frame(gov, room, ms, now, work) {
      if (room && room.wish) { room.wish = false; gone = told = false; }
      G = gov; clock = now; works = !!room && room.works; const busy = works && room.busy, mine = !(busy || was); gov.busy = !mine; was = busy;
      const any = works || gone; gov.most = any ? LEFT + 3 : 3; gov.spare = O.spare;
      let what = gov.sample(mine ? ms : 0, now, work); if (what || !works || gov.asking) all = [0, 0]; else if (ms > 0 && ms < 250) what = O.over(gov, room, ms, now); if (gave && !works && !what) what = O.back(gov, now); const n = gov.heat; O.own = mine && !gov.asking; if (works) { room.rate = gov.aim; room.hush = !!gov.asking; } const m = any ? n - LEFT : n, p = O.picture, f = O.finder;
      O.cover = any ? Math.min(n, LEFT) : 0; O.picture = m < 1 ? 0 : m > 1 ? 2 : 1; O.finder = m < 2 ? 0 : m > 2 ? 2 : 1; O.plain = n > 0;
      if (works) { room.calm = O.cover > 0 ? 2 : 0; if (O.cover >= LEFT && !gone) { gone = true; why = 'hot'; } if (gone) { room.give(why); works = was = false; if (!told) { told = true; stepAt = now; gov.settle(now, 1.5); } } }
      if (what && what !== 'heat') stepAt = now; if (what && works) room.settle(); return what || (p !== O.picture || f !== O.finder ? 'order' : '');
    },
    /** Neither the governor nor the network's own pace finds a fault (alone: it does, and looks less), and still too few pictures come: it is both together. If the network has a part in it, it looks half as often first: nobody sees that. Then the picture gives way, a step at a time; what brings nothing is taken back, and the network looks still less. */
    over(gov, room, ms, now) {
      all[0] += ms; all[1]++; if (all[0] < WHOLE * 1000) return ''; const mean = all[0] / all[1], due = 1000 / gov.aim, was = tried; all = [0, 0]; tried = null;
      if (was && was.tier === gov.tier && was.due === due && was.mean - mean < GAIN * (was.mean - due)) {
        if (was.n < 2) { const more = gov.press(now, mean); if (more) { if (more === 'tier') { tried = { ...was, tier: gov.tier, n: 2 }; if (gave) gave.to = gov.tier; } return more; } }      // a screen shows whole beats: what one step does not show, two may
        const back = room.less && room.less() ? O.back(gov, now) : ''; if (back) return back; if (gave) gave = gave.from < was.from ? { from: gave.from, to: was.from } : null; return gov.unpress(now, was.from);
      }
      if (mean < FEW * due || room.alone || (room.less && room.less(1))) return ''; const from = gov.tier, what = gov.thirty ? '' : gov.press(now, mean); if (what === 'tier') { tried = { mean, due, from, tier: gov.tier, n: 1 }; gave = { from: gave && gave.to === from ? gave.from : from, to: gov.tier }; } if (!what && room.less) room.less(); return what;
    },
    /** The network looks less from now on, or not at all: what the picture gave way for it comes back, if nothing else went since. */
    back(gov, now) { const g = gave; gave = tried = null; return g && g.from < g.to && gov.tier === g.to && !gov.heat ? gov.unpress(now, g.from) : ''; },
    /** The night picture took a step of its own. */
    stepped(gov, room, now) { if (!works) return; gov.settle(now, 1.5); room.settle(); },
  };
  return O;
}
