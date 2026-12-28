// E2E for src/client/input.js against demo/input.demo.js (a stand-in HUD, Client and menu around the real Input).
//   node test/e2e/input.cjs [--only landscape,rotated,desktop,fallback,devices] [--keep]
// Real multi-touch goes in through CDP Input.dispatchTouchEvent, mouse and keys through Playwright. The rig runs
// Input.update() only when the test calls tick(), so "exactly one frame" is asserted frame by frame.
const path = require('path');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');

const MOUSE_DEG = 0.08, DRAG_DEG = 0.14;
const GADGETS = ['shield', 'flash', 'nade', 'rocket', 'turret', 'strike'];

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const results = [];
let group = '';
function check(name, cond, detail) {
  results.push({ group, name, ok: !!cond });
  if (!cond) console.log(`  FAIL [${group}] ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
}
const near = (a, b, eps = 1e-6) => typeof a === 'number' && Math.abs(a - b) <= eps;
const quiet = (s) => s.mx === 0 && s.mz === 0 && s.lookX === 0 && s.lookY === 0 && !s.fire && !s.ads && !s.reload && !s.swap && s.slot === null && !s.zoom && !s.inspect && s.gadget === null && !s.board && !s.pause;

/** One page of the rig plus helpers. Coordinates given to the helpers are STAGE px. */
async function openRig(browser, srv, { w, h, touch, query = '' }) {
  const { page, errors, logs } = await newPage(browser, { w, h, touch, lock: true });
  await page.goto(`${srv.url}/.tmp/input.html?test=1&${query}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await page.evaluate(() => { window.__demo.auto = false; window.__demo.client = false; });
  const cdp = await page.context().newCDPSession(page);
  const fingers = new Map();
  const rig = { page, errors, logs, rot: 0, W: w, w: 0, h: 0 };
  rig.sync = async () => Object.assign(rig, await page.evaluate(() => ({ rot: window.__pt.View.rot, W: window.innerWidth, w: window.__pt.View.w, h: window.__pt.View.h })));
  rig.client = (p) => (rig.rot ? { x: rig.W - p.y, y: p.x } : { x: p.x, y: p.y });
  rig.settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
  /** Waits (up to 5 s) for something the browser does in its own time; resolves to whether it happened. */
  rig.until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 5000, polling: 20 }).then(() => true, () => false);
  // Chromium's Input.dispatchTouchEvent (probed on this build): touchStart/touchMove list every finger that is down;
  // touchEnd with points lifts exactly those fingers; touchEnd / touchCancel with [] ends every finger.
  const send = async (type, list) => {
    const touchPoints = list.map(([id, p]) => ({ ...rig.client(p), id, radiusX: p.r || 7, radiusY: p.r || 7, force: 1 }));
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await rig.settle();
  };
  rig.down = (id, x, y, r) => { fingers.set(id, { x, y, r }); return send('touchStart', [...fingers]); };
  rig.move = (id, x, y) => { fingers.set(id, { x, y }); return send('touchMove', [...fingers]); };
  rig.up = (id) => { const p = fingers.get(id); fingers.delete(id); return send('touchEnd', fingers.size ? [[id, p]] : []); };
  rig.cancel = () => { fingers.clear(); return send('touchCancel', []); };
  rig.lift = async () => { if (fingers.size) { fingers.clear(); await send('touchEnd', []); } };
  rig.tap = async (id, x, y) => { await rig.down(id, x, y); await rig.up(id); };
  rig.tick = (n = 1, dt = 1 / 60) => page.evaluate(([a, b]) => window.__demo.tick(a, b), [n, dt]);
  rig.now = async () => (await rig.tick(1))[0];
  /** Stage-px centre of an element. */
  rig.at = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return window.__pt.View.point(r.left + r.width / 2, r.top + r.height / 2); }, sel);
  rig.eval = (fn, arg) => page.evaluate(fn, arg);
  rig.play = async (on) => { await page.evaluate((v) => window.__demo.setPlay(v), on); await rig.sync(); };
  rig.reset = async () => {       // back to a clean play state between cases
    await rig.lift();
    await page.evaluate(() => { const { G, mods } = window.__pt; window.__demo.setPlay(false); window.__demo.setPlay(true); Object.assign(G.cfg, { sens: 1, adsSens: 0.6, invertY: false, haptics: true, scopeTap: false }); G.pose.ok = false; G.pose.turn = null; G.self.ads = 0; G.self.adsOn = false; G.self.zoomLv = 0; G.self.slots = ['pulse', 'scatter']; G.self.weapon = 'pulse'; G.role = null; G.world = 'sim'; window.__demo.pauseCalls.length = 0; return mods.Input.mode; });
    await rig.sync(); await rig.tick(2);
  };
  rig.shot = (name) => page.screenshot({ path: path.join(ROOT, 'shots', name) });
  await rig.sync();
  return rig;
}

