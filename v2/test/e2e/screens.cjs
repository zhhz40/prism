// E2E for src/ui/screens.js, driven through demo/screens.demo.js (fake G, a Flow stub that records its calls,
// Sensors/Sound stubs). Clicks and keys go through Playwright, so buttons have to be real and reachable.
//   node test/e2e/screens.cjs [--only ids,practice,join,name,settings,loadout,lobby,end,pause,toasts,modals,layout,live]
const path = require('path');
const qrcode = require('qrcode-generator');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const results = [];
let group = '';
function check(name, cond, detail) {
  results.push({ group, name, ok: !!cond });
  if (!cond) console.log(`  FAIL [${group}] ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const SIZES = [
  { name: '844x390', w: 844, h: 390, touch: true }, { name: '667x375', w: 667, h: 375, touch: true }, { name: '390x844', w: 390, h: 844, touch: true },
  { name: '1280x720', w: 1280, h: 720, touch: false }, { name: '640x360', w: 640, h: 360, touch: true }, { name: '932x430', w: 932, h: 430, touch: true },
  { name: '360x640', w: 360, h: 640, touch: true },
];
// every demo step that shows a different layout (toast steps run last: toasts linger for a few seconds)
const LAYOUT_STEPS = ['home', 'home-invite', 'home-no3d', 'home-error', 'practice', 'practice-horde', 'settings', 'settings-2', 'loadout', 'loadout-2', 'howto', 'howto-2',
  'lobby-host', 'lobby-host-2', 'lobby-ffa', 'lobby-alone', 'lobby-guest', 'lobby-ar', 'lobby-ar-ask', 'lobby-ar-guest', 'lobby-ar-2', 'qr', 'copy-fallback',
  'end-win', 'end-lose', 'end-horde', 'end-ffa', 'end-draw', 'end-guest', 'pause', 'pause-online', 'pause-settings', 'lobby-reconnect', 'toasts-lobby', 'toasts-play', 'toasts'];

async function open(browser, srv, o = {}) {
  const { page, errors, logs, ctx } = await newPage(browser, { w: o.w || 844, h: o.h || 390, touch: o.touch !== false });
  if (o.noFonts) await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto(`${srv.url}/.tmp/screens-e2e.html?test=1${o.query ? '&' + o.query : ''}${o.hash ? '#' + o.hash : ''}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  const t = { page, errors, logs, ctx };
  t.reload = async (query) => {                           // same context, so localStorage is kept
    await page.goto(`${srv.url}/.tmp/screens-e2e.html?test=1${query ? '&' + query : ''}`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  };
  t.step = (name) => page.evaluate((n) => window.__step(n), name);
  t.calls = (name) => page.evaluate((n) => window.__calls.filter((c) => !n || c.name === n), name || '');
  t.clearCalls = () => page.evaluate(() => { window.__calls.length = 0; });
  t.ev = (fn, arg) => page.evaluate(fn, arg);
  t.text = (sel) => page.evaluate((s) => { const el = document.querySelector(s); return el ? el.textContent : null; }, sel);
  t.count = (sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);
  t.shown = (sel) => page.evaluate((s) => { const el = document.querySelector(s); return !!el && el.getClientRects().length > 0 && window.getComputedStyle(el).visibility !== 'hidden'; }, sel);
  t.frames = (n = 4) => page.evaluate((k) => new Promise((res) => { const go = () => (k-- > 0 ? window.requestAnimationFrame(go) : res()); go(); }), n);
  t.until = (fn, arg, ms = 3000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  t.profile = () => page.evaluate(() => JSON.parse(window.localStorage.getItem('prismtag2:profile') || 'null'));
  t.done = async (label, o2 = {}) => {
    group = label;
    check('no page errors' + (o2.logsOk ? '' : ' or console errors'), errors.length === 0 && (o2.logsOk || logs.length === 0), { errors, logs });
    await ctx.close();
  };
  return t;
}
const want = (name) => !only || only.includes(name);

// ------------------------------------------------------------------ suites
async function idsSuite(browser, srv) {
  group = 'ids';
  const t = await open(browser, srv);
  check('Screens exports exactly init, update, toast', same(await t.ev(() => Object.keys(window.__demo.Screens).sort()), ['init', 'toast', 'update']));
  const tags = (ids) => t.ev((list) => list.map((id) => { const el = document.getElementById(id); return el ? el.tagName : null; }), ids);
  await t.step('home');
  check('home: #btnPractice #btnHost #btnJoin are buttons, #joinCode #nameInput are inputs', same(await tags(['btnPractice', 'btnHost', 'btnJoin', 'joinCode', 'nameInput']), ['BUTTON', 'BUTTON', 'BUTTON', 'INPUT', 'INPUT']));
  check('home: title, one-line promise and version tag', (await t.text('.sc-title-t')) === 'Prism Tag' && /Laser tag/.test(await t.text('.sc-promise')) && /^v\d/.test(await t.text('.sc-version')));
  check('home: profile chip shows rank, level and XP to the next level', (await t.text('.sc-rank b')) === 'Runner' && (await t.text('.sc-rank span')) === 'Level 6' && /128 \/ 1,407 XP/.test(await t.text('.sc-xpline')));
  check('home: exactly one hazard rule and one primary action', (await t.count('.sc-home .sc-hazard')) === 1 && (await t.count('.sc-home .sc-primary')) === 1);
  await t.step('lobby-host');
  check('lobby: #btnStart #btnLeave are buttons and #lobbyCode exists', same(await tags(['btnStart', 'btnLeave', 'lobbyCode']), ['BUTTON', 'BUTTON', 'DIV']));
  await t.step('end-win');
  check('end: #btnAgain #btnLeave are buttons and #endTitle exists', same(await tags(['btnAgain', 'btnLeave', 'endTitle']), ['BUTTON', 'BUTTON', 'H1']));
  check('no duplicate ids on any screen', (await t.ev(() => { const seen = {}; let dup = 0; document.querySelectorAll('[id]').forEach((n) => { if (seen[n.id]) dup++; seen[n.id] = 1; }); return dup; })) === 0);
  await t.step('play');
  check('play: no menu is attached, #screens lets touches through', (await t.count('.sc-layer > *, .sc-veil, .sc-pause')) === 0 && (await t.ev(() => window.getComputedStyle(document.querySelector('.sc-root')).pointerEvents)) === 'none');
  await t.step('home-no3d');
  check('no WebGL: a clear notice is shown', /cannot draw 3D graphics/.test(await t.text('.sc-notice') || ''));
  check('no WebGL: Practice, Host and Join cannot be used (disabled and out of sight), the rest of the menu still works', same(await t.ev(() => ['btnPractice', 'btnHost', 'btnJoin', 'joinCode'].map((id) => { const el = document.getElementById(id); return el.disabled && el.getClientRects().length === 0; })), [true, true, true, true]) && (await t.shown('#btnSettings')) && (await t.shown('#nameInput')));
  await t.done('ids');
}

async function practiceSuite(browser, srv) {
  group = 'practice';
  const t = await open(browser, srv);
  const p = t.page;
  await p.click('#btnPractice');
  check('Practice opens a dialog', (await t.shown('.sc-m-practice[role="dialog"]')) && (await t.text('#scModalTitle')) === 'Practice');
  check('four mode cards with their descriptions', (await t.count('.sc-m-practice .sc-cards .sc-seg-b')) === 4 && /Most tags wins/.test(await t.text('.sc-m-practice .sc-cards')));
  check('world toggle is offered when the phone has a camera and motion sensors', await t.shown('#scWorld'));
  await p.click('.sc-m-practice [data-v="horde"]');
  check('Last Stand hides the drone count and skill and explains why', (await t.ev(() => [document.querySelector('#scDrones').closest('.sc-field').hidden, document.querySelector('#scSkill').closest('.sc-field').hidden])).every(Boolean) && /waves/.test(await t.text('.sc-note')));
  await p.click('.sc-m-practice [data-v="team"]');
  await p.click('#scDrones [data-v="5"]');
  await p.click('#scSkill [data-v="3"]');
  await p.click('#scMins [data-v="8"]');
  await p.click('#scWorld [data-v="ar"]');
  check('the summary line follows the choices', (await t.text('.sc-summary')) === 'Team Battle · 5 Elite drones · 8 min · Camera AR', await t.text('.sc-summary'));
  await t.clearCalls();
  await p.click('#btnPracticeStart');
  await t.frames();
  const calls = await t.calls();
  check('Start calls Flow.goFullscreen() then Flow.practice(opts)', calls.length === 2 && calls[0].name === 'goFullscreen' && calls[1].name === 'practice', calls);
  check('Flow.practice gets the chosen options', calls[1] && same(calls[1].args[0], { mode: 'team', world: 'ar', botCount: 5, botLevel: 3, mins: 8 }), calls[1]);
  check('countdown: the sheet and the home screen are gone', (await t.ev(() => window.__demo.G.phase)) === 'countdown' && (await t.count('.sc-layer > *, .sc-veil')) === 0);
  await t.ev(() => window.__demo.Flow.leave());
  await t.frames();
  await p.click('#btnPractice');
  check('the last choices are remembered', same(await t.ev(() => [...document.querySelectorAll('.sc-m-practice [aria-checked="true"]')].map((b) => b.dataset.v)), ['team', 'ar', '5', '3', '8']));
  await p.keyboard.press('Escape');
  await t.ev(() => { window.__demo.demo.sup.camera = false; });
  await sleep(2100);                                      // the support probe is cached for two seconds
  await t.frames();
  await p.click('#btnPractice');
  check('no camera: the world toggle is not offered and practice falls back to the yard', !(await t.shown('#scWorld')) && / · Training yard$/.test(await t.text('.sc-summary')));
  await t.done('practice');
}

async function joinSuite(browser, srv) {
  group = 'join';
  let t = await open(browser, srv);
  let p = t.page;
  await p.click('#joinCode');
  await p.keyboard.type('a1b');
  check('the code field upper-cases and keeps letters only', (await p.inputValue('#joinCode')) === 'AB');
  await p.click('#btnJoin');
  check('a short code is refused with a message, Flow.join is not called', /4-letter code/.test(await t.text('#homeErr')) && (await t.calls('join')).length === 0);
  check('the code field gets the focus back', (await t.ev(() => document.activeElement.id)) === 'joinCode');
  await p.keyboard.type('-n o');
  check('typing clears the message', (await t.text('#homeErr')) === '');
  check('the fourth letter moves on to Join', (await p.inputValue('#joinCode')) === 'ABNO' && (await t.ev(() => document.activeElement.id)) === 'btnJoin');
  await p.fill('#joinCode', 'nope');
  await p.focus('#joinCode');
  await p.keyboard.press('Enter');
  await t.until(() => document.querySelector('#homeErr').textContent !== '');
  check('Enter in the field joins; a refused code shows the reason and stays home', same((await t.calls('join')).map((c) => c.args[0]), ['NOPE']) && /No match with the code NOPE/.test(await t.text('#homeErr')) && (await t.ev(() => window.__demo.G.phase)) === 'home');
  check('after a refusal the buttons work again', same(await t.ev(() => ['btnPractice', 'btnHost', 'btnJoin'].map((id) => document.getElementById(id).disabled)), [false, false, false]));
  await p.fill('#joinCode', 'krwt');
  await p.click('#btnJoin');
  await t.until(() => window.__demo.G.phase === 'lobby');
  check('a good code joins and shows the lobby with that code', (await t.text('#lobbyCode')) === 'KRWT' && (await t.ev(() => window.__demo.G.role)) === 'guest');
  await t.done('join');

  group = 'join';
  t = await open(browser, srv, { hash: 'qRsT' });
  check('an invite link pre-fills the code', (await t.page.inputValue('#joinCode')) === 'QRST');
  check('an invite link puts the focus and the primary colour on Join', (await t.ev(() => document.activeElement.id)) === 'btnJoin' && (await t.ev(() => document.querySelector('#btnJoin').classList.contains('sc-primary') && !document.querySelector('#btnPractice').classList.contains('sc-primary'))));
  check('an invite link says so', /invite/.test(await t.text('.sc-invite') || ''));
  await t.page.keyboard.press('Enter');
  await t.until(() => window.__demo.G.phase === 'lobby');
  check('Enter joins the invited match', same((await t.calls('join')).map((c) => c.args[0]), ['QRST']));
  await t.done('join (invite link)');

  group = 'join';
  t = await open(browser, srv);
  p = t.page;
  await t.ev(() => { window.__demo.demo.hostFails = true; });
  await p.click('#btnHost');
  await t.until(() => document.querySelector('#homeErr').textContent !== '');
  check('a failed host shows the reason on the home screen', /Could not reach the match service/.test(await t.text('#homeErr')));
  await t.ev(() => { window.__demo.demo.hostFails = false; });
  await t.ev(() => window.__demo.Store.set('hostSet', { mode: 'zone', mins: 8 }));
  await p.click('#btnHost');
  await t.until(() => window.__demo.G.phase === 'lobby');
  check('Host match passes the remembered mode and length to Flow.host', same((await t.calls('host')).pop().args[0], { mode: 'zone', mins: 8 }), await t.calls('host'));
  await t.done('join (host)');
}

async function nameSuite(browser, srv) {
  group = 'name';
  let t = await open(browser, srv);
  const p = t.page;
  check('the name field shows the saved name', (await p.inputValue('#nameInput')) === 'Nadia');
  await p.click('#nameInput');
  await p.keyboard.press('Control+A');
  await p.keyboard.type('  Zed   of 9 ');
  check('typing saves a cleaned name to G.profile (trimmed, single spaces)', (await t.ev(() => window.__demo.G.profile.name)) === 'Zed of 9', await t.ev(() => window.__demo.G.profile.name));
  check('the name is persisted through Store', ((await t.profile()) || {}).name === 'Zed of 9');
  await p.keyboard.press('Control+A');
  await p.keyboard.type('Commander Long Name Here');
  check('the field cannot take more than 14 characters', (await t.ev(() => document.querySelector('#nameInput').maxLength)) === 14 && (await p.inputValue('#nameInput')) === 'Commander Long' && (await t.ev(() => window.__demo.G.profile.name)) === 'Commander Long');
  await t.ev(() => { const el = document.querySelector('#nameInput'); el.value = 'A pasted name that is far too long'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  check('a pasted over-long name is cut to 14 characters before it is saved', (await t.ev(() => window.__demo.G.profile.name)) === 'A pasted name');
  await p.fill('#nameInput', 'Zed of 9');
  await p.fill('#nameInput', '   ');
  await p.press('#nameInput', 'Enter');
  check('an empty name keeps the last good one', (await t.ev(() => window.__demo.G.profile.name)) === 'Zed of 9' && (await p.inputValue('#nameInput')) === 'Zed of 9', [await t.ev(() => window.__demo.G.profile.name), await p.inputValue('#nameInput')]);
  await t.reload('keep=1');
  check('the name survives a reload', (await t.page.inputValue('#nameInput')) === 'Zed of 9' && (await t.ev(() => window.__demo.G.profile.name)) === 'Zed of 9');
  await t.done('name');

  group = 'name';
  t = await open(browser, srv, { query: 'fresh=1' });
  check('a new player gets a default name like "Player 4821", saved', /^Player \d{4}$/.test(await t.page.inputValue('#nameInput')) && /^Player \d{4}$/.test(((await t.profile()) || {}).name || ''));
  check('a new player starts as a level 1 Recruit', (await t.text('.sc-rank b')) === 'Recruit' && (await t.text('.sc-rank span')) === 'Level 1');
  await t.done('name (fresh)');
}

async function settingsSuite(browser, srv) {
  group = 'settings';
  let t = await open(browser, srv);
  const p = t.page;
  await t.ev(() => { window.__cfg = []; window.__demo.bus.on('cfg', (e) => window.__cfg.push(e)); });
  await p.click('#btnSettings');
  check('Settings opens a dialog', await t.shown('.sc-m-settings[role="dialog"]'));
  const kinds = await t.ev(() => { const o = {}; for (const k of Object.keys(window.__demo.G.cfg)) { const el = document.getElementById('cfg-' + k); o[k] = !el ? null : el.type === 'range' ? 'range' : el.getAttribute('role'); } return o; });
  check('every setting has the right kind of control', same(kinds, { sens: 'range', adsSens: 'range', invertY: 'switch', vol: 'range', sfx: 'range', voice: 'range', music: 'range', haptics: 'switch', lefty: 'switch', quality: 'radiogroup', aimAssist: 'switch', gyro: 'switch', arFov: 'range' }), kinds);
  check('sliders show their value', same(await t.ev(() => ['sens', 'vol', 'arFov'].map((k) => document.getElementById('cfg-' + k).closest('.sc-slider').querySelector('output').textContent)), ['1.00×', '80%', '66°']));
  await p.click('#cfg-invertY');
  check('a toggle calls setCfg: G.cfg changes and a cfg event goes out', (await t.ev(() => window.__demo.G.cfg.invertY)) === true && same(await t.ev(() => window.__cfg), [{ key: 'invertY', value: true }]));
  check('the toggle shows its state', (await t.ev(() => document.querySelector('#cfg-invertY').getAttribute('aria-checked'))) === 'true' && /On/.test(await t.text('#cfg-invertY .sc-toggle-s')));
  check('the change is persisted', ((await t.profile()) || { cfg: {} }).cfg.invertY === true);
  await p.focus('#cfg-sens');
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
  check('a slider applies live through setCfg', Math.abs((await t.ev(() => window.__demo.G.cfg.sens)) - 1.1) < 1e-9 && (await t.ev(() => window.__cfg.filter((e) => e.key === 'sens').length)) === 2);
  check('the slider readout follows', (await t.ev(() => document.querySelector('#cfg-sens').closest('.sc-slider').querySelector('output').textContent)) === '1.10×');
  await p.click('#cfg-quality [data-v="high"]');
  check('quality is a segmented choice', (await t.ev(() => window.__demo.G.cfg.quality)) === 'high' && (await t.ev(() => document.querySelector('#cfg-quality [data-v="high"]').getAttribute('aria-checked'))) === 'true');
  await p.focus('#cfg-vol');
  await p.keyboard.press('Home');
  check('volume can go to zero', (await t.ev(() => window.__demo.G.cfg.vol)) === 0 && ((await t.profile()) || { cfg: {} }).cfg.vol === 0);
  await p.keyboard.press('Escape');
  await t.reload('keep=1');
  await t.page.click('#btnSettings');
  check('settings survive a reload', same(await t.ev(() => { const c = window.__demo.G.cfg; return [c.invertY, c.quality, c.vol, Math.round(c.sens * 100)]; }), [true, 'high', 0, 110]) && (await t.page.inputValue('#cfg-vol')) === '0');
  await t.page.click('#btnCfgReset');
  check('Reset to defaults restores every setting and its control', same(await t.ev(() => { const c = window.__demo.G.cfg; return [c.invertY, c.quality, c.vol, c.sens, c.arFov]; }), [false, 'auto', 0.8, 1, 66]) && (await t.page.inputValue('#cfg-vol')) === '0.8' && (await t.ev(() => document.querySelector('#cfg-invertY').getAttribute('aria-checked'))) === 'false');
  await t.done('settings');
}

async function loadoutSuite(browser, srv) {
  group = 'loadout';
  const t = await open(browser, srv);
  const p = t.page;
  const slots = () => t.ev(() => window.__demo.G.profile.slots.slice());
  await p.click('#btnLoadout');
  check('Loadout opens with the saved blasters', same(await slots(), ['pulse', 'longshot']) && (await t.text('#scSlot1 b')) === 'Pulse Rifle' && (await t.text('#scSlot2 b')) === 'Longshot');
  check('four blaster cards, each with class, four stat bars and a silhouette', (await t.count('.sc-gcard')) === 4 && (await t.count('.sc-gcard .sc-bar')) === 16 && (await t.count('.sc-gcard svg.sc-gun')) === 4 && /Shotgun/.test(await t.text('#scGun-scatter')));
  check('stat bars come from WEAPONS', /70/.test(await t.text('#scGun-longshot .sc-bar:nth-child(1)')) && /750 rpm/.test(await t.text('#scGun-volt .sc-bar:nth-child(2)')) && /9 × 8/.test(await t.text('#scGun-scatter .sc-bar:nth-child(1)')));
  await p.click('#scGun-longshot');                       // slot 1 is active; longshot sits in slot 2
  check('picking the blaster from the other slot swaps the two, never duplicates', same(await slots(), ['longshot', 'pulse']), await slots());
  check('the swap is explained', /different blaster/.test(await t.text('.sc-lo-note')));
  await p.click('#scGun-longshot');
  check('picking the blaster already in the slot changes nothing', same(await slots(), ['longshot', 'pulse']));
  await p.click('#scGun-volt');
  check('a free blaster goes into the active slot', same(await slots(), ['volt', 'pulse']));
  await p.click('#scSlot2');
  await p.click('#scGun-scatter');
  check('slot 2 can be changed after selecting its tab', same(await slots(), ['volt', 'scatter']));
  await p.click('#scGun-volt');
  check('duplicates are impossible from slot 2 as well', same(await slots(), ['scatter', 'volt']));
  check('the loadout is persisted', same(((await t.profile()) || {}).slots, ['scatter', 'volt']));
  check('cards show which slot holds them', (await t.text('#scGun-scatter .sc-gcard-slot')) === 'Slot 1' && (await t.text('#scGun-volt .sc-gcard-slot')) === 'Slot 2' && (await t.text('#scGun-pulse .sc-gcard-slot')) === '');
  check('seven finishes, locked ones say the level they need', (await t.count('.sc-finish')) === 7 && (await t.count('.sc-finish.sc-locked')) === 3 && /Level 12/.test(await t.text('#scSkin-gold')));
  await p.click('#scSkin-gold');
  check('a locked finish cannot be equipped and says why', (await t.ev(() => window.__demo.G.profile.skin)) === 'range' && /unlocks at level 12/.test(await t.text('.sc-lo-finish .sc-hint')));
  await p.click('#scSkin-frost');
  check('an unlocked finish is equipped and saved', (await t.ev(() => window.__demo.G.profile.skin)) === 'frost' && ((await t.profile()) || {}).skin === 'frost' && (await t.ev(() => document.querySelector('#scSkin-frost').getAttribute('aria-pressed'))) === 'true');
  await t.done('loadout');
}

async function lobbySuite(browser, srv) {
  group = 'lobby';
  let t = await open(browser, srv);
  let p = t.page;
  const settle = async () => { await sleep(320); await t.frames(); };
  await t.step('lobby-alone');
  const why = await t.ev(() => window.__demo.G.lobby.why);
  check('the lobby shows the code from G.net', (await t.text('#lobbyCode')) === 'KRWT');
  check('Start is disabled with the reason from G.lobby.why', (await t.ev(() => document.querySelector('#btnStart').disabled)) === true && why.length > 0 && (await t.text('#startWhy')) === why, [why, await t.text('#startWhy')]);
  check('one player row, marked as you and host', (await t.count('.sc-prow')) === 1 && /You · Host/.test(await t.text('.sc-prow.sc-me')) && (await t.text('.sc-count')) === '1 / 8');
  // the QR must encode origin + pathname + '#' + code
  const url = await t.ev(() => window.location.origin + window.location.pathname + '#KRWT');
  const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
  const n = qr.getModuleCount(), expected = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) expected.push(qr.isDark(r, c) ? 1 : 0);
  const drawn = await t.ev((count) => {
    const cv = document.querySelector('.sc-qr-c'), g = cv.getContext('2d'), cell = cv.width / (count + 8), out = [];
    if (cell !== Math.round(cell)) return { cell };
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) out.push(g.getImageData(Math.floor((c + 4.5) * cell), Math.floor((r + 4.5) * cell), 1, 1).data[0] < 128 ? 1 : 0);
    const corner = g.getImageData(1, 1, 1, 1).data[0];
    return { cell, out, corner, css: cv.getBoundingClientRect().width, px: cv.width, dpr: window.devicePixelRatio };
  }, n);
  check('the QR is drawn with whole-pixel modules and a light quiet zone', drawn.cell >= 2 && drawn.corner > 200 && Math.abs(drawn.css * drawn.dpr - drawn.px) < 0.01, { cell: drawn.cell, css: drawn.css, px: drawn.px });
  check('the QR encodes the invite link (origin + path + #code)', same(drawn.out, expected), { url, n });
  check('Share is offered only where navigator.share exists', (await t.count('#btnShare')) === (await t.ev(() => (navigator.share ? 1 : 0))));

  await t.clearCalls();
  await p.click('#lbSkill [data-v="3"]');
  await p.click('#btnAddBot');
  await settle();
  check('Add drone calls Flow.addBot with the chosen skill', same((await t.calls('addBot')).map((c) => c.args), [[3]]) && same((await t.calls('setOption')).map((c) => c.args), [['botLevel', 3]]));
  check('the new drone shows up, Start becomes available', (await t.count('.sc-prow')) === 2 && /Drone · Elite/.test(await t.text('.sc-prow.sc-drone')) && (await t.ev(() => document.querySelector('#btnStart').disabled)) === false && /2 players ready/.test(await t.text('#startWhy')));
  check('team mode shows two team columns', (await t.count('.sc-tcol.sc-t1, .sc-tcol.sc-t2')) === 2 && /Ember/.test(await t.text('.sc-t1 .sc-tcol-h')) && /Frost/.test(await t.text('.sc-t2 .sc-tcol-h')));
  await p.click('.sc-prow.sc-me');
  await settle();
  check('tapping your own row switches team through Flow.setTeam', same((await t.calls('setTeam')).map((c) => c.args), [[2]]) && (await t.count('.sc-t2 .sc-prow.sc-me')) === 1);
  check('with one team empty Start is blocked again, with the new reason', (await t.ev(() => document.querySelector('#btnStart').disabled)) === true && (await t.text('#startWhy')) === 'Both teams need at least one player.');
  await p.click('.sc-prow.sc-me');
  await settle();
  await p.click('#lbMode [data-v="ffa"]');
  await p.click('#lbMins [data-v="8"]');
  await settle();
  check('host controls call Flow.setOption', same((await t.calls('setOption')).slice(1).map((c) => c.args), [['mode', 'ffa'], ['mins', 8]]));
  check('free for all drops the team columns', (await t.count('.sc-tcol')) === 0 && (await t.count('.sc-plist > .sc-prow')) === 2);
  await sleep(800);
  check('the host setup is remembered for next time', same(await t.ev(() => window.__demo.Store.get('hostSet', null)), { mode: 'ffa', mins: 8 }));
  await p.click('.sc-prow-x');
  await settle();
  check('a drone row has a remove button that calls Flow.removeBot', (await t.calls('removeBot')).length === 1 && (await t.count('.sc-prow')) === 1);
  check('the tag check setting stays hidden in the training yard', !(await t.shown('#lbHit')) && !(await t.shown('.sc-lb-ar')));

  await p.click('#lbWorld [data-v="ar"]');
  await settle();
  check('Real world shows the tag check choices with explanations', (await t.shown('#lbHit')) && (await t.count('#lbHit .sc-seg-b small')) === 3 && /GPS position/.test(await t.text('#lbHit')));
  check('Real world shows the readiness checklist: camera, motion, location', (await t.shown('.sc-lb-ar')) && same(await t.ev(() => [...document.querySelectorAll('.sc-check b')].map((b) => b.textContent)), ['Camera', 'Motion sensors', 'Location']));
  check('Real world shows the safety note', /open space/.test(await t.text('.sc-safety')) && /traffic/.test(await t.text('.sc-safety')) && /daylight/.test(await t.text('.sc-safety')));
  await p.click('#lbHit [data-v="cam"]');
  await settle();
  check('the tag check goes through Flow.setOption', same((await t.calls('setOption')).pop().args, ['hit', 'cam']));
  await t.ev(() => { window.__demo.demo.arResult = { camera: false, motion: true, gps: false, errors: ['Camera permission was denied. Allow it in the browser settings.'] }; });
  await p.click('#btnPrepAR');
  await t.until(() => /denied/.test(document.querySelector('.sc-ar-errs').textContent));
  check('the enable button calls Flow.prepAR and shows the errors it returns', (await t.calls('prepAR')).length === 1 && /Camera permission was denied/.test(await t.text('.sc-ar-errs')));
  await t.ev(() => { window.__demo.demo.arResult = null; });
  await p.click('#btnPrepAR');
  await t.until(() => document.querySelectorAll('.sc-check.sc-ok').length === 3);
  check('when everything is on the checklist is green, with the GPS accuracy from G.pose', (await t.count('.sc-check.sc-ok')) === 3 && /Good to 6 m/.test(await t.text('.sc-checks')) && /Your phone is ready/.test(await t.text('.sc-ar-errs')) && !(await t.shown('#btnPrepAR')));
  await t.ev(() => { window.__demo.G.pose.fix.acc = 38; });
  await settle();
  check('poor GPS accuracy is flagged, and the phone is not called ready', (await t.count('.sc-check.sc-warn')) === 1 && /38 m/.test(await t.text('.sc-check.sc-warn')) && /still rough/.test(await t.text('.sc-ar-errs')) && !/is ready/.test(await t.text('.sc-ar-errs')));

  await p.click('#btnLeave');
  check('Leave needs a second tap', (await t.calls('leave')).length === 0 && /Tap again/.test(await t.text('#btnLeave')) && (await t.ev(() => document.querySelector('#btnLeave').classList.contains('sc-armed'))));
  await p.click('#btnLeave');
  await t.frames();
  check('the second tap calls Flow.leave and returns home', (await t.calls('leave')).length === 1 && (await t.shown('#btnPractice')));

  await t.step('lobby-host');
  check('six players including drones: three per team, drones marked', (await t.count('.sc-prow')) === 6 && (await t.count('.sc-t1 .sc-prow')) === 3 && (await t.count('.sc-prow.sc-drone')) === 2 && (await t.count('.sc-prow-x')) === 2);
  await t.clearCalls();
  await p.click('#btnStart');
  await t.frames();
  check('Start calls Flow.goFullscreen() then Flow.start()', same((await t.calls()).map((c) => c.name), ['goFullscreen', 'start']) && (await t.ev(() => window.__demo.G.phase)) === 'countdown');

  // copy link: the happy path and the visible fallback
  await t.step('lobby-host');
  await t.ev(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (s) => { window.__copied = s; return Promise.resolve(); } } }); });
  await p.click('#btnCopy');
  await t.until(() => /copied/.test(document.querySelector('#btnCopy').textContent));
  check('Copy link writes the invite link to the clipboard and says so', (await t.ev(() => window.__copied)) === url && /Link copied/.test(await t.text('#btnCopy')));
  await t.ev(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('blocked')) } }); });
  await p.click('#btnCopy');
  await t.until(() => !document.querySelector('#inviteLink').hidden);
  check('when the clipboard is blocked the link is shown and selected', (await p.inputValue('#inviteLink')) === url && (await t.ev(() => { const el = document.querySelector('#inviteLink'); return document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length; })) && /copy it/.test(await t.text('.sc-lb-code .sc-hint[role="status"]')));
  await t.done('lobby');

  group = 'lobby';
  t = await open(browser, srv);
  p = t.page;
  await t.step('lobby-guest');
  check('a guest has no Start button and no host controls', (await t.count('#btnStart, #lbMode, #btnAddBot, .sc-prow-x')) === 0);
  check('a guest sees the settings read-only', /Team Battle/.test(await t.text('.sc-facts')) && /5 minutes/.test(await t.text('.sc-facts')) && /Training yard/.test(await t.text('.sc-facts')));
  check('a guest is told to wait for the host', /Waiting for the host/.test(await t.text('#startWhy')));
  await t.ev(() => window.__demo.bus.emit('net', { status: 'reconnecting' }));
  await t.frames();
  check('connection trouble shows in the lobby header and in the action bar (no toast on top of them)', /Reconnecting/.test(await t.text('.sc-net')) && /Reconnecting/.test(await t.text('#startWhy')) && (await t.count('.sc-toast')) === 0);
  await t.ev(() => window.__demo.Flow.start());
  await t.frames();
  check('in a match the same trouble is a toast', (await t.ev(() => window.__demo.G.phase)) === 'countdown' && /Reconnecting/.test(await t.text('.sc-toast-warn') || ''));
  await sleep(6200);
  check('the reconnecting toast does not time out', /Reconnecting/.test(await t.text('.sc-toast-warn') || ''));
  await t.ev(() => window.__demo.bus.emit('net', { status: 'open' }));
  await t.frames();
  check('when the connection is back the warning goes and a short note says so', (await t.count('.sc-toast-warn')) === 0 && /Back online/.test(await t.text('.sc-toast-good') || ''));
  await t.step('lobby-guest');
  await t.ev(() => { window.__demo.bus.emit('net', { status: 'reconnecting' }); window.__demo.bus.emit('net', { status: 'open' }); });
  await t.frames();
  check('the lobby header goes back to Connected', /Connected/.test(await t.text('.sc-net')) && /Waiting for the host/.test(await t.text('#startWhy')));
  await t.step('lobby-ar-guest');
  check('a guest in a real-world match sees their own phone checks and the tag check in words', (await t.shown('.sc-lb-ar')) && /Tags confirmed by/.test(await t.text('.sc-facts')) && (await t.count('.sc-check.sc-warn')) === 1);
  check('players without a location fix are marked', /No location yet/.test(await t.text('.sc-prow.sc-nofix') || ''));
  await t.done('lobby (guest)');
}

