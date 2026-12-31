// The page that ships carries the shaders as text: their remarks stay at home (build.cjs), notices and everything that draws do not.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { unremark } = createRequire(import.meta.url)('../../build.cjs');

test('build: remarks inside shaders are not sent to the phone; notices, code and addresses are', () => {
  const js = 'var a=`\nuniform vec3 c;   // the colour\n // a whole line\n  float x = 1.0;\t// one with a tab before it\n// grain: (c) 2014 Somebody, MIT licence\n if (x > 0.0) { // open\n  x /= 2.0; }\n#define A 1 // kept: no mark before it\n`;fetch("https://a.b//c");var u="x; // y";';
  assert.equal(unremark(js), 'var a=`\nuniform vec3 c;\n  float x = 1.0;\t// one with a tab before it\n// grain: (c) 2014 Somebody, MIT licence\n if (x > 0.0) {\n  x /= 2.0; }\n#define A 1 // kept: no mark before it\n`;fetch("https://a.b//c");var u="x; // y";');
});
test('build: no program text looks for a remark in a shader: it would not be there any more', () => {
  const dir = new URL('../../src/', import.meta.url); for (const f of fs.readdirSync(dir, { recursive: true })) if (f.endsWith('.js')) assert.ok(!/\.(replace|split|indexOf|includes)\(\s*['"`]\s*\/\//.test(fs.readFileSync(new URL(f, dir), 'utf8')), f);
});
