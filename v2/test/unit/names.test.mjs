// Own names only: nothing a player can read may use a name or a line from another game (SPEC 13, first paragraph).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../../src/core/const.js';
import * as E from '../../src/core/economy.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../../src');
/** Whole lines and product names: nowhere in the source, in any case. */
const PHRASES = ['Light Wars', 'L-Bucks', 'Shaka Pass', 'RUN IT BACK', 'EVEN FOOTING', 'Armory Rules', 'KEEP THE PLAYER IN VIEW', 'TARGET DOWN', 'BANK & EXIT', 'RECENTER GRIP'];
/** Single words that are fine in a sentence or in code but must never be the name of a thing in the game. */
const NAMES = ['Grenadier', 'Vulture', 'Hydra', 'Boomer', 'Warden', 'Barrage', 'Twins', 'Shade', 'Hoarder', 'Camper', 'Cutlass',
  'Scout', 'Assault', 'Striker', 'Bulwark', 'Hunter', 'Patch', 'Eye', 'Pierce', 'Shrapnel', 'Shock', 'Helper', 'Alpha', 'Bravo'];

function files(dir) {
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.(js|css|html)$/.test(f) ? [p] : []; });
}
/** Every name a table gives a thing: the `name` fields anywhere in a module's exports, and its plain lists of names. */
function namesIn(mod) {
  const out = [], seen = new Set();
  const walk = (v, key) => {
    if (typeof v === 'string') { if (key === 'name') out.push(v); return; }
    if (!v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    for (const k of Object.keys(v)) walk(v[k], k);
  };
  for (const k of Object.keys(mod)) walk(mod[k], k);
  return out;
}

test('names: no rank, boss, drone, upgrade, team or shop item carries a name from the list', () => {
  const given = [...namesIn(C), ...namesIn(E), ...C.RANKS, ...C.BOT_NAMES];
  assert.ok(given.length > 40, 'the tables were read: ' + given.length + ' names');
  for (const name of given) {
    for (const bad of NAMES) assert.ok(!new RegExp('\\b' + bad + '\\b', 'i').test(name), '"' + name + '" uses the name "' + bad + '"');
  }
});

test('names: none of the listed lines appears anywhere in the source', () => {
  for (const f of files(SRC)) {
    const text = readFileSync(f, 'utf8').toLowerCase();
    for (const p of PHRASES) assert.ok(!text.includes(p.toLowerCase()), f + ' contains "' + p + '"');
  }
});
