// E2E for src/ui/screens.js and src/ui/shop.js, driven through demo/shop.demo.js, which starts the bench in
// demo/screens.demo.js (fake G, a Flow stub that records its calls, Sensors/Sound/Pay/Ads stubs) and adds the money
// steps. Clicks and keys go through Playwright, so buttons have to be real and reachable.
//   node test/e2e/screens.cjs [--only ids,practice,join,name,settings,cross,check,shop,daily,lobby,flow,end,moment,podium,live,pause,noaim,chance,review,toasts,modals,layout] [--shots dir]
const path = require('path'), fs = require('fs');
const qrcode = require('qrcode-generator');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const some = args.includes('--steps') ? args[args.indexOf('--steps') + 1].split(',') : null;      // of the layout suite: these steps only
const SHOTS = args.includes('--shots') ? path.resolve(args[args.indexOf('--shots') + 1]) : null;      // the check suite leaves its pictures there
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
  { name: '360x640', w: 360, h: 640, touch: true }, { name: '806x353', w: 806, h: 353, touch: true },
  { name: '932x430 from the Home Screen', w: 932, h: 430, touch: true, sa: { left: 59, right: 59, bottom: 21, top: 0 } },      // the whole glass of a large iPhone, the island on either side
];
// every demo step that shows a different layout (toast steps run last: toasts linger for a few seconds)
const LAYOUT_STEPS = ['home', 'home-invite', 'home-no3d', 'home-error', 'move', 'move-new', 'practice', 'practice-ffa', 'practice-one', 'practice-one-2', 'practice-horde', 'practice-ar', 'practice-ar-2', 'settings', 'settings-2', 'howto', 'howto-2', 'howto-cover', 'howto-boss',
  'home-claimed', 'home-new', 'blasters', 'blasters-2', 'finishes', 'finishes-2', 'beams', 'boosts', 'cash', 'cash-claimed', 'cash-store', 'cash-store-2', 'locked', 'locked-cash',
  'confirm', 'bought', 'confirm-upgrade', 'slot', 'fam-sniper', 'fam-blade', 'pick-slot', 'gun', 'gun-buy', 'gun-locked', 'gun-equip', 'gun-blade', 'end-shop', 'pause-try', 'cross', 'cross-2', 'cross-bad', 'check', 'check-done', 'check-long', 'check-old', 'check-held', 'confirm-pack', 'end', 'end-ad', 'end-ad-done', 'end-levels', 'end-levels-2', 'end-2', 'end-nopay', 'end-watch', 'lobby-fair', 'lobby-fair-2', 'lobby-fair-guest',
  'lobby-host', 'lobby-host-2', 'lobby-ffa', 'lobby-one', 'lobby-one-2', 'lobby-one-team', 'lobby-one-guest', 'lobby-one-guest-2', 'lobby-alone', 'lobby-guest', 'lobby-ar', 'lobby-ar-ask', 'lobby-ar-guest', 'lobby-ar-2', 'qr', 'copy-fallback',
  'end-win', 'end-lose', 'end-horde', 'end-ffa', 'end-draw', 'end-guest', 'end-one', 'end-one-out', 'end-one-time', 'end-one-draw', 'end-one-team', 'end-one-team-lose', 'end-two', 'end-eight', 'end-eight-2', 'end-old', 'end-alone', 'pause', 'pause-online', 'pause-settings', 'lobby-reconnect', 'toasts-lobby', 'toasts-play', 'toasts'];

async function open(browser, srv, o = {}) {
  const { page, errors, logs, ctx } = await newPage(browser, { w: o.w || 844, h: o.h || 390, touch: o.touch !== false });
  if (o.noFonts) await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  if (o.sa) await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: o.sa });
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
  check('home: the wallet sits beside the level; Shop took the place of Loadout; the daily reward is a button on the page', same(await tags(['walletCash', 'btnShop', 'dailyClaim', 'btnSettings', 'btnHowTo', 'homeErr', 'btnLoadout']), ['SPAN', 'BUTTON', 'BUTTON', 'BUTTON', 'BUTTON', 'P', null]) && (await t.text('#walletCash')) === (await t.ev(() => window.__demo.G.profile.cash.toLocaleString('en-US'))) && !!(await t.ev(() => document.querySelector('.sc-home-side #walletCash') && document.querySelector('.sc-home-side .sc-rank'))), await tags(['walletCash', 'btnShop', 'dailyClaim', 'btnSettings', 'btnHowTo', 'homeErr', 'btnLoadout']));
  check('home: no warning stripe and one primary action', (await t.count('.sc-home .sc-hazard')) === 0 && (await t.count('.sc-home .sc-primary')) === 1);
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
  check('Practice opens a dialog', (await t.shown('.sc-m-practice[role="dialog"]')) && (await t.text('#scModalTitle')) === 'Solo practice');
  check('four mode cards with their descriptions', (await t.count('.sc-m-practice .sc-cards .sc-seg-b')) === 4 && /Most tags wins/.test(await t.text('.sc-m-practice .sc-cards')));
  const picked = () => t.ev(() => [...document.querySelectorAll('.sc-m-practice [aria-checked="true"]')].filter((b) => b.getClientRects().length).map((b) => b.dataset.v));
  check('nothing saved: a new player starts on Last Stand', (await picked())[0] === 'horde' && /^Last Stand · Waves of bots · 5 min · /.test(await t.text('.sc-summary')), [await picked(), await t.text('.sc-summary')]);
  check('its note says a boss comes every fifth wave and that tagging an upgrade takes it', (await t.shown('.sc-note')) && /Every fifth one brings a boss/.test(await t.text('.sc-note')) && /tag an upgrade to take it/.test(await t.text('.sc-note')) && /three lives each/i.test(await t.text('.sc-m-practice')), await t.text('.sc-note'));
  check('a new player is told of no best yet', !/best/i.test(await t.text('.sc-note')), await t.text('.sc-note'));
  check('Last Stand has no Lives choice (it always has three)', (await t.count('#scLives')) === 1 && !(await t.shown('#scLives')));
  await p.click('.sc-m-practice [data-v="ffa"]');
  check('Free For All has a Lives choice, Respawn | One life, on Respawn', (await t.shown('#scLives')) && same(await t.ev(() => [...document.querySelectorAll('#scLives [data-v]')].map((b) => b.dataset.v + ':' + b.textContent.trim() + ':' + b.getAttribute('aria-checked'))), ['0:Respawn:true', '1:One life:false']) && /back after 4 seconds/.test(await t.text('.sc-m-practice')), await t.text('#scLives'));
  await p.click('#scLives [data-v="1"]');
  check('One life says what changes: out for the round, half damage, last one standing', /Tagged out means out for the round\. Shots do half damage\./.test(await t.text('.sc-m-practice')) && /Last one standing wins/.test(await t.text('.sc-pr-modeline')) && /^Free For All · One life · /.test(await t.text('.sc-summary')), await t.text('.sc-summary'));
  await p.click('.sc-m-practice [data-v="zone"]');
  check('Hold The Zone has no Lives choice and the summary drops it', !(await t.shown('#scLives')) && /^Hold The Zone · 3 Veteran bots/.test(await t.text('.sc-summary')), await t.text('.sc-summary'));
  check('"Where are you?" is asked when the phone has a camera and motion sensors: three real places and the range',
    (await t.shown('#scWorld')) && same(await t.ev(() => [...document.querySelectorAll('#scWorld [data-v]')].map((b) => b.dataset.v + ':' + b.textContent.trim())), ['room:Room', 'yard:Yard', 'field:Field', 'sim:Range']));
  await p.click('#scWorld [data-v="room"]');
  check('a real place is the real world: the hint says how close the drones come', /Bots come as close as 2\.5 m/.test(await t.text('.sc-m-practice')) && / · Real world, room$/.test(await t.text('.sc-summary')), await t.text('.sc-summary'));
  await t.ev(() => { const M = window.__demo.ctx.mods; window.__was = M.Room; M.Room = { ...(M.Room || {}), about: () => ({ can: true, on: true, hint: '' }), learn: async () => {}, warm() {}, offer: () => null }; });
  await p.click('#scWorld [data-v="yard"]'); await p.click('#scWorld [data-v="room"]');
  check('with real cover on the hint says that they come closer in a small room', /Bots come as close as 2\.5 m, closer in a small room\./.test(await t.text('.sc-m-practice')), await t.text('.sc-m-practice'));
  await t.ev(() => { window.__demo.ctx.mods.Room = window.__was; });
  await p.click('#scWorld [data-v="sim"]');
  check('the range is the training range', / · Training range$/.test(await t.text('.sc-summary')) && /A 3D range/.test(await t.text('.sc-m-practice')));
  check('the menu says that bots follow the player who is alone (SPEC 6.3.1)', /Alone, they get harder or easier as you play\./.test(await t.ev(() => { const f = document.querySelector('#scSkill').closest('.sc-field'); return f.getClientRects().length ? f.textContent : ''; })));
  await p.click('.sc-m-practice [data-v="horde"]');
  check('Last Stand hides the drone count, the skill and the lives, and explains why', (await t.ev(() => ['#scDrones', '#scSkill', '#scLives'].map((q) => document.querySelector(q).closest('.sc-field').hidden))).every(Boolean) && /waves/.test(await t.text('.sc-note')));
  await p.click('.sc-m-practice [data-v="team"]');
  await p.click('#scDrones [data-v="5"]');
  await p.click('#scSkill [data-v="3"]');
  await p.click('#scMins [data-v="8"]');
  await p.click('#scWorld [data-v="yard"]');
  check('the Lives choice is kept across modes; in Team Battle the last team wins', same(await t.ev(() => document.querySelector('#scLives [aria-checked="true"]').dataset.v), '1') && /Last team standing wins/.test(await t.text('.sc-pr-modeline')), await t.text('.sc-pr-modeline'));
  check('the summary line follows the choices', (await t.text('.sc-summary')) === 'Team Battle · One life · 5 Elite bots · 8 min · Real world, yard', await t.text('.sc-summary'));
  await t.clearCalls();
  await p.click('#btnPracticeStart');
  await t.frames();
  check('the first real-world start on a phone shows "Before you play" first, and starts nothing yet (SPEC 13.12)', (await t.shown('.sc-m-safety')) && (await t.calls()).length === 0
    && /stairs, roads, water and roofs/.test(await t.text('.sc-m-safety')) && /stays on this phone/.test(await t.text('#scPrivacy')) && /never sent or saved/.test(await t.text('#scPrivacy')), await t.text('.sc-m-safety'));
  await t.ev(() => { window.__demo.demo.practiceMs = 700; });   // the phone takes a moment over the camera
  await p.click('#btnSafetyOk');
  await t.frames();
  const cover = await t.ev(() => { const c = document.getElementById('scStarting'), b = document.getElementById('btnHost').getBoundingClientRect(), top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return { text: c ? c.textContent : null, role: c ? c.getAttribute('role') : null, over: !!c && !!top && c.contains(top), phase: window.__demo.G.phase }; });
  check('after "Got it" a "Starting…" cover stands over the home screen until the match is there, so nothing under it can be tapped', same(cover, { text: 'Starting…', role: 'status', over: true, phase: 'home' }), cover);
  await t.until(() => window.__demo.G.phase === 'countdown');
  await t.frames();
  await t.ev(() => { window.__demo.demo.practiceMs = 0; });
  check('"Got it" is remembered on this phone', (await t.ev(() => window.__demo.G.cfg.arSafety)) === true);
  const calls = await t.calls();
  check('Start calls Flow.goFullscreen() then Flow.practice(opts)', calls.length === 2 && calls[0].name === 'goFullscreen' && calls[1].name === 'practice', calls);
  check('Flow.practice gets the chosen options, lives among them', calls[1] && same(calls[1].args[0], { mode: 'team', world: 'ar', botCount: 5, botLevel: 3, mins: 8, space: 'yard', lives: 1 }), calls[1]);
  check('countdown: the sheet and the home screen are gone', (await t.ev(() => window.__demo.G.phase)) === 'countdown' && (await t.count('.sc-layer > *, .sc-veil')) === 0);
  await t.ev(() => window.__demo.Flow.leave());
  await t.frames();
  await p.click('#btnPractice');
  check('the last choices are remembered, lives with them', same(await picked(), ['team', '5', 'yard', '8', '3', '1']), await picked());
  await p.click('#scLives [data-v="0"]');
  await t.clearCalls();
  await p.click('#btnPracticeStart');
  await t.frames();
  check('Respawn is passed as lives 0', ((await t.calls('practice'))[0] || { args: [{}] }).args[0].lives === 0, await t.calls('practice'));
  await t.ev(() => window.__demo.Flow.leave());
  await t.frames();
  await p.click('#btnPractice');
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
  await t.ev(() => window.__demo.Flow.leave());
  await t.ev(() => window.__demo.Store.set('hostSet', { mode: 'ffa', mins: 3, lives: 1 }));
  await p.click('#btnHost');
  await t.until(() => window.__demo.G.phase === 'lobby');
  check('...and the remembered lives; a host who never picked any leaves them to Flow', same((await t.calls('host')).pop().args[0], { mode: 'ffa', mins: 3, lives: 1 }) && (await t.ev(() => document.querySelector('#lbLives [aria-checked="true"]').dataset.v)) === '1', await t.calls('host'));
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
  check('every setting has the right kind of control', same(kinds, { sens: 'range', adsSens: 'range', invertY: 'switch', vol: 'range', sfx: 'range', voice: 'range', music: 'range', haptics: 'switch', flick: 'switch', lefty: 'switch', quality: 'radiogroup', aimAssist: 'switch', arFov: 'range', arSpace: 'radiogroup', cover: 'switch', arSafety: null, controls: 'radiogroup', nade: 'switch', scopeTap: 'switch', radar: 'switch', cross: null }), kinds);
  check('controls is a Simple / Pro choice and radar a labelled switch, both under Controls; there is no "More" group', same(await t.ev(() => [...document.querySelectorAll('#cfg-controls .sc-seg-b')].map((b) => b.dataset.v + ':' + b.textContent.trim())), ['simple:Simple', 'pro:Pro']) && /^Radar/.test((await t.text('#cfg-radar')).trim()) && same(await t.ev(() => ['cfg-controls', 'cfg-radar'].map((id) => document.getElementById(id).closest('.sc-group').querySelector('h3').textContent)), ['Controls', 'Controls']) && same(await t.ev(() => [...document.querySelectorAll('.sc-m-settings .sc-group > h3')].map((n) => n.textContent)), ['Aiming', 'Controls', 'Mouse and gamepad', 'Sound', 'Graphics', 'Real world']), await t.ev(() => [...document.querySelectorAll('.sc-m-settings .sc-group > h3')].map((n) => n.textContent)));
  // 13.18: the scope is held; "Tap to scope" is the setting for people who would rather switch it
  const tap0 = await t.ev(() => { const el = document.getElementById('cfg-scopeTap'); return el ? { on: el.getAttribute('aria-checked'), text: el.textContent.replace(/\s+/g, ' ').trim(), group: el.closest('.sc-group').querySelector('h3').textContent, cfg: window.__demo.G.cfg.scopeTap } : null; });
  check('"Tap to scope" is a labelled switch under Aiming, off for a new player, and explains its two steps', tap0 && tap0.on === 'false' && tap0.cfg === false && tap0.group === 'Aiming' && /^Tap to scope/.test(tap0.text) && /hold/i.test(tap0.text) && /tap again to step on/.test(tap0.text), tap0);
  if (tap0) await p.click('#cfg-scopeTap');
  check('...switching it on goes through setCfg and is saved', (await t.ev(() => window.__demo.G.cfg.scopeTap)) === true && ((await t.profile()) || { cfg: {} }).cfg.scopeTap === true && (await t.ev(() => window.__cfg.some((e) => e && e.key === 'scopeTap' || e && e.k === 'scopeTap' || e && e.scopeTap === true))), await t.ev(() => window.__cfg));
  check('the grenade setting says where the ring is now: above Scope', /above Scope/.test(await t.text('#cfg-nade')) && !/above Reload/.test(await t.text('.sc-m-settings')));
  if (tap0) await p.click('#cfg-scopeTap');
  check('the scope has its own sensitivity, and Settings says how to switch and inspect', /Scope sensitivity/.test(await t.ev(() => document.getElementById('cfg-adsSens').closest('.sc-slider').textContent)) && /tap a weapon icon under the ammo count/.test(await t.text('.sc-m-settings')) && /Inspect: hold the one in your hand/.test(await t.text('.sc-m-settings')));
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
  await t.ev(() => { const D = window.__demo; D.setCfg(D.G, 'cross', { ...D.G.cfg.cross, style: 'cross', size: 9 }); });
  await t.page.click('#btnCfgReset');
  check('...the crosshair too, without sharing the default with the player', same(await t.ev(() => { const D = window.__demo; return [D.G.cfg.cross.style, D.G.cfg.cross.size, D.G.cfg.cross !== D.DEFAULT_CFG.cross]; }), ['dot', 5, true]), await t.ev(() => window.__demo.G.cfg.cross));
  await t.done('settings');
}