async function endSuite(browser, srv) {
  group = 'end';
  const t = await open(browser, srv);
  const p = t.page;
  await t.step('end-win');
  check('victory headline with the reason', (await t.text('#endTitle')) === 'Victory' && (await t.text('.sc-end-why')) === 'Ember reached 40 tags. Ember 40, Frost 33.');
  check('the board lists every player in team sections, my team first', (await t.count('.sc-board tbody tr:not(.sc-board-team)')) === 8 && same(await t.ev(() => [...document.querySelectorAll('.sc-board-team b')].map((b) => b.textContent)), ['Ember', 'Frost']) && same(await t.ev(() => [...document.querySelectorAll('.sc-board-team span')].map((b) => b.textContent)), ['40', '33']));
  check('my row is highlighted with tags, downs, assists, headshots, accuracy', (await t.count('.sc-board tr.sc-me')) === 1 && same(await t.ev(() => [...document.querySelectorAll('.sc-board tr.sc-me td')].map((c) => c.textContent)), ['1', '14', '6', '5', '4', '46%', '1,750']));
  check('awards have human labels', same(await t.ev(() => [...document.querySelectorAll('.sc-board .sc-award')].map((a) => a.textContent)), ['MVP', 'Support', 'Sharpshooter', 'Headhunter', 'Survivor']) && /MVP · top score/.test(await t.text('.sc-end-awards')));
  check('XP block: gain, where it came from, bar, level-up and the new finish', (await t.text('.sc-xp-gain')) === '+2,150' && /14 tags \+1,400/.test(await t.text('.sc-xp-parts')) && (await t.shown('.sc-levelup')) && /Level 7/.test(await t.text('.sc-levelup')) && /Arctic/.test(await t.text('.sc-unlocks')) && /871 \/ 1,529 XP/.test(await t.text('.sc-xp-line')));
  check('the XP breakdown adds up to the gain', (await t.ev(() => [...document.querySelectorAll('.sc-xp-parts b')].reduce((s, b) => s + Number(b.textContent.replace(/[^0-9]/g, '')), 0))) === 2150);
  await t.clearCalls();
  await p.click('#btnAgain');
  await t.frames();
  check('Play again calls Flow.goFullscreen() then Flow.again()', same((await t.calls()).map((c) => c.name), ['goFullscreen', 'again']));
  await t.step('end-lose');
  check('defeat headline, own team listed first', (await t.text('#endTitle')) === 'Defeat' && /Frost reached 100 points/.test(await t.text('.sc-end-why')) && (await t.text('.sc-board-team b')) === 'Ember');
  check('no level-up when no level was crossed', !(await t.shown('.sc-levelup')) && (await t.text('.sc-xp-gain')) === '+1,043');
  await t.step('end-horde');
  check('horde headline is the wave reached', (await t.text('#endTitle')) === 'Wave 7 reached' && /74 drones tagged/.test(await t.text('.sc-end-why')));
  check('the horde board lists the squad, not the drones', (await t.count('.sc-board tbody tr:not(.sc-board-team)')) === 3 && (await t.count('.sc-board tr.sc-drone')) === 0);
  check('several levels at once: the last one is announced with every new finish', /Level 7/.test(await t.text('.sc-levelup')) && (await t.count('.sc-unlock')) === 2);
  await t.step('end-draw');
  check('draw headline', (await t.text('#endTitle')) === 'Draw' && /tied/.test(await t.text('.sc-end-why')));
  await t.step('end-ffa');
  check('free for all loss: defeat, the winner named, XP worked out from the table when Client sent none', (await t.text('#endTitle')) === 'Defeat' && /Viper led with 17 tags/.test(await t.text('.sc-end-why')) && (await t.text('.sc-xp-gain')) === '+1,500', await t.text('.sc-xp-gain'));
  check('solo can play again', await t.shown('#btnAgain'));
  await t.step('end-guest');
  check('a guest has no Play again and is told to wait for the host', (await t.count('#btnAgain')) === 0 && /Waiting for the host/.test(await t.text('.sc-lb-foot .sc-why')));
  await t.clearCalls();
  await p.click('#btnLeave');
  await t.frames();
  check('Leave on the results screen calls Flow.leave', (await t.calls('leave')).length === 1 && (await t.shown('#btnPractice')));
  await t.done('end');
}

