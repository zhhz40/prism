// How a match alone goes: node tools/solo.mjs [--old <tree>] [--who him|fresh|ace] [--space yard|field|room] [--bots 1] [--level 2] [--n 20] [--mins 5] [--games 1] [--mode ffa|team] [--lives 0|1] [--role solo|host]
// The people of tools/player.mjs against the real bots. Prints the scores and what a life of a bot is like.
// games: that many matches one after the other, each starting where the bots of the last one ended; the last one is printed.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PEOPLE, load, solo } from './player.mjs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), K = await load(path.resolve(arg('old', HERE)));
const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length), sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); }, f = (x, n = 1) => (Number.isFinite(x) ? x.toFixed(n) : '-');
const n = +arg('n', 20), mins = +arg('mins', 5), count = +arg('bots', 1), games = +arg('games', 1), whos = arg('who', 'him').split(','), mode = arg('mode', 'ffa'), lives = +arg('lives', 0), role = arg('role', 'solo'), spaces = arg('space', 'yard,field').split(','), levels = arg('level', '1,2,3').split(',').map(Number);
// what a match alone pays (SPEC 13.2), with BREAK s of results and countdown between two of them
const E = await import(pathToFileURL(path.resolve(arg('old', HERE), 'src/core/economy.js')).href), BREAK = 45;
const paid = (r) => ({ result: r.result, row: r.result.board.find((q) => !q.bot), outcome: r.win ? 'win' : 'loss' }), cash = (r) => E.matchCash(paid(r)).total, xp = (r) => { const m = paid(r); return E.matchXp(m.result, m.row, m.outcome); };
const hour = (all, pay) => mean(all.map(pay)) * 3600 / (mean(all.map((r) => r.secs)) + BREAK);
console.log('who    space level    | you : best bot   won | min   s/tag heads  acc  | bot life  cost  acc  first shot | in view to shot, tag | lost health/min | skill at the end | cash, XP an hour');
for (const who of whos) for (const space of spaces) for (const level of levels) {
  const all = []; for (let seed = 1; seed <= n; seed++) { let form = 0, r = null; for (let i = 0; i < games; i++) { r = solo(K, { mode, lives, space, botLevel: level, botCount: count, mins }, PEOPLE[who], { seed: seed + i * 100, form, role }); form = r.skill === null ? 0 : r.skill - level; } all.push(r); }
  const g = (k) => mean(all.map((r) => r[k])), flat = (k) => all.flatMap((r) => r[k]);
  console.log(who.padEnd(6), space.padEnd(5), String(level + ' x' + count).padEnd(8), '|', f(g('k')).padStart(4), ':', f(g('rival')).padStart(4), '+-', f(sd(all.map((r) => r.rival))), ' ', f(100 * mean(all.map((r) => (r.win ? 1 : 0))), 0).padStart(3) + '%', '|', f(g('secs') / 60, 2), f(mean(all.map((r) => r.secs / Math.max(1, r.k)))).padStart(6),
    f(mean(all.map((r) => r.heads / Math.max(1, r.k))), 2), f(mean(all.map((r) => r.acc)) * 100, 0).padStart(4) + '%', '|', f(mean(flat('lives'))).padStart(5), f(mean(flat('lost'))).padStart(6), f(mean(all.map((r) => r.bots.acc)) * 100, 0).padStart(4) + '%', f(mean(flat('first'))).padStart(6), '     |', f(mean(flat('seen2shot'))).padStart(5), f(mean(flat('seen2tag'))).padStart(6), '         |', f(mean(all.map((r) => r.hurt / r.secs * 60)), 0).padStart(4), '           |', f(mean(all.map((r) => r.skill)), 2).padStart(4), '            |', f(hour(all, cash), 0), f(hour(all, xp), 0));
}