// the crosshair page (SPEC 14.7, 14.12)
async function crossSuite(browser, srv) {
  group = 'cross';
  const t = await open(browser, srv, { w: 640, h: 360 }), p = t.page;
  const cross = () => t.ev(() => window.__demo.G.cfg.cross), say = () => t.text('#crSay'), code = () => p.inputValue('#crCode');
  const lit = () => t.ev(() => { const c = document.getElementById('crView'), g = c.getContext('2d'), out = []; for (const x of [0.25, 0.75]) { const d = g.getImageData(Math.round(c.width * x) - 16, Math.round(c.height * 0.52) - 16, 32, 32).data; let h = 0; for (let i = 0; i < d.length; i++) h = (h * 31 + d[i]) | 0; out.push(h); } return out; });
  await p.click('#btnSettings'); await p.click('#btnCross'); await t.frames();
  check('Settings opens the crosshair page: a dialog with a preview, seven styles, eight colours and six ready-made ones', (await t.shown('.sc-m-cross[role="dialog"]')) && (await t.shown('#crView')) && (await t.count('#crStyle .sc-seg-b')) === 7 && (await t.count('#crColor .sc-seg-b')) === 8 && (await t.count('.cr-preset')) === 6);
  const fit = await t.ev(() => { const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }; const parts = document.getElementById('crParts'); parts.scrollTop = 9999; const v = r('#crView'); return { v, code: r('#crCode'), w: innerWidth, h: innerHeight, side: parts.scrollWidth - parts.clientWidth }; });
  check('at 640x360 the preview and the code stay in sight while the parts scroll', fit.v[1] > 0 && fit.v[3] - fit.v[1] > 120 && fit.code[3] <= fit.h && fit.side <= 0, fit);
  const a = await lit();
  check('the default is pressed first and has only a size', (await t.ev(() => document.getElementById('crPreset0').getAttribute('aria-pressed'))) === 'true' && !(await t.shown('#cr-gap')) && !(await t.shown('#cr-thick')) && !(await t.shown('#cr-move')) && (await t.shown('#cr-size')));
  await p.click('#crStyle [data-v="crossdot"]'); await t.frames();
  const b = await lit();
  check('a style changes the preview over both scenes and is saved at once', a[0] !== b[0] && a[1] !== b[1] && (await cross()).style === 'crossdot' && ((await t.profile()) || { cfg: {} }).cfg.cross.style === 'crossdot' && (await t.shown('#cr-gap')) && (await t.shown('#cr-move')), [a, b]);
  await p.click('#crColor [data-v="1"]');
  await p.focus('#cr-size'); await p.keyboard.press('ArrowRight');
  await p.click('#cr-move'); await p.click('#cr-outline');
  const own = await cross(), mine = await code();
  check('colour, size, outline and moving with the spread go into the same crosshair', own.color === 1 && own.size === 6 && own.move === true && own.outline === false && /^PX-/.test(mine), own);
  await p.click('#crPreset3');
  check('a ready-made one replaces everything', (await cross()).style === 'tee' && (await code()) !== mine && (await t.ev(() => document.getElementById('crPreset3').getAttribute('aria-pressed'))) === 'true');
  await t.ev(() => { window.__clip = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { window.__clip = x; }, readText: async () => window.__clip } }); });
  await p.click('#crCopy'); await t.frames(2);
  check('Copy puts the code on the clipboard and says so', (await t.ev(() => window.__clip)) === (await code()) && /Copied/.test(await say()), await say());
  await t.ev((c) => { window.__clip = 'mine is ' + c.toLowerCase() + ', try it'; }, mine);
  await p.click('#crPaste'); await t.frames(2);
  check('Paste finds the code in a message and wears it', same(await cross(), own), [await cross(), await say()]);
  await t.ev(() => { window.__clip = 'PX-000000'; });
  await p.click('#crPaste'); await t.frames(2);
  check('a wrong code says so in plain words and changes nothing', /That is not a crosshair code/.test(await say()) && same(await cross(), own), await say());
  await p.fill('#crCode', mine.slice(0, 5)); await p.keyboard.press('Enter');
  check('...typed ones too', /That is not a crosshair code/.test(await say()) && same(await cross(), own), await say());
  await t.ev(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('no'); }, readText: async () => { throw new Error('no'); } } }); });
  await p.click('#crPaste'); await t.frames(2);
  check('where the browser refuses the clipboard, the field is ready for it', (await t.ev(() => document.activeElement.id)) === 'crCode' && /field/.test(await say()), await say());
  await p.click('#crReset');
  check('Reset goes back to the white dot', same(await cross(), await t.ev(() => window.__demo.DEFAULT_CFG.cross)) && /white dot/.test(await say()), await cross());
  await p.click('#crBack');
  check('Back returns to Settings, on the crosshair row', (await t.shown('.sc-m-settings')) && (await t.ev(() => document.activeElement.id)) === 'btnCross');
  await p.click('#btnCross'); await p.keyboard.press('Escape');
  check('Escape does the same', await t.shown('.sc-m-settings'));
  await t.done('cross');
}

