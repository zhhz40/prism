// node build.cjs            -> dist/index.html (one self-contained page: css + bundled js inline; three.js from cdnjs)
// require('./build.cjs').buildPage(entry, outFile) is also used by tools/shot.cjs for module demos.
const esbuild = require('esbuild'), fs = require('fs'), crypto = require('crypto'), path = require('path');
const ROOT = __dirname;
const CSS = ['tokens.css', 'base.css', 'screens.css', 'hud.css', 'pointers.css', 'shop.css', 'app.css'].filter((f) => fs.existsSync(path.join(ROOT, 'src/style', f)));

/** The type is part of the page: two small subsets of Archivo (OFL, vendor/fonts/prism-OFL.txt), cut by tools/fonts.py. */
const FONTS = [['Prism UI', 'prism-ui.woff2', '400 800'], ['Prism Title', 'prism-title.woff2', '400 900']];
const fontCss = () => '/* Prism UI and Prism Title are subsets of Archivo, (c) The Archivo Project Authors (github.com/Omnibus-Type/Archivo), SIL Open Font License 1.1 (openfontlicense.org) */\n' + FONTS.map(([name, file, weight]) => `@font-face { font-family: "${name}"; font-weight: ${weight}; font-display: block; src: url(data:font/woff2;base64,${fs.readFileSync(path.join(ROOT, 'vendor/fonts', file)).toString('base64')}) format("woff2"); }`).join('\n');

/** What is too heavy for the page lies beside it as script files. The menus need the stage at once, so a demo page gets it too. */
// beside the page: music and voices, recorded effects, menu stage, the opponents, the pictures of the weapons for the shop, the training range (3 MB). What
// is in KEEP is stored with the installed app at once; the rest, and every packed weapon, when it was first used (app/sw.js).
const PACKS = ['audio-pack.js', 'sfx-pack.js', 'stage-pack.js', 'trooper-pack.js', 'pics-pack.js', 'range-pack.js'], KEEP = new Set(['audio-pack.js', 'sfx-pack.js', 'stage-pack.js', 'trooper-pack.js', 'pics-pack.js']);
/** What a new player carries, the grenade in the hand included: stored at once too, so the first match works without a network. */
const starters = () => { const s = fs.readFileSync(path.join(ROOT, 'src/core/const.js'), 'utf8'), ids = [...(/DEFAULT_SLOTS = \[([^\]]*)\]/.exec(s) || ['', ''])[1].matchAll(/\w+/g)].map((m) => m[0]); return ['hands', 'nade', ...ids, (/BLADE = '(\w+)'/.exec(s) || [])[1]].map((id) => 'gun-' + id + '.js'); };
const copyPack = (dir, f) => { const from = path.join(ROOT, 'assets', f); if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dir, f)); };

async function buildPage(entry, outFile) {
  const game = path.resolve(ROOT, entry) === path.join(ROOT, 'src/main.js');   // demos stay readable and are not an app
  const res = await esbuild.build({
    entryPoints: [path.resolve(ROOT, entry)], bundle: true, format: 'iife', write: false,
    target: ['es2019'], charset: 'utf8', legalComments: 'none', logLevel: 'silent', minify: game,
  });
  const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = CSS.map((f) => fs.readFileSync(path.join(ROOT, 'src/style', f), 'utf8')).join('\n').replace('/*__FONTS__*/', fontCss);
  let shell = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8');
  if (!game) shell = shell.replace(/<link rel="(manifest|icon|apple-touch-icon)"[^>]*>\n/g, '');
  const html = shell
    .replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, html); copyPack(path.dirname(outFile), 'stage-pack.js');
  return { bytes: Buffer.byteLength(html), warnings: res.warnings.length };
}

/** The home-screen app: manifest, icons and service worker, next to index.html. All paths are relative: the page lives in
 *  a sub-folder (/prism/). Everything in dist/ has to be uploaded together. */
function buildApp(dir) {
  const { icons } = require('./app/icons.cjs'), out = icons();
  out['manifest.webmanifest'] = Buffer.from(JSON.stringify({
    name: 'Prism Tag', short_name: 'Prism Tag', description: 'Laser tag through your camera. Real walls are the cover.', lang: 'en',
    start_url: './', scope: './', display: 'fullscreen', display_override: ['fullscreen', 'standalone'], orientation: 'landscape',
    background_color: '#0b0d0f', theme_color: '#0b0d0f', categories: ['games'],
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'icon-mask-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }, null, 1));
  for (const [name, data] of Object.entries(out)) fs.writeFileSync(path.join(dir, name), data);
  const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), files = ['./', ...Object.keys(out).map((n) => './' + n)];
  for (const f of PACKS) if (KEEP.has(f) && fs.existsSync(path.join(dir, f))) files.push('./' + f);
  const sum = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex').slice(0, 10), later = {};
  for (const f of fs.readdirSync(dir).sort()) if (/^gun-\w+\.js$/.test(f) || (PACKS.includes(f) && !KEEP.has(f))) later[f] = sum(f);
  const libs = [...page.matchAll(/<(?:link|script)[^>]*(?:href|src)="(https:\/\/cdnjs\.[^"]+)"/g)].map((m) => m[1]);
  const hash = crypto.createHash('sha256');
  for (const f of files) hash.update(f).update(fs.readFileSync(path.join(dir, f === './' ? 'index.html' : f)));
  hash.update(JSON.stringify(later));
  const fill = { LATER: JSON.stringify(later), FIRST: JSON.stringify(starters().filter((f) => later[f])), VERSION: hash.digest('hex').slice(0, 12), FILES: JSON.stringify(files), LIBS: JSON.stringify([...new Set(libs)]) };
  let sw = fs.readFileSync(path.join(ROOT, 'app/sw.js'), 'utf8');
  for (const [k, v] of Object.entries(fill)) sw = sw.replace('/*__' + k + '__*/', () => v);
  fs.writeFileSync(path.join(dir, 'sw.js'), sw);
  return ['index.html', 'sw.js', ...files.slice(1).map((f) => f.slice(2)), ...Object.keys(later)];
}

async function main() {
  const out = path.join(ROOT, 'dist/index.html');
  const r = await buildPage('src/main.js', out);
  for (const f of PACKS) copyPack(path.join(ROOT, 'dist'), f);
  const guns = path.join(ROOT, 'assets/guns');
  for (const f of fs.readdirSync(path.join(ROOT, 'dist'))) if (/^gun-\w+\.js$/.test(f)) fs.unlinkSync(path.join(ROOT, 'dist', f));
  if (fs.existsSync(guns)) for (const f of fs.readdirSync(guns)) if (/^gun-\w+\.js$/.test(f)) fs.copyFileSync(path.join(guns, f), path.join(ROOT, 'dist', f));
  const files = buildApp(path.join(ROOT, 'dist'));
  console.log('built dist/index.html', Math.round(r.bytes / 1024) + ' KB, with ' + files.slice(1).join(', '));
}
module.exports = { buildPage, buildApp, ROOT };
if (require.main === module) main().catch((e) => { console.error(e.errors ? e.errors.map((x) => `${x.location ? x.location.file + ':' + x.location.line + ' ' : ''}${x.text}`).join('\n') : e); process.exit(1); });