// ------------------------------------------------------------------------------------------------ touch
async function touchSuite(r, label) {
  const g = (name) => { group = `${label}: ${name}`; };
  const fire = await r.at('#dmFire'), zone = { x: 130, y: r.h - 120 }, sky = { x: Math.round(r.w * 0.56), y: Math.round(r.h * 0.4) };

  g('no joystick');
  // The owner's rule: the play screen has no joystick. On the range the player's own steps walk (G.pose.steps).
  await r.reset();
  await r.down(1, zone.x, zone.y); await r.move(1, zone.x, zone.y - 80);
  let s = await r.now();
  check('a thumb pushed up on the left side walks nowhere', s.mx === 0 && s.mz === 0, s);
  check('...and nothing is drawn under it', await r.eval(() => !document.querySelector('#stick, #stickZone')));
  await r.lift();

  g('no finger aim');
  // On a phone the phone itself is the aim (SPEC 6.5): a finger on the glass never turns the view, not even before the
  // phone's motion is live (it is not live here: G.pose.ok is false in this suite until the motion group).
  await r.reset();
  await r.down(2, sky.x, sky.y); s = await r.now();
  check('touching the view looks nowhere', s.lookX === 0 && s.lookY === 0, s);
  await r.move(2, sky.x + 50, sky.y); s = await r.now();
  check('a drag on the glass does not aim', s.lookX === 0 && s.lookY === 0, s);
  await r.move(2, sky.x + 50, sky.y - 30); const drags = [await r.now()]; await r.move(2, sky.x - 150, sky.y + 40); drags.push(await r.now());
  check('...up, down or back, slow or fast', drags.every((x) => x.lookX === 0 && x.lookY === 0), drags.map((x) => [x.lookX, x.lookY]));
  await r.eval(() => { window.__pt.G.cfg.invertY = true; window.__pt.G.cfg.sens = 2.5; });
  await r.move(2, sky.x + 60, sky.y - 20); s = await r.now();
  check('...whatever the look settings say', s.lookX === 0 && s.lookY === 0, s);
  await r.eval(() => { window.__pt.G.cfg.invertY = false; window.__pt.G.cfg.sens = 1; });
  await r.down(3, sky.x - 100, sky.y + 60); await r.move(3, sky.x - 60, sky.y + 60); await r.move(2, sky.x + 90, sky.y - 20); s = await r.now();
  check('...and two fingers do not either', s.lookX === 0 && s.lookY === 0, s);
  await r.lift();

  g('fire');
  await r.reset();
  await r.down(3, fire.x, fire.y); s = await r.now();
  check('fire is held from the first frame', s.fire === true, s);
  check('pressed control is marked [data-held]', await r.eval(() => document.getElementById('dmFire').hasAttribute('data-held')));
  s = (await r.tick(5))[4];
  check('fire stays held', s.fire === true, s);
  await r.move(3, fire.x - 40, fire.y - 15); s = await r.now();
  check('a thumb sliding on Fire fires and does not aim', s.fire === true && s.lookX === 0 && s.lookY === 0, s);
  await r.move(3, fire.x - 300, fire.y - 100); s = await r.now();
  check('far off the button it still fires, and still does not aim', s.fire === true && s.lookX === 0 && s.lookY === 0, s);
  await r.up(3); s = await r.now();
  check('release stops fire', s.fire === false, s);
  check('[data-held] is cleared', await r.eval(() => !document.querySelector('[data-held]')));
  await r.down(3, fire.x - 8, fire.y); await r.down(4, fire.x + 8, fire.y); await r.up(3); s = await r.now();
  check('two fingers on fire: lifting one keeps firing and keeps the control marked', s.fire === true && await r.eval(() => document.getElementById('dmFire').hasAttribute('data-held')), s);
  await r.up(4); s = await r.now();
  check('...lifting the other stops', s.fire === false && await r.eval(() => !document.querySelector('[data-held]')), s);
  await r.tap(3, fire.x, fire.y);
  const quick = await r.tick(2);
  check('a tap shorter than a frame still fires for exactly one frame', quick[0].fire === true && quick[1].fire === false, quick);

  g('multi-touch');
  await r.reset();
  await r.down(1, zone.x, zone.y); await r.down(2, sky.x, sky.y); await r.down(3, fire.x, fire.y);
  await r.move(1, zone.x, zone.y - 80); await r.move(2, sky.x + 20, sky.y); await r.move(3, fire.x, fire.y - 10); s = await r.now();
  check('fire works beside two other fingers, and neither of them moves or looks', s.mx === 0 && s.mz === 0 && s.lookX === 0 && s.lookY === 0 && s.fire === true, s);
  await r.shot(`input-${label}-combo.png`);
  await r.up(2); await r.up(1); s = await r.now();
  check('lifting the other fingers leaves fire alone', s.fire === true && s.lookX === 0, s);
  await r.move(3, fire.x - 20, fire.y - 10); s = await r.now();
  check('the fire thumb still does not aim', s.fire === true && s.lookX === 0 && s.lookY === 0, s);
  await r.up(3); s = await r.now();
  check('lifting it stops the fire', s.fire === false, s);
  await r.lift();

  g('pulses');
  await r.reset();
  await r.eval(() => { window.__demo.count.clicks = 0; });
  for (const [act, key, want] of [['reload', 'reload', true], ['slot:1', 'slot', 1], ['slot:2', 'slot', 2]]) {
    const p = await r.at(`[data-act="${act}"]`);
    await r.tap(4, p.x, p.y);
    const f = await r.tick(3);
    check(`${act} pulses for exactly one frame`, f[0][key] === want && !f[1][key] && !f[2][key] && !f[0].fire, f.map((x) => x[key]));
  }
  check('taps on the controls leave no click behind (nothing to double-fire, no focus, no zoom)', await r.eval(() => window.__demo.count.clicks) === 0);
  for (const id of GADGETS) {
    const p = await r.at(`[data-act="g:${id}"]`);
    await r.tap(4, p.x, p.y);
    const f = await r.tick(2);
    check(`gadget ${id} for exactly one frame`, f[0].gadget === id && f[1].gadget === null, f.map((x) => x.gadget));
  }
  const g1 = await r.at('[data-act="g:shield"]'), g2 = await r.at('[data-act="g:nade"]');
  await r.down(4, g1.x, g1.y); await r.down(5, g2.x, g2.y); await r.lift();
  let f = await r.tick(3);
  check('two gadget buttons in one frame: neither is dropped', f[0].gadget === 'shield' && f[1].gadget === 'nade' && f[2].gadget === null, f.map((x) => x.gadget));
  const rl = await r.at('[data-act="reload"]');
  await r.eval(() => { window.__demo.auto = true; window.__demo.log.length = 0; });
  await r.tap(4, rl.x, rl.y); await r.until(() => window.__demo.log.length > 12);
  const run = await r.eval(() => { window.__demo.auto = false; return window.__demo.log.map((x) => x.reload); });
  check('under the real frame loop the pulse is seen once', run.length > 8 && run.filter(Boolean).length === 1, { frames: run.length, hits: run.filter(Boolean).length });
  const bd = await r.at('[data-act="board"]');
  await r.down(4, bd.x, bd.y); f = await r.tick(3);
  check('board is held', f.every((x) => x.board === true), f.map((x) => x.board));
  await r.up(4); s = await r.now();
  check('board released', s.board === false, s);

  g('places');
  await r.reset();
  const mine = await r.at('[data-act="slot:0"]'), other = await r.at('[data-act="slot:1"]'), blade = await r.at('[data-act="slot:2"]');
  await r.tap(4, mine.x, mine.y); f = await r.tick(3);
  check('a tap on the one in hand changes nothing', f.every(quiet), f);
  await r.down(4, mine.x, mine.y); f = await r.tick(26);
  check('a thumb resting on it for less than 0.45 s: still nothing', f.every(quiet), f.map((x) => x.inspect));
  f = await r.tick(12); await r.up(4); f = f.concat(await r.tick(3));
  check('at 0.45 s the blaster is looked at, once', f.filter((x) => x.inspect).length === 1 && f.every((x) => x.slot === null), f.map((x) => x.inspect));
  await r.down(4, other.x, other.y); f = await r.tick(40); await r.up(4);
  check('the other one comes up at the touch, not at the lift, and a long press there is only a switch', f[0].slot === 1 && f.slice(1).every((x) => x.slot === null) && f.every((x) => !x.inspect), f.map((x) => x.slot));
  await r.down(4, mine.x, mine.y); await r.move(4, mine.x - 60, mine.y); f = await r.tick(40); await r.up(4);
  check('a thumb that rolled away is not looking at anything', f.every((x) => !x.inspect && x.slot === null), f.map((x) => x.inspect));
  await r.eval(() => { window.__pt.G.self.weapon = window.__pt.G.self.blade; });
  await r.down(4, blade.x, blade.y); f = await r.tick(40); await r.up(4);
  check('with the blade in hand its own icon looks at it', f.filter((x) => x.inspect).length === 1 && f.every((x) => x.slot === null));
  await r.tap(4, mine.x, mine.y);
  check('and the first icon goes back to the blaster', (await r.now()).slot === 0);
  const sc = await r.at('[data-act="ads"]');
  await r.tap(4, sc.x, sc.y); f = await r.tick(3);
  check('blade in hand: a tap on Scope shorter than a frame is still one heavy swing', f[0].ads === true && f[1].ads === false && f[2].ads === false, f.map((x) => x.ads));

  g('hands');                                    // both thumbs and a third finger at once, as a match is played
  await r.reset();
  const rel = await r.at('[data-act="reload"]');
  await r.down(1, sc.x, sc.y); await r.down(2, fire.x, fire.y); s = await r.now();
  await r.tap(3, rel.x, rel.y); f = await r.tick(3);
  check('Scope held, Fire held and a tap on Reload: all three count', s.ads && s.fire && f[0].reload === true && f[1].reload === false && f.every((x) => x.ads && x.fire), f.map((x) => [x.ads, x.fire, x.reload]));
  await r.move(1, sc.x + 150, sc.y - 40); await r.move(2, fire.x - 160, fire.y - 60); f = await r.tick(3);
  check('thumbs that slid off their rings still hold them', f.every((x) => x.ads && x.fire && x.lookX === 0 && x.lookY === 0), f);
  await r.up(1); s = await r.now();
  check('lifting one leaves the other', !s.ads && s.fire, s);
  await r.down(4, sc.x, sc.y); await r.cancel(); f = await r.tick(2);
  check('touchcancel lets go of everything', f.every(quiet), f);
  await r.down(2, fire.x, fire.y); await r.tick(2); await r.up(2); await r.down(2, fire.x, fire.y); f = await r.tick(3); await r.up(2);
  check('let go and pressed again between two frames: the trigger is seen open once, so the second pull counts', f.map((x) => x.fire).join() === 'false,true,true', f.map((x) => x.fire));
  await r.tick(2); await r.down(2, fire.x, fire.y); await r.tick(2); await r.up(2); await r.tap(2, fire.x, fire.y); f = await r.tick(3);
  check('...also when the second pull is over before the frame', f.map((x) => x.fire).join() === 'false,true,false', f.map((x) => x.fire));
  await r.down(5, rel.x, rel.y, 70); await r.up(5); f = await r.tick(2);
  check('the ball of a hand on a control is no press', f.every(quiet), f);
  await r.tap(5, rel.x, rel.y);
  check('a finger there is', (await r.now()).reload === true);
  const native = await r.eval(() => ['gesturestart', 'selectstart', 'dragstart', 'contextmenu'].map((t) => { const e = new Event(t, { bubbles: true, cancelable: true }); document.getElementById('stage').dispatchEvent(e); return e.defaultPrevented; }));
  check('no pinch, text selection, drag or long-press menu while playing', native.every(Boolean), native);
  check('the play screen gives the browser no gesture of its own', await r.eval(() => getComputedStyle(document.getElementById('hud')).touchAction === 'none' && getComputedStyle(document.getElementById('gl')).touchAction === 'none' && getComputedStyle(document.documentElement).overscrollBehaviorY === 'none' && getComputedStyle(document.body).userSelect === 'none'));

  g('scope steps');
  await r.reset();
  await r.eval(() => { window.__demo.client = true; window.__pt.G.self.slots = ['longshot', 'pulse']; window.__pt.G.self.weapon = 'longshot'; });
  const lv = () => r.eval(() => window.__pt.G.self.zoomLv), slide = async (dy, n = 3) => { await r.move(1, sc.x + 2, sc.y + dy); return r.tick(n); };
  await r.down(1, sc.x, sc.y); await r.tick(3);
  check('Scope starts at the first step', await lv() === 1);
  await slide(-20); check('20 px up is still the first', await lv() === 1);
  f = await slide(-34); check('past 28 px it is the second, asked for once', await lv() === 2 && f.filter((x) => x.zoom).length === 1 && f.every((x) => x.ads && x.lookX === 0 && x.lookY === 0), f.map((x) => x.zoom));
  f = await slide(-90, 20); check('further up stays there', await lv() === 2 && f.every((x) => !x.zoom));
  await slide(-70); check('a little back is no slide', await lv() === 2);
  await slide(-58); check('28 px back down is the first again', await lv() === 1);
  await slide(-90); check('and up again the second', await lv() === 2);
  await r.eval(() => { const s = window.__pt.G.self; window.__demo.client = false; s.zoomLv = 0; s.adsOn = false; s.ads = 0; }); f = await r.tick(20);
  check('while the bolt is worked the scope is down and nothing is asked', f.every((x) => !x.zoom && x.ads));
  await r.eval(() => { window.__demo.client = true; }); await r.tick(3);
  check('raised again it is back on the step the thumb had picked', await lv() === 2);
  await r.up(1); await r.tick(2); check('lifting the thumb ends it', await lv() === 0);
  await r.down(1, sc.x, sc.y); await r.tick(2); check('the next hold starts at the first step', await lv() === 1); await r.up(1); await r.tick(1);
  await r.eval(() => { window.__pt.G.self.weapon = 'pulse'; }); await r.down(1, sc.x, sc.y); await r.tick(2); f = await slide(-60, 12); await r.up(1);
  check('a blaster with one step has nothing to slide to', f.every((x) => !x.zoom && x.ads));
  await r.eval(() => { window.__pt.G.self.weapon = 'longshot'; window.__pt.G.cfg.scopeTap = true; }); await r.tick(2);
  const steps = []; for (let i = 0; i < 4; i++) { await r.tap(1, sc.x, sc.y); await r.tick(20); steps.push(await lv()); }
  check('Tap to scope: first step, second step, off, first step', steps.join() === '1,2,0,1', steps);
  await r.eval(() => { window.__pt.G.cfg.scopeTap = false; window.__demo.client = false; });

  g('ads');
  await r.reset();
  const ads = await r.at('[data-act="ads"]');
  // The scope rule (SPEC 13.18): HOLD raises it, lifting the thumb lowers it. A quick tap leaves nothing behind.
  check('Tap to scope is off by default', await r.eval(() => window.__pt.G.cfg.scopeTap === false));
  await r.down(4, ads.x, ads.y); f = await r.tick(2);
  check('a thumb on Scope raises it at once', f.every((x) => x.ads === true), f.map((x) => x.ads));
  await r.up(4); f = await r.tick(3);
  check('a quick tap does not leave the scope up', f.every((x) => x.ads === false), f.map((x) => x.ads));
  await r.down(4, ads.x, ads.y); f = await r.tick(20);
  check('holding Scope keeps the scope up for as long as the thumb is down', f.every((x) => x.ads === true), f.map((x) => x.ads));
  await r.up(4); s = await r.now();
  check('...and lifting the thumb after a hold lets it down', s.ads === false, s);
  // "Tap to scope" (cfg.scopeTap, for people who cannot hold): a quick tap switches it, a hold still ends with the thumb
  await r.eval(() => { window.__pt.G.cfg.scopeTap = true; });
  await r.tap(4, ads.x, ads.y); f = await r.tick(3);
  check('Tap to scope: a tap puts the scope up, and it stays', f.every((x) => x.ads === true), f.map((x) => x.ads));
  await r.tap(4, ads.x, ads.y); s = await r.now();
  check('Tap to scope: a tap again takes it down', s.ads === false, s);
  await r.down(4, ads.x, ads.y); f = await r.tick(20); await r.up(4); s = await r.now();
  check('Tap to scope: a hold is still the scope itself and ends with the thumb', f.every((x) => x.ads === true) && s.ads === false, s);
  await r.tap(4, ads.x, ads.y); await r.down(4, ads.x, ads.y); f = await r.tick(20); await r.up(4); s = await r.now();
  check('Tap to scope: a hold on a scope that a tap put up ends it too', f.every((x) => x.ads === true) && s.ads === false, s);
  await r.tap(4, ads.x, ads.y); await r.eval(() => { window.__pt.G.cfg.scopeTap = false; }); s = await r.now();
  check('switching Tap to scope off lowers a scope a tap had left up', s.ads === false, s);
  await r.down(4, ads.x, ads.y); await r.move(4, ads.x + 3, ads.y); await r.move(4, ads.x + 6, ads.y - 3); await r.move(4, ads.x + 8, ads.y + 2); s = await r.now();
  check('a thumb rolling on the ADS button does not nudge the aim', s.ads === true && s.lookX === 0 && s.lookY === 0, s);
  await r.move(4, ads.x + 30, ads.y); await r.tick(1); await r.move(4, ads.x + 50, ads.y); s = await r.now();
  check('a long drag from the Scope button does not aim either, and the scope stays up', s.lookX === 0 && s.lookY === 0 && s.ads === true, s);
  await r.up(4);
  await r.eval(() => { window.__pt.G.cfg.scopeTap = true; });
  for (const [ev, data] of [['spawn', { me: true }], ['kill', { me: true }], ['swap', { mine: true }]]) {
    await r.eval(() => { window.__pt.G.self.ads = 0; });
    if (!(await r.now()).ads) await r.tap(4, ads.x, ads.y);
    const before = (await r.now()).ads;
    await r.eval(([e, d]) => window.__pt.bus.emit(e, d), [ev, data]);
    check(`my ${ev} drops the ADS toggle`, before === true && (await r.now()).ads === false);
  }
  await r.tap(4, ads.x, ads.y);
  await r.eval(() => window.__pt.bus.emit('kill', { me: false, mine: true }));
  check('someone else going down does not', (await r.now()).ads === true);
  await r.tap(4, ads.x, ads.y);
  await r.eval(() => { window.__pt.G.cfg.scopeTap = false; });
  await r.down(2, sky.x, sky.y);
  await r.eval(() => { window.__pt.G.self.weapon = 'longshot'; window.__pt.G.self.ads = 1; window.__pt.G.self.adsOn = true; });
  await r.move(2, sky.x + 50, sky.y); s = await r.now();
  check('scoped in, a drag on the glass does not aim either', s.lookX === 0 && s.lookY === 0, s);
  await r.lift();

  g('pause');
  await r.reset();
  const pz = await r.at('[data-act="pause"]');
  await r.down(1, zone.x, zone.y); await r.move(1, zone.x, zone.y - 80); await r.down(3, fire.x, fire.y);
  await r.tap(4, pz.x, pz.y); f = await r.tick(2);
  let st = await r.eval(() => ({ paused: window.__pt.G.paused, calls: window.__demo.pauseCalls.slice(), held: !!document.querySelector('[data-held]') }));
  check('pause control calls Flow.pause(true) once', st.paused === true && st.calls.length === 1 && st.calls[0] === true, st);
  check('pause pulses for exactly one frame', f[0].pause === true && f[1].pause === false, f.map((x) => x.pause));
  check('pausing lets go of every held control', f[0].fire === false && f[0].mz === 0 && !st.held, { f: f[0], st });
  await r.lift();
  await r.down(2, sky.x, sky.y); await r.move(2, sky.x + 40, sky.y); await r.down(3, fire.x, fire.y); s = await r.now();
  check('while paused the controls are dead', quiet(s), s);
  await r.lift();
  const knobAt = await r.eval(() => { const b = document.getElementById('pauseSens').getBoundingClientRect(), rot = window.__pt.View.rot; return rot ? { x: b.left + b.width / 2, y: b.top + b.height * 0.8 } : { x: b.left + b.width * 0.8, y: b.top + b.height / 2 }; });
  await r.page.touchscreen.tap(knobAt.x, knobAt.y); await r.settle();
  check('paused: the overlay\'s sensitivity slider answers a finger', await r.eval(() => window.__pt.G.cfg.sens) > 1.7, await r.eval(() => window.__pt.G.cfg.sens));
  await r.eval(() => { window.__pt.G.cfg.sens = 1; });
  const resume = r.client(await r.at('#btnResume'));
  await r.page.touchscreen.tap(resume.x, resume.y); await r.settle();
  st = await r.eval(() => ({ paused: window.__pt.G.paused, calls: window.__demo.pauseCalls.slice() }));
  check('the pause overlay still gets its taps (Resume)', st.paused === false && st.calls.length === 2, st);
  await r.eval(() => { window.__demo.count.clicks = 0; });
  await r.tap(4, pz.x, pz.y); await r.tick(1);
  check('a tap on pause pauses and leaves no click behind for the overlay that opens', await r.eval(() => window.__pt.G.paused && window.__demo.count.clicks === 0), await r.eval(() => window.__demo.count.clicks));
  await r.tap(4, pz.x, pz.y); f = await r.tick(2);
  st = await r.eval(() => ({ paused: window.__pt.G.paused, calls: window.__demo.pauseCalls.slice(), clicks: window.__demo.count.clicks }));
  check('the pause control also resumes', st.paused === false && st.calls.join() === 'true,false,true,false' && f[0].pause === true && f[1].pause === false && st.clicks === 0, { st, f });

  g('recovery');
  await r.reset();
  await r.down(1, zone.x, zone.y); await r.move(1, zone.x + 80, zone.y); await r.down(3, fire.x, fire.y); await r.down(2, sky.x, sky.y); s = await r.now();
  check('setup: fire down, two more fingers on the glass', s.fire, s);
  await r.cancel(); s = await r.now();
  st = await r.eval(() => ({ held: !!document.querySelector('[data-held]') }));
  check('pointercancel releases everything', quiet(s) && !st.held, { s, st });
  await r.eval(() => document.getElementById('dmFire').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 61, pointerType: 'touch', clientX: 5, clientY: 5, bubbles: true, cancelable: true })));
  s = await r.now();
  await r.eval(() => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 61, pointerType: 'touch', bubbles: true })));
  check('pointercancel alone (a pointer the stage could not capture) releases too', s.fire === true && (await r.tick(2))[1].fire === false && await r.eval(() => !document.querySelector('[data-held]')), s);
  await r.eval(() => document.getElementById('dmFire').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 62, pointerType: 'touch', clientX: 5, clientY: 5, bubbles: true, cancelable: true })));
  s = await r.now();
  await r.eval(() => window.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true })));
  check('a pointerup that never arrives: the last finger leaving the glass releases all the same', s.fire === true && (await r.tick(2))[1].fire === false && await r.eval(() => !document.querySelector('[data-held]')), s);
  await r.down(1, zone.x, zone.y); await r.move(1, zone.x, zone.y - 80); await r.down(3, fire.x, fire.y); s = await r.now();
  check('the next touches work as before: Fire, and a thumb on the glass never walks', s.fire === true && s.mx === 0 && s.mz === 0, s);
  await r.eval(() => window.__pt.mods.Input.setMode('play'));
  s = await r.now();
  check('setMode("play") again (countdown -> play) keeps held thumbs', s.fire === true, s);
  await r.eval(() => { window.__ids = []; window.addEventListener('pointermove', (e) => { if (!window.__ids.includes(e.pointerId)) window.__ids.push(e.pointerId); }); });
  await r.move(3, fire.x + 2, fire.y);
  await r.eval(() => { const stage = document.getElementById('stage'); for (const id of window.__ids) { if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id); } });
  await r.move(3, fire.x + 4, fire.y); await r.move(3, fire.x + 6, fire.y); s = await r.now();
  check('lostpointercapture ends that pointer (no stuck fire)', s.fire === false, s);
  await r.lift();
  await r.down(3, fire.x, fire.y); await r.down(1, zone.x, zone.y); await r.move(1, zone.x, zone.y - 80);
  await r.eval(() => window.dispatchEvent(new Event('blur'))); s = await r.now();
  check('window blur releases everything', quiet(s), s);
  await r.lift();
  await r.down(3, fire.x, fire.y);
  await r.eval(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; });
  s = await r.now(); st = await r.eval(() => window.__demo.pauseCalls.length);
  check('visibilitychange (hidden) releases everything', quiet(s) && st === 0, { s, st });
  await r.lift();
  await r.eval(() => { window.__pt.G.role = 'solo'; });
  await r.down(3, fire.x, fire.y);
  await r.eval(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; });
  st = await r.eval(() => ({ paused: window.__pt.G.paused, calls: window.__demo.pauseCalls.slice() }));
  check('a hidden solo match is paused (once)', st.paused === true && st.calls.join() === 'true', st);
  await r.lift();

  g('menu mode');
  await r.reset();
  await r.down(3, fire.x, fire.y); await r.down(1, zone.x, zone.y); await r.move(1, zone.x, zone.y - 80);
  check('setup: held in play', (await r.now()).fire === true);
  await r.play(false); s = await r.now();
  st = await r.eval(() => ({ held: !!document.querySelector('[data-held]'), mode: window.__pt.mods.Input.mode }));
  check('setMode("menu") releases everything', quiet(s) && !st.held && st.mode === 'menu', { s, st });
  await r.move(1, zone.x + 40, zone.y - 120); await r.lift();
  const where = await r.eval(() => [[30, 30], [window.innerWidth - 30, 30], [30, window.innerHeight - 30]].map(([x, y]) => ({ x, y })).find((q) => document.elementFromPoint(q.x, q.y).id === 'gl'));
  check('the menu leaves bare canvas to tap', !!where, where);
  await r.page.touchscreen.tap(where.x, where.y);
  f = await r.tick(3);
  check('menu mode: touches publish nothing', f.every(quiet), f);
  const mb = await r.eval(() => { const b = document.getElementById('menuBtn').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await r.page.touchscreen.tap(mb.x, mb.y); await r.page.touchscreen.tap(mb.x, mb.y); await r.until(() => window.__demo.count.menuClicks >= 2);
  check('menu mode: buttons get their clicks', await r.eval(() => window.__demo.count.menuClicks) === 2);
  const li = await r.eval(() => { const b = document.getElementById('menuList').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  const cdp = await r.page.context().newCDPSession(r.page);
  const raw = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y, id: 9, radiusX: 7, radiusY: 7, force: 1 })) });
  await raw('touchStart', [[li.x, li.y + 30]]);
  for (let i = 1; i <= 8; i++) { await raw('touchMove', [[li.x, li.y + 30 - i * 8]]); await sleep(16); }
  await raw('touchEnd', []); await r.until(() => document.getElementById('menuList').scrollTop > 20);
  check('menu mode: lists scroll under a finger', await r.eval(() => document.getElementById('menuList').scrollTop) > 20, await r.eval(() => document.getElementById('menuList').scrollTop));
  await r.page.touchscreen.tap(...Object.values(await r.eval(() => { const b = document.getElementById('menuName').getBoundingClientRect(); return { x: b.left + 30, y: b.top + b.height / 2 }; })));
  await r.page.keyboard.type('Wasd Rq 12');
  check('menu mode: text fields take typing', await r.eval(() => document.getElementById('menuName').value) === 'Wasd Rq 12', await r.eval(() => document.getElementById('menuName').value));
  f = await r.tick(2);
  check('menu mode: those keys publish nothing', f.every(quiet), f);
  await r.eval(() => { document.getElementById('menuName').value = ''; document.activeElement.blur(); });
  await r.play(true);

  g('contract');
  await r.reset();
  await r.eval(() => {       // every part of G except G.input reports writes while the controls are worked
    const { G } = window.__pt, writes = [], plain = (v) => !!v && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype);
    const spy = (o, at) => new Proxy(o, {
      get(t, k) { const v = t[k]; return plain(v) ? spy(v, at + '.' + String(k)) : v; },
      set(t, k, v) { writes.push(at + '.' + String(k)); t[k] = v; return true; },
      deleteProperty(t, k) { writes.push(at + '.' + String(k)); return delete t[k]; },
    });
    Object.keys(G).forEach((k) => { if (k !== 'input' && plain(G[k])) G[k] = spy(G[k], k); });
    window.__writes = writes;
  });
  const seen = [];
  await r.down(1, zone.x, zone.y); await r.move(1, zone.x + 30, zone.y - 30); await r.down(2, sky.x, sky.y); await r.move(2, sky.x + 9, sky.y - 4); await r.down(3, fire.x, fire.y);
  seen.push(...await r.tick(2));
  for (const act of ['reload', 'slot:1', 'g:rocket', 'ads', 'board']) { const p = await r.at(`[data-act="${act}"]`); await r.down(4, p.x, p.y); seen.push(await r.now()); await r.up(4); }
  await r.lift(); await r.tap(4, pz.x, pz.y); seen.push(...await r.tick(2)); await r.tap(4, pz.x, pz.y); seen.push(...await r.tick(2));
  const FIELDS = { mx: 'number', mz: 'number', lookX: 'number', lookY: 'number', aimX: 'number', fire: 'boolean', ads: 'boolean', reload: 'boolean', swap: 'boolean', pause: 'boolean', board: 'boolean', zoom: 'boolean', inspect: 'boolean', touch: 'boolean', locked: 'boolean' };
  check('G.input holds exactly the eighteen fields of SPEC 4.5 and 14.4 and of the throw', (await r.eval(() => Object.keys(window.__pt.G.input).sort().join())) === Object.keys(FIELDS).concat('gadget', 'gadgetHold', 'slot').sort().join());
  check('every frame publishes strict types (numbers, booleans, gadget id or null)', seen.length === 11 && seen.every((x) => Object.keys(FIELDS).every((k) => typeof x[k] === FIELDS[k] && (FIELDS[k] !== 'number' || Number.isFinite(x[k]))) && (x.gadget === null || GADGETS.includes(x.gadget)) && (x.gadgetHold === null || GADGETS.includes(x.gadgetHold)) && [null, 0, 1, 2].includes(x.slot)), seen);
  check('mx / mz never leave [-1, 1]', seen.every((x) => Math.hypot(x.mx, x.mz) <= 1 + 1e-9));
  check('that sequence exercised every field a thumb can set (never the look, never walking)', ['fire', 'ads', 'reload', 'slot', 'pause', 'board', 'gadget', 'gadgetHold'].every((k) => seen.some((x) => x[k])) && seen.every((x) => x.mx === 0 && x.mz === 0 && x.lookX === 0 && x.lookY === 0), seen);
  const stray = await r.eval(() => ({ writes: window.__writes, keys: Object.keys(window.__pt.G).sort().join(), was: window.__demo.gKeys }));
  check('Input writes G.input and no other part of G', stray.writes.length === 0 && stray.keys === stray.was && stray.was.includes('input'), stray);
}