// the phone check (SPEC, The room: phone check): reached from Settings, one screen, a code, nothing sent
async function checkSuite(browser, srv) {
  group = 'check';
  for (const size of [{ w: 640, h: 360 }, { w: 667, h: 375 }, { w: 844, h: 390 }, { w: 932, h: 430 }, { w: 1280, h: 720, touch: false }]) for (const step of ['check-done', 'check-long', 'check-old', 'check-no', 'check-held']) {
    const t = await open(browser, srv, size), name = `${size.w}x${size.h} ${step}`; await t.step(step); await t.frames();
    const v = await t.ev(() => { const b = document.querySelector('.sc-m-check .sc-modal-body'), R = [...document.querySelectorAll('.ck-row')].filter((r) => r.offsetWidth).map((r) => { const c = r.getBoundingClientRect(), w = r.querySelector('.ck-v'); return { t: c.top, b: c.bottom, l: c.left, r: c.right, text: w.textContent, px: parseFloat(getComputedStyle(w).fontSize), over: w.scrollWidth > w.clientWidth + 1 }; }), c = document.getElementById('ckCode').getBoundingClientRect(); return { n: R.length, scroll: b.scrollHeight - b.clientHeight, all: R.every((r) => r.t >= 0 && r.b <= innerHeight && r.l >= 0 && r.r <= innerWidth && !r.over && r.text), small: Math.min(...R.map((r) => r.px)), code: document.getElementById('ckCode').textContent, codeIn: c.top > 0 && c.bottom <= innerHeight && c.height < 24, say: document.getElementById('ckSay').textContent, last: document.getElementById('ck-last').textContent, low: R.length < 13 || R.slice(0, 12).every((r) => r.b <= R[12].t + 1), tight: window.__small() }; });
    const after = step === 'check-held'; check(name + `: ${after ? 'the last match below the' : ''} twelve lines and the code on one screen, nothing cut, nothing to scroll`, v.n === (after ? 13 : 12) && v.scroll <= 0 && v.all && v.small >= 14 && v.codeIn && (after ? /^PC(-[2-9A-Z]{4}){8}$/ : /^PC(-[2-9A-Z]{4}){6}$/).test(v.code), v); if (after) check(name + ': says that the browser held the game back, and what helps', /^Your browser held the game at 30 pictures a second\. What helps: Low Power Mode off, and let the phone cool down\./.test(v.say) && /60 a second at first, 30 at the end/.test(v.last) && v.low, v); check(name + ': it says that nothing was sent, and every button is big enough', /Nothing was sent/.test(v.say) && !v.tight.length, v);
    if (SHOTS) await t.page.screenshot({ path: path.join(SHOTS, `phonecheck-${size.w}x${size.h}-${step}.png`) });
    await t.done('check');
  }
  const t = await open(browser, srv, { w: 844, h: 390 }), p = t.page; await t.step('check'); await t.frames();
  check('while it runs: no code yet, the lines that are known are there, and no button to press twice', (await t.text('#ckCode')) === '' && /Turn slowly/.test(await t.text('#ckSay')) && !(await t.shown('#ckAgain')) && /Pixel 8/.test(await t.text('#ck-phone')));
  await p.click('#ckBack'); check('Back returns to Settings, on its row, and stops the run', (await t.shown('.sc-m-settings')) && (await t.ev(() => document.activeElement.id)) === 'btnCheck' && (await t.ev(() => window.__demo.demo.stop.now && window.__demo.demo.ended)) === 1);
  await t.ev(() => { window.__demo.demo.half = false; }); await p.click('#btnCheck'); await t.frames(); const code = await t.text('#ckCode'); await t.ev(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { window.__clip = x; } } }); }); await p.click('#ckCopy'); await t.frames(2);
  check('Copy takes the code', (await t.ev(() => window.__clip)) === code && /Copied/.test(await t.text('#ckSay'))); const n = await t.ev(() => window.__demo.demo.checks); await t.ev(() => { window.__demo.demo.half = true; }); await p.focus('#ckAgain'); await p.keyboard.press('Enter'); check('Check again runs it again, and the place on the page is kept', (await t.ev(() => window.__demo.demo.checks)) === n + 1 && await t.ev(() => !!document.activeElement.closest('.sc-m-check'))); await p.keyboard.press('Escape'); check('Escape goes back to Settings too', await t.shown('.sc-m-settings'));
  await p.keyboard.press('Escape'); await t.step('pause'); const inMatch = await t.ev(() => { const b = [...document.querySelectorAll('button')].find((x) => /Settings/.test(x.textContent) && x.getClientRects().length); if (b) b.click(); return [!!document.querySelector('.sc-m-settings'), !!document.getElementById('btnCheck')]; }); check('not offered in the middle of a match', inMatch[0] && !inMatch[1], inMatch);
  await t.done('check');
  const f = await open(browser, srv, { w: 844, h: 390 }); await f.step('check'); await f.page.keyboard.press('Escape'); await f.page.keyboard.press('Escape'); await f.ev(() => { window.__demo.G.cfg.arSafety = false; window.__demo.demo.checks = 0; document.getElementById('btnSettings').click(); });
  check('Settings says what the check uses and how much it loads', /camera/.test(await f.text('#btnCheck')) && /9 MB the first time/.test(await f.text('#btnCheck')) && /Nothing is sent/.test(await f.text('#btnCheck')), await f.text('#btnCheck'));
  await f.page.click('#btnCheck'); check('the first time, "Before you play" comes before the camera is asked for', (await f.shown('.sc-m-safety')) && (await f.ev(() => window.__demo.demo.checks)) === 0);
  await f.page.click('#btnSafetyOk'); await f.frames(); check('... and "Got it" starts the check in the same tap', (await f.shown('.sc-m-check')) && (await f.ev(() => window.__demo.demo.checks)) === 1 && /stays on this phone/.test(await f.text('#ckSay'))); await f.done('check');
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
  const fam = (id) => t.ev((x) => { const b = document.getElementById('shopBack'); if (b) b.click(); document.querySelector('#shopFams [data-v="' + window.__demo.C.WEAPONS[x].fam + '"]').click(); }, id);
  const gun = async (id) => { await fam(id); await p.click('#shopItem-b-' + id); };
  const missing = (id) => t.ev((x) => (window.__demo.Econ.item(x).price - window.__demo.G.profile.cash).toLocaleString('en-US') + ' more cash', id);
  await t.step('home');
  await t.ev(() => { window.__econ = []; window.__demo.bus.on('econ', (e) => window.__econ.push(e.why)); });
  const start = await cash();
  await p.click('#btnShop');
  check('Shop opens a dialog on the Blasters tab', (await t.shown('.sc-m-shop[role="dialog"]')) && (await t.ev(() => document.querySelector('#shopTab-blasters').getAttribute('aria-checked'))) === 'true');
  check('five tabs with their ids: Weapons, Finishes, Tracers, Boosts, Cash', same(await t.ev(() => ['blasters', 'finishes', 'beams', 'boosts', 'cash'].map((v) => { const el = document.getElementById('shopTab-' + v); return el ? el.tagName + ':' + el.textContent.replace(/\s*\(.*\)\s*$/, '').trim() : null; })), ['BUTTON:Weapons', 'BUTTON:Finishes', 'BUTTON:Tracers', 'BUTTON:Boosts', 'BUTTON:Cash']));
  check('the shop shows the same balance as the home screen', (await t.text('#shopCash')) === start.toLocaleString('en-US') && (await t.text('#walletCash')) === start.toLocaleString('en-US'));

  // blasters: the loadout on top, one kind at a time, a page for each
  check('the two places and the blade stand on top, with pictures', same(await t.ev(() => [1, 2, 3].map((n) => document.querySelector('#shopLo' + n + ' b').textContent)), await t.ev(() => { const D = window.__demo; return [...D.G.profile.slots, D.C.BLADE].map((id) => D.C.WEAPONS[id].name); })) && (await t.count('.sh-lo .sh-pic')) === 3);
  const all = await t.ev(async () => { const D = window.__demo, seen = [], per = {}; for (const [f] of D.C.FAMS) { document.querySelector('#shopFams [data-v="' + f + '"]').click(); const ids = [...document.querySelectorAll('.sh-gcard')].map((n) => n.id.slice(11)); per[f] = ids.length; seen.push(...ids); if (ids.some((id) => D.C.WEAPONS[id].fam !== f)) seen.push('wrong kind'); } return { seen: seen.sort(), want: D.C.WEAPON_IDS.slice().sort(), per }; });
  check('the kinds together show every blaster and the blade once, never more than four at a time', same(all.seen, all.want) && Object.values(all.per).every((n) => n >= 1 && n <= 4), all);
  await fam('pulse');
  check('a card is one button with a picture, the name, the class and where it is carried', (await t.ev(() => [...document.querySelectorAll('.sh-gcard')].every((c) => c.tagName === 'BUTTON' && c.querySelector('.sh-pic') && c.querySelector('.sh-card-n') && c.querySelector('.sh-state')))) && /Pulse Rifle\s*Mk II/.test(await t.text('#shopItem-b-pulse .sh-card-n')) && /Slot 1/.test(await t.text('#shopItem-b-pulse')) && /1,600/.test(await t.text('#shopItem-b-trident')), await t.text('#shopItem-b-pulse'));
  await fam('scatter');
  check('an owned one says Owned; one above your level says which level opens it', /Owned/.test(await t.text('#shopItem-b-scatter')) && (await fam('cadence'), /Level 8/.test(await t.text('#shopItem-b-cadence'))));
  await gun('pulse');
  const row = (k) => t.ev((x) => { const n = document.querySelector('.sh-fact[data-f="' + x + '"]'); return n ? n.querySelector('.sc-mono').textContent : null; }, k);
  const want = await t.ev(() => { const D = window.__demo, g = D.C.gunAt('pulse', D.Econ.markOf(D.G.profile, 'pulse')); return { dmg: g.dmg, rpm: Math.round(60 / g.gap), body: Math.ceil(100 / g.dmg), head: Math.ceil(100 / (g.dmg * D.C.zoneMul(g, 'head'))) }; });
  check('its page shows real numbers from gunAt(id, mark)', Math.abs(Number(await row('Damage')) - want.dmg) < 0.06 && (await row('Rate of fire')).startsWith(String(want.rpm)) && (await t.count('.sh-facts .sc-bar-t')) === 6, [await row('Damage'), await row('Rate of fire'), want]);
  const downs = await t.ev(() => [...document.querySelectorAll('#shopDowns tbody tr')].map((r) => [...r.children].map((c) => c.textContent)));
  check('and how many shots it takes, body and head, at 5, 15 and 30 m', downs.length === 2 && downs[0][0] === 'Body' && downs[1][0] === 'Head' && Number(downs[0][1]) === want.body && Number(downs[1][1]) === want.head && /5 m.*15 m.*30 m/.test(await t.text('#shopDowns thead')), downs);
  check('the next upgrade shows its price and what it adds', /Mk III upgrade/i.test(await t.text('#shopItem-m-pulse-3')) && /9,000/.test(await t.text('#shopItem-m-pulse-3')) && /→/.test(await t.text('#shopItem-m-pulse-3 .sh-up-rows')));
  check('the one in hand is not compared with itself', (await t.count('.sh-cmp')) === 0 && /in your hand/.test(await t.text('#shopCmp')));
  const lockP = (await t.text(act('m:pulse:3'))).trim();
  await clearSounds();
  await p.click(act('m:pulse:3'), { force: true });           // locked buttons are aria-disabled, but a tap still answers
  check('a locked item cannot be bought: no sheet, no charge, the reason in words and the deny sound', (await t.count('.sh-sheet')) === 0 && (await cash()) === start && /level 8/i.test(await note()) && (await sounds()).includes('ui_deny'), await note());
  await gun('scatter');
  check('locked items say exactly what is missing: a level or cash', lockP === 'Level 8' && (await t.text(act('m:scatter:2'))).trim() === (await missing('m:scatter:2')), [lockP, await t.text(act('m:scatter:2'))]);
  check('another blaster is compared with the one in hand by small marks that also say it in words', (await t.count('.sh-cmp-up')) > 0 && (await t.count('.sh-cmp-down')) > 0 && /Compared with the Pulse Rifle Mk II/.test(await t.text('#shopCmp')) && / better| worse/.test(await t.text('.sh-facts')));
  await gun('edge');
  check('the blade has its own table, no slot and no upgrade, and can be tried', /Quick swing/.test(await t.text('#shopDowns')) && /From behind/.test(await t.text('#shopDowns')) && (await t.count('.sh-up')) === 0 && !(await t.shown('#shopEquip1')) && (await t.shown('#shopTry')));
  await gun('volt');
  check('one you do not own: its price, Buy, Try it, and the upgrade only as a hint', /1,200/.test(await t.text('#shopBuyGun')) && (await t.shown('#shopTry')) && /Once you own it/.test(await t.text('#shopItem-m-volt-2')) && (await t.count('#shopItem-m-volt-2 button')) === 0 && !(await t.shown('#shopEquip1')));
  await p.keyboard.press('Escape');
  check('Escape leaves the page, not the shop, and the card has the focus again', (await t.shown('.sc-m-shop')) && !(await t.shown('#shopGun')) && (await t.ev(() => document.activeElement.id)) === 'shopItem-b-volt', await t.ev(() => document.activeElement.id));
  await p.click('#shopItem-b-volt');

  // buying asks once
  await p.click('#shopBuyGun');
  check('Buy asks once in a small sheet with the price', (await t.shown('.sh-sheet[role="alertdialog"]')) && (await t.text('#shopSheetTitle')) === 'Buy Volt for 1,200?' && (await t.shown('#shopBuy')) && (await cash()) === start, await t.text('#shopSheetTitle'));
  check('the sheet says what will be left', new RegExp((start - 1200).toLocaleString('en-US')).test(await t.text('.sh-sheet')));
  check('the confirm button has the focus and the shop behind is out of reach', (await t.ev(() => document.activeElement.id)) === 'shopBuy' && (await t.ev(() => document.querySelector('.sh-body').closest('[inert]') !== null || document.querySelector('.sh-body').hasAttribute('inert'))));
  const inSheet = [];
  for (let i = 0; i < 5; i++) { await p.keyboard.press(i === 3 ? 'Shift+Tab' : 'Tab'); inSheet.push(await t.ev(() => !!document.activeElement.closest('.sh-sheet'))); }
  check('Tab stays inside the small sheet', inSheet.every(Boolean), inSheet);
  await p.keyboard.press('Escape');
  check('Escape closes the small sheet only: nothing is bought and the shop stays open', (await t.count('.sh-sheet')) === 0 && (await t.shown('.sc-m-shop')) && (await cash()) === start && !(await owns('b:volt')));
  await p.click('#shopBuyGun');
  await p.click('#shopCancel');
  check('Cancel does the same', (await t.count('.sh-sheet')) === 0 && (await cash()) === start && !(await owns('b:volt')));
  await clearSounds();
  await t.ev(() => { window.__econ.length = 0; });
  await p.click('#shopBuyGun');
  await p.click('#shopBuy');
  await t.frames();
  check('confirming buys through economy.buy: the blaster is owned and the price is taken once', (await owns('b:volt')) && (await cash()) === start - 1200, await cash());
  check('the new balance shows in the shop, in the message and on the home screen', (await t.text('#shopCash')) === (start - 1200).toLocaleString('en-US') && new RegExp('Volt is yours. ' + (start - 1200).toLocaleString('en-US') + ' cash left').test(await note()) && (await t.text('#walletCash')) === (start - 1200).toLocaleString('en-US'), [await t.text('#shopCash'), await note(), await t.text('#walletCash')]);
  check('the purchase is committed (saved, econ event) and plays ui_buy', same(await t.ev(() => window.__econ), ['buy']) && ((await t.profile()) || {}).cash === start - 1200 && (await sounds()).includes('ui_buy'), await t.ev(() => window.__econ));
  check('the upgrade that needed the blaster is now only short of cash', / more cash$/.test((await t.text(act('m:volt:2'))).trim()), await t.text(act('m:volt:2')));

  // the two slots, both ways round
  check('an owned blaster can go in either place', (await t.shown('#shopEquip1')) && (await t.shown('#shopEquip2')) && !(await t.shown('#shopBuyGun')));
  await p.click('#shopEquip2');
  check('blaster first, then the place: it is there and saved', same(await slots(), ['pulse', 'volt']) && same(((await t.profile()) || {}).slots, ['pulse', 'volt']) && /In slot 2/.test(await t.text('#shopEquip2')), await slots());
  await p.click('#shopBack');
  check('the card and the strip on top say so', /Slot 2/.test(await t.text('#shopItem-b-volt')) && /Volt/.test(await t.text('#shopLo2')));
  await p.click('#shopLo1');
  check('a place first: it waits for a blaster', (await t.ev(() => document.getElementById('shopLo1').getAttribute('aria-pressed'))) === 'true' && /Pick a weapon/.test(await t.text('#shopLo1')));
  await t.ev(() => document.querySelector('#shopFams [data-v="smg"]').click());
  await p.click('#shopItem-b-volt');
  check('...then the blaster: a carried one swaps the two places, never duplicates', same(await slots(), ['volt', 'pulse']) && !(await t.shown('#shopGun')) && (await t.ev(() => document.getElementById('shopLo1').getAttribute('aria-pressed'))) === 'false', await slots());
  await p.click('#shopLo1'); await fam('trident'); await p.click('#shopItem-b-trident');
  check('one you do not own opens its page instead', (await t.shown('#shopBuyGun')) && same(await slots(), ['volt', 'pulse']));
  await p.click('#shopBack');

  // finishes
  await p.click('#shopTab-finishes');
  check('every finish, each on the blaster in hand with its style in a word', (await t.count('.sh-tiles .sh-tile')) === (await t.ev(() => window.__demo.C.SKINS.length)) && (await t.count('.sh-tile .sh-pic')) === (await t.ev(() => window.__demo.C.SKINS.length)) && (await t.ev(() => window.__demo.demo.asked.slice(-3).every((a) => a.id === window.__demo.G.profile.slots[0]))) && /Stripes/.test(await t.text('#shopItem-f-hazard')) && /Camo/.test(await t.text('#shopItem-f-digital')), await t.count('.sh-tile'));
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
  check('an owned beam is equipped with one tap', (await worn('t:ice')) && /Ice tracer equipped/.test(await note()), await note());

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
  check('...and it is on for the next match, a rematch included', (await worn('x:hands')) && /on for your next match/.test(await note()), await note());
  await p.click(act('x:hands'));
  await t.frames();
  check('after that every tap buys one more, with no question', (await t.count('.sh-sheet')) === 0 && (await cash()) === c0 - 240 && (await t.ev(() => window.__demo.Econ.stock(window.__demo.G.profile, 'hands'))) === 2 && /You have 2/.test(await t.text('#shopItem-x-hands')));
  await p.click('#shopUse-hands');
  check('the switch turns it off', !(await worn('x:hands')));
  await p.click(act('x:hands')); await t.frames();
  check('one kept off on purpose stays off when another is bought', !(await worn('x:hands')) && (await t.ev(() => window.__demo.Econ.stock(window.__demo.G.profile, 'hands'))) === 3);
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

  // pictures: asked for only what is seen, at the size it is shown, all let go when the shop closes
  {
    const g = await open(browser, srv, { w: 640, h: 360 });
    await g.step('home');
    await g.page.click('#btnShop'); await g.frames(6);
    const first = await g.ev(() => window.__demo.demo.asked.filter((a) => a.h < 200).map((a) => a.id + ' ' + a.w + 'x' + a.h));
    check('opening the shop asks for the pictures in sight and no others', first.length <= 7 && first.length >= 6 && new Set(first).size === first.length, first);
    await g.page.click('#shopTab-finishes'); await g.frames(6);
    const n1 = await g.ev(() => window.__demo.demo.asked.length);
    check('the finishes further down wait until they are scrolled to', n1 - first.length < 17 && n1 > first.length, n1 - first.length);
    await g.ev(() => { document.querySelector('.sh-body').scrollTop = 9999; }); await g.frames(8);
    check('...and then arrive', (await g.ev(() => window.__demo.demo.asked.length)) > n1 && (await g.until(() => !![...document.querySelectorAll('.sh-tile')].pop().querySelector('.sh-pic.is-real canvas'))));
    await g.page.click('#shopTab-blasters'); await g.frames(6);
    const n2 = await g.ev(() => window.__demo.demo.asked.length);
    await g.ev(() => { window.__demo.bus.emit('econ', { why: 'test', cash: 1 }); }); await g.frames(6);
    check('a repaint uses the pictures it has', (await g.ev(() => window.__demo.demo.asked.length)) === n2 && (await g.count('.sh-gcard .is-real canvas')) === 4);
    const cv = await g.page.evaluateHandle(() => [...document.querySelectorAll('.sc-m-shop canvas')]);
    await g.page.click('.sc-m-shop .sc-x');
    check('closing gives the memory back', (await cv.evaluate((l) => l.length > 0 && l.every((c) => c.width === 0))) && (await g.ev(() => window.__demo.demo.dropped)) === 1);
    await g.ev(() => { window.__demo.demo.pics = 'none'; }); await g.page.click('#btnShop'); await g.frames(4);
    check('without 3D the flat drawings stand in', (await g.count('.sh-gcard .sh-pic svg')) === 4 && (await g.count('.sc-m-shop .is-real')) === 0);
    // with the studio pictures there (dist), the shop shows every weapon at once and asks the engine for none of them
    await g.page.click('.sc-m-shop .sc-x'); await g.page.addScriptTag({ path: path.join(ROOT, 'assets', 'pics-pack.js') });
    const n3 = await g.ev(() => { window.__demo.demo.pics = 'on'; return window.__demo.demo.asked.length; }); await g.page.click('#btnShop');
    const filled = await g.until(() => document.querySelectorAll('.sh-gcard .is-real canvas[data-pic="studio"]').length >= 3), late = await g.ev((n) => window.__demo.demo.asked.slice(n).filter((a) => a.h > 60 && a.h < 200).map((a) => a.id), n3);
    check('with the studio pictures the cards fill in, and only the weapon at hand with a finish or an upgrade is drawn anew', filled && late.every((id) => id === 'pulse'), late);
    // try it: the range with a blaster not owned, and back to its page
    await g.ev(() => { document.querySelector('#shopFams [data-v="smg"]').click(); }); await g.page.click('#shopItem-b-volt'); await g.page.click('#shopTry');
    await g.until(() => window.__demo.G.phase === 'play');
    check('Try it calls Client.tryOut(id) and the shop makes way', same((await g.calls('tryOut')).map((c) => c.args), [['volt']]) && !(await g.shown('.sc-m-shop')));
    await g.ev(() => window.__demo.Flow.pause(true)); await g.frames();
    check('its pause menu goes back to the shop with one tap, and says nothing is counted', /Back to the shop/.test(await g.text('#btnPauseLeave')) && /trying out the Volt/.test(await g.text('#screens')), await g.text('#screens'));
    await g.page.click('#btnPauseLeave');
    check('...on the page of that blaster', (await g.until(() => !!document.getElementById('shopGun'))) && /Volt/.test(await g.text('#shopGun')) && !(await g.ev(() => window.__demo.Econ.owns(window.__demo.G.profile, 'b:volt'))));
    await g.ev(() => { window.__demo.demo.tryFails = true; }); await g.page.click('#shopTry'); await g.frames(3);
    check('a range that does not open says so', /did not open/.test(await g.text('.sh-note')) && (await g.shown('#shopTry')), await g.text('.sh-note'));
    await g.step('end-shop');
    check('the results have a quiet way to the shop, so a boost bought there counts in the rematch', (await g.shown('.sc-m-shop')) && (await g.ev(() => window.__demo.G.phase)) === 'end');
    await g.done('shop (pictures, try it)');
  }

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
  check('the note does not lie on the code field or its button (844x390)', await s.ev(() => { const n = document.querySelector('.sh-note').getBoundingClientRect(); return ['shopCode', 'shopRedeem'].every((id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.bottom <= n.top || r.top >= n.bottom || r.right <= n.left || r.left >= n.right; }); }));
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
  await q.ev(() => document.querySelector('#shopFams [data-v="smg"]').click());
  await q.page.click('#shopItem-b-volt');
  await q.page.click('#shopBuyGun');
  await q.page.click('#shopBuy');
  await q.page.click('#shopItem-m-volt-2 .sh-act', { force: true });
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
  check('the row of the bots says that they follow the player while nobody else is here (SPEC 6.3.1)', /Alone, they get harder or easier as you play\.$/.test(await t.text('.sc-lb-bots .sc-hint')), await t.text('.sc-lb-bots .sc-hint'));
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
  check('the new drone shows up, Start becomes available', (await t.count('.sc-prow')) === 2 && /Bot · Elite/.test(await t.text('.sc-prow.sc-drone')) && (await t.ev(() => document.querySelector('#btnStart').disabled)) === false && /2 players ready/.test(await t.text('#startWhy')));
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
  check('the host setup is remembered for next time: what the host picked, nothing else', same(await t.ev(() => window.__demo.Store.get('hostSet', null)), { mode: 'ffa', mins: 8 }));
  // Lives (SPEC 13.6): Respawn | One life, for Free For All and Team Battle only
  const lives = () => t.ev(() => { const el = document.querySelector('#lbLives'), f = el.closest('.sc-field'); return { shown: el.getClientRects().length > 0, opts: [...el.querySelectorAll('[data-v]')].map((b) => b.dataset.v + ':' + b.textContent.trim()), on: el.querySelector('[aria-checked="true"]').dataset.v, hint: f.querySelector('.sc-hint').textContent, mode: document.querySelector('#lbMode').closest('.sc-field').querySelector('.sc-hint').textContent }; });
  check('the host has a Lives choice in Free For All: Respawn | One life, on Respawn', same({ ...(await lives()), mode: '' }, { shown: true, opts: ['0:Respawn', '1:One life'], on: '0', hint: 'Tagged players are back after 4 seconds.', mode: '' }) && /Most tags wins/.test((await lives()).mode), await lives());
  await p.click('#lbLives [data-v="1"]');
  await settle();
  check('One life goes through Flow.setOption and says what changes', same((await t.calls('setOption')).pop().args, ['lives', 1]) && (await t.ev(() => window.__demo.G.set.lives)) === 1 && same({ ...(await lives()), opts: 0 }, { shown: true, opts: 0, on: '1', hint: 'Tagged out means out for the round. Shots do half damage.', mode: 'Everyone for themselves. Last one standing wins.' }), await lives());
  await sleep(800);
  check('the lives are remembered with the host setup', same(await t.ev(() => window.__demo.Store.get('hostSet', null)), { mode: 'ffa', mins: 8, lives: 1 }), await t.ev(() => window.__demo.Store.get('hostSet', null)));
  await p.click('#lbMode [data-v="team"]');
  await settle();
  check('Team Battle keeps the choice: the last team wins', (await lives()).shown && (await lives()).on === '1' && /Last team standing wins/.test((await lives()).mode), await lives());
  await p.click('#lbMode [data-v="zone"]');
  await settle();
  const zoneLives = (await lives()).shown;
  await p.click('#lbMode [data-v="horde"]');
  await settle();
  check('Hold The Zone and Last Stand have no Lives choice', zoneLives === false && (await lives()).shown === false && /Three lives each/.test((await lives()).mode), [zoneLives, await lives()]);
  await p.click('#lbMode [data-v="ffa"]');
  await settle();
  await t.ev(() => { window.__demo.demo.refuse = 'lives'; });
  await p.click('#lbLives [data-v="0"]');
  await sleep(1100); await t.frames();
  check('a host that refuses the change (an older one) puts the choice back', (await t.ev(() => window.__demo.G.set.lives)) === 1 && (await lives()).on === '1', await lives());
  await t.ev(() => { window.__demo.demo.refuse = ''; });
  await p.click('#lbLives [data-v="0"]');
  await settle();
  check('back to Respawn', (await t.ev(() => window.__demo.G.set.lives)) === 0 && (await lives()).on === '0' && /Most tags wins/.test((await lives()).mode));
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
  check('Real world shows the safety note', /open space with enough light to see where you walk/.test(await t.text('.sc-safety')) && /traffic/.test(await t.text('.sc-safety')) && !/daylight/.test(await t.text('.sc-safety')));
  await p.click('#lbHit [data-v="cam"]');
  await settle();
  check('the tag check goes through Flow.setOption', same((await t.calls('setOption')).pop().args, ['hit', 'cam']));
  await t.ev(() => { window.__demo.demo.arResult = { camera: false, motion: true, gps: false, errors: ['Camera permission was denied. Allow it in the browser settings.'] }; });
  await p.click('#btnPrepAR');
  if (await t.shown('.sc-m-safety')) {                     // a phone that has not seen it yet: the note comes before the permissions
    check('in the lobby too, "Before you play" comes before the permissions (SPEC 13.12)', (await t.calls('prepAR')).filter((c) => !c.args[0]).length === 0 && /stays on this phone/.test(await t.text('#scPrivacy')));
    await p.click('#btnSafetyOk');
  }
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
  check('with friends in the list it says that the bots stay as picked', /With friends, they keep the skill you pick\.$/.test(await t.text('.sc-lb-bots .sc-hint')), await t.text('.sc-lb-bots .sc-hint'));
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
  check('a guest sees that Fair play is on, in words, and cannot change it', /On/.test(await t.text('#lbFairNote')) && /Stock weapons, no boosts/.test(await t.text('#lbFairNote')) && (await t.count('#lbFair')) === 0, await t.text('#lbFairNote'));
  await t.step('lobby-guest');
  check('a guest reads the lives as a row: Respawn, in words', (await t.count('#lbLives')) === 0 && /Respawn/.test(await t.text('#lbLivesNote')) && /back after 4 seconds/.test(await t.text('#lbLivesNote')), await t.text('#lbLivesNote'));
  await t.step('lobby-one-guest');
  check('the row is on screen once scrolled to', await t.ev(async () => { await window.__step('lobby-one-guest-2'); const r = document.querySelector('#lbLivesNote').getBoundingClientRect(), f = document.querySelector('.sc-lb-foot').getBoundingClientRect(); return r.height > 10 && r.top >= 0 && r.bottom <= f.top + 1; }));
  check('...and One life, with what it means and how the round is won', (await t.count('#lbLives')) === 0 && /One life/.test(await t.text('#lbLivesNote')) && /out for the round/.test(await t.text('#lbLivesNote')) && /Last team standing wins/.test(await t.text('.sc-facts')) && /3 minutes/.test(await t.text('.sc-facts')), await t.text('.sc-facts'));
  await t.ev(() => { const D = window.__demo; D.G.set = { ...D.G.set, mode: 'zone' }; D.relobby(); });
  await sleep(320); await t.frames();
  check('no lives row where the mode has no such choice', (await t.count('#lbLivesNote')) === 0 && /Hold The Zone/.test(await t.text('.sc-facts')));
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

  // the files of real cover are on their way: the line stands in the action bar on every size, on no word and no button of the page (SPEC 17.4)
  group = 'lobby';
  for (const [w, h] of [[806, 353], [667, 375], [390, 844]]) {
    t = await open(browser, srv, { w, h });
    await t.ev(() => { window.__demo.G.cfg.arSafety = true; window.__demo.ctx.mods.Room = { load: { part: 0.8 }, ask: null, learn: async () => {}, warm() {}, about: () => ({ can: true, on: true, hint: '' }), cannot: () => '', offer: () => null, answered() {}, turnOn() {} }; });
    for (const step of ['lobby-guest', 'lobby-ar-guest', 'lobby-host', 'lobby-alone']) {
      await t.step(step); await sleep(260); await t.frames(3);
      const r = await t.ev(() => {
        const all = [...document.querySelectorAll('.rc-load')].filter((n) => n.getClientRects().length), l = all[0]; if (!l) return { n: 0 };
        const a = l.getBoundingClientRect(), f = document.querySelector('.sc-lb-foot'), on = (q) => q.width > 0 && Math.min(a.right, q.right) - Math.max(a.left, q.left) > 0.5 && Math.min(a.bottom, q.bottom) - Math.max(a.top, q.top) > 0.5, g = document.createRange();
        return { n: all.length, text: l.textContent, foot: f.contains(l), on: [...f.children].filter((c) => c !== l).filter((c) => { g.selectNodeContents(c); return on(c.matches('button') ? c.getBoundingClientRect() : g.getBoundingClientRect()); }).map((c) => c.id), issues: window.__audit() };
      });
      check(`${w} by ${h}, ${step}: the download of real cover stands in the action bar and on nothing there`, r.n === 1 && r.text === 'Real cover 80 %' && r.foot && r.on.length === 0 && r.issues.length === 0, r);
    }
    await t.step('home'); await t.frames(3); check(`${w} by ${h}: ...and at the lower edge on the start screen`, (await t.count('.rc-load')) === 1 && (await t.shown('#toasts .rc-load')), await t.count('.rc-load'));
    await t.done('lobby (download)');
  }
}

