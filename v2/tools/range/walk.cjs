// The yard's own photo set: is the photographed place a place? Standing still, turned to every side, and 10 m further in
// every direction, by the fence, at one's feet, into the sun, with men near and far.
//   node tools/range/walk.cjs <tag> [--only name,name] [--tier high|phone] [--mode horde]   -> shots/set/<tag>-<tier>-<name>.png
// It is tools/realset.cjs with other photos: the same clock, the same start. Here a photo also says where one stands (at);
// `menu` is taken without the weapon and without the dust in the air: scaled to 1920 x 886 it is assets/menu-range.webp.
const fs = require('fs'), path = require('path'), Module = require('module');
const file = path.join(__dirname, '..', 'realset.cjs'); let src = fs.readFileSync(file, 'utf8');
const WALK = [
  ['still', [0, 13], [-60, 2], []], ['east10', [10, 13], [-60, 2], []], ['west10', [-10, 13], [-60, 2], []], ['north10', [0, 3], [-60, 2], []], ['south8', [0, 21], [-60, 2], []],
  ['lookN', [0, 0], [0, -2], [[4, 12, 20]]], ['lookE', [0, 0], [90, -2], [[94, 25, -30]]], ['lookS', [0, 0], [180, -2], [[176, 8, 10]]], ['lookW', [0, 0], [270, -2], [[268, 30, 0]]],
  ['cornerNW', [-30, -20], [125, -3], [[120, 15, 20]]], ['cornerSE', [30, 20], [-60, -3], [[-55, 40, 0]]], ['feet', [5, 5], [30, -38], [[30, 3.2, 160]]],
  ['menu', [-14, 8], [38, 3], [], true], ['fence', [0, 20.6], [165, -4], []], ['fencefar', [-20, 0], [90, 0], [[90, 51, 0]]], ['sun', [0, 0], [194, 14], [[190, 7, 0]]], ['kerb', [8, -20.5], [20, -12], [[60, 4, 30]]],
];
const cut = (a, b, why) => { if (!src.includes(a)) throw new Error('tools/realset.cjs has changed: ' + why); src = src.replace(a, b); };
cut("{ id: 'train', world: 'sim', photos: [", "{ id: 'walk', world: 'sim', photos: [" + WALK.map(([name, at, look, men, bare]) => JSON.stringify({ name, at, look, men, bare })).join(', ') + "] },\n  { id: 'train', world: 'sim', photos: [", 'the list of scenes');
cut("if (q.gun) await take(q.gun); else await take('pulse');", "if (q.at) { await page.evaluate(() => { window.__phone.look(0, 0, 0); return window.__clock.run(4, 50); }); await page.evaluate(([x, z]) => { const G = window.__pt.G; window.__offFixed = undefined; window.__pt.mods.Host._place(G.meId, x, z, 0); return window.__clock.run(4, 50); }, q.at); }\n    if (q.gun) await take(q.gun); else await take('pulse');", 'where a photo is taken');
cut("const ROOT = path.join(__dirname, '..')", "const ROOT = " + JSON.stringify(path.join(__dirname, '..', '..')), 'the root');
cut("await page.evaluate(() => window.__clock.photo()); await snap();", "if (q.bare) await page.evaluate(() => { const R = window.__pt.ctx.R, f = R.world.getObjectByName('fx-particles'); R.viewScene.visible = false; if (f) f.layers.set(31); });\n      await page.evaluate(() => window.__clock.photo()); await snap(); if (q.bare) await page.evaluate(() => { const R = window.__pt.ctx.R, f = R.world.getObjectByName('fx-particles'); R.viewScene.visible = true; if (f) f.layers.set(0); });", 'the photo itself');
if (process.argv.includes('--mode')) cut("{ mode: 'ffa', world, botCount: 3,", "{ mode: " + JSON.stringify(process.argv[process.argv.indexOf('--mode') + 1]) + ", world, botCount: 3,", 'the mode');
if (!process.argv.includes('--only') && !process.argv.includes('--half')) process.argv.push('--only', WALK.map((w) => w[0]).join(','));
const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file)); m._compile(src, file);