// ------------------------------------------------------------------------------------------------ desktop
const probeKeys = (r) => r.eval(() => {       // records what the page finally did with each event, after every listener ran
  window.__probe = { keys: [], menus: [], wheels: [] };
  window.addEventListener('keydown', (e) => setTimeout(() => window.__probe.keys.push(e.code + ':' + e.defaultPrevented), 0));
  window.addEventListener('contextmenu', (e) => setTimeout(() => window.__probe.menus.push(e.defaultPrevented), 0));
  window.addEventListener('wheel', (e) => setTimeout(() => window.__probe.wheels.push(e.defaultPrevented), 0), { passive: true });
});
const probe = (r) => r.eval(() => new Promise((res) => setTimeout(() => { const p = window.__probe; res({ keys: p.keys.splice(0), menus: p.menus.splice(0), wheels: p.wheels.splice(0) }); }, 20)));

// ------------------------------------------------------------------------------------------------ simple controls
/** SPEC 13.14: on the simple screen the grenade is the one piece of gear; a setting switches it off. */
async function simpleSuite(r) {
  group = 'simple: gear';
  const kb = r.page.keyboard;
  await r.reset();
  check('the rig runs the simple controls', await r.eval(() => window.__pt.G.cfg.controls) === 'simple');
  const tapAct = async (act) => { const p = await r.at(`[data-act="${act}"]`); await r.down(1, p.x, p.y); const f = await r.tick(2); await r.up(1); return f.map((x) => x.gadget); };
  let f = await tapAct('g:nade');
  check('the grenade button throws, for exactly one frame', f[0] === 'nade' && f[1] === null, f);
  { const p = await r.at('[data-act="g:nade"]'), h = async () => (await r.tick(1))[0].gadgetHold, seen = [];
    await r.down(1, p.x, p.y); seen.push(await h(), await h()); await r.move(1, p.x + 6, p.y - 6); seen.push(await h()); await r.up(1); seen.push(await h());
    check('it is held for as long as the thumb is on it, a small slip included', seen.join() === 'nade,nade,nade,', seen);
    await r.down(1, p.x, p.y); const on = await h(); await r.move(1, p.x + 120, p.y - 40); const slid = await h(); await r.up(1);
    check('a thumb that slides well off the button lets go', on === 'nade' && slid === null, [on, slid]); }
  for (const id of ['shield', 'flash', 'rocket', 'turret', 'strike']) { f = await tapAct('g:' + id); check(`${id} stays with the pro controls`, f[0] === null && f[1] === null, f); }
  for (const code of ['KeyG', 'Digit6', 'Numpad6']) { await kb.press(code); f = (await r.tick(2)).map((x) => x.gadget); check(`${code} throws the grenade`, f[0] === 'nade' && f[1] === null, f); }
  await kb.press('Digit4'); f = (await r.tick(2)).map((x) => x.gadget);
  check('the other gear keys do nothing', f[0] === null, f);
  await r.eval(() => { window.__pt.G.cfg.nade = false; });
  f = await tapAct('g:nade'); await kb.press('KeyG'); const k = (await r.tick(2)).map((x) => x.gadget);
  check('with the grenade switched off in settings, neither the button nor the key throws', f[0] === null && k[0] === null, [f, k]);
  await r.eval(() => { window.__pt.G.cfg.nade = true; });
  f = await tapAct('g:nade');
  check('and switched back on it throws again', f[0] === 'nade', f);
}