// The real src/flow.js on recording stand-ins (window.__demo.RealFlow, .bench): what it hands to Host.open.
async function flowSuite(browser, srv) {
  group = 'flow';
  const run = (t, m, arg, sup) => t.ev(async (o) => {
    const D = window.__demo; D.goHome();
    if (o.sup) D.demo.sup = { ...D.demo.sup, ...o.sup };
    D.bench.length = 0;
    const got = await D.RealFlow[o.m](o.arg);
    const out = { got, role: D.G.role, open: (D.bench.filter((c) => c.name === 'Host.open').pop() || { args: [null] }).args[0], started: D.bench.some((c) => c.name === 'Host.start'), world: D.RealFlow.defaultWorld() };
    D.demo.sup = { secure: true, camera: true, motion: true, gps: true };
    D.goHome();
    return out;
  }, { m, arg, sup });
  const pick = (o) => (o.open ? { world: o.open.world, lives: o.open.lives, mins: o.open.mins, mode: o.open.mode } : null);
  const t = await open(browser, srv);                      // a phone with a camera and motion sensors: the real world
  let o = await run(t, 'host', {});
  check('a hosted game in the real world opens as a one-life round of 3 minutes', o.world === 'ar' && o.got === 'KRWT' && o.role === 'host' && same(pick(o), { world: 'ar', lives: 1, mins: 3, mode: 'team' }) && !o.started, o);
  o = await run(t, 'host', { mode: 'ffa' });
  check('...whatever mode the host played last', same(pick(o), { world: 'ar', lives: 1, mins: 3, mode: 'ffa' }), o);
  o = await run(t, 'host', { mode: 'ffa', mins: 8, lives: 0 });
  check('what the host chose last time goes on top', same(pick(o), { world: 'ar', lives: 0, mins: 8, mode: 'ffa' }), o);
  o = await run(t, 'host', { world: 'sim' });
  check('asked for the range on that phone: respawn, 5 minutes', same(pick(o), { world: 'sim', lives: 0, mins: 5, mode: 'team' }), o);
  o = await run(t, 'host', {}, { camera: false });
  check('no camera, so the range: respawn, 5 minutes', o.world === 'sim' && same(pick(o), { world: 'sim', lives: 0, mins: 5, mode: 'team' }), o);
  o = await run(t, 'practice', { mode: 'ffa', world: 'sim', botCount: 4, botLevel: 1, mins: 3, lives: 1 });
  check('Flow.practice passes lives on to the host and starts the match', o.role === 'solo' && o.started && o.open && o.open.lives === 1 && o.open.mode === 'ffa' && o.open.botCount === 4 && o.open.mins === 3, o);
  o = await run(t, 'practice', { mode: 'team', world: 'sim' });
  check('practice keeps respawn unless one life is picked', o.open && o.open.lives === 0 && o.open.mins === 5, o);
  o = await run(t, 'practice', { mode: 'ffa', world: 'ar', lives: 1 });
  check('...in the real world too', o.open && o.open.world === 'ar' && o.open.lives === 1, o);
  const again = await t.ev(async () => { const D = window.__demo; D.goHome(); await D.RealFlow.practice({ mode: 'ffa', world: 'sim', lives: 1 }); D.bench.length = 0; await D.RealFlow.again(); const c = D.bench.filter((x) => x.name === 'Host.open').pop(); D.goHome(); return c ? c.args[0] : null; });
  check('Play again after a one-life practice is one life again', !!again && again.lives === 1 && again.mode === 'ffa', again);
  // the camera is there and the player said no (or another app holds it): the toast says that, and how to put it right
  const refused = await t.ev(async (why) => {
    const D = window.__demo, out = {};
    for (const k of ['refused', 'none']) {
      D.goHome(); D.bench.length = 0;
      if (k === 'refused') D.demo.prepFail = why; else D.demo.sup = { ...D.demo.sup, camera: false };
      await D.RealFlow.practice({ mode: 'ffa', world: 'ar' });
      out[k] = { toasts: D.bench.filter((c) => c.name === 'toast').map((c) => c.args[0]), world: (D.bench.filter((c) => c.name === 'Host.open').pop() || { args: [{}] }).args[0].world };
      D.demo.prepFail = ''; D.demo.sup = { secure: true, camera: true, motion: true, gps: true };
    }
    D.goHome();
    return out;
  }, 'Camera access was refused. Allow the camera for this site, then try again.');
  check('camera refused on a phone: the match runs on the range and the toast says how to allow the camera', refused.refused.world === 'sim' && same(refused.refused.toasts, ['Camera access was refused. Allow the camera for this site, then try again. Until then this match runs on the training range.']), refused.refused);
  check('...and "open the game on your phone" is only said where there is no camera at all', refused.none.world === 'sim' && refused.none.toasts.length === 1 && /^No camera or motion sensors here/.test(refused.none.toasts[0]) && /on your phone/.test(refused.none.toasts[0]), refused.none);
  // the host is gone (SPEC 13.11): in the middle of play the match ends on this phone; anywhere else it is a leave
  const gone = await t.ev(async () => {
    const D = window.__demo, out = {}, names = () => D.bench.map((c) => c.name).filter((n) => n === 'Client.endLocal' || n === 'toast');
    await D.STEPS['pause-online'](); D.bench.length = 0;
    out.play = { ended: D.RealFlow.hostGone('Lost the connection to the host.'), phase: D.G.phase, paused: D.G.paused, bench: names(), toast: (D.bench.filter((c) => c.name === 'toast').pop() || { args: [] }).args[0] };
    await D.STEPS['lobby-guest'](); D.bench.length = 0;
    out.lobby = { ended: D.RealFlow.hostGone('The host ended the match.'), phase: D.G.phase, toast: (D.bench.filter((c) => c.name === 'toast').pop() || { args: [] }).args[0] };
    D.goHome();
    return out;
  });
  check('host gone in play: Flow ends the match here (Client.endLocal), lifts the pause and says why; the player is not thrown out', same(gone.play, { ended: true, phase: 'play', paused: false, bench: ['Client.endLocal', 'toast'], toast: 'Lost the connection to the host.' }), gone.play);
  check('host gone in the lobby: a leave with the reason, as before', same(gone.lobby, { ended: false, phase: 'home', toast: 'The host ended the match.' }), gone.lobby);
  await t.step('lobby-host');
  const ph1 = await t.ev(() => document.querySelector('#stage').dataset.phase);
  await t.step('play');
  check('the stage carries the phase', ph1 === 'lobby' && (await t.ev(() => document.querySelector('#stage').dataset.phase)) === 'play' && (await t.ev(() => window.__demo.RealFlow.endWait())) === 0);
  await t.done('flow');

  group = 'flow';
  const d = await open(browser, srv, { w: 1280, h: 720, touch: false });   // a laptop: no phone to carry around
  o = await run(d, 'host', {});
  check('on a laptop a hosted game opens on the range: respawn, 5 minutes', o.world === 'sim' && same(pick(o), { world: 'sim', lives: 0, mins: 5, mode: 'team' }), o);
  await d.done('flow (laptop)');
}

// The win or lose moment (SPEC 13.5, 13.6): the results open END_MOMENT s after the result arrived, never before,
// and not at all for a match that was left or started again.
async function momentSuite(browser, srv) {
  group = 'moment';
  const t = await open(browser, srv);
  const M = await t.ev(() => window.__demo.C.END_MOMENT);
  // start a match end and watch from outside when the results get into the page
  const end = (kind, o) => t.ev(({ kind, o }) => {
    const D = window.__demo;
    if (window.__ob) window.__ob.disconnect();
    D.goHome();
    window.__m = { t0: 0, open: 0 };
    window.__ob = new MutationObserver(() => { if (!window.__m.open && window.__m.t0 && document.querySelector('.sc-end')) window.__m.open = performance.now(); });
    window.__ob.observe(document.querySelector('#screens'), { childList: true, subtree: true });
    D.goEnd(kind, { ...o, moment: true });
    window.__m.t0 = performance.now();
  }, { kind, o: o || {} });
  const look = () => t.ev(() => { const D = window.__demo, st = document.querySelector('#stage'); return { phase: D.G.phase, results: document.querySelectorAll('.sc-end').length, screens: document.querySelectorAll('#screens .sc-screen').length, moment: st.dataset.moment || '', wait: D.RealFlow.endWait(), took: window.__m.open ? (window.__m.open - window.__m.t0) / 1000 : 0 }; });
  check('END_MOMENT is 1.6 seconds', M === 1.6, M);

  await end('one-win');
  let a = await look();
  check('when the match ends nothing of the results shows: the live view is clear for the moment', a.phase === 'end' && a.results === 0 && a.screens === 0 && a.moment === 'end' && a.wait > M - 0.3 && a.wait <= M, a);
  await t.ev(() => { const D = window.__demo; D.bus.emit('resize'); D.bus.emit('econ', { why: 'test', cash: D.G.profile.cash }); D.bus.emit('result', { result: D.G.result }); D.bus.emit('net', { status: 'open' }); D.bus.emit('lobby'); D.Screens.update(0.016, D.G.now); });
  await sleep(900);
  a = await look();
  check('nothing opens them early: a resize, a payment, a lobby message, another frame', a.results === 0 && a.screens === 0 && a.moment === 'end' && a.wait > 0, a);
  await t.until(() => !!document.querySelector('.sc-end'), null, 3000);
  await t.frames(2);
  a = await look();
  check('the results open ' + M + ' s after the result arrived', a.results === 1 && a.took >= M - 0.1 && a.took < M + 0.6 && (await t.text('#endTitle')) === 'Last one standing', a);
  check('...and the stage drops the mark', a.moment === '' && a.wait === 0 && a.phase === 'end', a);

  await end('one-win');
  await sleep(300);
  await t.ev(() => window.__demo.Flow.leave());
  a = await look();
  const home1 = await t.shown('#btnPractice');
  await sleep(M * 1000 + 500);
  a = await look();
  check('leaving during the wait goes home, and no results open later', home1 && a.phase === 'home' && a.results === 0 && a.took === 0 && a.moment === '' && (await t.shown('#btnPractice')), a);

  await end('one-win');
  await sleep(300);
  await t.ev(() => window.__demo.Flow.again());             // a rematch (solo: Play again; a guest: the host started one)
  await t.frames(2);
  const b = await look();
  await sleep(M * 1000 + 500);
  a = await look();
  check('a rematch during the wait is not covered by the results', b.phase === 'countdown' && b.moment === '' && b.wait === 0 && a.phase === 'countdown' && a.results === 0 && a.screens === 0 && a.took === 0, [b, a]);
  await t.ev(() => { const D = window.__demo; D.setPhase('play'); window.__m.t0 = performance.now(); D.G.endAt = D.G.now; D.setPhase('end'); });
  await t.until(() => window.__m.open > 0, null, 4000);
  a = await look();
  check('...and when that rematch ends, its results open after its own moment', a.results === 1 && a.took >= M - 0.1 && a.took < M + 0.6 && a.moment === '', a);

  await end('win', { role: 'host' });
  await sleep(300);
  await t.ev(() => { const D = window.__demo; D.relobby(); D.setPhase('lobby'); });   // the host goes back to the lobby
  await sleep(M * 1000 + 500);
  a = await look();
  check('back in the lobby during the wait: the lobby stays, no results over it', a.phase === 'lobby' && a.results === 0 && a.took === 0 && a.moment === '' && (await t.shown('#lobbyCode')), a);

  const toastAt = () => t.ev(() => { const r = document.querySelector('.sc-toasts').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width)]; });
  await t.step('play');
  await t.ev(() => window.__demo.Screens.toast('Mika left the match.'));
  await t.frames(3);
  const inPlay = await toastAt();
  await end('one-win');
  await t.ev(() => window.__demo.Screens.toast('Jonas left the match.'));
  await t.frames(3);
  const inMoment = await toastAt();
  await t.until(() => !!document.querySelector('.sc-end'), null, 3000);
  await t.frames(3);
  check('a message during the moment sits where it sat in the match, clear of the headline; on the results it moves above the bar', same(inPlay, inMoment) && !same(inMoment, await toastAt()), [inPlay, inMoment, await toastAt()]);
  await t.done('moment');

  group = 'moment';
  const u = await open(browser, srv);
  const end2 = (kind, o) => u.ev(({ kind, o }) => {
    const D = window.__demo;
    if (window.__ob) window.__ob.disconnect();
    D.goHome();
    window.__m = { t0: 0, open: 0 };
    window.__ob = new MutationObserver(() => { if (!window.__m.open && window.__m.t0 && document.querySelector('.sc-end')) window.__m.open = performance.now(); });
    window.__ob.observe(document.querySelector('#screens'), { childList: true, subtree: true });
    D.goEnd(kind, { ...o, moment: true });
    window.__m.t0 = performance.now();
  }, { kind, o: o || {} });
  const took = async (ms) => { await u.until(() => window.__m.open > 0, null, ms); return u.ev(() => (window.__m.open ? (window.__m.open - window.__m.t0) / 1000 : 0)); };
  await end2('lose', { role: 'guest', stamp: false });
  let s = await took(4000);
  check('a client that stamps no G.endAt: the wait runs from the phase change', s >= M - 0.1 && s < M + 0.6 && (await u.text('#endTitle')) === 'Defeat', s);
  await end2('win', { role: 'guest', ago: 1 });
  s = await took(3000);
  check('the wait is timed from G.endAt: a result that arrived a second ago opens after the rest of the moment', s > 0.4 && s < 1.2 && (await u.text('#endTitle')) === 'Victory' && (await u.count('#btnAgain')) === 0, s);
  await end2('horde', { role: 'host', ago: 30 });
  s = await took(4000);
  check('a stale G.endAt does not open the results at once', s >= M - 0.1 && s < M + 0.6 && (await u.text('#endTitle')) === 'Wave 7 reached', s);
  await u.step('end-win');
  check('a results page opened outside a match has no wait', (await u.count('.sc-end')) === 1 && (await u.ev(() => window.__demo.RealFlow.endWait())) === 0 && !(await u.ev(() => document.querySelector('#stage').dataset.moment)));
  await u.done('moment (timing)');
}

