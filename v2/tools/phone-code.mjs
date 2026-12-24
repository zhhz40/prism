// Reads the short code of a phone check (Settings, Phone check): node tools/phone-code.mjs PC-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
import { checkFrom, rowsOf } from '../src/client/check.js';
const r = checkFrom(process.argv.slice(2).join('')); if (!r) { console.log('That is not a phone check code (24 letters after PC, or one of them is wrong).'); process.exit(1); }
for (const x of rowsOf(r, true)) console.log(x.label.padEnd(16) + x.value + (x.mark === 'ok' ? '' : '   <- ' + x.mark));
console.log('\n' + JSON.stringify(r));