async function desktopSuite(r) {
  const g = (name) => { group = `desktop: ${name}`; };
  const kb = r.page.keyboard, mouse = r.page.mouse;
  let s, f, st;
  await probeKeys(r);

  g('keyboard');
  await r.reset();
  check('no touch screen: touch flag starts false', (await r.now()).touch === false);
  await kb.down('KeyW'); s = await r.now();
  check('W = forward', s.mz === 1 && s.mx === 0, s);
  await kb.down('KeyD'); s = await r.now();
  check('W+D is normalised to a unit vector', near(s.mx, Math.SQRT1_2, 1e-9) && near(s.mz, Math.SQRT1_2, 1e-9), s);
  await kb.up('KeyW'); s = await r.now();
  check('D = strafe right', s.mx === 1 && s.mz === 0, s);
  await kb.down('KeyA'); s = await r.now();
  check('A+D cancel', s.mx === 0, s);
  await kb.up('KeyD'); s = await r.now();
  check('A = strafe left', s.mx === -1, s);
  await kb.up('KeyA'); await kb.down('KeyS'); s = await r.now();
  check('S = back', s.mz === -1 && s.mx === 0, s);
  await kb.up('KeyS');
  for (const [code, mx, mz] of [['ArrowUp', 0, 1], ['ArrowDown', 0, -1], ['ArrowLeft', -1, 0], ['ArrowRight', 1, 0]]) {
    await kb.down(code); s = await r.now(); await kb.up(code);
    check(`${code} moves`, s.mx === mx && s.mz === mz, s);
  }
  check('released keys stop', quiet(await r.now()));
  await kb.down('KeyR'); f = await r.tick(2); await kb.down('KeyR'); await kb.down('KeyR'); f = f.concat(await r.tick(2)); await kb.up('KeyR');
  check('R reloads for exactly one frame, auto-repeat does not repeat it', f.map((x) => x.reload).join() === 'true,false,false,false', f.map((x) => x.reload));
  await kb.press('KeyQ'); f = await r.tick(2);
  check('Q swaps for exactly one frame', f[0].swap === true && f[1].swap === false, f.map((x) => x.swap));
  for (let i = 0; i < 6; i++) {
    await kb.press('Digit' + (i + 4)); f = await r.tick(2);
    check(`${i + 4} = ${GADGETS[i]}`, f[0].gadget === GADGETS[i] && f[1].gadget === null, f.map((x) => x.gadget));
  }
  await kb.press('Numpad6');
  check('numpad digits work too', (await r.now()).gadget === 'nade');
  for (let i = 0; i < 3; i++) { await kb.press('Digit' + (i + 1)); f = await r.tick(2); check(`${i + 1} = place ${i + 1}`, f[0].slot === i && f[1].slot === null && f[0].gadget === null, f.map((x) => x.slot)); }
  await kb.press('KeyF'); f = await r.tick(2);
  check('F looks at the blaster', f[0].inspect === true && f[1].inspect === false, f.map((x) => x.inspect));
  await kb.down('Tab'); f = await r.tick(2);
  check('Tab holds the scoreboard', f[0].board && f[1].board, f.map((x) => x.board));
  await kb.up('Tab');
  check('Tab released', (await r.now()).board === false);
  await kb.down('Space'); s = await r.now(); await kb.up('Space');
  check('Space also fires', s.fire === true && (await r.now()).fire === false, s);
  await kb.down('ShiftLeft'); s = await r.now(); await kb.up('ShiftLeft');
  check('Shift also aims', s.ads === true && (await r.now()).ads === false, s);
  let p = await probe(r);
  const fate = (code) => p.keys.filter((k) => k.startsWith(code + ':')).map((k) => k.split(':')[1]);
  check('play mode takes Tab, arrows, Space and game keys away from the page', ['Tab', 'ArrowUp', 'Space', 'KeyW', 'KeyR', 'KeyQ', 'KeyF', 'Digit1', 'ShiftLeft'].every((c) => fate(c).length && fate(c).every((v) => v === 'true')), p.keys);
  await kb.down('Control'); await kb.down('KeyR'); s = await r.now(); await kb.up('KeyR'); await kb.up('Control');
  p = await probe(r);
  check('Ctrl+R stays the browser\'s: no reload pulse, default not prevented', s.reload === false && p.keys.includes('KeyR:false'), { s, keys: p.keys });
  await kb.press('F5'); await kb.press('KeyM'); p = await probe(r);
  check('keys the game does not use are left alone', p.keys.join() === 'F5:false,KeyM:false' && quiet(await r.now()), p.keys);

  g('pause keys');
  await r.reset();
  await kb.down('KeyW'); await kb.press('Escape'); f = await r.tick(2);
  st = await r.eval(() => ({ paused: window.__pt.G.paused, calls: window.__demo.pauseCalls.slice() }));
  check('Esc pauses through Flow.pause(true)', st.paused === true && st.calls.join() === 'true' && f[0].pause === true && f[1].pause === false, { st, f });
  check('held keys are dropped by the pause', f[0].mz === 0, f[0]);
  await kb.up('KeyW');
  await kb.down('KeyD'); await kb.press('KeyR'); await kb.down('Tab'); s = await r.now(); await kb.up('Tab'); await kb.up('KeyD');
  check('paused: game keys do nothing', quiet(s), s);
  p = await probe(r);
  check('paused: Tab is the page\'s again (overlay stays keyboard reachable)', p.keys.includes('Tab:false'), p.keys);
  await r.page.click('#pauseName'); await kb.type('pp wasd');
  st = await r.eval(() => ({ v: document.getElementById('pauseName').value, paused: window.__pt.G.paused }));
  check('paused: typing in a field types (P does not resume)', st.v === 'pp wasd' && st.paused === true, st);
  await r.eval(() => { document.getElementById('pauseName').value = ''; document.activeElement.blur(); });
  const bar = await r.eval(() => { const b = document.getElementById('pauseSens').getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2, w: b.width }; });
  await mouse.click(bar.x + bar.w * 0.2, bar.y);
  const low = await r.eval(() => window.__pt.G.cfg.sens);
  await kb.press('ArrowRight'); await kb.press('ArrowRight');
  st = await r.eval(() => ({ sens: window.__pt.G.cfg.sens, paused: window.__pt.G.paused, focus: document.activeElement.id }));
  check('paused: the slider takes the mouse and the arrow keys', low < 0.95 && near(st.sens, low + 0.1, 1e-6) && st.focus === 'pauseSens', { low, st });
  await kb.press('Escape');
  check('paused: Esc typed into a form field is left to the overlay (screens.js resumes there itself)', await r.eval(() => window.__pt.G.paused) === true && await r.eval(() => window.__demo.pauseCalls.length) === 1);
  await r.eval(() => { window.__pt.G.cfg.sens = 1; document.activeElement.blur(); });
  await kb.press('KeyP'); f = await r.tick(2);
  st = await r.eval(() => ({ paused: window.__pt.G.paused, calls: window.__demo.pauseCalls.slice() }));
  check('P resumes', st.paused === false && st.calls.join() === 'true,false' && f[0].pause === true, { st, f });
  await kb.press('KeyP');
  check('P pauses', await r.eval(() => window.__pt.G.paused) === true);
  await r.page.click('#btnResume');
  check('Resume button works with the mouse', await r.eval(() => window.__pt.G.paused) === false);

  g('mouse + pointer lock');
  await r.reset();
  await r.eval(() => { window.__locks = []; const real = HTMLCanvasElement.prototype.requestPointerLock; HTMLCanvasElement.prototype.requestPointerLock = function (o) { window.__locks.push(o ? 'raw' : 'plain'); return real.call(this, o); }; });
  // The page's own pointerlockchange listener is added after Input's, so once it has seen a change, so has Input.
  await r.eval(() => { window.__lockSeen = false; document.addEventListener('pointerlockchange', () => { window.__lockSeen = !!document.pointerLockElement; }); });
  const lockIs = (on) => r.until((v) => window.__lockSeen === v && !!document.pointerLockElement === v, on);
  await mouse.move(640, 300); await mouse.down(); s = await r.now();
  check('LMB on the canvas fires at once', s.fire === true && s.touch === false, s);
  await lockIs(true);
  st = await r.eval(() => ({ el: document.pointerLockElement && document.pointerLockElement.id, locks: window.__locks.slice() }));
  check('clicking the canvas asks for pointer lock (raw first, plain when the platform has no raw input)', st.locks[0] === 'raw' && st.el === 'gl', st);
  await mouse.up(); await r.tick(3);
  s = await r.now();
  check('G.input.locked follows the lock; fire released with the button', s.locked === true && s.fire === false, s);
  const mm = (dx, dy, buttons = 0) => r.eval(([x, y, b]) => window.dispatchEvent(new MouseEvent('mousemove', { movementX: x, movementY: y, buttons: b, bubbles: true })), [dx, dy, buttons]);
  await mm(3, 3); await r.tick(1);        // whatever the first report after locking is, it is dropped
  await mm(100, -50); s = await r.now();
  check('locked mouse: right = +lookX, up = +lookY, 0.08 deg per count', near(s.lookX, 100 * MOUSE_DEG, 1e-6) && near(s.lookY, 50 * MOUSE_DEG, 1e-6), s);
  check('and only for that frame', quiet(await r.now()));
  for (let i = 0; i < 10; i++) await mm(1, 0);
  await mm(-3, 1); s = await r.now();
  check('single counts between two frames add up, none is rounded away', near(s.lookX, 7 * MOUSE_DEG, 1e-9) && near(s.lookY, -1 * MOUSE_DEG, 1e-9), s);
  await r.eval(() => { window.__pt.G.cfg.invertY = true; window.__pt.G.cfg.sens = 2; });
  await mm(10, -10); s = await r.now();
  check('sens and invertY apply to the mouse', near(s.lookX, 10 * MOUSE_DEG * 2, 1e-9) && near(s.lookY, -10 * MOUSE_DEG * 2, 1e-9), s);
  await r.eval(() => { const G = window.__pt.G; G.cfg.invertY = false; G.cfg.sens = 1; G.self.weapon = 'longshot'; G.self.ads = 1; G.self.adsOn = true; });
  await mm(100, 0); s = await r.now();
  check('Input publishes the raw request while scoped: ADS and zoom scaling belong to the Client, once', near(s.lookX, 100 * MOUSE_DEG, 1e-9), s);
  await r.eval(() => { const G = window.__pt.G; G.self.ads = 0; G.self.adsOn = false; G.self.weapon = 'pulse'; });
  await r.eval(() => { window.__pt.G.cfg.invertY = false; window.__pt.G.cfg.sens = 1; });
  await mouse.down(); await r.tick(1); await mm(40, 0, 0); s = await r.now();
  check('locked: fire holds while the mouse moves', s.fire === true && near(s.lookX, 40 * MOUSE_DEG, 1e-9), s);
  await mouse.up(); await r.tick(2);
  await mouse.down({ button: 'right' }); s = await r.now();
  check('RMB holds ADS', s.ads === true && s.fire === false, s);
  await mouse.down(); s = await r.now();
  check('RMB + LMB: aim and fire', s.ads === true && s.fire === true, s);
  await mouse.up(); await mouse.up({ button: 'right' }); s = (await r.tick(2))[1];
  check('both released', s.ads === false && s.fire === false, s);
  await r.eval(() => document.getElementById('gl').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
  p = await probe(r);
  check('a context menu raised while locked is suppressed', p.menus.length === 1 && p.menus[0] === true, p.menus);
  await mouse.wheel(0, 120); f = await r.tick(2);
  check('the wheel goes to the next place, for exactly one frame', f[0].slot === 1 && f[1].slot === null && !f[0].swap, f.map((x) => x.slot));
  await sleep(220);
  const coast = await r.eval(() => { const out = []; for (let i = 0; i < 6; i++) { document.getElementById('gl').dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true })); out.push(window.__demo.tick(1)[0].slot); } return out; });
  check('one coasting wheel gesture is one swap, however many frames it spans', coast.join() === '1,,,,,', coast);
  await sleep(220); await mouse.wheel(0, -120);
  check('the next gesture goes on, and the other way round goes back', (await r.now()).slot === 2);
  p = await probe(r);
  check('the wheel never scrolls or zooms the page in play', p.wheels.length >= 8 && p.wheels.every(Boolean), p.wheels);

  await kb.press('Escape'); await lockIs(false); f = await r.tick(2);
  st = await r.eval(() => ({ paused: window.__pt.G.paused, calls: window.__demo.pauseCalls.slice(), el: !!document.pointerLockElement }));
  check('Esc while locked: paused once, cursor released', st.paused === true && st.calls.join() === 'true' && st.el === false && f[1].locked === false, { st, f });
  await mouse.move(600, 300); await mouse.down(); s = await r.now(); await mouse.up();
  check('paused: the canvas takes no clicks', quiet(s) && await r.eval(() => !document.pointerLockElement), s);
  await r.page.click('#btnResume'); await lockIs(true);
  st = await r.eval(() => ({ paused: window.__pt.G.paused, el: document.pointerLockElement && document.pointerLockElement.id }));
  check('resuming by a click goes straight back to mouse look', st.paused === false && st.el === 'gl', st);
  await r.tick(2);
  // Esc in a real browser: the lock drops, and its keydown may still come. The page sends it itself: from here it could take longer than the 400 ms the game waits for it
  await r.eval(() => { window.__echo = 0; document.addEventListener('pointerlockchange', () => { const t = performance.now(); setTimeout(() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true })); window.__echo = performance.now() - t; }, 30); }, { once: true }); document.exitPointerLock(); });
  await lockIs(false); await r.page.waitForFunction(() => window.__echo > 0); f = await r.tick(2);
  st = await r.eval(() => ({ paused: window.__pt.G.paused, calls: window.__demo.pauseCalls.slice(), echo: Math.round(window.__echo) }));
  check('the browser dropping the lock (Esc in a real browser) pauses once', st.paused === true && st.calls.join() === 'true,false,true' && f[0].pause === true && f[0].locked === false, { st, f });
  check('an Escape keydown that follows the dropped lock is the same press', st.paused === true && st.calls.length === 3, st);
  await kb.press('KeyP'); const back = await lockIs(true);
  check('P resumes, straight back into mouse look (a key press is a user gesture too)', await r.eval(() => window.__pt.G.paused) === false && back && (await r.now()).locked === true);
  await r.play(false); await lockIs(false);
  await r.reset();
  await mouse.move(640, 300); await mouse.down(); await lockIs(true); await mouse.up(); await r.tick(2);
  st = await r.eval(() => window.__locks.slice(-1)[0]);
  check('once raw input is known to be missing, later clicks ask for a plain lock directly', st === 'plain' && await r.eval(() => !!document.pointerLockElement), st);
  await r.shot('input-desktop-locked.png');
  await r.play(false); await lockIs(false); s = await r.now();
  check('setMode("menu") releases the pointer lock', await r.eval(() => !document.pointerLockElement) && s.locked === false && await r.eval(() => window.__demo.pauseCalls.length) === 0, s);
  await r.reset();
  await r.eval(() => { window.__asked = 0; window.__grant = HTMLCanvasElement.prototype.requestPointerLock; HTMLCanvasElement.prototype.requestPointerLock = function () { window.__asked++; return Promise.reject(new DOMException('The user has exited the lock before this request was completed.', 'SecurityError')); }; });
  for (let i = 0; i < 5; i++) { await mouse.down(); await mouse.up(); }
  check('a browser that has granted the lock before is asked on every click, however often it refuses for a moment (Chrome, just after Esc)', await r.eval(() => window.__asked) === 5, await r.eval(() => window.__asked));
  await r.eval(() => { HTMLCanvasElement.prototype.requestPointerLock = window.__grant; });
  await mouse.down(); const again = await lockIs(true); await mouse.up();
  check('...and the first click it agrees to locks', again && (await r.now()).locked === true);
  await r.play(false); await lockIs(false);

  g('menu mode');
  await probe(r);
  await mouse.move(640, 600); await mouse.down(); await mouse.move(700, 620); s = await r.now(); await mouse.up();
  check('menu: mouse on the canvas publishes nothing and asks for no lock', quiet(s) && await r.eval(() => !document.pointerLockElement), s);
  await kb.down('KeyW'); await kb.press('KeyR'); await kb.press('Escape'); await kb.press('KeyP'); await kb.press('Tab'); s = await r.now(); await kb.up('KeyW');
  check('menu: keys publish nothing and never pause', quiet(s) && await r.eval(() => window.__demo.pauseCalls.length) === 0, s);
  p = await probe(r);
  check('menu: no key default is prevented (Tab moves focus)', p.keys.length >= 5 && p.keys.every((k) => k.endsWith(':false')) && await r.eval(() => document.activeElement !== document.body), p.keys);
  await r.page.click('#menuBtn', { button: 'right' }); p = await probe(r);
  check('menu: the context menu is left alone', p.menus.length === 1 && p.menus[0] === false, p.menus);
  await r.page.hover('#menuList'); await mouse.wheel(0, 90); await r.until(() => document.getElementById('menuList').scrollTop > 30); p = await probe(r);
  check('menu: the wheel scrolls lists', await r.eval(() => document.getElementById('menuList').scrollTop) > 30 && p.wheels.every((v) => v === false), { top: await r.eval(() => document.getElementById('menuList').scrollTop), p: p.wheels });
  await r.page.click('#menuName'); await kb.type('Kestrel 7');
  check('menu: typing a name works', await r.eval(() => document.getElementById('menuName').value) === 'Kestrel 7');
  await r.page.click('#menuBtn');
  check('menu: buttons click', await r.eval(() => window.__demo.count.menuClicks) === 1);
  await r.page.click('#menuPlay'); await r.sync();
  check('entering play blurs the focused menu button (Space must not press it)', await r.eval(() => document.activeElement === document.body && window.__pt.mods.Input.mode === 'play'));
}