// The podium (SPEC 13.6): Free For All with two or more players.
async function podiumSuite(browser, srv) {
  const pod = (t) => t.ev(() => {
    const D = window.__demo, rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: r.height, w: r.width }; };
    const el = document.querySelector('#scPodium'), plate = document.querySelector('.sc-end-board'), body = document.querySelector('.sc-end-body'), foot = document.querySelector('.sc-lb-foot'), stage = document.querySelector('#stage').getBoundingClientRect();
    if (!el) return null;
    const blocks = [...el.querySelectorAll('.sc-pod')].map((b) => ({ place: b.dataset.place, name: b.querySelector('.sc-pod-who').textContent, gun: !!b.querySelector('.sc-pod-gun svg.sc-gun'), gunShown: b.querySelector('.sc-pod-gun') ? b.querySelector('.sc-pod-gun').getBoundingClientRect().width : 0, w: (b.querySelector('.sc-pod-w') || {}).textContent || '', k: b.querySelector('.sc-pod-k').firstChild.textContent, me: b.classList.contains('sc-me'), you: !!b.querySelector('.sc-pod-k em'), n: b.querySelector('.sc-pod-n').textContent, r: rect(b) }));
    const rows = [...document.querySelectorAll('.sc-board tbody tr')].map((tr) => ({ name: tr.querySelector('.sc-who b').textContent, shown: tr.getClientRects().length > 0, bottom: tr.getBoundingClientRect().bottom }));
    const board = D.G.result.board, pr = plate.getBoundingClientRect(), br = body.getBoundingClientRect();
    return { blocks, rows, swap: plate.classList.contains('sc-pod-swap'), want: board.slice(0, 3).map((b) => ({ name: b.name, w: (D.C.WEAPONS[b.w] || {}).name || '', k: b.k + (b.k === 1 ? ' tag' : ' tags') })),
      plate: { top: pr.top, bottom: pr.bottom, left: pr.left, right: pr.right }, room: { top: br.top, bottom: Math.min(br.bottom, foot.getBoundingClientRect().top), w: stage.width, h: stage.height }, thead: document.querySelector('.sc-board thead').getClientRects().length > 0 };
  });
  /** Everything of the podium and the board is on screen: inside the plate, the plate inside the room above the action bar. */
  const onScreen = (q) => q.plate.top >= q.room.top - 0.5 && q.plate.bottom <= q.room.bottom + 0.5 && q.plate.left >= -0.5 && q.plate.right <= q.room.w + 0.5
    && q.blocks.every((b) => b.r.top >= q.plate.top - 0.5 && b.r.bottom <= q.plate.bottom + 0.5 && b.r.left >= q.plate.left - 0.5 && b.r.right <= q.plate.right + 0.5 && b.r.w > 60)
    && q.rows.every((r) => !r.shown || r.bottom <= q.plate.bottom + 0.5);
  const shape = (q) => { const by = {}; q.blocks.forEach((b) => { by[b.place] = b; }); return by; };

  group = 'podium';
  const t = await open(browser, srv);
  await t.step('end-ffa');
  let q = await pod(t), by = shape(q);
  check('Free For All: a podium with places 1, 2, 3 from the board order', !!q && same(q.blocks.map((b) => b.place + ':' + b.n), ['1:1', '2:2', '3:3']) && same(q.blocks.map((b) => b.name), q.want.map((b) => b.name)) && same(q.want.map((b) => b.name), ['Viper', 'Nadia', 'Mako']), q && q.blocks.map((b) => b.name));
  check('each block has the name, the blaster as an icon and by name, and the tags', q.blocks.every((b, i) => b.gun && b.gunShown > 20 && b.w === q.want[i].w && b.w.length > 3 && b.k === q.want[i].k) && q.blocks[0].k === '17 tags', q.blocks.map((b) => [b.w, b.k, b.gunShown]));
  check('the winner is the tallest and stands in the middle', by[1].r.h > by[2].r.h + 6 && by[1].r.h > by[3].r.h + 6 && by[2].r.h >= by[3].r.h && by[2].r.x < by[1].r.x && by[1].r.x < by[3].r.x && Math.abs(by[1].r.bottom - by[2].r.bottom) < 1 && Math.abs(by[1].r.bottom - by[3].r.bottom) < 1, [by[1].r, by[2].r, by[3].r]);
  check('my block is marked', same(q.blocks.map((b) => b.me + ':' + b.you), ['false:false', 'true:true', 'false:false']));
  check('on a phone the podium stands above the whole board, all on screen', !q.swap && q.rows.length === 5 && q.rows.every((r) => r.shown) && onScreen(q) && q.thead, q);
  await t.ev(() => { const D = window.__demo; D.G.result.board[0].name = '<img src=x onerror="window.__inj=1"><b id="inj">x</b>'; D.G.result.board[0].w = '<svg onload="window.__inj=1">'; D.G.result.board[1].w = 'constructor'; D.reEnd(); });
  await t.frames();
  q = await pod(t);
  check('names go in as text, and a blaster the game does not know is left out', q.blocks[0].name.indexOf('<img') === 0 && (await t.count('#inj, #scPodium img')) === 0 && !(await t.ev(() => window.__inj)) && same(q.blocks.map((b) => b.gun), [false, false, true]) && q.blocks[1].w === '', q.blocks.map((b) => [b.name, b.gun, b.w]));
  await t.step('end-two');
  q = await pod(t); by = shape(q);
  check('two players: two blocks, the winner taller and second place on its left', q.blocks.length === 2 && same(q.blocks.map((b) => b.place), ['1', '2']) && by[1].r.h > by[2].r.h + 6 && by[2].r.x < by[1].r.x && Math.abs(by[1].r.x - (q.plate.left + q.plate.right) / 2) < 2 && onScreen(q), q.blocks);
  await t.step('end-one');
  q = await pod(t);
  check('a one-life round: the podium follows the board (still in first)', same(q.blocks.map((b) => b.name + ':' + b.k), ['Nadia:3 tags', 'Viper:2 tags', 'Mika:1 tag']) && q.blocks[0].me, q.blocks.map((b) => b.name + ':' + b.k));
  await t.step('end-draw');
  q = await pod(t);
  check('a draw keeps the podium, in board order', q.blocks.length === 3 && same(q.blocks.map((b) => b.name), q.want.map((b) => b.name)), q.blocks.map((b) => b.name));
  for (const step of ['end-win', 'end-lose', 'end-horde', 'end-alone', 'end-one-team', 'end-watch']) {
    await t.step(step);
    check(step + ': no podium (teams, Last Stand, or nobody to stand next to)', (await t.count('#scPodium, .sc-pod')) === 0 && (await t.count('.sc-board tbody tr:not(.sc-board-team)')) > 0);
  }
  await t.done('podium');

  for (const o of [{ w: 640, h: 360 }, { w: 640, h: 360, noFonts: true }, { w: 667, h: 375 }, { w: 844, h: 390, noFonts: true }, { w: 932, h: 430, noFonts: true }, { w: 390, h: 844 }, { w: 1280, h: 720, touch: false }]) {
    const label = o.w + 'x' + o.h + (o.noFonts ? ', no web fonts' : '');
    group = 'podium ' + label;
    const s = await open(browser, srv, o);
    for (const step of ['end-ffa', 'end-one', 'end-one-out', 'end-two', 'end-eight', 'end-old']) {
      await s.step(step);
      await s.frames(3);
      q = await pod(s); by = shape(q);
      const hidden = q.rows.filter((r) => !r.shown).map((r) => r.name), top = q.want.map((b) => b.name), small = o.h <= 400;
      check(`${step}: the podium is whole, the winner tallest and in the middle`, q.blocks.length === Math.min(3, q.rows.length) && by[1].r.h > by[2].r.h + 4 && by[2].r.x < by[1].r.x && (!by[3] || (by[1].r.x < by[3].r.x && by[1].r.h > by[3].r.h + 4)) && q.blocks.every((b) => b.r.h > 40), q.blocks.map((b) => b.r));
      check(`${step}: it either stands above the whole board or takes the place of its top rows`, q.swap ? same(hidden, top) : hidden.length === 0, { swap: q.swap, hidden });
      if (small && step !== 'end-eight') check(`${step}: nothing is pushed off screen`, onScreen(q) && (await s.ev(() => window.__audit())).length === 0, { plate: q.plate, room: q.room, swap: q.swap });
      else check(`${step}: nothing spills out of its box`, (await s.ev(() => window.__audit())).length === 0 && q.blocks.every((b) => b.r.left >= q.plate.left - 0.5 && b.r.right <= q.plate.right + 0.5), await s.ev(() => window.__audit()));
      if (step === 'end-eight' && small) check('eight players on a small phone: the podium and places 4 to 8 are all on screen', q.swap && onScreen(q) && q.rows.filter((r) => r.shown).length === 5, { swap: q.swap, plate: q.plate, room: q.room });
    }
    for (const step of ['end-win', 'end-one-team', 'end-horde']) {    // boards without a podium: the columns still fit their plate
      await s.step(step);
      await s.frames(3);
      check(`${step}: the board fits its plate`, (await s.ev(() => window.__audit())).length === 0 && (await s.ev(() => { const b = document.querySelector('.sc-board'), p = b.parentNode; return b.getBoundingClientRect().right <= p.getBoundingClientRect().right + 0.5; })), await s.ev(() => window.__audit()));
    }
    if (o.w === 640) {
      await s.step('end-ffa');
      await s.page.setViewportSize({ width: 932, height: 430 });
      await s.frames(6);
      const big = await pod(s);
      await s.page.setViewportSize({ width: 640, height: 360 });
      await s.frames(6);
      q = await pod(s);
      check('turning to a bigger screen brings the top rows back, and back again', !big.swap && big.rows.every((r) => r.shown) && onScreen(q) && (q.swap ? q.rows.filter((r) => !r.shown).length === 3 : true), { big: big.swap, small: q.swap });
    }
    await s.done('podium ' + label, { logsOk: !!o.noFonts });
  }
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
  check('horde headline is the wave reached', (await t.text('#endTitle')) === 'Wave 7 reached' && /74 bots tagged/.test(await t.text('.sc-end-why')));
  check('Last Stand adds the bosses brought down, and their XP', (await t.text('#endBosses')) === ' 1 boss brought down.' && (await t.shown('#endBosses')) && /1 boss \+150/.test(await t.text('.sc-xp-parts')) && (await t.text('.sc-xp-gain')) === '+4,715' && (await t.ev(() => [...document.querySelectorAll('.sc-xp:not(.sc-cash) .sc-xp-parts b')].reduce((n, b) => n + Number(b.textContent.replace(/[^0-9]/g, '')), 0))) === 4715, [await t.text('.sc-end-why'), await t.text('.sc-xp-parts')]);
  await t.ev(() => { const D = window.__demo; const r = D.G.result; D.G.result = { ...r, bosses: 3, xp: { ...r.xp, gained: r.xp.gained + 300, after: r.xp.after + 300 } }; D.reEnd(); });
  await t.frames();
  check('several bosses in the plural', (await t.text('#endBosses')) === ' 3 bosses brought down.' && /3 bosses \+450/.test(await t.text('.sc-xp-parts')), await t.text('.sc-end-why'));
  await t.ev(() => window.__demo.goEnd('horde', { old: true }));
  await t.frames();
  check('no boss line when none fell (or the host sent none)', (await t.text('#endTitle')) === 'Wave 7 reached' && (await t.count('#endBosses')) === 0 && !/boss/i.test(await t.text('.sc-end-sum')), await t.text('.sc-end-why'));
  const endBest = async (best) => { await t.ev((b) => { const D = window.__demo; D.G.result = { ...D.G.result, best: b }; D.reEnd(); }, best); await t.frames(); return (await t.count('#endBest')) ? t.text('#endBest') : null; };
  const bests = [await endBest(undefined), await endBest({ waves: 7, before: 0, fresh: false }), await endBest({ waves: 7, before: 4, fresh: true }), await endBest({ waves: 9, before: 9, fresh: false }), await endBest({ waves: 7, before: 7, fresh: false }), await endBest({ waves: 0, before: 0, fresh: false })];
  check('Last Stand says how the run stands against your best', same(bests, [null, ' That is the mark to beat.', ' New personal best, up from wave 4.', ' Your best is wave 9.', ' Level with your best.', null]), bests);
  await t.step('end-horde');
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
  await t.ev(() => { const D = window.__demo; D.G.result = { ...D.G.result, pay: { xp: null } }; D.reEnd(); });
  await t.frames();
  check('a pay object without cash is ignored too', (await t.text('#endTitle')) === 'Victory' && (await t.count('.sc-cash')) === 0);
  await t.step('end-watch');
  check('someone who was not on the board gets no XP or cash block', (await t.count('.sc-xp')) === 0 && (await t.count('.sc-board tbody tr:not(.sc-board-team)')) === 8);

  // one-life rounds (SPEC 13.2, 13.6): the headline says how the round went for me
  const head = async () => [await t.text('#endTitle'), await t.text('.sc-end-why')];
  const outs = () => t.ev(() => [...document.querySelectorAll('.sc-board tbody tr:not(.sc-board-team)')].map((tr) => tr.querySelector('.sc-who b').textContent + (tr.classList.contains('sc-out') ? ':out' : '') + (tr.querySelector('.sc-out-m') ? ':' + tr.querySelector('.sc-out-m').textContent : '')));
  await t.step('end-one');
  check('one life, the winner: LAST ONE STANDING', same(await head(), ['Last one standing', 'Everyone else is out.']) && (await t.ev(() => window.getComputedStyle(document.querySelector('#endTitle')).textTransform)) === 'none' && (await t.count('.sc-end-head.sc-win')) === 1, await head());
  check('the board marks who was out, in the order the host sent', same(await outs(), ['Nadia', 'Viper:out:Out', 'Mika:out:Out', 'Mako:out:Out', 'Onyx:out:Out']), await outs());
  check('a short round pays part of "played" and "win" (84 of 90 seconds), and the breakdown adds up', /Match played \+93/.test(await t.text('.sc-xp-parts')) && /Win \+280/.test(await t.text('.sc-xp-parts')) && (await t.text('.sc-xp-gain')) === '+723' && (await t.ev(() => [...document.querySelectorAll('.sc-xp:not(.sc-cash) .sc-xp-parts b')].reduce((n, b) => n + Number(b.textContent.replace(/[^0-9]/g, '')), 0))) === 723, await t.text('.sc-xp-parts'));
  for (const secs of [50, 1, 0, 89]) {                     // Client rounds "played" and "win" together: the lines must still add up
    const want = await t.ev((n) => { const D = window.__demo, r = D.G.result, X = D.C.XP, gained = Math.round((X.played + X.win) * n / 90 + X.tag * 3 + X.head * 2); r.secs = n; r.xp = { gained, before: 2000, after: 2000 + gained }; D.reEnd(); return gained; }, secs);
    const got = await t.ev(() => ({ gain: Number(document.querySelector('.sc-xp-gain').textContent.replace(/[^0-9]/g, '')), parts: [...document.querySelectorAll('.sc-xp:not(.sc-cash) .sc-xp-parts span')].map((x) => x.textContent), sum: [...document.querySelectorAll('.sc-xp:not(.sc-cash) .sc-xp-parts b')].reduce((n, b) => n + Number(b.textContent.replace(/[^0-9]/g, '')), 0) }));
    check(`a round of ${secs} s: the XP lines add up to what Client paid, with no "Bonus" line`, got.gain === want && got.sum === want && got.parts.length >= 2 && !got.parts.some((x) => /Bonus|Match \+/.test(x)), { want, got });
  }
  await t.step('end-one-out');
  check('one life, tagged out: TAGGED OUT, and why the round is over', same(await head(), ['Tagged out', 'Every player is out. Viper wins with 2 tags.']) && (await t.count('.sc-end-head.sc-lose')) === 1 && (await t.count('.sc-board tr.sc-me.sc-out')) === 1, await head());
  await t.ev(() => { const D = window.__demo, r = D.G.result; r.board.forEach((b) => { b.out = b.id !== 'b1'; }); D.reEnd(); });
  await t.frames();
  check('...and the winner named when one is left', same(await head(), ['Tagged out', 'Viper is the last one standing.']), await head());
  await t.step('end-one-time');
  check('a one-life round that ran out of time says so and does not claim a last one standing', same(await head(), ['Victory', 'Time is up. You led the 3 still in with 3 tags.']) && same(await outs(), ['Nadia', 'Viper', 'Mika', 'Mako:out:Out', 'Onyx:out:Out']), await head());
  await t.ev(() => { const D = window.__demo; D.G.result = { ...D.G.result, winner: { id: 'b1' } }; D.reEnd(); });
  await t.frames();
  check('...and nobody who is still in reads TAGGED OUT', same(await head(), ['Defeat', 'Time is up. Viper led the 3 still in with 2 tags.']), await head());
  await t.step('end-one-draw');
  check('one life, nobody left: DRAW', same(await head(), ['Draw', 'Nobody is left standing.']) && (await t.count('.sc-board tr.sc-out')) === 5, await head());
  await t.step('end-one-team');
  check('one life, teams: LAST TEAM STANDING', same(await head(), ['Last team standing', 'Ember tagged out all of Frost.']) && same(await outs(), ['Nadia', 'Mika:out:Out', 'Jonas:out:Out', 'Priya:out:Out']) && (await t.count('#scPodium')) === 0, await head());
  await t.step('end-one-team-lose');
  check('...and TAGGED OUT for the team that is out', same(await head(), ['Tagged out', 'Frost tagged out all of Ember.']) && (await t.text('.sc-board-team b')) === 'Ember', await head());
  // review round: what the headline and the line under it say in the cases the host or the client now tell apart
  const reEnd = async (fn, arg) => { await t.ev(fn, arg); await t.ev(() => window.__demo.reEnd()); await t.frames(); return head(); };
  await t.step('end-one-team');
  let hd = await reEnd(() => { const r = window.__demo.G.result; r.board.forEach((b) => { if (b.team === 2) b.d = 0; }); });
  check('one life, teams: a team that left without being tagged is not called "tagged out"', same(hd, ['Last team standing', 'Frost left the round, so Ember is the last team in.']), hd);
  await t.step('end-ffa');
  const ids = await t.ev(() => window.__demo.G.result.board.map((b) => [b.id, b.name, b.id === window.__demo.G.meId]));
  const others = ids.filter((x) => !x[2]), me = ids.find((x) => x[2]);
  hd = await reEnd((w) => { window.__demo.G.result.winner = { team: 0, id: null, draw: true, ids: w }; }, [others[0][0], others[1][0]]);
  check('free for all, a tie at the top I am not part of: Defeat, and the tied players by name', same(hd, ['Defeat', 'Time is up. ' + others[0][1] + ' and ' + others[1][1] + ' tied at the top with 17 tags.']) && (await t.count('.sc-end-head.sc-lose')) === 1, hd);
  hd = await reEnd((w) => { window.__demo.G.result.winner = { team: 0, id: null, draw: true, ids: w }; }, [others[0][0], me[0]]);
  check('...and a Draw for the players who share it', hd[0] === 'Draw' && hd[1] === 'Time is up. You and ' + others[0][1] + ' tied at the top with 17 tags.', hd);
  hd = await reEnd(() => { window.__demo.G.result.winner = { team: 0, id: null, draw: true }; });
  check('...a host that names nobody: the old line', same(hd, ['Draw', 'Time is up, and the top score is tied.']), hd);
  await t.step('end-guest');
  hd = await reEnd(() => { const r = window.__demo.G.result; r.reason = 'lost'; r.winner = { team: 0, id: null, draw: true }; });
  check('the host was lost in the middle of the match: "Match ended", what happened, and that the earnings are kept', same(hd, ['Match ended', 'The host is gone, so the match ended here. You keep what you earned; nobody gets the win bonus.']), hd);
  check('...and the guest is told to leave, not to wait for a host who is gone', (await t.text('.sc-lb-foot .sc-why')) === 'The host is gone. Leave to start or join another match.' && (await t.shown('#btnLeave')) && (await t.count('#btnAgain')) === 0, await t.text('.sc-lb-foot .sc-why'));
  await t.step('end-win');
  hd = await reEnd(() => { const r = window.__demo.G.result; r.reason = 'left'; r.winner = { team: 0, id: null, draw: true }; });
  check('a host whose phone slept until the others were gone is not shown a win', same(hd, ['Match ended', 'This phone was away for a while and the other players lost the connection. Nobody wins this one.']), hd);
  await t.step('end-horde');
  hd = await reEnd(() => { const D = window.__demo, r = D.G.result; r.reason = 'time'; r.waves = 0; r.bosses = 0; r.xp = 100; r.board.forEach((b) => { b.k = 0; b.a = 0; b.heads = 0; }); });
  check('Last Stand, the clock ran out with no wave cleared: no "held out", and no win line in the XP', same(hd, ['Run over', 'Time is up, and no wave was cleared. 0 bots tagged.']) && same(await t.ev(() => [...document.querySelectorAll('.sc-xp:not(.sc-cash) .sc-xp-parts span')].map((x) => x.textContent)), ['Match played +100']), [hd, await t.text('.sc-xp-parts')]);
  hd = await reEnd(() => { const D = window.__demo, r = D.G.result, X = D.C.XP; r.reason = 'time'; r.waves = 7; r.bosses = 1; const mine = r.board.find((b) => b.id === D.G.meId); mine.waves = 2; mine.bosses = 0; mine.secs = 45; r.secs = 600; r.xp = Math.round((X.played + X.win) * 0.5) + 2 * X.wave; });
  check('Last Stand, joined late: the XP lines count my own waves and my own time, and add up', /^You held out/.test(hd[1]) && same(await t.ev(() => [...document.querySelectorAll('.sc-xp:not(.sc-cash) .sc-xp-parts span')].map((x) => x.textContent.replace(/\s+/g, ' '))), ['Match played +50', 'Held to the end +150', '2 waves +' + (await t.ev(() => 2 * window.__demo.C.XP.wave))]), [hd, await t.text('.sc-xp-parts')]);
  await t.step('end-ffa');
  check('a respawn round keeps Victory / Defeat and marks nobody', (await t.text('#endTitle')) === 'Defeat' && (await t.count('.sc-out, .sc-out-m')) === 0);
  await t.step('end-old');
  check('a result from an older host (no blaster, no out, no seconds) still shows in full', (await t.text('#endTitle')) === 'Defeat' && (await t.text('.sc-xp-gain')) === '+1,500' && /Match played \+100/.test(await t.text('.sc-xp-parts')) && (await t.count('.sc-pod')) === 3 && (await t.count('.sc-pod-gun, .sc-pod-w')) === 0, await t.text('.sc-xp-parts'));

  // the numbers: at once in test mode (the count-up itself is checked in the live suite)
  await t.ev(() => { window.__first = null; new MutationObserver(() => { const g = document.querySelector('.sc-xp-gain:not(.sc-cash-gain)'), c = document.querySelector('.sc-cash-gain'); if (g && c && !window.__first) window.__first = [g.textContent, c.textContent]; }).observe(document.querySelector('#screens'), { subtree: true, childList: true }); });
  await t.step('end-win');
  check('with ?test=1 the XP and the cash stand at their final numbers from the first frame', same(await t.ev(() => window.__first), ['+2,150', '+' + (await t.ev(() => window.__demo.G.result.pay.cash.gained)).toLocaleString('en-US')]), await t.ev(() => window.__first));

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
  check('the stage behind the home screen shows the blaster in slot 1, its name and its quality step, and nothing is drawn in 3D behind it', await t.ev(() => { const G = window.__demo.G, n = document.querySelector('.st-plate b'); return !!n && n.textContent.length > 2 && /\bq-[1-5]\b/.test(n.parentElement.className) && document.querySelector('.st-stage').getAttribute('aria-hidden') === 'true' && G.still === true; }));
  await sleep(2300);
  check('the entrance ends and leaves everything visible', (await t.count('.sc-home.sc-intro')) === 0 && (await t.ev(() => ['.sc-title-t', '#btnPractice', '#btnHost', '.sc-join', '.sc-home-side', '.sc-home-nav'].map((s) => window.getComputedStyle(document.querySelector(s)).opacity))).every((o) => o === '1'));
  await t.ev(() => window.__demo.Flow.leave());
  await t.step('home');
  check('the entrance plays once per visit', (await t.count('.sc-home.sc-intro')) === 0);
  await t.ev(() => {                                       // watch the count-up from outside
    window.__seen = { gains: [], at: [], cash: [], wallet: [], full: false, stampWhileFull: false };
    window.__demo.demo.sounds.length = 0;
    new MutationObserver(() => {
      const g = document.querySelector('.sc-xp-gain'), bar = document.querySelector('.sc-xp-bar');
      if (!g || !bar) return;
      const v = Number(g.textContent.replace(/[^0-9]/g, '')), list = window.__seen.gains, c = document.querySelector('.sc-cash-gain');
      if (list[list.length - 1] !== v) { list.push(v); window.__seen.at.push(performance.now()); }
      if (c) { const n = Number(c.textContent.replace(/[^0-9]/g, '')), cl = window.__seen.cash; if (cl[cl.length - 1] !== n) cl.push(n); }
      const w = document.querySelector('#endCash');
      if (w) { const n = Number(w.textContent.replace(/[^0-9]/g, '')), wl = window.__seen.wallet; if (wl[wl.length - 1] !== n) wl.push(n); }
      if (bar.classList.contains('sc-full')) { window.__seen.full = true; if (!document.querySelector('.sc-levelup').hidden && document.querySelector('.sc-xpbar i').style.width === '100%') window.__seen.stampWhileFull = true; }
    }).observe(document.querySelector('#screens'), { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await t.step('end-win');
  await t.until(() => { const u = document.querySelector('.sc-levelup'), g = document.querySelector('.sc-xp-gain'), b = document.querySelector('.sc-xp-bar'); return !!u && !u.hidden && g.textContent === '+2,150' && !b.classList.contains('sc-full'); }, null, 7000);
  await sleep(700);
  await t.frames();
  const seen = await t.ev(() => window.__seen);
  check('the XP count-up starts from zero and climbs in many steps', seen.gains[0] === 0 && seen.gains.length > 10 && seen.gains.every((v, i) => i === 0 || v > seen.gains[i - 1]) && seen.gains[seen.gains.length - 1] === 2150, { n: seen.gains.length, head: seen.gains.slice(0, 4) });
  const took = (seen.at[seen.at.length - 1] - seen.at[1]) / 1000, gained = await t.ev(() => window.__demo.G.result.pay.cash.gained);
  check('...in about 0.8 seconds', took > 0.5 && took < 1.5, took);
  check('the cash earned counts up from zero with it', seen.cash[0] === 0 && seen.cash.length > 10 && seen.cash.every((v, i) => i === 0 || v > seen.cash[i - 1]) && seen.cash[seen.cash.length - 1] === gained, { n: seen.cash.length, head: seen.cash.slice(0, 4), gained });
  check('crossing a level brims the bar and stamps the level', seen.full && seen.stampWhileFull && (await t.shown('.sc-levelup')) && (await t.count('.sc-xp-bar.sc-full')) === 0, { full: seen.full, stamp: seen.stampWhileFull });
  check('the count-up lands on the final numbers', (await t.text('.sc-xp-gain')) === '+2,150' && /871 \/ 1,529 XP/.test(await t.text('.sc-xp-line')));
  await t.until(() => document.querySelector('.sc-cash-gain').textContent === '+' + window.__demo.G.result.pay.cash.gained.toLocaleString('en-US'), null, 5000);
  check('the cash counts up to its final number too', (await t.text('.sc-cash-gain')) === '+' + (await t.ev(() => window.__demo.G.result.pay.cash.gained)).toLocaleString('en-US') && (await t.text('#endCash')) === (await t.ev(() => window.__demo.G.profile.cash)).toLocaleString('en-US'), await t.text('.sc-cash-gain'));
  check('level-up plays its sound once', (await t.ev(() => window.__demo.demo.sounds.filter((s) => s === 'level_up').length)) === 1);
  check('level-up is called by the announcer once', (await t.ev(() => (window.__demo.demo.said || []).filter((s) => s === 'level_up').length)) === 1, await t.ev(() => window.__demo.demo.said));
  // 13.15: the count ticks, its lines arrive one by one, the wallet climbs, a tap lands it
  const ticks = await t.ev(() => window.__demo.demo.sounds.filter((s) => s === 'ui_cash').length);
  check('the count ticks softly while it runs, and stops with it', ticks >= 4 && ticks <= 14, ticks);
  const wal = await t.ev(() => window.__seen.wallet), cashNow = await t.ev(() => window.__demo.G.profile.cash);
  check('the wallet climbs from the balance before the match to the new one', wal.length > 5 && wal[0] === cashNow - gained && wal[wal.length - 1] === cashNow && wal.every((v, i) => i === 0 || v > wal[i - 1]), { n: wal.length, head: wal.slice(0, 3), last: wal[wal.length - 1], cashNow, gained });
  check('the lines of the totals arrive one after another', await t.ev(() => {
    const sp = [...document.querySelectorAll('.sc-end.sc-count .sc-cash .sc-xp-parts > span')], d = (n) => parseFloat(getComputedStyle(n).animationDelay);
    return sp.length > 1 && sp.every((n) => getComputedStyle(n).animationName === 'sc-rise' && getComputedStyle(n).opacity === '1') && d(sp[1]) > d(sp[0]);
  }));
  await t.ev(() => window.__demo.Flow.leave());
  await t.step('home');
  await t.ev(() => { window.__demo.demo.sounds.length = 0; });
  await t.step('end-win');
  await t.until(() => { const g = document.querySelector('.sc-end .sc-xp-gain'); return !!g && g.textContent !== '+0'; }, null, 5000);
  const readEnd = () => t.ev(() => ({ xp: document.querySelector('.sc-xp-gain:not(.sc-cash-gain)').textContent, cash: document.querySelector('.sc-cash-gain').textContent, have: document.querySelector('#endCash').textContent,
    line: document.querySelector('.sc-xp-line').textContent, full: document.querySelector('.sc-xp-bar').classList.contains('sc-full'), ticks: window.__demo.demo.sounds.filter((x) => x === 'ui_cash').length, ups: window.__demo.demo.sounds.filter((x) => x === 'level_up').length }));
  await t.ev(() => document.querySelector('.sc-end-sum').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  const tapped = await readEnd();
  await sleep(1300);
  await t.frames();
  const later = await readEnd(), want = await t.ev(() => ({ cash: '+' + window.__demo.G.result.pay.cash.gained.toLocaleString('en-US'), have: window.__demo.G.profile.cash.toLocaleString('en-US') }));
  check('a tap on the results lands every number at once, quietly', same(tapped, later) && tapped.cash === want.cash && tapped.have === want.have && tapped.xp !== '+0' && !tapped.full && tapped.ups === 0, { tapped, later, want });
  await t.done('live');

  group = 'live';
  const q = await open(browser, srv, { query: 'live=1' });   // someone who asked their phone for less motion
  await q.page.emulateMedia({ reducedMotion: 'reduce' });
  await q.ev(() => { window.__first = null; new MutationObserver(() => { const g = document.querySelector('.sc-xp-gain:not(.sc-cash-gain)'), c = document.querySelector('.sc-cash-gain'); if (g && c && !window.__first) window.__first = [g.textContent, c.textContent]; }).observe(document.querySelector('#screens'), { subtree: true, childList: true }); });
  await q.step('end-win');
  const cash = '+' + (await q.ev(() => window.__demo.G.result.pay.cash.gained)).toLocaleString('en-US');
  check('with prefers-reduced-motion nothing ticks, nothing slides and the wallet stands at its balance', await q.ev(() => !document.querySelector('.sc-end').classList.contains('sc-count') && window.__demo.demo.sounds.filter((x) => x === 'ui_cash').length === 0
    && document.querySelector('#endCash').textContent === window.__demo.G.profile.cash.toLocaleString('en-US')));
  check('with prefers-reduced-motion the numbers stand at once, the level with them', same(await q.ev(() => window.__first), ['+2,150', cash]) && (await q.shown('.sc-levelup')) && /871 \/ 1,529 XP/.test(await q.text('.sc-xp-line')) && (await q.count('.sc-xp-bar.sc-full')) === 0, await q.ev(() => window.__first));
  await q.done('live (reduced motion)');
}

// The second-chance card (SPEC 13.16) on the bench: the offer is set the way Client sets it (G.chance, the bus) and
// Client.secondChance is a recorder. The card together with the real HUD and a real host: peek/chance-check.cjs.
async function chanceSuite(browser, srv) {
  group = 'chance';
  const offer = (t, o = {}) => t.ev((opt) => {
    const d = window.__demo, G = d.G;
    G.profile.cash = opt.cash == null ? 400 : opt.cash; d.Ads.on = !!opt.ads;
    window.__chance = []; d.ctx.mods.Client = { secondChance(how) { window.__chance.push(how); return how !== 'cash' || G.profile.cash >= 150; } };
    G.set = { ...G.set, mode: 'horde' }; G.ents.wave = { n: 2, left: 3, chance: 8 }; G.self = Object.assign(G.self || {}, { alive: false });
    G.chance = { secs: 8, cost: 150, how: null, adUsed: false }; d.bus.emit('chance', { op: 'offer', secs: 8, cost: 150 });
  }, o);
  const answered = (t) => t.ev(() => window.__chance.slice());
  const t = await open(browser, srv);
  const p = t.page;
  await t.step('play');
  const plate = () => t.ev(() => { const a = document.querySelector('.sc-aimask'); return !!a && !a.hidden; });
  await t.ev(() => { window.__demo.G.pose.ok = false; });
  check('training range on a phone, motion aim not on yet: the play screen offers the tap for it', await t.until(() => { const a = document.querySelector('.sc-aimask'); return !!a && !a.hidden; }, null, 5000));
  await offer(t);
  await t.frames();
  check('...not while I am down and the card stands', !(await plate()) && (await t.shown('.sc-chance')));
  await t.ev(() => document.getElementById('btnChanceNo').click());
  check('a press on End run as the card appears does nothing (the first 0.6 s)', (await t.text('#btnChanceNo')) === 'End run' && (await answered(t)).length === 0, [await t.text('#btnChanceNo'), await answered(t)]);
  await sleep(750);
  await p.tap('#btnChanceNo');
  await t.frames();
  check('End run takes two taps, like the same button on the pause sheet: the first one only asks', (await answered(t)).length === 0 && (await t.text('#btnChanceNo')) === 'Tap again to end the run' && (await t.count('#btnChanceNo.sc-armed')) === 1 && (await t.shown('.sc-chance')), [await answered(t), await t.text('#btnChanceNo')]);
  await p.tap('#btnChanceNo');
  check('...the second tap ends the run', same(await answered(t), ['no']), await answered(t));
  check('...and after it no button takes another press', same(await t.ev(() => ['btnChanceCash', 'btnChanceNo'].map((id) => document.getElementById(id).disabled)), [true, true]));
  // what assistive technology is told: what the card is, and that it is timed (the seconds bar itself is hidden from it)
  const said = await t.ev(() => { const c = document.querySelector('.sc-chance'), ids = (c.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean); return { role: c.getAttribute('role'), name: (document.getElementById(c.getAttribute('aria-labelledby')) || {}).textContent, ids, text: ids.map((id) => (document.getElementById(id) || {}).textContent || '').join(' ').replace(/\s+/g, ' ').trim() }; });
  check('the dialog is described by its hint, and the hint says how long there is to decide', said.role === 'dialog' && said.name === 'Second chance' && said.ids.includes('scChanceHint') && /full health and one life\. Once a run\. 8 seconds to decide\./.test(said.text), said);
  const tree = await p.locator('.sc-chance').ariaSnapshot();
  check('the accessibility tree of the card carries the time limit', /8 seconds to decide/.test(tree), tree);
  check('the limit in words does not change what is seen: the hint still shows its one sentence pair', (await t.ev(() => { const s = document.querySelector('#scChanceHint .sc-sr'); return s ? s.getBoundingClientRect().width : -1; })) <= 1.5 && /^Back in with full health and one life\. Once a run\.$/.test(await t.ev(() => { const n = document.getElementById('scChanceHint'); return n ? n.firstChild.textContent : ''; })), await t.text('#scChanceHint'));
  // carried on: the banner "Second chance" has the top of the screen for its two seconds, then the motion-aim offer returns
  await t.ev(() => { const d = window.__demo; d.G.chance = null; d.G.self.alive = true; d.bus.emit('chance', { op: 'take', how: 'cash', paid: 150 }); });
  await t.frames(3);
  const early = [];
  for (let i = 0; i < 6; i++) { early.push(await plate()); await sleep(250); }
  check('after Carry on the "Switch on motion aim" plate waits for the banner to go (about 2 s)', early.every((on) => !on) && (await t.count('.sc-chance')) === 0, early);
  check('...and then it is offered again', await t.until(() => { const a = document.querySelector('.sc-aimask'); return !!a && !a.hidden; }, null, 2500));
  // too little cash: the button is off, its label can still be read, and it does not look like the live one
  await t.step('play');
  await offer(t, { cash: 100 });
  await sleep(750); await t.frames();
  const look = () => t.ev(() => {
    const rgb = (v) => { const m = v.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
    const over = (top, under, a) => ({ r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a) });
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const b = document.getElementById('btnChanceCash'), cb = getComputedStyle(b), panel = rgb(getComputedStyle(document.querySelector('.sc-chance-box')).backgroundColor);
    const op = +cb.opacity, bg = rgb(cb.backgroundColor), ink = rgb(getComputedStyle(b.querySelector('.sc-btn-l')).color);
    const back = over(over(bg, panel, bg.a), panel, op), text = over(over(ink, bg, ink.a), panel, op), l1 = lum(text), l2 = lum(back);   // as painted: the button's own opacity lets the plate through
    return { off: b.disabled, ratio: +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2), bg: cb.backgroundColor, note: document.querySelector('.sc-chance-note').textContent, price: b.textContent.replace(/\s+/g, ' ').trim() };
  });
  const short = await look();
  check('with too little cash "Carry on" is off, keeps its price, and its label can be read (3:1 or better against its button)', short.off && /Carry on.*150/.test(short.price) && short.ratio >= 3 && /You need 50 more cash\./.test(short.note), short);
  await p.tap('#btnChanceCash', { force: true });
  check('...a tap on it buys nothing', (await answered(t)).length === 0 && (await t.shown('.sc-chance')));
  await t.step('play');
  await offer(t, { cash: 400 });
  await sleep(750); await t.frames();
  const live = await look();
  check('...and it still looks unavailable: not the orange of the live button, and quieter than it', !live.off && short.bg !== live.bg && short.ratio < live.ratio - 1, { short, live });
  await p.tap('#btnChanceCash');
  check('Carry on is one tap on the priced button', same(await answered(t), ['cash']), await answered(t));
  await t.done('chance');

  // a keyboard: End run needs two presses there as well, and a key held down is one press
  group = 'chance';
  const k = await open(browser, srv, { w: 1280, h: 720, touch: false });
  await k.step('play');
  await offer(k);
  await sleep(750); await k.frames();
  await k.page.keyboard.press('Tab'); await k.page.keyboard.press('Tab');
  check('keyboard: Tab reaches End run', (await k.ev(() => document.activeElement.id)) === 'btnChanceNo');
  await k.page.keyboard.down('Enter');
  for (let i = 0; i < 6; i++) await k.page.keyboard.down('Enter');     // the key repeats while it is held
  await k.page.keyboard.up('Enter');
  await k.frames();
  check('keyboard: Enter held down on End run is one press: it asks, it does not end the run', (await answered(k)).length === 0 && (await k.text('#btnChanceNo')) === 'Tap again to end the run', [await answered(k), await k.text('#btnChanceNo')]);
  await k.page.keyboard.press('Space');
  check('keyboard: the second press ends the run', same(await answered(k), ['no']), await answered(k));
  await k.done('chance (keyboard)');

  // the smallest phones, the tallest card (three buttons and what is missing), also behind a notch and a home bar
  for (const size of [{ w: 667, h: 375 }, { w: 640, h: 360 }]) {
    group = 'chance';
    const n = await open(browser, srv, size);
    await n.step('play');
    await offer(n, { cash: 40, ads: true });
    await sleep(750); await n.frames();
    const fit = () => n.ev(() => {
      const box = document.querySelector('.sc-chance-box'), r = box.getBoundingClientRect(), cs = getComputedStyle(document.getElementById('stage')), px = (k) => parseFloat(cs.getPropertyValue(k)) || 0;
      const btns = [...box.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.getBoundingClientRect());
      return { box: [r.left, r.top, r.right, r.bottom].map(Math.round), safe: [px('--sa-l'), px('--sa-t'), window.innerWidth - px('--sa-r'), window.innerHeight - px('--sa-b')], scroll: box.scrollHeight - box.clientHeight, n: btns.length, low: Math.min(...btns.map((b) => b.height)),
        wide: btns.every((b) => b.left >= r.left && b.right <= r.right), note: document.querySelector('.sc-chance-note').textContent, mid: Math.round((r.left + r.right) / 2 - (px('--sa-l') + window.innerWidth - px('--sa-r')) / 2), issues: window.__audit() };
    });
    const ok = (f) => f.n === 3 && /You need 110 more cash\./.test(f.note) && f.scroll <= 0 && f.low >= 44 && f.wide && f.box[0] >= f.safe[0] && f.box[1] >= f.safe[1] && f.box[2] <= f.safe[2] && f.box[3] <= f.safe[3] && Math.abs(f.mid) <= 1 && f.issues.length === 0;
    let f = await fit();
    check(`${size.w}x${size.h}: the tallest card is one column in the middle, all of it on the screen, buttons 44 px or more, nothing to scroll`, ok(f) && f.box[2] - f.box[0] <= 320, f);
    await n.ev(() => { const st = document.getElementById('stage').style; st.setProperty('--sa-l', '47px'); st.setProperty('--sa-r', '47px'); st.setProperty('--sa-b', '21px'); });
    await n.frames(3);
    f = await fit();
    check(`${size.w}x${size.h}: ...and inside the safe area of a phone with a notch and a home bar`, ok(f) && f.safe[0] === 47 && f.safe[3] === size.h - 21, f);
    await n.done('chance ' + size.w + 'x' + size.h);
  }

  // the results on the smallest phone, counting (live=1), with a reward of several lines and a level-up: the wallet
  // that climbs must be seen above the bottom bar while it climbs
  group = 'chance';
  const e = await open(browser, srv, { w: 667, h: 375, query: 'live=1' });
  await e.ev(() => {
    window.__wallet = [];
    const tick = () => {
      window.requestAnimationFrame(tick);
      const have = document.querySelector('.sc-cash-have'), foot = document.querySelector('.sc-end .sc-lb-foot'), n = document.getElementById('endCash'); if (!have || !foot || !n) return;
      const r = have.getBoundingClientRect(), f = foot.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), v = n.textContent, list = window.__wallet;
      if (!list.length || list[list.length - 1].v !== v) list.push({ v, bottom: Math.round(r.bottom), foot: Math.round(f.top), seen: !!top && have.contains(top) });
    };
    window.requestAnimationFrame(tick);
  });
  await e.step('end-levels');
  await e.until(() => { const u = document.querySelector('.sc-levelup'), n = document.getElementById('endCash'); return !!u && !u.hidden && !!n && n.textContent === window.__demo.G.profile.cash.toLocaleString('en-US') && window.__wallet.length > 3; }, null, 8000);
  await sleep(300);
  const w = await e.ev(() => ({ list: window.__wallet, lines: document.querySelectorAll('.sc-cash .sc-xp-parts > span').length, up: !document.querySelector('.sc-levelup').hidden, extra: !document.querySelector('.sc-cash-extra').hidden }));
  check('667x375 results: this is a reward of several lines with a level-up, and the wallet climbs', w.lines >= 3 && w.up && w.extra && w.list.length > 5, { lines: w.lines, up: w.up, extra: w.extra, n: w.list.length });
  const hid = w.list.filter((x) => !x.seen || x.bottom > x.foot);
  check('667x375 results: the "You have" row is above the bottom bar in every frame of the count', w.list.length > 5 && hid.length === 0, { n: w.list.length, hidden: hid.length, first: w.list[0], last: w.list[w.list.length - 1] });
  await e.done('chance (results)', { logsOk: true });

  // ...and on the results with the longest reasons (the host is gone; this phone slept and the others lost it): three
  // lines under the headline push the cash plate down, and the wallet still has to be seen while it climbs
  for (const size of [{ w: 667, h: 375 }, { w: 640, h: 360 }]) {
    for (const reason of ['lost', 'left']) {
      const g = await open(browser, srv, { ...size, query: 'live=1' });
      group = 'chance (results, ' + reason + ' ' + size.w + 'x' + size.h + ')';
      await g.step(reason === 'lost' ? 'end-guest' : 'end-win');
      await g.ev((why) => {
        const D = window.__demo; D.G.result.reason = why; D.G.result.winner = { team: 0, id: null, draw: true };
        window.__wallet = [];
        const tick = () => {
          window.requestAnimationFrame(tick);
          const have = document.querySelector('.sc-cash-have'), foot = document.querySelector('.sc-end .sc-lb-foot'), n = document.getElementById('endCash'); if (!have || !foot || !n) return;
          const r = have.getBoundingClientRect(), f = foot.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), v = n.textContent, list = window.__wallet;
          if (!list.length || list[list.length - 1].v !== v) list.push({ v, bottom: Math.round(r.bottom), foot: Math.round(f.top), seen: !!top && have.contains(top) });
        };
        D.reEnd();
        window.requestAnimationFrame(tick);
      }, reason);
      await g.until(() => { const u = document.querySelector('.sc-levelup'), n = document.getElementById('endCash'); return !!u && !u.hidden && !!n && n.textContent === window.__demo.G.profile.cash.toLocaleString('en-US') && window.__wallet.length > 3; }, null, 8000);
      await sleep(300);
      const v = await g.ev(() => ({ list: window.__wallet, why: document.querySelector('.sc-end-why').textContent, lines: Math.round(document.querySelector('.sc-end-why').getBoundingClientRect().height / parseFloat(window.getComputedStyle(document.querySelector('.sc-end-why')).lineHeight)), up: !document.querySelector('.sc-levelup').hidden, title: Math.round(document.getElementById('endTitle').getBoundingClientRect().bottom), body: Math.round(document.querySelector('.sc-end-body').getBoundingClientRect().top) }));
      const gone = v.list.filter((x) => !x.seen || x.bottom > x.foot);
      check(`${size.w}x${size.h} results, reason "${reason}": a reason of three lines and a level-up, and the wallet climbs`, v.lines >= 3 && v.up && v.list.length > 5 && /^(The host is gone|This phone was away)/.test(v.why), { lines: v.lines, up: v.up, n: v.list.length, why: v.why });
      check(`${size.w}x${size.h} results, reason "${reason}": the "You have" row is above the bottom bar in every frame of the count`, v.list.length > 5 && gone.length === 0, { n: v.list.length, hidden: gone.length, firstHidden: gone[0], last: v.list[v.list.length - 1] });
      check(`${size.w}x${size.h} results, reason "${reason}": ...and the headline is still on the screen`, v.title > v.body + 20, { title: v.title, body: v.body });
      await g.done('chance (results, ' + reason + ' ' + size.w + 'x' + size.h + ')', { logsOk: true });
    }
  }
}

/** SPEC 13.18: a phone that cannot sense its own motion has no aim. One standing line says so on the play screen, to
 *  touch players only; the "Switch on motion aim" plate is for phones whose sensors can still be switched on. */
async function noaimSuite(browser, srv) {
  group = 'noaim';
  const LINE = 'This device cannot sense its own motion, so it cannot aim. Prism Tag is aimed by moving the phone.';
  const t = await open(browser, srv);
  await t.step('play');
  const line = () => t.ev(() => { const n = document.querySelector('.sc-noaim'); return n && !n.hidden && n.offsetParent !== null ? n.textContent : null; });
  const plate = () => t.ev(() => { const a = document.querySelector('.sc-aimask'); return !!a && !a.hidden; });
  const shows = (ms = 4500) => t.until(() => { const n = document.querySelector('.sc-noaim'); return !!n && !n.hidden && n.offsetParent !== null; }, null, ms);
  const goes = (ms = 2500) => t.until(() => { const n = document.querySelector('.sc-noaim'); return !n || n.hidden; }, null, ms);
  await t.ev(() => { const d = window.__demo; d.G.pose.ok = false; d.G.input.touch = true; d.G.input.locked = false; });
  check('sensors that can still be switched on: the tap is offered, the line is not shown', (await t.until(() => { const a = document.querySelector('.sc-aimask'); return !!a && !a.hidden; }, null, 5000)) && (await line()) === null, await line());
  await t.ev(() => { window.__demo.demo.sup.motion = false; });
  check('a phone that cannot sense motion at all: one standing line says that it cannot aim', (await shows()) && (await line()) === LINE, await line());
  check('...and the tap for motion aim is not offered for sensors that are not there', !(await plate()));
  const said = await t.ev(() => { const n = document.querySelector('.sc-noaim'); return n ? { role: n.getAttribute('role'), pe: getComputedStyle(n).pointerEvents, n: document.querySelectorAll('.sc-noaim').length } : null; });
  check('the line is a status for assistive technology, takes no touch, and there is one of it', said && said.role === 'status' && said.pe === 'none' && said.n === 1, said);
  await sleep(1200);
  check('it stands: still there a moment later', (await line()) === LINE);
  await t.ev(() => { window.__demo.G.input.touch = false; });
  check('never for a mouse or gamepad player (the device in use is not touch)', await goes(), await line());
  await t.ev(() => { window.__demo.G.input.touch = true; });
  check('back on touch it stands again', await shows(2500));
  await t.ev(() => { window.__demo.G.input.locked = true; });
  check('not with the pointer locked either', await goes(), await line());
  await t.ev(() => { window.__demo.G.input.locked = false; window.__demo.G.self.alive = false; });
  check('not while I am down (the card stands there)', await goes(), await line());
  await t.ev(() => { window.__demo.G.self.alive = true; });
  check('...and again when I am back', await shows(2500));
  await t.ev(() => { window.__demo.G.pose.ok = true; });
  check('motion that does arrive after all takes the line away', await goes(), await line());
  await t.ev(() => { window.__demo.G.pose.ok = false; });
  await shows(2500);
  await t.step('home'); await t.frames(3);
  check('it belongs to the play screen: gone on the home screen', (await line()) === null, await line());
  await t.done('noaim');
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
  check('solo: the button ends the run, and the overlay says the earnings are kept (SPEC 13.11)', (await t.text('#btnPauseLeave')) === 'End run' && /keep what you earned/.test(await t.text('.sc-pause .sc-hint')));
  await p.click('#btnPauseLeave');
  check('End run needs a second tap', (await t.calls('endMatch')).length === 0 && (await t.calls('leave')).length === 0 && /Tap again: you keep your Cash/.test(await t.text('#btnPauseLeave')));
  await p.click('#btnResume');
  await t.frames();
  check('Resume calls Flow.pause(false) and removes the overlay', same((await t.calls('pause')).map((c) => c.args), [[false]]) && (await t.count('.sc-pause')) === 0);
  await t.ev(() => window.__demo.Flow.pause(true));
  await t.frames();
  await p.click('#btnPauseLeave'); await p.click('#btnPauseLeave');
  await t.frames();
  check('the second tap ends the run through Flow.endMatch, not a plain leave', (await t.calls('endMatch')).length === 1 && (await t.calls('leave')).length === 0 && (await t.count('.sc-pause')) === 0);
  await t.step('pause-host');
  check('a host ends the match for everyone', (await t.text('#btnPauseLeave')) === 'End match');
  await p.click('#btnPauseLeave');
  check('and is told so before the second tap', /Tap again: ends it for everyone/.test(await t.text('#btnPauseLeave')));
  await t.step('pause-online');
  check('online the overlay says the match keeps running', (await t.text('#scPauseTitle')) === 'Menu' && /keeps running/.test(await t.text('.sc-pause .sc-hint')));
  await t.ev(() => { window.__demo.G.paused = false; });
  await t.frames(6);
  check('the overlay follows G.paused even without a pause event (Flow.reset)', (await t.count('.sc-pause')) === 0);
  await t.step('pause-online');
  await t.clearCalls();
  check('a guest can only leave', (await t.text('#btnPauseLeave')) === 'Leave match');
  await p.click('#btnPauseLeave'); await p.click('#btnPauseLeave');
  await t.frames();
  check('a guest\'s second tap leaves the match', (await t.calls('leave')).length === 1 && (await t.calls('endMatch')).length === 0 && (await t.ev(() => window.__demo.G.phase)) === 'home' && (await t.count('.sc-pause')) === 0);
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
  check('How to play covers touch, keys, the four modes, six gadgets with costs and real-world tips', /move it to aim/.test(how) && !/Drag anywhere|swipe/i.test(how) && /W A S D/.test(how) && /Scope/.test(how) && /Reload/.test(how) && /Weapons, cash and the shop/.test(how) && !/yard|Camera AR|loadout/i.test(how) && ['Free For All', 'Team Battle', 'Hold The Zone', 'Last Stand', 'Shield', 'Flash', 'Grenade', 'Rocket', 'Turret', 'Airstrike', 'traffic'].every((w) => how.includes(w)) && same(await t.ev(() => [...document.querySelectorAll('.sc-cost')].map((c) => c.textContent)), ['2', '3', '3', '4', '5', '7']));
  const lines = await t.ev(() => { const out = {}; document.querySelectorAll('.sc-m-howto .sc-h').forEach((hd) => { out[hd.textContent] = hd.parentNode.textContent; }); return out; });
  check('How to play: the grenade is on the simple screen, in the text and in the diagram', /The grenade above Scope lands where you aim/.test(how) && !/above Reload/.test(how) && /scopes in for as long as you hold it/.test(how) && !/tap to keep the scope up/.test(how) && /Simple controls carry the grenade; Pro controls carry all six/.test(how) && (await t.ev(() => { const d = document.querySelector('.sc-m-howto .sc-dz-nade'), r = document.querySelector('.sc-m-howto .sc-dz-move'); if (!d || !r) return false; const a = d.getBoundingClientRect(), b = r.getBoundingClientRect(), box = d.parentNode.getBoundingClientRect(); return a.bottom <= b.top && a.top >= box.top && Math.abs((a.left + a.right) - (b.left + b.right)) < 2; })), how.slice(0, 0));
  check('How to play: switching, inspecting, the two scope steps, the blade and the keys for them', /Tap a weapon icon under the ammo count to switch\. Hold the one in your hand to look it over/.test(how) && /two steps/.test(how) && /Scope swings hard/.test(how) && /only hits bots/.test(how) && /Inspect/.test(how) && /Last one used/.test(how) && !/Tap the ammo count to swap/.test(how));
  check('How to play: healing behind real cover', /Out of fire for 5 seconds, your health grows back/.test(lines['Real cover'] || '') && /behind a real wall/.test(lines['Real cover'] || '') && /final minute nobody heals/.test(lines['Real cover'] || ''), lines['Real cover']);
  check('How to play: one-life rounds', /one life/.test(lines['One-life rounds'] || '') && /out until the round ends/.test(lines['One-life rounds'] || '') && /half damage/.test(lines['One-life rounds'] || '') && /last one standing wins/i.test(lines['One-life rounds'] || '') && /last team/.test(lines['One-life rounds'] || ''), lines['One-life rounds']);
  check('How to play: bosses and the four upgrades, by name', /every fifth wave brings a boss/.test(lines['Bosses and upgrades'] || '') && /Tag one to take it/.test(lines['Bosses and upgrades'] || '') && (await t.ev(() => Object.values(window.__demo.C.PERKS).every((k) => document.querySelector('.sc-m-howto').textContent.includes(k.name) && document.querySelector('.sc-m-howto').textContent.includes(k.text)))) && Object.keys(lines).length >= 8, lines['Bosses and upgrades']);
  await p.keyboard.press('Escape');
  await p.click('#btnPractice');
  await p.click('.sc-m-practice [data-v="ffa"]');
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

// The review round: what the lobby says about a camera that is off or a location that was refused, the step that
// switches them on inside a running match, labels that must not be cut short, and tap targets of 44 px.
async function reviewSuite(browser, srv) {
  group = 'review';
  let t = await open(browser, srv), p = t.page;
  const settle = async () => { await sleep(260); await t.frames(3); };
  const rows = () => t.ev(() => [...document.querySelectorAll('.sc-prow')].map((r) => r.querySelector('b').textContent + ': ' + r.querySelector('small').textContent + (r.classList.contains('sc-nofix') ? ' !' : '')));
  const mark = (id, o) => t.ev(([i, v]) => { const D = window.__demo; Object.assign(D.G.lobby.players.find((q) => q.id === i), v); D.relobby(); D.bus.emit('lobby', {}); }, [id, o]);
  await t.step('lobby-ar');
  await mark('h3', { fix: true }); await settle();
  check('real-world lobby: everyone with a location is Ready and the host may start', (await rows()).filter((x) => /Ready$/.test(x)).length === 4 && /4 players ready/.test(await t.text('#startWhy')) && !(await t.ev(() => document.querySelector('#btnStart').disabled)), [await rows(), await t.text('#startWhy')]);
  await mark('h3', { cam: false }); await settle();
  check('a friend whose camera is off is not called Ready: the row says "No camera"', (await rows()).some((x) => x === 'Jonas: Level 4 · No camera !') && (await rows()).filter((x) => /Ready$/.test(x)).length === 3, await rows());
  check('...and the host is told before starting, without being blocked', (await t.text('#startWhy')) === 'Jonas has no camera on. You can still start.' && !(await t.ev(() => document.querySelector('#btnStart').disabled)), await t.text('#startWhy'));
  await mark('h4', { cam: false }); await settle();
  check('...two of them: counted', (await t.text('#startWhy')) === '2 players have no camera on. You can still start.', await t.text('#startWhy'));
  await mark('h3', { cam: true }); await mark('h4', { cam: true }); await settle();
  check('...and Ready again once the camera is on', (await rows()).filter((x) => /Ready$/.test(x)).length === 4 && /4 players ready/.test(await t.text('#startWhy')), await rows());
  // real cover (SPEC 17.4) is asked for once, also where the camera is on already and nobody taps "Enable camera" any more
  const eyes = () => t.ev(() => { const M = window.__demo.ctx.mods, R = { n: 0, yes: 0, asked: false }; window.__eyes = R; window.__was = M.Room; window.__demo.G.cfg.arSafety = true; M.Room = { learn: async () => {}, warm() {}, about: () => ({ can: true, on: false, hint: '' }), cannot: () => '', offer: () => (R.asked ? null : { size: '26 MB' }), answered() { R.n++; R.asked = true; }, turnOn() { R.yes++; } }; });
  await eyes(); await t.step('lobby-ar'); await mark('h3', { fix: true }); await sleep(900); await settle(); await t.clearCalls();
  check('the host is not interrupted while friends come in', !(await t.shown('.sc-m-cover')));
  await p.click('#btnStart'); await settle();
  check('...but asked once before his match starts, with the size of the download', (await t.shown('.sc-m-cover')) && /26 MB/.test(await t.text('.sc-m-cover')) && (await t.calls('start')).length === 0, await t.calls());
  await p.click('#btnCoverGet'); await settle();
  check('"Get it": it is on its way and the match starts in the same tap', same((await t.calls()).map((c) => c.name), ['goFullscreen', 'start']) && same(await t.ev(() => [window.__eyes.n > 0, window.__eyes.yes]), [true, 1]), await t.calls());
  await t.step('lobby-ar'); await mark('h3', { fix: true }); await settle(); await t.clearCalls(); await p.click('#btnStart'); await settle();
  check('never a second time', !(await t.shown('.sc-m-cover')) && (await t.calls('start')).length === 1, await t.calls());
  await eyes(); await t.step('lobby-ar-guest'); check('a guest whose phone is ready is asked in the lobby', await t.until(() => !!document.querySelector('.sc-m-cover'), null, 2500));
  await t.ev(() => { window.__demo.G.lobby.canStart = true; window.__demo.Flow.start(); }); await settle();
  check('...the match starts over the open question: the card goes, and that was no answer', !(await t.shown('.sc-m-cover')) && (await t.ev(() => window.__eyes.n)) === 0, await t.ev(() => window.__eyes));
  await t.step('lobby-ar-guest'); await t.until(() => !!document.querySelector('.sc-m-cover'), null, 2500); await p.click('#btnCoverNo'); await sleep(900); await settle();
  check('..."Not now" in the next lobby is one, and the card stays away', !(await t.shown('.sc-m-cover')) && same(await t.ev(() => [window.__eyes.n > 0, window.__eyes.yes]), [true, 0]), await t.ev(() => window.__eyes));
  await eyes(); await t.ev(() => { window.__demo.ctx.mods.Room.offer = () => (window.__eyes.asked ? null : { size: '22 MB', again: true }); }); await t.step('lobby-ar'); await mark('h3', { fix: true }); await settle(); await t.clearCalls(); await p.click('#btnStart'); await settle();
  check('he has the old files and the game has better ones: the same card says so, with the size', (await t.shown('.sc-m-cover')) && /Real cover got better\. It needs one new download of 22 MB\./.test(await t.text('.sc-m-cover')) && (await t.calls('start')).length === 0, await t.text('.sc-m-cover'));
  await p.click('#btnCoverNo'); await settle(); check('...and "Not now" starts the match without them', (await t.calls('start')).length === 1 && same(await t.ev(() => [window.__eyes.n > 0, window.__eyes.yes]), [true, 0]), await t.ev(() => window.__eyes));
  await t.ev(() => { window.__demo.ctx.mods.Room = window.__was; });
  const locRow = () => t.ev(() => { const li = [...document.querySelectorAll('.sc-check')].find((x) => x.querySelector('b').textContent === 'Location'); return li.className.replace('sc-check ', '') + ':' + li.querySelector('span').textContent; });
  await t.step('lobby-ar-ask');
  await t.ev(() => { const D = window.__demo; D.G.cfg.arSafety = true; D.demo.arResult = { camera: true, motion: true, gps: false, errors: [] }; });
  await p.click('#btnPrepAR'); await t.until(() => document.querySelectorAll('.sc-check.sc-ok').length === 2); await settle();
  check('location asked for and not there yet: "Looking for satellites"', (await locRow()) === 'sc-wait:Looking for satellites…', await locRow());
  await t.ev(() => { window.__demo.demo.arResult = { camera: true, motion: true, gps: false, errors: ['Location access was refused. Allow location for this site, then try again.'] }; });
  await p.click('#btnPrepAR'); await t.until(() => /refused/.test(document.querySelector('.sc-ar-errs').textContent)); await settle();
  check('location refused: the row says "Refused", not that satellites are being looked for', (await locRow()) === 'sc-bad:Refused' && /Location access was refused/.test(await t.text('.sc-ar-errs')) && (await t.shown('#btnPrepAR')), await locRow());
  await t.ev(() => { window.__demo.demo.arResult = null; });

  // in a running real-world match (joined by code, back after a reload): one tap switches camera and location on
  const ask = () => t.ev(() => { const b = document.getElementById('btnAimAsk'); return b && b.offsetParent !== null ? b.textContent.trim() + ' | ' + b.parentNode.querySelector('small').textContent : null; });
  const bare = (role, world) => t.ev(async ([r, w]) => { const D = window.__demo; await D.STEPS[r === 'guest' ? 'pause-online' : 'play'](); D.Flow.pause(false); D.G.world = w; D.G.set = { ...D.G.set, world: w }; D.G.pose.camera = false; D.G.pose.ok = false; D.G.pose.fix = null; D.G.cfg.arSafety = false; }, [role, world]);
  await bare('guest', 'ar');
  await sleep(1200); await t.frames();
  check('nothing is offered in the first two seconds of a match', (await ask()) === null, await ask());
  await t.until(() => { const b = document.getElementById('btnAimAsk'); return !!b && b.offsetParent !== null; }, null, 4000);
  check('in a real-world match with the camera off the play screen offers "Enable camera and location"', (await ask()) === 'Enable camera and location | This phone has not switched them on yet.', await ask());
  await t.clearCalls();
  await p.click('#btnAimAsk'); await t.frames();
  check('the first time on this phone "Before you play" comes first (SPEC 13.12), and nothing is asked yet', (await t.shown('.sc-m-safety')) && (await t.calls('prepAR')).length === 0 && (await ask()) === null);
  await p.click('#btnSafetyOk');
  await t.until(() => window.__demo.G.pose.camera === true);
  await t.frames(6);
  check('"Got it" asks for camera, motion, location and the detector (Flow.prepAR with no narrowing), and the offer goes', same((await t.calls('prepAR')).map((c) => c.args[0]), [null]) && (await ask()) === null && (await t.ev(() => [...document.querySelectorAll('#toasts .sc-toast')].some((x) => /camera is on/i.test(x.textContent)))), [await t.calls('prepAR'), await ask()]);
  await bare('guest', 'ar');
  await t.ev(() => { const D = window.__demo; D.G.cfg.arSafety = true; D.demo.arResult = { camera: false, motion: true, gps: false, errors: ['Camera access was refused. Allow the camera for this site, then try again.'] }; });
  await t.until(() => { const b = document.getElementById('btnAimAsk'); return !!b && b.offsetParent !== null; }, null, 4000);
  await p.click('#btnAimAsk');
  await t.until(() => [...document.querySelectorAll('#toasts .sc-toast')].some((x) => /Camera access was refused/.test(x.textContent)));
  await sleep(400); await t.frames();
  check('a refusal is said in the phone\'s own words, and the offer does not nag again', (await ask()) === null && (await t.ev(() => window.__demo.G.pose.camera)) === false, await ask());
  await t.ev(() => { window.__demo.demo.arResult = null; });

  // a phone whose motion is off has no aim at all (a finger never aims, SPEC 6.5): the play screen offers the tap in
  // both worlds, solo too, and the offer stays until it works (the refusal above, of camera and location, does not end it)
  const REFUSED = 'Motion sensor access was refused. On iPhone: Settings > Safari > Motion & Orientation Access, then reload.';
  await bare('solo', 'ar');
  await t.ev((why) => { const D = window.__demo; D.G.pose.camera = true; D.demo.aimResult = { camera: false, motion: false, gps: false, errors: [why] }; }, REFUSED);
  await t.until(() => { const b = document.getElementById('btnAimAsk'); return !!b && b.offsetParent !== null; }, null, 4000);
  check('solo in the real world with the motion sensors off: the play screen offers "Switch on motion aim"', (await ask()) === 'Switch on motion aim | Move your phone to aim.', await ask());
  await t.clearCalls();
  await p.click('#btnAimAsk');
  await t.until(() => [...document.querySelectorAll('#toasts .sc-toast')].some((x) => /Motion sensor access was refused/.test(x.textContent)));
  await sleep(400); await t.frames();
  const said = await t.ev(() => [...document.querySelectorAll('#toasts .sc-toast')].map((x) => x.textContent).join(' | '));
  check('refused: said in the phone\'s own words, with no word of dragging to aim, and the offer stays (the phone is the only aim)', (await ask()) === 'Switch on motion aim | Move your phone to aim.' && !/drag/i.test(said) && same((await t.calls('prepAR')).map((c) => c.args[0]), [{ motion: true }]), [await ask(), said, await t.calls('prepAR')]);
  await t.ev(() => { window.__demo.demo.aimResult = null; });
  await p.click('#btnAimAsk');
  await t.until(() => window.__demo.G.pose.ok === true, null, 4000); await t.frames(6);
  check('...and the next tap that works switches the aim on and takes the offer away', (await ask()) === null, await ask());
  await bare('solo', 'sim');
  await t.ev((why) => { window.__demo.demo.aimResult = { camera: false, motion: false, gps: false, errors: [why] }; }, REFUSED);
  await t.until(() => { const b = document.getElementById('btnAimAsk'); return !!b && b.offsetParent !== null; }, null, 4000);
  await p.click('#btnAimAsk');
  await t.until(() => [...document.querySelectorAll('#toasts .sc-toast')].some((x) => /Motion sensor access was refused/.test(x.textContent)));
  await sleep(400); await t.frames();
  check('on the range the same: after a refusal the offer is still there', (await ask()) === 'Switch on motion aim | Move your phone to aim.', await ask());
  await t.ev(() => { window.__demo.demo.aimResult = null; });
  await t.done('review');

  // labels that must be read whole, and tap targets of 44 px, at the phone sizes that matter
  for (const size of [SIZES[0], SIZES[1], SIZES[5], SIZES[4]]) {
    group = 'review ' + size.name;
    t = await open(browser, srv, size); p = t.page;
    const cut = (sel) => t.ev((q) => [...document.querySelectorAll(q)].filter((el) => el.getClientRects().length && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2)).map((el) => el.textContent), sel);
    const low = (sel, min) => t.ev(([q, m]) => [...document.querySelectorAll(q)].filter((el) => el.getClientRects().length && el.getBoundingClientRect().height < m - 0.5).map((el) => (el.id || el.textContent.trim().slice(0, 12)) + ' ' + Math.round(el.getBoundingClientRect().height)), [sel, min]);
    await t.step('home');
    check('home: the big buttons show their whole label and the line under it', (await cut('.sc-big .sc-btn-l, .sc-big small')).length === 0, await cut('.sc-big .sc-btn-l, .sc-big small'));
    for (const [step, label] of [['pause', 'Tap again: you keep your Cash'], ['pause-host', 'Tap again: ends it for everyone'], ['pause-online', 'Tap again to leave']]) {
      await t.step(step);
      await p.click('#btnPauseLeave'); await t.frames();
      const got = await t.text('#btnPauseLeave .sc-btn-l');
      check(`${step}: the armed button says "${label}" in full`, got === label && (await cut('#btnPauseLeave .sc-btn-l')).length === 0 && (await t.ev(() => window.__audit())).length === 0, [got, await cut('#btnPauseLeave .sc-btn-l'), await t.ev(() => window.__audit())]);
      check(`${step}: the sliders are 44 px to the thumb`, (await low('.sc-pause .sc-range', 44)).length === 0, await low('.sc-pause .sc-range', 44));
    }
    await t.step('practice');
    check('practice sheet: every choice button is at least 44 px high', (await low('.sc-m-practice .sc-seg-b', 44)).length === 0, await low('.sc-m-practice .sc-seg-b', 44));
    await t.step('practice-ar');
    check('...in the real-world layout of the sheet too', (await low('.sc-m-practice .sc-seg-b', 44)).length === 0, await low('.sc-m-practice .sc-seg-b', 44));
    await t.step('lobby-host');
    check('lobby: every choice button is at least 44 px high', (await low('.sc-lobby .sc-seg-b', 44)).length === 0, await low('.sc-lobby .sc-seg-b', 44));
    await t.step('settings');
    check('settings: the sliders are 44 px to the thumb', (await low('.sc-m-settings .sc-range', 44)).length === 0, await low('.sc-m-settings .sc-range', 44));
    await t.done('review ' + size.name);
  }
}

/** On a busy machine the whole takes over 110 s: PT_PART=2/5 is the second of five parts, all of them together are the whole. */
const mine = ([part, of]) => (k) => !of || k % of === part - 1;
async function layoutSuite(browser, srv) {
  const here = mine((process.env.PT_PART || '').split('/').map(Number));
  for (const [k, size] of SIZES.entries()) {
    if (!here(k)) continue;
    group = 'layout ' + size.name;
    const t = await open(browser, srv, size);
    for (const step of LAYOUT_STEPS.filter((x) => !some || some.includes(x))) {
      await t.step(step);
      await sleep(step.indexOf('lobby') === 0 ? 260 : 60);
      await t.frames(3);
      const issues = await t.ev(() => window.__audit());
      check(`${step}: nothing overflows the stage or its own box`, issues.length === 0, issues);
    }
    await t.done('layout ' + size.name);
  }
  for (const [k, size] of [SIZES[0], SIZES[2], SIZES[4]].entries()) {      // fallback fonts are wider: the layout must hold without the web fonts
    if (!here(SIZES.length + k)) continue;
    group = 'layout ' + size.name + ' (no web fonts)';
    const t = await open(browser, srv, { ...size, noFonts: true });
    for (const step of LAYOUT_STEPS.filter((x) => !some || some.includes(x))) {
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
  fs.writeFileSync(path.join(ROOT, '.tmp', 'pics-pack.js'), '// no studio pictures: the pictures are asked of the (pretended) engine\n');
  const srv = await startServer(0), browser = await launch();
  const suites = { ids: idsSuite, practice: practiceSuite, join: joinSuite, name: nameSuite, settings: settingsSuite, cross: crossSuite, check: checkSuite, shop: shopSuite, daily: dailySuite, lobby: lobbySuite, flow: flowSuite, end: endSuite, moment: momentSuite, podium: podiumSuite, live: liveSuite, pause: pauseSuite, noaim: noaimSuite, chance: chanceSuite, review: reviewSuite, toasts: toastSuite, modals: modalSuite, layout: layoutSuite };
  for (const name of Object.keys(suites)) {
    if (!want(name)) continue;
    try { await suites[name](browser, srv); } catch (err) { group = name; check('suite ran to the end', false, String(err && err.stack || err).split('\n').slice(0, 4).join(' | ')); }
  }
  await browser.close(); await srv.close();
  const failed = results.filter((x) => !x.ok);
  console.log(JSON.stringify({ checks: results.length, passed: results.length - failed.length, failed: failed.map((x) => `[${x.group}] ${x.name}`), seconds: Math.round((Date.now() - t0) / 100) / 10 }, null, 1));
  process.exit(failed.length ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
