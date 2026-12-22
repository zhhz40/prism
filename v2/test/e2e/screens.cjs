// E2E for src/ui/screens.js and src/ui/shop.js, driven through demo/shop.demo.js, which starts the bench in
// demo/screens.demo.js (fake G, a Flow stub that records its calls, Sensors/Sound/Pay/Ads stubs) and adds the money
// steps. Clicks and keys go through Playwright, so buttons have to be real and reachable.
//   node test/e2e/screens.cjs [--only ids,practice,join,name,settings,shop,daily,lobby,end,pause,toasts,modals,layout,live]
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
const LAYOUT_STEPS = ['home', 'home-invite', 'home-no3d', 'home-error', 'practice', 'practice-horde', 'practice-ar', 'practice-ar-2', 'settings', 'settings-2', 'howto', 'howto-2',
  'home-claimed', 'home-new', 'blasters', 'blasters-2', 'finishes', 'finishes-2', 'beams', 'boosts', 'cash', 'cash-claimed', 'cash-store', 'cash-store-2', 'locked', 'locked-cash',
  'confirm', 'bought', 'confirm-upgrade', 'slot', 'confirm-pack', 'end', 'end-ad', 'end-ad-done', 'end-levels', 'end-levels-2', 'end-2', 'end-nopay', 'end-watch', 'lobby-fair', 'lobby-fair-2', 'lobby-fair-guest',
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
  check('home: title, one-line promise and version tag', (await t.text('.sc-title-t')) === 'Prism Tag' && /real world is the arena/.test(await t.text('.sc-promise')) && /^v\d/.test(await t.text('.sc-version')));
  check('home: profile chip shows rank, level and XP to the next level', (await t.text('.sc-rank b')) === 'Runner' && (await t.text('.sc-rank span')) === 'Level 6' && /128 \/ 1,407 XP/.test(await t.text('.sc-xpline')));
  check('home: the wallet sits beside the level; Shop took the place of Loadout; the daily reward is a button on the page', same(await tags(['walletCash', 'btnShop', 'dailyClaim', 'btnSettings', 'btnHowTo', 'homeErr', 'btnLoadout']), ['SPAN', 'BUTTON', 'BUTTON', 'BUTTON', 'BUTTON', 'P', null]) && (await t.text('#walletCash')) === (await t.ev(() => window.__demo.G.profile.cash.toLocaleString('en-US'))) && !!(await t.ev(() => document.querySelector('.sc-idrow #walletCash') && document.querySelector('.sc-idrow .sc-rank'))), await tags(['walletCash', 'btnShop', 'dailyClaim', 'btnSettings', 'btnHowTo', 'homeErr', 'btnLoadout']));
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
  check('"Where are you?" is asked when the phone has a camera and motion sensors: three real places and the range',
    (await t.shown('#scWorld')) && same(await t.ev(() => [...document.querySelectorAll('#scWorld [data-v]')].map((b) => b.dataset.v + ':' + b.textContent.trim())), ['room:Room', 'yard:Yard', 'field:Field', 'sim:Range']));
  await p.click('#scWorld [data-v="room"]');
  check('a real place is the real world: the hint says how close the drones come', /Drones fly into your camera view, as close as 2\.5 m/.test(await t.text('.sc-m-practice')) && / · Real world, room$/.test(await t.text('.sc-summary')), await t.text('.sc-summary'));
  await p.click('#scWorld [data-v="sim"]');
  check('the range is the training range', / · Training range$/.test(await t.text('.sc-summary')) && /Training range: a 3D range/.test(await t.text('.sc-m-practice')));
  await p.click('.sc-m-practice [data-v="horde"]');
  check('Last Stand hides the drone count and skill and explains why', (await t.ev(() => [document.querySelector('#scDrones').closest('.sc-field').hidden, document.querySelector('#scSkill').closest('.sc-field').hidden])).every(Boolean) && /waves/.test(await t.text('.sc-note')));
  await p.click('.sc-m-practice [data-v="team"]');
  await p.click('#scDrones [data-v="5"]');
  await p.click('#scSkill [data-v="3"]');
  await p.click('#scMins [data-v="8"]');
  await p.click('#scWorld [data-v="yard"]');
  check('the summary line follows the choices', (await t.text('.sc-summary')) === 'Team Battle · 5 Elite drones · 8 min · Real world, yard', await t.text('.sc-summary'));
  await t.clearCalls();
  await p.click('#btnPracticeStart');
  await t.frames();
  const calls = await t.calls();
  check('Start calls Flow.goFullscreen() then Flow.practice(opts)', calls.length === 2 && calls[0].name === 'goFullscreen' && calls[1].name === 'practice', calls);
  check('Flow.practice gets the chosen options', calls[1] && same(calls[1].args[0], { mode: 'team', world: 'ar', botCount: 5, botLevel: 3, mins: 8, space: 'yard' }), calls[1]);
  check('countdown: the sheet and the home screen are gone', (await t.ev(() => window.__demo.G.phase)) === 'countdown' && (await t.count('.sc-layer > *, .sc-veil')) === 0);
  await t.ev(() => window.__demo.Flow.leave());
  await t.frames();
  await p.click('#btnPractice');
  check('the last choices are remembered', same(await t.ev(() => [...document.querySelectorAll('.sc-m-practice [aria-checked="true"]')].map((b) => b.dataset.v)), ['team', 'yard', '5', '3', '8']));
  await p.keyboard.press('Escape');
  await t.ev(() => { window.__demo.demo.sup.camera = false; });
  await sleep(2100);                                      // the support probe is cached for two seconds
  await t.frames();
  await p.click('#btnPractice');
  check('no camera: the question is not asked and practice falls back to the training range', !(await t.shown('#scWorld')) && / · Training range$/.test(await t.text('.sc-summary')));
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
  check('every setting has the right kind of control', same(kinds, { sens: 'range', adsSens: 'range', invertY: 'switch', vol: 'range', sfx: 'range', voice: 'range', music: 'range', haptics: 'switch', flick: 'switch', lefty: 'switch', quality: 'radiogroup', aimAssist: 'switch', arFov: 'range', arSpace: 'radiogroup', arSafety: null, controls: 'radiogroup', radar: 'switch' }), kinds);
  check('controls is a Simple / Pro choice and radar a labelled switch, both under Controls; there is no "More" group', same(await t.ev(() => [...document.querySelectorAll('#cfg-controls .sc-seg-b')].map((b) => b.dataset.v + ':' + b.textContent.trim())), ['simple:Simple', 'pro:Pro']) && /^Radar/.test((await t.text('#cfg-radar')).trim()) && same(await t.ev(() => ['cfg-controls', 'cfg-radar'].map((id) => document.getElementById(id).closest('.sc-group').querySelector('h3').textContent)), ['Controls', 'Controls']) && same(await t.ev(() => [...document.querySelectorAll('.sc-m-settings .sc-group > h3')].map((n) => n.textContent)), ['Controls', 'Sound', 'Graphics', 'Real world']), await t.ev(() => [...document.querySelectorAll('.sc-m-settings .sc-group > h3')].map((n) => n.textContent)));
  await p.click('#cfg-controls [data-v="pro"]');
  await p.click('#cfg-radar');
  check('both go through setCfg and are saved', (await t.ev(() => window.__demo.G.cfg.controls)) === 'pro' && (await t.ev(() => window.__demo.G.cfg.radar)) === true && ((await t.profile()) || { cfg: {} }).cfg.controls === 'pro' && ((await t.profile()) || { cfg: {} }).cfg.radar === true);
  await t.ev(() => { window.__cfg.length = 0; });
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

async function shopSuite(browser, srv) {
  group = 'shop';
  const t = await open(browser, srv);
  const p = t.page;
  const prof = (fn) => t.ev(fn);
  const cash = () => t.ev(() => window.__demo.G.profile.cash);
  const owns = (id) => t.ev((x) => window.__demo.Econ.owns(window.__demo.G.profile, x), id);
  const worn = (id) => t.ev((x) => window.__demo.Econ.equipped(window.__demo.G.profile, x), id);
  const slots = () => t.ev(() => window.__demo.G.profile.slots.slice());
  const note = () => t.text('.sh-note');
  const sounds = () => t.ev(() => window.__demo.demo.sounds.slice());
  const clearSounds = () => t.ev(() => { window.__demo.demo.sounds.length = 0; });
  const act = (id) => '#shopItem-' + id.replace(/:/g, '-') + ' .sh-act';
  await t.step('home');
  await t.ev(() => { window.__econ = []; window.__demo.bus.on('econ', (e) => window.__econ.push(e.why)); });
  const start = await cash();
  await p.click('#btnShop');
  check('Shop opens a dialog on the Blasters tab', (await t.shown('.sc-m-shop[role="dialog"]')) && (await t.ev(() => document.querySelector('#shopTab-blasters').getAttribute('aria-checked'))) === 'true');
  check('five tabs with their ids: Blasters, Finishes, Beams, Boosts, Cash', same(await t.ev(() => ['blasters', 'finishes', 'beams', 'boosts', 'cash'].map((v) => { const el = document.getElementById('shopTab-' + v); return el ? el.tagName + ':' + el.textContent.replace(/\s*\(.*\)\s*$/, '').trim() : null; })), ['BUTTON:Blasters', 'BUTTON:Finishes', 'BUTTON:Beams', 'BUTTON:Boosts', 'BUTTON:Cash']));
  check('the shop shows the same balance as the home screen', (await t.text('#shopCash')) === start.toLocaleString('en-US') && (await t.text('#walletCash')) === start.toLocaleString('en-US'));

  // blasters: the old loadout
  check('four blaster cards, each with four stat bars and a silhouette', (await t.count('.sh-gcard')) === 4 && (await t.count('.sh-gcard .sc-bar')) === 16 && (await t.count('.sh-gcard svg.sc-gun')) === 4 && /Shotgun/.test(await t.text('#shopItem-b-scatter')));
  check('the mark is in the name', /Pulse Rifle\s*Mk II/.test(await t.text('#shopItem-b-pulse .sh-card-n')) && /Longshot\s*Mk I$/.test(await t.text('#shopItem-b-longshot .sh-card-n')), await t.text('#shopItem-b-pulse .sh-card-n'));
  const bars = await t.ev(() => { const C = window.__demo.C, P = window.__demo.G.profile, E = window.__demo.Econ; const g = C.gunAt('pulse', E.markOf(P, 'pulse')); return { dmg: String(g.dmg), mag: String(g.mag) }; });
  check('stat bars come from gunAt(id, mark)', Math.abs(Number(await t.text('#shopItem-b-pulse .sc-bar:nth-child(1) .sc-bar-v')) - Number(bars.dmg)) < 0.06 && Number(bars.dmg) > 11 && (await t.text('#shopItem-b-pulse .sc-bar:nth-child(3) .sc-bar-v')) === bars.mag && /^70$/.test(await t.text('#shopItem-b-longshot .sc-bar:nth-child(1) .sc-bar-v')) && /9 × 8/.test(await t.text('#shopItem-b-scatter .sc-bar:nth-child(1)')), bars);
  check('cards say which slot holds them', /Slot 1/.test(await t.text('#shopItem-b-pulse .sh-slot')) && /Slot 2/.test(await t.text('#shopItem-b-longshot .sh-slot')) && (await t.count('#shopItem-b-scatter .sh-slot')) === 0);
  check('the next upgrade shows its price and what it adds', /Mk III upgrade/i.test(await t.text('#shopItem-m-pulse-3')) && /9,000/.test(await t.text('#shopItem-m-pulse-3')) && /→/.test(await t.text('#shopItem-m-pulse-3 .sh-up-rows')) && /Mk II upgrade/i.test(await t.text('#shopItem-m-scatter-2')));
  check('every card has exactly one button', await t.ev(() => [...document.querySelectorAll('.sc-m-shop .sh-gcard, .sc-m-shop .sh-up:not(.sh-up-max)')].every((c) => c.querySelectorAll('button').length === 1)));
  check('locked items say exactly what is missing: a level, cash, or the blaster', (await t.text(act('m:pulse:3'))).trim() === 'Level 8' && (await t.text(act('m:scatter:2'))).trim() === (2500 - start).toLocaleString('en-US') + ' more cash' && (await t.text(act('m:volt:2'))).trim() === 'Buy the Volt first', [await t.text(act('m:pulse:3')), await t.text(act('m:scatter:2')), await t.text(act('m:volt:2'))]);
  await clearSounds();
  await p.click(act('m:pulse:3'), { force: true });           // locked buttons are aria-disabled, but a tap still answers
  check('a locked item cannot be bought: no sheet, no charge, the reason in words and the deny sound', (await t.count('.sh-sheet')) === 0 && (await cash()) === start && /level 8/i.test(await note()) && (await sounds()).includes('ui_deny'), await note());
  await p.click(act('m:volt:2'), { force: true });
  check('an upgrade for a blaster you do not own says to buy the blaster first', /Volt/.test(await note()) && (await cash()) === start, await note());

  // buying asks once
  await p.click(act('b:volt'));
  check('Buy asks once in a small sheet with the price', (await t.shown('.sh-sheet[role="alertdialog"]')) && (await t.text('#shopSheetTitle')) === 'Buy Volt for 1,200?' && (await t.shown('#shopBuy')) && (await cash()) === start, await t.text('#shopSheetTitle'));
  check('the sheet says what will be left', new RegExp((start - 1200).toLocaleString('en-US')).test(await t.text('.sh-sheet')));
  check('the confirm button has the focus and the shop behind is out of reach', (await t.ev(() => document.activeElement.id)) === 'shopBuy' && (await t.ev(() => document.querySelector('.sh-body').closest('[inert]') !== null || document.querySelector('.sh-body').hasAttribute('inert'))));
  const inSheet = [];
  for (let i = 0; i < 5; i++) { await p.keyboard.press(i === 3 ? 'Shift+Tab' : 'Tab'); inSheet.push(await t.ev(() => !!document.activeElement.closest('.sh-sheet'))); }
  check('Tab stays inside the small sheet', inSheet.every(Boolean), inSheet);
  await p.keyboard.press('Escape');
  check('Escape closes the small sheet only: nothing is bought and the shop stays open', (await t.count('.sh-sheet')) === 0 && (await t.shown('.sc-m-shop')) && (await cash()) === start && !(await owns('b:volt')));
  await p.click(act('b:volt'));
  await p.click('#shopCancel');
  check('Cancel does the same', (await t.count('.sh-sheet')) === 0 && (await cash()) === start && !(await owns('b:volt')));
  await clearSounds();
  await t.ev(() => { window.__econ.length = 0; });
  await p.click(act('b:volt'));
  await p.click('#shopBuy');
  await t.frames();
  check('confirming buys through economy.buy: the blaster is owned and the price is taken once', (await owns('b:volt')) && (await cash()) === start - 1200, await cash());
  check('the new balance shows in the shop, in the message and on the home screen', (await t.text('#shopCash')) === (start - 1200).toLocaleString('en-US') && new RegExp('Volt is yours. ' + (start - 1200).toLocaleString('en-US') + ' cash left').test(await note()) && (await t.text('#walletCash')) === (start - 1200).toLocaleString('en-US'), [await t.text('#shopCash'), await note(), await t.text('#walletCash')]);
  check('the purchase is committed (saved, econ event) and plays ui_buy', same(await t.ev(() => window.__econ), ['buy']) && ((await t.profile()) || {}).cash === start - 1200 && (await sounds()).includes('ui_buy'), await t.ev(() => window.__econ));
  check('the upgrade that needed the blaster is now only short of cash', / more cash$/.test((await t.text(act('m:volt:2'))).trim()), await t.text(act('m:volt:2')));

  // the two slots
  await p.click(act('b:volt'));
  check('an owned blaster asks which slot it goes in', (await t.shown('#shopSlot1')) && (await t.shown('#shopSlot2')) && /replaces Pulse Rifle/.test(await t.text('#shopSlot1')) && /replaces Longshot/.test(await t.text('#shopSlot2')));
  await p.click('#shopSlot2');
  check('picking a slot calls setSlot and saves', same(await slots(), ['pulse', 'volt']) && same(((await t.profile()) || {}).slots, ['pulse', 'volt']) && /Slot 2/.test(await t.text('#shopItem-b-volt .sh-slot')) && (await t.count('#shopItem-b-longshot .sh-slot')) === 0);
  await p.click(act('b:pulse'));
  check('a carried blaster swaps the two slots, never duplicates', same(await slots(), ['volt', 'pulse']), await slots());

  // finishes
  await p.click('#shopTab-finishes');
  check('twelve finishes, each drawn on the blaster in hand with its style in a word', (await t.count('.sh-t-finishes .sh-tile, .sh-tiles .sh-tile')) === 12 && (await t.count('.sh-tile svg.sh-gunart')) === 12 && /Stripes/.test(await t.text('#shopItem-f-hazard')) && /Camo/.test(await t.text('#shopItem-f-digital')), await t.count('.sh-tile'));
  check('the equipped finish says so and has no button to press', /Equipped/.test(await t.text('#shopItem-f-range')) && (await t.ev(() => document.querySelector('#shopItem-f-range .sh-act').classList.contains('sh-done'))));
  await p.click(act('f:frost'));
  check('an owned finish is equipped with one tap and saved', (await worn('f:frost')) && !(await worn('f:range')) && (await t.ev(() => { const a = JSON.parse(window.localStorage.getItem('prismtag2:profile')); return window.__demo.Econ.equipped(a, 'f:frost'); })) && /Frost finish equipped/.test(await note()), await note());
  const before = await cash();
  check('a finish that costs too much says how much is missing', (await t.text(act('f:gold'))).trim() === (await t.ev(() => { const E = window.__demo.Econ; return (E.item('f:gold').price - window.__demo.G.profile.cash).toLocaleString('en-US') + ' more cash'; })), await t.text(act('f:gold')));
  await p.click(act('f:gold'), { force: true });
  check('and cannot be bought', (await t.count('.sh-sheet')) === 0 && !(await owns('f:gold')) && (await cash()) === before && /more cash/.test(await note()));

  // beams
  await p.click('#shopTab-beams');
  check('eight beams, each a glowing streak', (await t.count('.sh-tile')) === 8 && (await t.count('.sh-tile .sh-beam')) === 8 && (await t.count('.sh-beam-cycle')) === 1);
  await p.click(act('t:ice'));
  check('an owned beam is equipped with one tap', (await worn('t:ice')) && /Ice beam equipped/.test(await note()), await note());

  // boosts
  await p.click('#shopTab-boosts');
  check('three boosts with what they do, the stock and an On/Off switch', (await t.count('.sh-boost')) === 3 && /You have 2/.test(await t.text('#shopItem-x-armor')) && /None yet/.test(await t.text('#shopItem-x-hands')) && (await t.ev(() => ['armor', 'hands', 'xp2'].map((k) => document.getElementById('shopUse-' + k).getAttribute('role') + ':' + document.getElementById('shopUse-' + k).getAttribute('aria-checked')).join(' '))) === 'switch:true switch:false switch:false');
  await p.click('#shopUse-hands');
  check('a boost you have none of cannot be switched on', (await t.ev(() => document.getElementById('shopUse-hands').getAttribute('aria-checked'))) === 'false' && !(await worn('x:hands')) && /Buy one first/.test(await note()), await note());
  const c0 = await cash();
  await p.click(act('x:hands'));
  check('the first boost of a kind asks', (await t.text('#shopSheetTitle')) === 'Buy Fast Hands for 120?' && (await cash()) === c0, await t.text('#shopSheetTitle'));
  await p.click('#shopBuy');
  await t.frames();
  check('then one is bought', (await cash()) === c0 - 120 && (await t.ev(() => window.__demo.Econ.stock(window.__demo.G.profile, 'hands'))) === 1 && /You have 1/.test(await t.text('#shopItem-x-hands')));
  await p.click(act('x:hands'));
  await t.frames();
  check('after that every tap buys one more, with no question', (await t.count('.sh-sheet')) === 0 && (await cash()) === c0 - 240 && (await t.ev(() => window.__demo.Econ.stock(window.__demo.G.profile, 'hands'))) === 2 && /You have 2/.test(await t.text('#shopItem-x-hands')));
  await p.click('#shopUse-hands');
  check('the switch arms the boost for the next match', (await worn('x:hands')) && (await t.ev(() => document.getElementById('shopUse-hands').getAttribute('aria-checked'))) === 'true' && same(await t.ev(() => window.__demo.G.profile.use.slice().sort()), ['armor', 'hands']), await t.ev(() => window.__demo.G.profile.use));
  await t.ev(() => { const D = window.__demo; D.Econ.grant(D.G.profile, { boosts: { xp2: 1 } }, Date.now(), 'test'); D.bus.emit('econ', { why: 'test', cash: D.G.profile.cash }); });
  await t.frames();
  check('the shop repaints on the econ event', /You have 1/.test(await t.text('#shopItem-x-xp2')));
  await p.click('#shopUse-xp2');
  check('no more than two boosts can be on, and the shop says so', !(await worn('x:xp2')) && (await t.ev(() => document.getElementById('shopUse-xp2').getAttribute('aria-checked'))) === 'false' && /Two boosts at most/.test(await note()), await note());
  await p.click('#shopUse-armor');
  await p.click('#shopUse-xp2');
  check('switching one off makes room', same(await t.ev(() => window.__demo.G.profile.use.slice().sort()), ['hands', 'xp2']));

  // cash: daily reward, tasks, and no store without a payment provider
  await p.click('#shopTab-cash');
  check('the Cash tab shows the seven-day ladder with today marked', (await t.count('.sh-day')) === 7 && (await t.count('.sh-day-done')) === 2 && /Day 3/.test(await t.text('.sh-day-now')) && /\+800/.test(await t.text('.sh-day:nth-child(7)')));
  check('and today\'s three tasks with their progress', (await t.count('.sh-task')) === 3 && same(await t.ev(() => [...document.querySelectorAll('.sh-task')].map((n) => n.id)), await t.ev(() => window.__demo.Econ.tasksFor(window.__demo.G.profile, Date.now()).map((x) => 'shopTask-' + x.id))) && /\d+ \/ \d+/.test(await t.text('.sh-task-n')) && /Finish all three for \+300 more/.test(await t.text('.sh-earn')), await t.text('.sh-task-n'));
  check('without a payment provider there are no packs and no code field', (await t.count('.sh-pack')) === 0 && (await t.count('#shopCode')) === 0 && (await t.count('#shopRedeem')) === 0);
  const c1 = await cash();
  await clearSounds();
  await p.click('#shopDaily');
  await t.frames();
  check('Claim pays today\'s reward once through claimDaily', (await cash()) === c1 + 200 && (await t.text('#shopCash')) === (c1 + 200).toLocaleString('en-US') && (await sounds()).includes('ui_claim') && (await t.count('.sh-day-done')) === 3, await cash());
  await p.click('#shopDaily', { force: true }).catch(() => {});
  check('a second tap pays nothing', (await cash()) === c1 + 200);
  await p.click('.sc-m-shop .sc-x');
  check('back home the wallet shows the new balance, the reward card says claimed and the Shop dot is gone', (await t.text('#walletCash')) === (c1 + 200).toLocaleString('en-US') && /claimed/i.test(await t.text('#dailyClaim')) && (await t.ev(() => document.querySelector('#dailyClaim').getAttribute('aria-disabled'))) === 'true' && !(await t.shown('#btnShop .sc-dot')));
  check('nothing in the shop is a "loadout" or a "yard"', !/loadout|yard|Camera AR/i.test(await t.ev(() => document.querySelector('#screens').textContent)));
  await t.done('shop');

  // real money: only when a provider is on (the demo's stand-in for src/client/pay.js)
  group = 'shop';
  const s = await open(browser, srv);
  const sp = s.page;
  await s.step('cash-store');
  const scash = () => s.ev(() => window.__demo.G.profile.cash);
  const names = await s.ev(() => window.__demo.Pay.products().map((x) => x.id));
  check('with a provider the Cash tab lists every product from Pay.products()', same(await s.ev(() => [...document.querySelectorAll('.sh-pack')].map((n) => n.id)), names.map((x) => 'shopPack-' + x)) && names.length >= 4, names);
  check('a pack shows its name, what you get, the price label and a bonus badge', /Case/.test(await s.text('#shopPack-cash2')) && /24,000 cash/.test(await s.text('#shopPack-cash2')) && (await s.text('#shopPack-cash2 .sh-act')).trim() === '$4.99' && /\+\d+% more/i.test(await s.text('#shopPack-cash2 .sh-slot')) && /Best value/i.test(await s.text('#shopPack-cash4')), await s.text('#shopPack-cash2'));
  const m0 = await scash();
  await sp.click('#shopPack-cash1 .sh-act');
  check('a pack asks once and says it is real money', (await s.text('#shopSheetTitle')) === 'Buy Stack for $0.99?' && /real money/.test(await s.text('.sh-sheet')) && (await s.calls('pay.buy')).length === 0, await s.text('#shopSheetTitle'));
  await sp.click('#shopBuy');
  await s.until(() => /Stack/.test(document.querySelector('.sh-note').textContent));
  check('confirming calls Pay.buy(id) once and the cash arrives', same((await s.calls('pay.buy')).map((c) => c.args), [['cash1']]) && (await scash()) === m0 + 4000 && (await s.text('#shopCash')) === (m0 + 4000).toLocaleString('en-US') && /\+4,000 cash/.test(await s.text('.sh-note')), [await s.calls('pay.buy'), await s.text('.sh-note')]);
  await s.ev(() => { window.__demo.demo.payWhy = 'blocked'; });
  await sp.click('#shopPack-cash2 .sh-act');
  await sp.click('#shopBuy');
  await s.until(() => !/Stack/.test(document.querySelector('.sh-note').textContent) && document.querySelector('.sh-note').textContent !== '');
  check('a purchase that does not go through says why and pays nothing', (await scash()) === m0 + 4000 && (await s.text('.sh-note')).length > 10, await s.text('.sh-note'));
  await s.ev(() => { window.__demo.demo.payWhy = ''; });
  check('the code field is there when the provider can redeem', (await s.shown('#shopCode')) && (await s.shown('#shopRedeem')));
  await sp.click('#shopRedeem');
  check('an empty code is refused without calling Pay', (await s.calls('pay.redeem')).length === 0 && /Enter your code/.test(await s.text('.sh-note')), await s.text('.sh-note'));
  await sp.fill('#shopCode', 'NOT-A-CODE');
  await sp.click('#shopRedeem');
  await s.until(() => /not valid/.test(document.querySelector('.sh-note').textContent));
  check('a bad code says so', /not valid/.test(await s.text('.sh-note')) && (await scash()) === m0 + 4000, await s.text('.sh-note'));
  await sp.fill('#shopCode', await s.ev(() => window.__demo.DEMO_CODE));
  await sp.press('#shopCode', 'Enter');
  await s.until((want) => window.__demo.G.profile.cash === want, m0 + 8000);
  check('a good code goes through Pay.redeem(code) and pays', same((await s.calls('pay.redeem')).map((c) => c.args[0]), ['NOT-A-CODE', await s.ev(() => window.__demo.DEMO_CODE)]) && (await scash()) === m0 + 8000, [await s.calls('pay.redeem'), await scash()]);
  await s.done('shop (store)');

  // sounds must never throw, whatever the sound module knows
  group = 'shop';
  const q = await open(browser, srv);
  await q.ev(() => { window.__demo.ctx.mods.Sound.play = (id) => { throw new Error('no such sound ' + id); }; });
  await q.step('home');
  await q.page.click('#dailyClaim');
  await q.page.click('#btnShop');
  await q.page.click('#shopItem-b-volt .sh-act');
  await q.page.click('#shopBuy');
  await q.page.click('#shopItem-m-pulse-3 .sh-act', { force: true });
  check('a sound module that throws does not break claiming or buying', (await q.ev(() => window.__demo.Econ.owns(window.__demo.G.profile, 'b:volt'))) && /claimed/i.test(await q.text('#dailyClaim')));
  await q.done('shop (sounds)');
}

async function dailySuite(browser, srv) {
  group = 'daily';
  const t = await open(browser, srv);
  const p = t.page;
  await t.step('home');
  const c0 = await t.ev(() => window.__demo.G.profile.cash);
  check('the daily reward waits on the home screen as a card, with a dot on Shop', (await t.shown('#dailyClaim')) && /Daily reward/i.test(await t.text('#dailyClaim')) && /\+200/.test(await t.text('#dailyClaim')) && /Day 3 of 7/.test(await t.text('#dailyClaim')) && (await t.shown('#btnShop .sc-dot')) && (await t.count('.sc-veil')) === 0, await t.text('#dailyClaim'));
  const box0 = await t.ev(() => { const r = document.querySelector('#dailyClaim').getBoundingClientRect(), w = document.querySelector('#walletCash').getBoundingClientRect(), n = document.querySelector('.sc-home-nav').getBoundingClientRect(); return [r.left, r.top, r.width, r.height, w.right, n.top].map((v) => Math.round(v * 10) / 10); });
  await t.ev(() => { window.__demo.demo.sounds.length = 0; window.__econ = []; window.__demo.bus.on('econ', (e) => window.__econ.push(e.why)); });
  await p.click('#dailyClaim');
  await t.frames();
  check('one tap claims it: claimDaily pays, commit(G, "daily") saves', (await t.ev(() => window.__demo.G.profile.cash)) === c0 + 200 && same(await t.ev(() => window.__econ), ['daily']) && ((await t.profile()) || {}).cash === c0 + 200, await t.ev(() => window.__econ));
  check('the wallet shows the new balance and no pop-up opened', (await t.text('#walletCash')) === (c0 + 200).toLocaleString('en-US') && (await t.count('.sc-veil, .sc-modal')) === 0);
  check('it plays ui_claim then ui_cash', same(await t.ev(() => window.__demo.demo.sounds.filter((x) => x === 'ui_claim' || x === 'ui_cash')), ['ui_claim', 'ui_cash']), await t.ev(() => window.__demo.demo.sounds));
  check('the card says what comes tomorrow and the dot is gone', /claimed/i.test(await t.text('#dailyClaim')) && /Tomorrow: \+250/.test(await t.text('#dailyClaim')) && !(await t.shown('#btnShop .sc-dot')), await t.text('#dailyClaim'));
  const box1 = await t.ev(() => { const r = document.querySelector('#dailyClaim').getBoundingClientRect(), w = document.querySelector('#walletCash').getBoundingClientRect(), n = document.querySelector('.sc-home-nav').getBoundingClientRect(); return [r.left, r.top, r.width, r.height, w.right, n.top].map((v) => Math.round(v * 10) / 10); });
  check('nothing on the home screen moves when the cash changes', same(box0, box1), [box0, box1]);
  await p.click('#dailyClaim', { force: true });
  await t.frames();
  check('a second tap pays nothing', (await t.ev(() => window.__demo.G.profile.cash)) === c0 + 200 && same(await t.ev(() => window.__econ), ['daily']));
  await p.focus('#nameInput');
  const order = [];
  for (let i = 0; i < 8; i++) { await p.keyboard.press('Tab'); order.push(await t.ev(() => document.activeElement.id)); }
  check('the reward card and Shop are in the keyboard order', order.includes('dailyClaim') && order.includes('btnShop'), order);
  await t.reload('keep=1');
  check('after a reload the reward stays claimed', /claimed/i.test(await t.text('#dailyClaim')) && (await t.ev(() => window.__demo.G.profile.cash)) === c0 + 200);
  await t.done('daily');

  group = 'daily';
  const l = await open(browser, srv, { query: 'live=1' });
  await sleep(2300);
  await l.ev(() => {
    window.__seen = [];
    new MutationObserver(() => { const el = document.querySelector('#walletCash'); if (!el) return; const v = Number(el.textContent.replace(/[^0-9]/g, '')); if (window.__seen[window.__seen.length - 1] !== v) window.__seen.push(v); })
      .observe(document.querySelector('#screens'), { subtree: true, childList: true, characterData: true });
  });
  const w0 = await l.ev(() => window.__demo.G.profile.cash);
  await l.page.click('#dailyClaim');
  await l.until((want) => document.querySelector('#walletCash').textContent === want.toLocaleString('en-US'), w0 + 200, 4000);
  const seen = await l.ev(() => window.__seen);
  check('outside test mode the wallet counts up to the new balance', seen.length > 4 && seen.every((v, i) => i === 0 || v > seen[i - 1]) && seen[seen.length - 1] === w0 + 200, { n: seen.length, head: seen.slice(0, 3), last: seen[seen.length - 1] });
  await l.done('daily (live)');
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
  check('the tag check setting stays hidden on the training range', !(await t.shown('#lbHit')));
  // On a phone the phone itself is the aim, on the training range too: the lobby shows that one sensor and offers the tap for it.
  const phoneBox = () => t.ev(() => { const s = document.querySelector('.sc-lb-ar'); return s.hidden ? null : { rows: [...s.querySelectorAll('.sc-check')].map((li) => li.querySelector('b').textContent + ':' + li.querySelector('span').textContent), btn: s.querySelector('#btnPrepAR').hidden ? null : s.querySelector('#btnPrepAR').textContent.trim(), safety: !s.querySelector('.sc-safety').hidden, note: s.querySelector('.sc-ar-errs').textContent.trim() }; });
  check('training range on a phone: the lobby shows the motion sensor alone, with one button', same(await phoneBox(), { rows: ['Motion sensors:Off'], btn: 'Switch on motion aim', safety: false, note: 'You aim by moving your phone. Switch the sensors on before the match starts.' }), await phoneBox());
  await t.ev(() => { window.__demo.demo.aimResult = { camera: false, motion: false, gps: false, errors: ['Motion sensor access was refused. On iPhone: Settings > Safari > Motion & Orientation Access, then reload.'] }; });
  await p.click('#btnPrepAR'); await settle(); await p.waitForTimeout(350);
  check('...a refusal is said in words and the button stays', /refused/.test((await phoneBox()).note) && (await phoneBox()).btn === 'Switch on motion aim' && same((await t.calls('prepAR')).pop().args, [{ motion: true }]), [await phoneBox(), (await t.calls('prepAR')).pop()]);
  await t.ev(() => { window.__demo.demo.aimResult = null; });
  await p.click('#btnPrepAR'); await settle(); await p.waitForTimeout(350);
  check('...and once the sensors are on the button goes and the row is green', same(await phoneBox(), { rows: ['Motion sensors:On'], btn: null, safety: false, note: 'You aim by moving your phone.' }), await phoneBox());
  await t.ev(() => { window.__demo.demo.sup.motion = false; window.__demo.G.pose.ok = false; }); await p.waitForTimeout(2400); await settle();
  check('a device without motion sensors is shown nothing about them on the training range', (await phoneBox()) === null, await phoneBox());
  await t.ev(() => { window.__demo.demo.sup.motion = true; }); await p.waitForTimeout(2400); await settle();

  check('the host has a Fair play switch, off to start with', (await t.ev(() => { const el = document.querySelector('#lbFair'); return el.tagName + ' ' + el.getAttribute('role') + ' ' + el.getAttribute('aria-checked'); })) === 'BUTTON switch false' && /Fair play/.test(await t.text('#lbFair')));
  await p.click('#lbFair');
  await settle();
  check('Fair play goes through Flow.setOption and the switch shows it', same((await t.calls('setOption')).pop().args, ['fair', true]) && (await t.ev(() => document.querySelector('#lbFair').getAttribute('aria-checked'))) === 'true' && (await t.ev(() => window.__demo.G.set.fair)) === true);
  await p.click('#lbFair');
  await settle();
  check('and off again', same((await t.calls('setOption')).pop().args, ['fair', false]) && (await t.ev(() => document.querySelector('#lbFair').getAttribute('aria-checked'))) === 'false');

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
  check('the enable button calls Flow.prepAR and shows the errors it returns', (await t.calls('prepAR')).filter((c) => !c.args[0]).length === 1 && /Camera permission was denied/.test(await t.text('.sc-ar-errs')));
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
  check('a guest sees the settings read-only', /Team Battle/.test(await t.text('.sc-facts')) && /5 minutes/.test(await t.text('.sc-facts')) && /Training range/.test(await t.text('.sc-facts')));
  check('a guest sees that Fair play is off', /Fair play/.test(await t.text('.sc-facts')) && /Off/.test(await t.text('#lbFairNote')) && /Upgrades and boosts count/.test(await t.text('#lbFairNote')), await t.text('#lbFairNote'));
  await t.step('lobby-fair-guest');
  check('a guest sees that Fair play is on, in words, and cannot change it', /On/.test(await t.text('#lbFairNote')) && /Stock blasters, no boosts/.test(await t.text('#lbFairNote')) && (await t.count('#lbFair')) === 0, await t.text('#lbFairNote'));
  await t.step('lobby-guest');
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
  check('XP block: gain, where it came from, bar and level-up', (await t.text('.sc-xp-gain')) === '+2,150' && /14 tags \+1,400/.test(await t.text('.sc-xp-parts')) && (await t.shown('.sc-levelup')) && /Level 7/.test(await t.text('.sc-levelup')) && /871 \/ 1,529 XP/.test(await t.text('.sc-xp-line')));
  check('the XP breakdown adds up to the gain', (await t.ev(() => [...document.querySelectorAll('.sc-xp:not(.sc-cash) .sc-xp-parts b')].reduce((s, b) => s + Number(b.textContent.replace(/[^0-9]/g, '')), 0))) === 2150);
  const pay = await t.ev(() => window.__demo.G.result.pay);
  const sum = (sel) => t.ev((q) => [...document.querySelectorAll(q)].reduce((n, b) => n + Number(b.textContent.replace(/[^0-9]/g, '')), 0), sel);
  check('cash earned comes after the XP block, with the gain from G.result.pay', (await t.ev(() => { const x = document.querySelector('.sc-xp:not(.sc-cash)'), c = document.querySelector('.sc-cash'); return !!x && !!c && !!(x.compareDocumentPosition(c) & 4); })) && pay.cash.gained > 0 && (await t.text('.sc-cash-gain')) === '+' + pay.cash.gained.toLocaleString('en-US'), [await t.text('.sc-cash-gain'), pay.cash]);
  check('the cash breakdown lists every part of the match cash and adds up', (await t.count('.sc-cash .sc-xp-parts:not(.sc-cash-extra) span')) === pay.cash.parts.length && (await sum('.sc-cash .sc-xp-parts:not(.sc-cash-extra) b')) === pay.cash.parts.reduce((n, x) => n + x.cash, 0) && /Match played/.test(await t.text('.sc-cash .sc-xp-parts')), pay.cash.parts);
  check('level rewards and finished tasks are listed, and everything adds up to the gain', pay.levels.length === 1 && /Level 7 reward \+500/.test(await t.text('.sc-cash-extra')) && pay.tasks.length > 0 && (await t.ev((list) => list.every((x) => document.querySelector('.sc-cash-extra').textContent.includes('Task done: ' + x.text)), pay.tasks)) && (await sum('.sc-cash .sc-xp-parts b')) === pay.cash.gained, [await t.text('.sc-cash-extra'), pay.levels, pay.tasks]);
  check('the new balance is shown', (await t.text('#endCash')) === pay.cash.after.toLocaleString('en-US') && pay.cash.after === (await t.ev(() => window.__demo.G.profile.cash)) && /You have/.test(await t.text('.sc-cash-have')));
  check('no ad is offered when no ad can play', !(await t.shown('#btnAdCash')));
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
  check('several levels at once: the last one is announced with what opened in the shop', /Level 6/.test(await t.text('.sc-levelup')) && (await t.count('.sc-unlock')) === 2 && /New in the shop/.test(await t.text('.sc-unlocks')) && /Mk II upgrades/.test(await t.text('.sc-unlocks')) && /Longshot/.test(await t.text('.sc-unlocks')), await t.text('.sc-unlocks'));
  check('and a cash reward for each level crossed', (await t.ev(() => window.__demo.G.result.pay.levels.map((x) => x.level))).join() === '3,4,5,6' && (await t.ev(() => [3, 4, 5, 6].every((n) => document.querySelector('.sc-cash-extra').textContent.includes('Level ' + n + ' reward')))), await t.text('.sc-cash-extra'));
  await t.step('end-draw');
  check('draw headline', (await t.text('#endTitle')) === 'Draw' && /tied/.test(await t.text('.sc-end-why')));
  await t.step('end-ffa');
  check('free for all loss: defeat, the winner named, XP worked out from the table when Client sent none', (await t.text('#endTitle')) === 'Defeat' && /Viper led with 17 tags/.test(await t.text('.sc-end-why')) && (await t.text('.sc-xp-gain')) === '+1,500', await t.text('.sc-xp-gain'));
  check('solo can play again', await t.shown('#btnAgain'));
  await t.step('end-guest');
  check('a guest has no Play again and is told to wait for the host', (await t.count('#btnAgain')) === 0 && /Waiting for the host/.test(await t.text('.sc-lb-foot .sc-why')));
  await t.step('end-nopay');
  check('a result without pay (an older host) still shows the board and the XP, with no cash block', (await t.text('#endTitle')) === 'Victory' && (await t.text('.sc-xp-gain')) === '+2,150' && (await t.count('.sc-cash')) === 0 && (await t.count('#btnAdCash')) === 0);
  await t.ev(() => { const D = window.__demo; D.G.result = { ...D.G.result, pay: { xp: null } }; D.bus.emit('phase', { from: 'play', to: 'end' }); });
  await t.frames();
  check('a pay object without cash is ignored too', (await t.text('#endTitle')) === 'Victory' && (await t.count('.sc-cash')) === 0);
  await t.step('end-watch');
  check('someone who was not on the board gets no XP or cash block', (await t.count('.sc-xp')) === 0 && (await t.count('.sc-board tbody tr:not(.sc-board-team)')) === 8);

  // the rewarded ad: once per match, only when one can play
  await t.step('end-ad');
  const pay2 = await t.ev(() => window.__demo.G.result.pay), match = pay2.cash.parts.reduce((n, x) => n + x.cash, 0);
  check('when an ad is ready one button offers to double the match cash', (await t.shown('#btnAdCash')) && /Watch an ad: double the match cash/.test(await t.text('#btnAdCash')) && new RegExp('\\+' + match.toLocaleString('en-US')).test(await t.text('#btnAdCash')), await t.text('#btnAdCash'));
  await t.clearCalls();
  await t.ev(() => { window.__demo.demo.sounds.length = 0; window.__econ = []; window.__demo.bus.on('econ', (e) => window.__econ.push(e.why)); window.__demo.demo.adMs = 150; });
  await p.click('#btnAdCash');
  await p.click('#btnAdCash', { force: true, timeout: 500 }).catch(() => {});
  await t.until(() => /Doubled/.test(document.querySelector('.sc-cash-note').textContent));
  check('Ads.rewarded() is called once, then the match cash is granted once and committed', (await t.calls('ads.rewarded')).length === 1 && (await t.ev(() => window.__demo.G.profile.cash)) === pay2.cash.after + match && same(await t.ev(() => window.__econ), ['ad']) && ((await t.profile()) || {}).cash === pay2.cash.after + match, [await t.calls('ads.rewarded'), await t.ev(() => window.__econ)]);
  check('the screen shows it: the gain, the balance, a line in the breakdown, and the offer is gone', (await t.text('.sc-cash-gain')) === '+' + (pay2.cash.gained + match).toLocaleString('en-US') && (await t.text('#endCash')) === (pay2.cash.after + match).toLocaleString('en-US') && /Ad bonus/.test(await t.text('.sc-cash .sc-xp-parts')) && !(await t.shown('#btnAdCash')) && (await t.ev(() => window.__demo.demo.sounds.includes('ui_cash'))), [await t.text('.sc-cash-gain'), await t.text('#endCash')]);
  await t.ev(() => window.__demo.bus.emit('econ', { why: 'test', cash: window.__demo.G.profile.cash }));
  await t.frames();
  check('the offer does not come back for the same match', !(await t.shown('#btnAdCash')) && (await t.calls('ads.rewarded')).length === 1);
  await t.step('end-ad');
  const pay3 = await t.ev(() => window.__demo.G.result.pay);
  await t.ev(() => { window.__demo.demo.adWhy = 'closed'; window.__demo.demo.adMs = 0; });
  await p.click('#btnAdCash');
  await t.until(() => /No reward/.test(document.querySelector('.sc-cash-note').textContent));
  check('an ad that is closed early pays nothing and says so; the offer stays', (await t.ev(() => window.__demo.G.profile.cash)) === pay3.cash.after && /No reward this time/.test(await t.text('.sc-cash-note')) && (await t.shown('#btnAdCash')) && (await t.ev(() => window.__demo.demo.sounds.includes('ui_deny'))));
  await t.ev(() => { window.__demo.demo.adWhy = ''; });

  await t.step('end-guest');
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
  await t.until(() => { const u = document.querySelector('.sc-levelup'), g = document.querySelector('.sc-xp-gain'), b = document.querySelector('.sc-xp-bar'); return !!u && !u.hidden && g.textContent === '+2,150' && !b.classList.contains('sc-full'); }, null, 7000);
  await sleep(700);
  await t.frames();
  const seen = await t.ev(() => window.__seen);
  check('the XP count-up starts from zero and climbs in many steps', seen.gains[0] === 0 && seen.gains.length > 20 && seen.gains.every((v, i) => i === 0 || v > seen.gains[i - 1]) && seen.gains[seen.gains.length - 1] === 2150, { n: seen.gains.length, head: seen.gains.slice(0, 4) });
  check('crossing a level brims the bar and stamps the level', seen.full && seen.stampWhileFull && (await t.shown('.sc-levelup')) && (await t.count('.sc-xp-bar.sc-full')) === 0, { full: seen.full, stamp: seen.stampWhileFull });
  check('the count-up lands on the final numbers', (await t.text('.sc-xp-gain')) === '+2,150' && /871 \/ 1,529 XP/.test(await t.text('.sc-xp-line')));
  await t.until(() => document.querySelector('.sc-cash-gain').textContent === '+' + window.__demo.G.result.pay.cash.gained.toLocaleString('en-US'), null, 5000);
  check('the cash counts up to its final number too', (await t.text('.sc-cash-gain')) === '+' + (await t.ev(() => window.__demo.G.result.pay.cash.gained)).toLocaleString('en-US') && (await t.text('#endCash')) === (await t.ev(() => window.__demo.G.profile.cash)).toLocaleString('en-US'), await t.text('.sc-cash-gain'));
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
  for (const [id, cls] of [['btnPractice', 'practice'], ['btnSettings', 'settings'], ['btnShop', 'shop'], ['btnHowTo', 'howto']]) {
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
  check('How to play covers touch, keys, the four modes, six gadgets with costs and real-world tips', /move it to aim/.test(how) && !/Drag anywhere|swipe/i.test(how) && /W A S D/.test(how) && /Scope/.test(how) && /Reload/.test(how) && /Cash and the shop/.test(how) && !/yard|Camera AR|loadout/i.test(how) && ['Free For All', 'Team Battle', 'Hold The Zone', 'Last Stand', 'Shield', 'Flash', 'Grenade', 'Rocket', 'Turret', 'Airstrike', 'traffic'].every((w) => how.includes(w)) && same(await t.ev(() => [...document.querySelectorAll('.sc-cost')].map((c) => c.textContent)), ['2', '3', '3', '4', '5', '7']));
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
  await buildPage('demo/shop.demo.js', path.join(ROOT, '.tmp', 'screens-e2e.html'));
  const srv = await startServer(0), browser = await launch();
  const suites = { ids: idsSuite, practice: practiceSuite, join: joinSuite, name: nameSuite, settings: settingsSuite, shop: shopSuite, daily: dailySuite, lobby: lobbySuite, end: endSuite, live: liveSuite, pause: pauseSuite, toasts: toastSuite, modals: modalSuite, layout: layoutSuite };
  for (const name of Object.keys(suites)) {
    if (!want(name)) continue;
    try { await suites[name](browser, srv); } catch (err) { group = name; check('suite ran to the end', false, String(err && err.stack || err).split('\n').slice(0, 4).join(' | ')); }
  }
  await browser.close(); await srv.close();
  const failed = results.filter((x) => !x.ok);
  console.log(JSON.stringify({ checks: results.length, passed: results.length - failed.length, failed: failed.map((x) => `[${x.group}] ${x.name}`), seconds: Math.round((Date.now() - t0) / 100) / 10 }, null, 1));
  process.exit(failed.length ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