// ------------------------------------------------------------------------------------------------ desktop without pointer lock
async function fallbackSuite(r) {
  const g = (name) => { group = `no pointer lock: ${name}`; };
  const mouse = r.page.mouse;
  let s;
  g('hold-drag look');
  await r.eval(() => { window.__asked = 0; HTMLCanvasElement.prototype.requestPointerLock = function () { window.__asked++; throw new DOMException('sandboxed', 'SecurityError'); }; });
  await r.reset();
  await mouse.move(600, 300); await mouse.down(); s = await r.now();
  check('a refused lock is survived: LMB still fires, locked stays false', s.fire === true && s.locked === false && await r.eval(() => window.__asked) === 1 && r.errors.length === 0, { s, errors: r.errors });
  await mouse.move(700, 260); s = await r.now();
  check('holding and dragging looks (0.14 deg/px)', near(s.lookX, 100 * DRAG_DEG, 1e-6) && near(s.lookY, 40 * DRAG_DEG, 1e-6) && s.fire === true, s);
  await mouse.up(); await mouse.move(500, 300); s = await r.now();
  check('with no button held the cursor just moves', quiet(s), s);
  await probeKeys(r);
  await mouse.down({ button: 'right' }); await mouse.move(550, 300); s = await r.now();
  check('RMB drag: aim down sights and look', s.ads === true && near(s.lookX, 50 * DRAG_DEG, 1e-6) && s.fire === false, s);
  await mouse.up({ button: 'right' });
  check('RMB released: ADS off', (await r.now()).ads === false);
  let p = await probe(r);
  check('the right click raises no context menu in play', p.menus.length === 1 && p.menus[0] === true, p.menus);
  await r.page.click('[data-act="slot:1"]', { button: 'right' }); p = await probe(r);
  check('nor on a HUD control (and a right click does not press it)', p.menus.length === 1 && p.menus[0] === true && (await r.now()).slot === null, p.menus);
  await mouse.down({ button: 'right' }); s = await r.now(); await mouse.up({ button: 'right' });
  check('RMB is ADS wherever the cursor is, HUD controls included', s.ads === true && s.slot === null && (await r.now()).ads === false, s);
  await mouse.move(550, 300); await r.tick(1);
  await mouse.down({ button: 'middle' }); await mouse.move(520, 310); s = await r.now(); await mouse.up({ button: 'middle' });
  check('middle drag: look only', near(s.lookX, -30 * DRAG_DEG, 1e-6) && near(s.lookY, -10 * DRAG_DEG, 1e-6) && !s.fire && !s.ads, s);
  for (let i = 0; i < 4; i++) { await mouse.down(); await mouse.up(); }
  await r.tick(2);
  check('after three refusals in a row the match stops asking for the lock (a sandboxed frame never grants it)', await r.eval(() => window.__asked) === 3, await r.eval(() => window.__asked));
  await mouse.down(); await mouse.move(560, 310); s = await r.now(); await mouse.up();
  check('...and hold-drag look simply carries on', near(s.lookX, 40 * DRAG_DEG, 1e-6) && s.fire === true && s.locked === false, s);
  await r.eval(() => { window.__asked = 0; HTMLCanvasElement.prototype.requestPointerLock = function () { window.__asked++; return Promise.reject(new DOMException('denied', 'NotAllowedError')); }; });
  await r.reset();
  await mouse.move(520, 310); await mouse.down(); await sleep(40); await mouse.move(560, 310); s = await r.now(); await mouse.up();
  check('the next match asks again; a rejected lock promise falls back the same way', await r.eval(() => window.__asked) === 1 && near(s.lookX, 40 * DRAG_DEG, 1e-6) && s.fire === true && s.locked === false && r.errors.length === 0, { s, errors: r.errors, asked: await r.eval(() => window.__asked) });
  for (let i = 0; i < 4; i++) { await mouse.down(); await sleep(20); await mouse.up(); }
  check('rejections are counted the same way', await r.eval(() => window.__asked) === 3, await r.eval(() => window.__asked));
  await r.reset();

  g('mouse on HUD controls');
  const before = await r.eval(() => window.__asked);
  await r.page.click('[data-act="reload"]');
  let f = await r.tick(2);
  check('clicking a control with the mouse triggers it once', f[0].reload === true && f[1].reload === false && !f[0].fire, f);
  check('...and the button does not take the keyboard focus', await r.eval(() => document.activeElement === document.body));
  await r.page.click('[data-act="g:turret"]');
  check('gadget control by mouse', (await r.now()).gadget === 'turret');
  const ab = await r.eval(() => { const b = document.querySelector('[data-act="ads"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await mouse.move(ab.x, ab.y); await mouse.down(); s = await r.now();
  await mouse.up();
  check('Scope control by mouse: up while the button is held, down when it is let go', s.ads === true && (await r.now()).ads === false, s);
  await r.eval(() => { window.__pt.G.cfg.scopeTap = true; });
  await r.page.click('[data-act="ads"]');
  check('Tap to scope: the Scope control toggles by mouse too', (await r.now()).ads === true);
  await r.page.click('[data-act="ads"]');
  check('...and off again', (await r.now()).ads === false);
  await r.eval(() => { window.__pt.G.cfg.scopeTap = false; });
  const fb = await r.eval(() => { const b = document.getElementById('dmFire').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await mouse.move(fb.x, fb.y); await mouse.down(); s = await r.now();
  check('fire control by mouse holds fire', s.fire === true && s.ads === false, s);
  await mouse.move(fb.x - 50, fb.y); s = await r.now();
  check('and drags the aim', near(s.lookX, -50 * DRAG_DEG, 1e-6) && s.fire === true, s);
  await mouse.up();
  check('released', (await r.now()).fire === false && await r.eval(() => !document.querySelector('[data-held]')));
  check('HUD controls never ask for pointer lock', await r.eval(() => window.__asked) === before);
  await r.page.click('[data-act="pause"]');
  check('pause control by mouse', await r.eval(() => window.__pt.G.paused) === true);
  await r.page.click('[data-act="pause"]');
  check('and again resumes', await r.eval(() => window.__pt.G.paused) === false && await r.eval(() => window.__demo.pauseCalls.join()) === 'true,false');
  await r.eval(() => { const gl = document.getElementById('gl'); gl.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 5, pointerType: 'touch', clientX: 600, clientY: 300, bubbles: true, cancelable: true })); window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 5, pointerType: 'touch', clientX: 600, clientY: 300, bubbles: true })); gl.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: 600, clientY: 300, bubbles: true, cancelable: true })); });
  s = await r.now();
  await r.eval(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true })));
  check('the mouse events a browser echoes after a tap are ignored', s.fire === false && s.touch === true, s);
}

