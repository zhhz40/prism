// node build.cjs            -> dist/index.html (one self-contained page: css + bundled js inline; three.js from cdnjs)
// require('./build.cjs').buildPage(entry, outFile) is also used by tools/shot.cjs for module demos.
const esbuild = require('esbuild'), fs = require('fs'), path = require('path');
const ROOT = __dirname;
const CSS = ['base.css', 'screens.css', 'hud.css', 'pointers.css', 'shop.css'].filter((f) => fs.existsSync(path.join(ROOT, 'src/style', f)));

async function buildPage(entry, outFile) {
  const res = await esbuild.build({
    entryPoints: [path.resolve(ROOT, entry)], bundle: true, format: 'iife', write: false,
    target: ['es2019'], charset: 'utf8', legalComments: 'none', logLevel: 'silent',
  });
  const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = CSS.map((f) => fs.readFileSync(path.join(ROOT, 'src/style', f), 'utf8')).join('\n');
  const html = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8')
    .replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, html);
  return { bytes: Buffer.byteLength(html), warnings: res.warnings.length };
}

async function main() {
  const out = path.join(ROOT, 'dist/index.html');
  const r = await buildPage('src/main.js', out);
  const pack = path.join(ROOT, 'assets/audio-pack.js');
  if (fs.existsSync(pack)) fs.copyFileSync(pack, path.join(ROOT, 'dist/audio-pack.js'));
  console.log('built dist/index.html', Math.round(r.bytes / 1024) + ' KB');
}
module.exports = { buildPage, ROOT };
if (require.main === module) main().catch((e) => { console.error(e.errors ? e.errors.map((x) => `${x.location ? x.location.file + ':' + x.location.line + ' ' : ''}${x.text}`).join('\n') : e); process.exit(1); });
