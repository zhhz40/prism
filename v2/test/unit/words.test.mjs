// One set of words for the player: opponents are bots, guns are weapons, what they fire are tracers. In code the older
// words stay (ids, events, file and class names), so only strings that read as text are looked at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../../src'), OLD = /\b(drones?|blasters?|beams?)\b/i;
const files = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.(js|html)$/.test(f) ? [p] : []; });
/** Every quoted string of a source line, without comments; in a page's markup, what stands between the quotes and the tags. */
function strings(text) {
  return text.split('\n').flatMap((line, i) => {
    const code = line.replace(/(^|\s)\/\/.*$/, '').replace(/^\s*\/?\*.*$/, '');
    return (code.match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g) || []).map((s) => ({ line: i + 1, s: s.slice(1, -1) }));
  });
}
/** A lone lower-case word is an id and a word with a hyphen is a class; both may keep an older name. */
const reads = (s) => { const t = s.replace(/<[^>]*>/g, ' ').replace(/[\w]*-[\w-]+/g, ''); return /\s|^[A-Z]/.test(t) && OLD.test(t); };

test('words: nothing a player reads says drone, blaster or beam', () => {
  const found = files(SRC).flatMap((f) => strings(readFileSync(f, 'utf8')).filter((x) => reads(x.s)).map((x) => relative(SRC, f) + ':' + x.line + ' "' + x.s.slice(0, 90) + '"'));
  assert.deepEqual(found, []);
});
