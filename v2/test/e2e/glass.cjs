// Is what the game draws where the camera picture on the glass is, while the phone turns, by day and at night? The night picture is drawn on its own canvas and comes later than the
// video (R.camLate, SPEC 13.13); everything the game puts into the world, real cover's cut included, is drawn for the pose of the picture on the glass (SPEC 18.3). Needs dist/.
//   node test/e2e/glass.cjs [day|night]
// The camera shows a wall whose colour says where on it one is: from blue on the left to red on the right, equally bright everywhere. So one patch in the middle of the glass tells where that picture looks. This machine draws a few frames a second:
// the check is that night is no later than day, and that neither is off by more than the phone turns in a frame and a half here; not how good either is on a phone.
const { launch, sleep } = require('../../tools/browser.cjs'), { startServer } = require('../../tools/serve.cjs');
let R = null; try { R = require('../../tools/realroom.cjs'); } catch (e) { R = { ROOMS: [] }; }
let failed = 0, total = 0; const check = (name, ok, detail) => { total++; if (!ok) failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail).slice(0, 600)}`); };
const mid = (l) => { const s = l.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };
/** Runs in the page: after every frame of the game, which colour the middle of the glass has and where the game thinks the phone looks. */
function watch() {
  const pt = window.__pt, E = pt.mods.Engine, G = pt.G, c = Object.assign(document.createElement('canvas'), { width: 24, height: 12 }), g = c.getContext('2d', { willReadFrequently: true }), W = window.__glass = { on: false, rows: [] }, was = E.render, v = document.getElementById('cam');
  const read = () => { const n = E.nightPicture, s = n || v, w = n ? n.width : v.videoWidth, h = n ? n.height : v.videoHeight; g.drawImage(s, w * 0.47, h * 0.45, w * 0.06, h * 0.1, 0, 0, 24, 12); const a = g.getImageData(0, 0, 24, 12).data; let r = 0, n1 = 0, b = 0; for (let i = 0; i < a.length; i += 4) { r += a[i]; n1 += a[i + 1]; b += a[i + 2]; } return n1 > 0 ? 100 * (r - b) / n1 : null; };      // null: no new camera picture in this frame, and the night canvas keeps no copy to read
  E.render = function (...a) { const r = was.apply(this, a); const now = read(); if (now === null) return r; W.last = now; if (W.on) W.rows.push([W.last, G.pose.turn - W.off, performance.now() / 1000]); return r; };
}
(async () => {
  const wanted = process.argv[2] ? [process.argv[2]] : ['day', 'night']; if (!R.ROOMS.includes('living')) { console.log('SKIP  no test rooms on this machine'); return; }
  const srv = await startServer(0), browser = await launch(), got = {};
  try {
    for (const how of wanted) {
      const p = await R.roomPage(browser, srv.url + '/dist/index.html?test=1&seed=3', { room: 'living', point: 'A' }), { page } = p, [lo, hi] = how === 'night' ? [12, 78] : [60, 230];
      const jpg = Buffer.from(await page.evaluate(([lo, hi]) => { const c = Object.assign(document.createElement('canvas'), { width: 2048, height: 256 }), g = c.getContext('2d'); for (let x = 0; x < 2048; x++) { const yaw = (x + 0.5) / 2048 * 360 - 180, k = Math.max(0, Math.min(1, (yaw + 60) / 120)), v = Math.round(lo + (hi - lo) * k), u = lo + hi - v; g.fillStyle = `rgb(${v},${Math.round((lo + hi) / 2 + 0.33 * ((lo + hi) / 2 - v))},${u})`; g.fillRect(x, 0, 1, 256); } return c.toDataURL('image/jpeg', 0.97).split(',')[1]; }, [lo, hi]), 'base64');
      await page.route('**/__realroom/**', (r) => r.fulfill({ body: jpg, contentType: 'image/jpeg' })); await p.room.stand('B');
      await page.evaluate(() => { window.__pt.G.cfg.arSafety = true; return window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 20 }); });
      check(how + ': a match in the real world', await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 40000 }).then(() => true, () => false)); await page.evaluate(watch); await p.room.look(0, 0, 0, 1500);
      const night = await page.evaluate(() => window.__pt.mods.Engine.night()); check(how + (how === 'night' ? ': the picture is lifted, on its own canvas' : ': the video itself is on the glass'), how === 'night' ? night && /full|half/.test(night.how) && night.lift > 0.2 : !night || night.how === 'off', night);
      const table = []; for (let y = -30; y <= 30; y += 10) { await p.room.look(y, 0, 0, 900); table.push([y, await page.evaluate(() => window.__glass.last)]); } await p.room.look(0, 0, 0, 900); await page.evaluate(() => { window.__glass.off = window.__pt.G.pose.turn > 180 ? window.__pt.G.pose.turn - 360 : window.__pt.G.pose.turn; window.__glass.on = true; });
      check(how + ': the colour tells the direction', table.every((q, i) => !i || q[1] > table[i - 1][1] + 3), table); const yawOf = (v) => { for (let i = 1; i < table.length; i++) if (v <= table[i][1] || i === table.length - 1) { const [a, b] = [table[i - 1], table[i]]; return a[0] + (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]); } };
      await p.room.turn([[0, 0, 0], [1.5, 25, 0], [4, -25, 0], [6.5, 25, 0], [9, -25, 0], [11.5, 25, 0], [14, -25, 0], [15.5, 0, 0]]); const rows = await page.evaluate(() => { window.__glass.on = false; return window.__glass.rows; }), late = await page.evaluate(() => window.__pt.ctx.R.camLate), off = [], moved = [], step = [];
      for (let i = 1; i < rows.length; i++) { const w = (y) => ((y + 540) % 360) - 180, y = yawOf(rows[i][0]), t = w(rows[i][1]), v = (t - w(rows[i - 1][1])) / Math.max(0.01, rows[i][2] - rows[i - 1][2]); if (Math.abs(v) < 8 || Math.abs(v) > 40) continue; off.push((t - y) / v * 1000); moved.push(Math.abs(t - y)); step.push(Math.abs(t - w(rows[i - 1][1]))); }      // ms by which the game's world is ahead of the picture
      got[how] = { ahead: mid(off), deg: mid(moved), step: mid(step), n: off.length }; console.log(`       ${how}: ${rows.length} frames, ${off.length} while turning; the game's world is ${mid(off).toFixed(0)} ms ahead of the picture on the glass in the middle, ${mid(moved).toFixed(2)} degrees off, where one frame of this machine turns ${mid(step).toFixed(2)}; the night picture counted as ${(late * 1000).toFixed(0)} ms later`);
      check(how + ': off by about what one frame of this machine turns, no more', Math.abs(mid(off)) < 60 && mid(moved) <= 1.5 * mid(step), got[how]); check(how + ': enough frames to say something', off.length >= 12, off.length); check(how + ': no page errors', !p.errors.length, p.errors); await p.ctx.close(); await sleep(200);
    }
    if (got.day && got.night) check('at night the game\'s world stands as well on the picture as by day', Math.abs(got.night.ahead - got.day.ahead) < 50, got);
  } finally { await browser.close(); await srv.close(); console.log(`${total - failed}/${total} checks passed`); process.exitCode = failed ? 1 : 0; }
})();
