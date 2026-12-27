// Who gives way when a phone gets hot or slow (SPEC 14.13). Pure logic, no page. Three things take most of the work in the real world: the search for friends (client/vision.js), the picture (its
// sharpness, the effects, the picture at night) and real cover (src/room). Each has its own way to need less; when, is decided here and nowhere else.
//   What matters most gives way last: finding friends, then the picture, then real cover.
//   Hot: one thing for every step of the governor's heat, and with the first one the last touch over the camera picture. Real cover looks a quarter as often; it rests for this match; the picture gets smaller and the night picture simple; the search looks half as often; a quarter.
//   Slow: who makes the frames late gives way. A frame in which the depth network worked is judged by its own pace alone (room/pace.js), every other one by the governor and the night picture. Before those
//   take away what one sees at once (30 frames a second, the last effects, the night picture's canvas) real cover goes, whoever is at fault.
//   On a screen of 120 pictures a second where the network makes it stutter the game goes to an even 60 first, for as long as real cover is at work (slower).
//   After a step of the governor real cover measures anew, after a step of the night picture both do: the frames from before it count against nobody else. Without real cover the governor
//   does not wait for the night picture; and the night picture's canvas, which does not come back in the match, waits until a step of the governor has shown what it helps (canvas).
const JUDGED = 3;                                                     // s after a step until it is known what it helped
const LEFT = 2;                                                       // steps real cover has: less, none
export function makeOrder() {
  let works = false, was = false, gone = false, told = false, why = '', G = null, clock = 0, stepAt = -99;
  const O = {
    cover: 0,                        // 0 as it is | 1 it looks a quarter as often | 2 it rests for this match
    picture: 0,                      // 0 | 1 a tenth fewer pixels, the night picture in its simple way | 2 two tenths fewer
    finder: 0,                       // 0 | 1 | 2: Vision.calm
    plain: false,                    // the last touch over the camera picture (finish.js: a copy of the whole picture and four passes in every frame, for a softness one has to look for) rests at the first sign of heat
    own: true,                       // this frame says something about the picture: the network did not work in it, and it is no question whether the browser holds the page at 30 (governor.js)
    /** A match begins: what rested in the last one may try again. */
    start() { gone = told = false; why = ''; stepAt = -99; },
    /** Asked right before the picture loses what one sees at once. -> true: real cover went instead, look again */
    spare() { if (!works || gone) return false; gone = true; why = 'slow'; return true; },
    /** The same for the night picture before its canvas goes for the plain filter: also true while the governor's first steps, fewer pixels that hardly show, are still being tried */
    canvas() { return O.spare() || clock - stepAt < JUDGED && G.tier < 2; },
    /** The network makes the game stutter (room/pace.js): fewer frames, evenly, instead of a worse real cover? -> true: that is done */
    slower() { return works && !gone && G.halve(clock); },
    /** Every drawn frame: ms its length, work the script's share of it. room: { works, busy, calm, wish, give(why), settle() } or null (it is told rate and slower); wish: the player has just switched it on again himself, that is another try. -> what changed, or '' */
    frame(gov, room, ms, now, work) {
      if (room && room.wish) { room.wish = false; gone = told = false; }
      G = gov; clock = now; works = !!room && room.works; if (works) { room.rate = gov.rate; room.slower = O.slower; } else gov.top = Infinity; const busy = works && room.busy, mine = !(busy || was); O.own = mine && !gov.unsure && !gov.wide; gov.busy = busy; was = busy;
      const any = works || gone; gov.most = any ? LEFT + 3 : 3; gov.spare = O.spare;
      const what = gov.sample(mine ? ms : 0, now, work), n = gov.heat, m = any ? n - LEFT : n, p = O.picture, f = O.finder;
      O.cover = any ? Math.min(n, LEFT) : 0; O.picture = m < 1 ? 0 : m > 1 ? 2 : 1; O.finder = m < 2 ? 0 : m > 2 ? 2 : 1; O.plain = n > 0;
      if (works) { room.calm = O.cover > 0 ? 2 : 0; if (O.cover >= LEFT && !gone) { gone = true; why = 'hot'; } if (gone) { room.give(why); works = was = false; if (!told) { told = true; stepAt = now; gov.settle(now, 1.5); } } }
      if (what && what !== 'heat') stepAt = now; if (what && works) room.settle(); return what || (p !== O.picture || f !== O.finder ? 'order' : '');
    },
    /** The night picture took a step of its own. */
    stepped(gov, room, now) { if (!works) return; gov.settle(now, 1.5); room.settle(); },
  };
  return O;
}
