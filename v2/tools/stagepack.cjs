// The stage of the home screen as one script file: assets/stage/still.webp, aim.webp and assets/stage/gun-<id>.webp -> assets/stage-pack.js
//   node tools/stagepack.cjs
const fs = require('fs'), path = require('path'), DIR = path.join(__dirname, '..', 'assets', 'stage');
const url = (f) => 'data:image/webp;base64,' + fs.readFileSync(path.join(DIR, f)).toString('base64'), out = { still: url('still.webp'), aim: url('aim.webp'), guns: {} };
for (const f of fs.readdirSync(DIR)) { const m = /^gun-(\w+)\.webp$/.exec(f); if (m) out.guns[m[1]] = url(f); }
const js = 'window.PT_STAGE = ' + JSON.stringify(out) + ';\n';
fs.writeFileSync(path.join(DIR, '..', 'stage-pack.js'), js); console.log('assets/stage-pack.js', Math.round(js.length / 1024) + ' KB', Object.keys(out.guns).join(' '));