async function liveSuite(browser, srv) {
  group = 'live';
  const t = await open(browser, srv, { query: 'live=1' });
  check('first visit plays the entrance (not in test mode)', (await t.count('.sc-home.sc-intro')) === 1);
  check('the title is painted on the canvas over real text', (await t.count('.sc-title.sc-painted')) === 1 && (await t.ev(() => { const c = document.querySelector('.sc-title-c'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 16) if (d[i] > 200) n++; return n; })) > 500);
  await sleep(2300);
  check('the entrance ends and leaves everything visible', (await t.count('.sc-home.sc-intro')) === 0 && (await t.ev(() => ['.sc-title-c', '#btnPractice', '#btnHost', '.sc-join', '.sc-home-side', '.sc-home-nav'].map((s) => window.getComputedStyle(document.querySelector(s)).opacity))).every((o) => o === '1'));
  await t.ev(() => window.__demo.Flow.leave());
  await t.step('home');
  check('the entrance plays once per visit', (await t.count('.sc-home.sc-intro')) === 0);
  await t.ev(() => {                                       // watch the count-up from outside
    window.__seen = { gains: [], full: false, stampWhileFull: false };
    new MutationObserver(() => {
      const g = document.querySelector('.sc-xp-gain'), bar = document.querySelector('.sc-xp-bar');
      if (!g || !bar) return;
      const v = Number(g.textContent.replace(/[^0-9]/g, '')), list = window.__seen.gains;
      if (list[list.length - 1] !== v) list.push(v);
      if (bar.classList.contains('sc-full')) { window.__seen.full = true; if (!document.querySelector('.sc-levelup').hidden && document.querySelector('.sc-xpbar i').style.width === '100%') window.__seen.stampWhileFull = true; }
    }).observe(document.querySelector('#screens'), { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await t.step('end-win');
  await t.until(() => { const u = document.querySelector('.sc-unlocks'); return !!u && !u.hidden; }, null, 7000);   // the last thing the count-up does
  await t.frames();
  const seen = await t.ev(() => window.__seen);
  check('the XP count-up starts from zero and climbs in many steps', seen.gains[0] === 0 && seen.gains.length > 20 && seen.gains.every((v, i) => i === 0 || v > seen.gains[i - 1]) && seen.gains[seen.gains.length - 1] === 2150, { n: seen.gains.length, head: seen.gains.slice(0, 4) });
  check('crossing a level brims the bar and stamps the level', seen.full && seen.stampWhileFull && (await t.shown('.sc-levelup')) && (await t.count('.sc-xp-bar.sc-full')) === 0, { full: seen.full, stamp: seen.stampWhileFull });
  check('the count-up lands on the final numbers and reveals the new finish', (await t.text('.sc-xp-gain')) === '+2,150' && /871 \/ 1,529 XP/.test(await t.text('.sc-xp-line')) && (await t.shown('.sc-unlock')));
  check('level-up plays its sound once', (await t.ev(() => window.__demo.demo.sounds.filter((s) => s === 'level_up').length)) === 1);
  await t.done('live');
}

async function pauseSuite(browser, srv) {
  group = 'pause';
  const t = await open(browser, srv);
  const p = t.page;
  await t.step('play');
  await t.ev(() => window.__demo.Flow.pause(true));
  await t.frames();
  check('a pause event during play shows the overlay with Resume focused', (await t.shown('.sc-pause[role="dialog"]')) && (await t.ev(() => document.activeElement.id)) === 'btnResume' && (await t.text('#scPauseTitle')) === 'Paused');
  await t.clearCalls();
  await p.focus('#pauseSens');
  await p.keyboard.press('ArrowLeft');
  check('quick sliders apply through setCfg', Math.abs((await t.ev(() => window.__demo.G.cfg.sens)) - 0.95) < 1e-9);
  const held = [];
  for (let i = 0; i < 9; i++) { await p.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab'); held.push(await t.ev(() => !!document.activeElement.closest('.sc-pause'))); }
  check('Tab stays inside the pause box', held.every(Boolean));
  await p.click('#btnPauseSettings');
  check('Settings opens over the pause overlay', (await t.shown('.sc-m-settings')) && (await t.shown('.sc-pause')));
  check('the settings sheet reflects the quick slider', (await p.inputValue('#cfg-sens')) === '0.95');
  await p.keyboard.press('Escape');
  check('Escape closes the sheet and keeps the match paused', !(await t.shown('.sc-m-settings')) && (await t.shown('.sc-pause')) && (await t.calls('pause')).length === 0);
  await p.click('#btnPauseLeave');
  check('Leave match needs a second tap', (await t.calls('leave')).length === 0 && /Tap again/.test(await t.text('#btnPauseLeave')));
  await p.click('#btnResume');
  await t.frames();
  check('Resume calls Flow.pause(false) and removes the overlay', same((await t.calls('pause')).map((c) => c.args), [[false]]) && (await t.count('.sc-pause')) === 0);
  await t.ev(() => window.__demo.Flow.pause(true));
  await t.frames();
  await p.click('#btnPauseLeave'); await p.click('#btnPauseLeave');
  await t.frames();
  check('the second tap leaves the match', (await t.calls('leave')).length === 1 && (await t.ev(() => window.__demo.G.phase)) === 'home' && (await t.count('.sc-pause')) === 0);
  await t.step('pause-online');
  check('online the overlay says the match keeps running', (await t.text('#scPauseTitle')) === 'Menu' && /keeps running/.test(await t.text('.sc-pause .sc-hint')));
  await t.ev(() => { window.__demo.G.paused = false; });
  await t.frames(6);
  check('the overlay follows G.paused even without a pause event (Flow.reset)', (await t.count('.sc-pause')) === 0);
  await t.done('pause');

  group = 'pause';
  const r = await open(browser, srv, { w: 390, h: 844 });
  await r.step('pause');
  const box = await r.ev(() => { const b = document.querySelector('.sc-pause-box').getBoundingClientRect(); return { w: b.width, h: b.height, l: b.left, t: b.top, r: b.right, b: b.bottom, rot: window.__demo.View.rot }; });
  check('held upright, the match stage is turned and the pause box turns with it, inside the screen', box.rot === 90 && box.h > box.w && box.l >= 0 && box.t >= 0 && box.r <= 390 && box.b <= 844, box);
  await r.page.click('#btnResume');
  await r.frames();
  check('buttons still work on the turned stage', (await r.count('.sc-pause')) === 0 && same((await r.calls('pause')).pop().args, [false]));
  await r.done('pause (turned stage)');
}

async function toastSuite(browser, srv) {
  group = 'toasts';
  const t = await open(browser, srv);
  await t.ev(() => { const S = window.__demo.Screens; S.toast('One'); S.toast('Two', 'good'); S.toast('Three', 'warn'); });
  check('toast(text, kind) adds a toast per call with its kind', same(await t.ev(() => [...document.querySelectorAll('#toasts .sc-toast')].map((n) => n.className + '|' + n.textContent)), ['sc-toast sc-toast-info|One', 'sc-toast sc-toast-good|Two', 'sc-toast sc-toast-warn|Three']));
  await t.ev(() => { window.__demo.Screens.toast('Four'); window.__demo.bus.emit('toast', { text: 'Five', kind: 'warn' }); });
  check('at most three are stacked, the oldest go first; the toast bus event works', same(await t.ev(() => [...document.querySelectorAll('#toasts .sc-toast')].map((n) => n.textContent)), ['Three', 'Four', 'Five']));
  await t.ev(() => { window.__demo.Screens.toast('Five', 'warn'); window.__demo.Screens.toast(''); window.__demo.Screens.toast(null); });
  check('a repeated message does not stack, empty ones are ignored', (await t.count('#toasts .sc-toast')) === 3);
  check('toasts never take touches', (await t.ev(() => window.getComputedStyle(document.querySelector('.sc-toast')).pointerEvents)) === 'none');
  check('toast text is inserted as text', (await t.ev(() => { window.__demo.Screens.toast('<img src=x onerror=window.__xss=1>'); return document.querySelectorAll('#toasts img').length + (window.__xss ? 1 : 0); })) === 0);
  await sleep(6200);
  check('toasts dismiss themselves', (await t.count('#toasts .sc-toast')) === 0);
  await t.step('toasts-play');
  const pos = await t.ev(() => { const r = document.querySelector('.sc-toast').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: window.innerWidth, h: window.innerHeight }; });
  check('in a match toasts sit under the radar on the move side, away from the centre', pos.t > 100 && pos.r < pos.w * 0.5 && pos.b < pos.h * 0.6, pos);
  await t.ev(() => window.__demo.bus.emit('cfg', { key: 'lefty', value: (window.__demo.G.cfg.lefty = true) }));
  const posL = await t.ev(() => { const r = document.querySelector('.sc-toast').getBoundingClientRect(); return { l: r.left, w: window.innerWidth }; });
  check('with the left-handed layout they move to the other side', posL.l > posL.w * 0.5, posL);
  check('and the text is not mirrored', (await t.ev(() => window.getComputedStyle(document.querySelector('#toasts .sc-toasts, .sc-toasts')).transform)) === 'none');
  await t.done('toasts');

  group = 'toasts';
  const r = await open(browser, srv, { w: 390, h: 844 });
  await r.step('toasts-play');
  const b = await r.ev(() => { const x = document.querySelector('.sc-toast').getBoundingClientRect(); return { w: x.width, h: x.height, l: x.left, t: x.top, r: x.right, b: x.bottom }; });
  check('on the turned stage toasts turn with it and stay on screen', b.h > b.w && b.l >= 0 && b.t >= 0 && b.r <= 390 && b.b <= 844, b);
  await r.done('toasts (turned stage)');
}

async function modalSuite(browser, srv) {
  group = 'modals';
  const t = await open(browser, srv, { w: 1280, h: 720, touch: false });
  const p = t.page;
  for (const [id, cls] of [['btnPractice', 'practice'], ['btnSettings', 'settings'], ['btnLoadout', 'loadout'], ['btnHowTo', 'howto']]) {
    await p.click('#' + id);
    const open1 = await t.shown('.sc-m-' + cls);
    await p.keyboard.press('Escape');
    check(`${cls}: opens from its button, Escape closes it and focus returns to the button`, open1 && (await t.count('.sc-veil')) === 0 && (await t.ev(() => document.activeElement.id)) === id);
    await p.click('#' + id);
    await p.click('.sc-modal .sc-x');
    const closed = (await t.count('.sc-veil')) === 0;
    await p.click('#' + id);
    await p.mouse.click(6, 300);                           // the dimmed area outside the sheet
    check(`${cls}: the close button and a click outside both close it`, closed && (await t.count('.sc-veil')) === 0);
  }
  await p.click('#btnSettings');
  const inside = [];
  for (let i = 0; i < 24; i++) { await p.keyboard.press('Tab'); inside.push(await t.ev(() => !!document.activeElement.closest('.sc-modal'))); }
  for (let i = 0; i < 5; i++) { await p.keyboard.press('Shift+Tab'); inside.push(await t.ev(() => !!document.activeElement.closest('.sc-modal'))); }
  check('Tab stays inside an open sheet', inside.every(Boolean));
  await p.keyboard.press('Escape');
  await p.click('#btnSettings');
  await p.keyboard.press('Shift+Tab');                    // straight after opening, focus is on the sheet itself
  check('Shift+Tab right after opening stays inside too', await t.ev(() => !!document.activeElement.closest('.sc-modal')));
  await p.keyboard.press('Escape');
  await p.click('#btnHowTo');
  const how = await t.text('.sc-m-howto');
  check('How to play covers touch, keys, the four modes, six gadgets with costs and real-world tips', /Drag anywhere/.test(how) && /W A S D/.test(how) && ['Free For All', 'Team Battle', 'Hold The Zone', 'Last Stand', 'Shield', 'Flash', 'Grenade', 'Rocket', 'Turret', 'Airstrike', 'traffic'].every((w) => how.includes(w)) && same(await t.ev(() => [...document.querySelectorAll('.sc-cost')].map((c) => c.textContent)), ['2', '3', '3', '4', '5', '7']));
  await p.keyboard.press('Escape');
  await p.click('#btnPractice');
  await p.focus('#scMins [aria-checked="true"]');
  await p.keyboard.press('ArrowRight');
  check('segmented choices work with the arrow keys', (await t.ev(() => document.activeElement.dataset.v)) === '8' && / · 8 min/.test(await t.text('.sc-summary')));
  await p.keyboard.press('Escape');
  await t.step('qr');
  check('the QR opens large in its own sheet', (await t.shown('.sc-m-qr .sc-qr-big')) && (await t.ev(() => document.querySelector('.sc-qr-big').getBoundingClientRect().width)) >= 240);
  await p.keyboard.press('Escape');
  check('Escape closes the QR sheet and leaves the lobby', (await t.count('.sc-veil')) === 0 && (await t.shown('#lobbyCode')));
  check('buttons play ui_tap and ui_back through Sound when it exists', await t.ev(() => { const s = window.__demo.demo.sounds; return s.includes('ui_tap') && s.includes('ui_back'); }));
  await t.done('modals');

  group = 'modals';
  const k = await open(browser, srv);                     // the on-screen keyboard shrinks the viewport
  await k.page.click('#joinCode');
  await k.page.setViewportSize({ width: 844, height: 170 });
  await k.frames(6);
  await k.ev(() => document.activeElement.scrollIntoView({ block: 'center' }));
  await k.frames();
  const f = await k.ev(() => { const r = document.querySelector('#joinCode').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: window.innerHeight, id: document.activeElement.id }; });
  check('with the keyboard up the focused field can still be scrolled into view', f.id === 'joinCode' && f.top >= 0 && f.bottom <= f.h, f);
  await k.done('modals (keyboard)');
}

async function layoutSuite(browser, srv) {
  for (const size of SIZES) {
    group = 'layout ' + size.name;
    const t = await open(browser, srv, size);
    for (const step of LAYOUT_STEPS) {
      await t.step(step);
      await sleep(step.indexOf('lobby') === 0 ? 260 : 60);
      await t.frames(3);
      const issues = await t.ev(() => window.__audit());
      check(`${step}: nothing overflows the stage or its own box`, issues.length === 0, issues);
    }
    await t.done('layout ' + size.name);
  }
  for (const size of [SIZES[0], SIZES[2], SIZES[4]]) {      // fallback fonts are wider: the layout must hold without the web fonts
    group = 'layout ' + size.name + ' (no web fonts)';
    const t = await open(browser, srv, { ...size, noFonts: true });
    for (const step of LAYOUT_STEPS) {
      await t.step(step);
      await sleep(step.indexOf('lobby') === 0 ? 260 : 60);
      await t.frames(3);
      const issues = await t.ev(() => window.__audit());
      check(`${step}: holds with fallback fonts`, issues.length === 0, issues);
    }
    await t.done('layout ' + size.name + ' (no web fonts)', { logsOk: true });
  }
}

(async () => {
  const t0 = Date.now();
  await buildPage('demo/screens.demo.js', path.join(ROOT, '.tmp', 'screens-e2e.html'));
  const srv = await startServer(0), browser = await launch();
  const suites = { ids: idsSuite, practice: practiceSuite, join: joinSuite, name: nameSuite, settings: settingsSuite, loadout: loadoutSuite, lobby: lobbySuite, end: endSuite, live: liveSuite, pause: pauseSuite, toasts: toastSuite, modals: modalSuite, layout: layoutSuite };
  for (const name of Object.keys(suites)) {
    if (!want(name)) continue;
    try { await suites[name](browser, srv); } catch (err) { group = name; check('suite ran to the end', false, String(err && err.stack || err).split('\n').slice(0, 4).join(' | ')); }
  }
  await browser.close(); await srv.close();
  const failed = results.filter((x) => !x.ok);
  console.log(JSON.stringify({ checks: results.length, passed: results.length - failed.length, failed: failed.map((x) => `[${x.group}] ${x.name}`), seconds: Math.round((Date.now() - t0) / 100) / 10 }, null, 1));
  process.exit(failed.length ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