// ------------------------------------------------------------------------------------------------ gamepad, motion aim, haptics
async function deviceSuite(r) {
  const g = (name) => { group = `devices: ${name}`; };
  let s, f;
  g('gamepad');
  await r.reset();
  await r.eval(() => {
    const pad = { index: 0, connected: true, mapping: 'standard', id: 'Test pad', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    window.__pad = pad;
    window.__press = (i, v = 1) => { pad.buttons[i] = { pressed: v > 0.5, value: v }; };
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad, null, null, null] });
    window.dispatchEvent(new Event('gamepadconnected'));
  });
  const padGain = (m, dead, curve) => (m > dead ? Math.pow((m - dead) / (1 - dead), curve) : 0);
  await r.tick(2);
  await r.eval(() => { window.__pad.axes = [0.1, -0.1, 0.08, 0.08]; });
  check('sticks inside their dead zones do nothing', quiet(await r.now()));
  await r.eval(() => { window.__pad.axes = [0, -1, 0, 0]; }); s = await r.now();
  check('left stick up = forward', near(s.mz, 1, 1e-9) && s.mx === 0 && s.touch === false, s);
  await r.eval(() => { window.__pad.axes = [0.6, 0, 0, 0]; }); s = await r.now();
  check('left stick is rescaled from the edge of its dead zone', near(s.mx, padGain(0.6, 0.16, 1), 1e-9), s);
  await r.eval(() => { window.__pad.axes = [1, 1, 0, 0]; }); s = await r.now();
  check('a square-cornered stick still gives a unit vector', near(Math.hypot(s.mx, s.mz), 1, 1e-9) && s.mx > 0 && s.mz < 0, s);
  await r.eval(() => { window.__pad.axes = [0, 0, 1, 0]; }); s = (await r.tick(1, 0.02))[0];
  check('right stick right = +lookX at 230 deg/s', near(s.lookX, 230 * 0.02, 1e-9) && s.lookY === 0, s);
  await r.eval(() => { window.__pad.axes = [0, 0, 0, -1]; }); s = (await r.tick(1, 0.02))[0];
  check('right stick up = +lookY at 150 deg/s', near(s.lookY, 150 * 0.02, 1e-9) && near(s.lookX, 0, 1e-9), s);
  await r.eval(() => { window.__pad.axes = [0, 0, 0.5, 0]; }); s = (await r.tick(1, 0.02))[0];
  check('half deflection is well under half speed (fine aim)', near(s.lookX, 230 * 0.02 * padGain(0.5, 0.12, 1.8), 1e-9) && s.lookX < 230 * 0.02 * 0.3, s);
  await r.eval(() => { window.__pad.axes = [0, 0, 0, 0]; window.__press(7, 0.3); }); s = await r.now();
  check('a trigger resting below the pull point does not fire', s.fire === false, s);
  await r.eval(() => window.__press(7, 0.6)); s = await r.now();
  check('RT fires', s.fire === true, s);
  await r.eval(() => window.__press(7, 0.25)); s = await r.now();
  check('and holds until it is eased well off (hysteresis)', s.fire === true, s);
  await r.eval(() => window.__press(7, 0.1)); s = await r.now();
  check('RT released', s.fire === false, s);
  await r.eval(() => window.__press(6, 1)); s = await r.now();
  check('LT aims', s.ads === true, s);
  await r.eval(() => window.__press(6, 0)); await r.tick(1);
  for (const [btn, key, want] of [[2, 'reload', true], [3, 'swap', true], [4, 'gadget', 'shield'], [5, 'gadget', 'nade'], [12, 'gadget', 'strike'], [13, 'gadget', 'turret'], [14, 'gadget', 'flash'], [15, 'gadget', 'rocket']]) {
    await r.eval((i) => window.__press(i, 1), btn); f = await r.tick(3); await r.eval((i) => window.__press(i, 0), btn); await r.tick(1);
    check(`pad button ${btn} -> ${key} ${want}, once while held`, f[0][key] === want && !f[1][key] && !f[2][key], f.map((x) => x[key]));
  }
  await r.eval(() => window.__press(8, 1)); s = await r.now(); await r.eval(() => window.__press(8, 0));
  check('Back holds the scoreboard', s.board === true && (await r.now()).board === false, s);
  await r.eval(() => window.__press(9, 1)); f = await r.tick(3); await r.eval(() => window.__press(9, 0)); await r.tick(1);
  check('Start pauses once', await r.eval(() => window.__pt.G.paused) === true && await r.eval(() => window.__demo.pauseCalls.join()) === 'true' && f[0].pause === true && f[1].pause === false, f.map((x) => x.pause));
  await r.eval(() => { window.__pad.axes = [1, 0, 1, 0]; window.__press(7, 1); window.__press(2, 1); }); s = await r.now();
  check('paused: the pad is dead', quiet(s), s);
  await r.eval(() => { window.__pad.axes = [0, 0, 0, 0]; window.__press(7, 0); window.__press(2, 0); window.__press(9, 1); }); await r.tick(1); await r.eval(() => window.__press(9, 0));
  check('Start resumes', await r.eval(() => window.__pt.G.paused) === false);
  await r.eval(() => window.__press(2, 1)); await r.play(false); await r.play(true); f = await r.tick(3); await r.eval(() => window.__press(2, 0));
  check('a button already held when play starts is not a press', f.every((x) => x.reload === false), f.map((x) => x.reload));
  await r.eval(() => { Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => { throw new DOMException('blocked', 'SecurityError'); } }); window.dispatchEvent(new Event('gamepaddisconnected')); });
  f = await r.tick(3);
  check('a blocked Gamepad API (permissions policy) is survived', f.every(quiet) && r.errors.length === 0, { f, errors: r.errors });

  g('motion aim');
  await r.reset();
  await r.eval(() => { const { G } = window.__pt; G.pose.ok = true; G.pose.turn = null; G.pose.yaw = 359; G.pose.pitch = 2; });
  s = await r.now();
  check('motion aim: the first reading is a reference, not a turn', s.aimX === 0 && s.lookX === 0 && s.lookY === 0, s);
  await r.eval(() => { window.__pt.G.pose.yaw = 2.5; window.__pt.G.pose.pitch = 0.5; }); s = await r.now();
  check('motion aim: turning the phone turns the view 1:1, across north (the Client reads the tilt from the pose)', near(s.aimX, 3.5, 1e-9) && s.lookX === 0 && s.lookY === 0, s);
  s = await r.now();
  check('motion aim: holding still adds nothing', quiet(s) && s.aimX === 0, s);
  await r.eval(() => { window.__pt.G.cfg.invertY = true; window.__pt.G.cfg.sens = 2; window.__pt.G.pose.yaw = 3.5; }); s = await r.now();
  check('motion aim ignores invertY and the sensitivity', near(s.aimX, 1, 1e-9), s);
  await r.eval(() => { window.__pt.G.cfg.invertY = false; window.__pt.G.cfg.sens = 1; window.__pt.G.pose.yaw = 120; }); s = await r.now();
  check('motion aim: a sensor jump is not a turn', s.aimX === 0, s);
  await r.eval(() => { window.__pt.G.pose.yaw = 124; }); s = await r.now();
  check('motion aim: and the turn after the jump counts again', near(s.aimX, 4, 1e-9), s);
  await r.eval(() => { window.__pt.G.pose.turn = 200; }); await r.tick(2);
  await r.eval(() => { window.__pt.G.pose.yaw = 131; }); s = await r.now();
  check('motion aim follows the compass-free turn: a north correction alone turns nothing', s.aimX === 0, s);
  await r.eval(() => { window.__pt.G.pose.turn = 207; }); s = await r.now();
  check('...and the phone turning does', near(s.aimX, 7, 1e-9), s);
  await r.eval(() => { window.__pt.G.world = 'ar'; window.__pt.G.pose.turn = 230; }); s = await r.now();
  check('in the real world the Client reads the pose itself: no aimX', s.aimX === 0, s);
  await r.eval(() => { window.__pt.G.world = 'sim'; }); await r.tick(2);
  // while the phone is the aim, a finger on the glass is not
  const mid = await r.at('#stage');
  await r.down(2, mid.x, mid.y - 60); await r.tick(1);
  await r.move(2, mid.x + 80, mid.y - 20); s = await r.now();
  check('while the phone aims, a drag on the view does not', s.lookX === 0 && s.lookY === 0, s);
  await r.up(2); await r.tick(1);
  const fireAt = await r.at('#hud [data-act="fire"]');
  await r.down(3, fireAt.x, fireAt.y); await r.tick(1);
  await r.move(3, fireAt.x - 40, fireAt.y - 15); s = await r.now();
  check('...nor does the fire thumb (it still fires)', s.fire === true && s.lookX === 0 && s.lookY === 0, s);
  await r.up(3); await r.tick(1);
  // the reload gesture (Sensors says `flick` when the phone is snapped towards the ground)
  await r.eval(() => window.__pt.bus.emit('flick', {})); f = await r.tick(2);
  check('snapping the phone down asks for a reload, for one frame', f[0].reload === true && f[1].reload === false, f.map((x) => x.reload));
  await r.eval(() => { window.__pt.G.cfg.flick = false; window.__pt.bus.emit('flick', {}); }); s = await r.now();
  check('...not with "Flick to reload" switched off', s.reload === false, s);
  await r.eval(() => { window.__pt.G.cfg.flick = true; window.__pt.G.paused = true; window.__pt.bus.emit('flick', {}); window.__pt.G.paused = false; }); s = await r.now();
  check('...and not while the match is paused', s.reload === false, s);
  await r.eval(() => { window.__pt.G.pose.ok = false; window.__pt.bus.emit('flick', {}); }); s = await r.now();
  check('...nor where the phone is not the aim', s.reload === false, s);
  await r.tick(1);
  await r.down(2, mid.x, mid.y - 60); await r.tick(1);
  await r.move(2, mid.x + 50, mid.y - 60); s = await r.now();
  check('the sensors go quiet: a drag still does not aim (there is no finger aim to fall back to)', s.lookX === 0 && s.lookY === 0, s);
  await r.up(2);
  await r.eval(() => { window.__pt.G.pose.ok = false; window.__pt.G.pose.turn = null; });

  g('haptics');
  await r.reset();
  let v = await r.eval(() => { const calls = []; Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p) => { calls.push(p); return true; } }); const I = window.__pt.mods.Input, out = [I.rumble(30), I.rumble([20, 30, 40]), I.rumble(99999), I.rumble('x')]; window.__pt.G.cfg.haptics = false; out.push(I.rumble(30)); window.__pt.G.cfg.haptics = true; window.__vib = calls; return { out, calls: calls.slice() }; });
  check('rumble(ms) vibrates when cfg.haptics is on, clamps, takes patterns, stays quiet when off', JSON.stringify(v.calls) === '[30,[20,30,40],2000,0]' && v.out.join() === 'true,true,true,true,false', v);
  v = await r.eval(() => { const I = window.__pt.mods.Input; Object.defineProperty(navigator, 'vibrate', { configurable: true, value: undefined }); const a = I.rumble(20); Object.defineProperty(navigator, 'vibrate', { configurable: true, value: () => { throw new Error('nope'); } }); const b = I.rumble(20); return [a, b]; });
  check('rumble is safe without navigator.vibrate, and when it throws', v[0] === false && v[1] === false && r.errors.length === 0, v);
}

