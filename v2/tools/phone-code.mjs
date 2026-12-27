// Reads the short code of a phone check (Settings, Phone check): node tools/phone-code.mjs PC-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
// (eight letters more once a real-world match was played on the phone: how that one ran)
import { checkFrom, rowsOf, heldLine } from '../src/client/check.js';
const r = checkFrom(process.argv.slice(2).join('')); if (!r) { console.log('That is not a phone check code (24 or 32 letters after PC, or one of them is wrong).'); process.exit(1); }
for (const x of rowsOf(r, true)) console.log(x.label.padEnd(16) + x.value + (x.mark === 'ok' ? '' : '   <- ' + x.mark));
if (heldLine(r)) console.log('\n' + heldLine(r));
const l = r.last; if (l) console.log(`\nLast real-world match, ${l.secs} s${l.secs >= 330 ? ' or more' : ''}: ${l.first} pictures a second in the first ten seconds, ${l.end} at the end, ${['never held at 30', 'held at 30 for a while', 'held at 30 at the end'][l.held]}; picture step ${l.tier} of 6, warmth ${l.heat} of 5; camera ${l.w} x ${l.h}, ${l.cam} a second; a look of real cover ${l.cover} ms, of the finder ${l.find} ms (0: it did not look).`);
console.log('\n' + JSON.stringify(r));
