// The packed blasters in the real engine: node tools/shot.cjs demo/realgun.demo.js --steps ar-pulse,ads-pulse --query "world=ar&bg=room&q=2"
// Same steps as viewmodel-engine.demo.js; waits until the packs in assets/guns are in (copied beside the page by tools/realgun.sh).
import './viewmodel-engine.demo.js';
import { PACKED, IN_HAND, askPack, stepPacks } from '../src/render/gunpack.js';
import { realReady } from '../src/render/realgun.js';
import { Viewmodel } from '../src/render/viewmodel.js';
const want = (new URLSearchParams(location.search).get('guns') || 'pulse').split(','); Viewmodel._dbg.keep = want; want.forEach((w) => askPack(w));
Object.defineProperty(window, '__ready', { get: () => want.every((w) => realReady(w) || !(PACKED[w] || IN_HAND[w])), set() {}, configurable: true });
const step = setInterval(() => { if (window.__ready) clearInterval(step); else stepPacks(50, null); }, 16);