(async () => {
  const t0 = Date.now();
  await buildPage('demo/input.demo.js', path.join(ROOT, '.tmp/input.html'));
  const srv = await startServer(0), browser = await launch();
  const pages = [];
  const want = (name) => !only || only.includes(name);
  const run = async (name, opts, suite) => {
    if (!want(name)) return;
    const r = await openRig(browser, srv, opts);
    pages.push([name, r]);
    try { await suite(r); } catch (err) { group = name; check('suite ran to the end', false, String(err && err.stack || err)); }
    group = name;
    const pageErrors = await r.eval(() => window.__pt.errors);
    check('no page errors, no console errors, no frame-loop errors', r.errors.length === 0 && r.logs.length === 0 && pageErrors.length === 0, { errors: r.errors, logs: r.logs, pageErrors });
    await r.page.close();
  };
  await run('landscape', { w: 844, h: 390, touch: true }, async (r) => {
    check('upright stage', r.rot === 0 && r.w === 844 && r.h === 390, { rot: r.rot, w: r.w, h: r.h });
    check('a touch screen starts with the touch flag set', (await r.now()).touch === true);
    await touchSuite(r, 'landscape');
  });
  await run('rotated', { w: 390, h: 844, touch: true }, async (r) => {
    check('portrait viewport + landscape lock: stage is rotated 90 degrees', r.rot === 90 && r.w === 844 && r.h === 390, { rot: r.rot, w: r.w, h: r.h });
    await touchSuite(r, 'rotated');
  });
  await run('simple', { w: 844, h: 390, touch: true, query: 'controls=simple' }, simpleSuite);
  await run('desktop', { w: 1280, h: 720, touch: false }, desktopSuite);
  await run('fallback', { w: 1280, h: 720, touch: false }, fallbackSuite);
  await run('devices', { w: 844, h: 390, touch: true }, deviceSuite);
  await browser.close(); await srv.close();
  const failed = results.filter((x) => !x.ok);
  console.log(JSON.stringify({ checks: results.length, passed: results.length - failed.length, failed: failed.map((x) => `[${x.group}] ${x.name}`), seconds: Math.round((Date.now() - t0) / 100) / 10 }, null, 1));
  process.exit(failed.length ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
