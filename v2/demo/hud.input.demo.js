// HUD x Input contract rig: the HUD demo with the real Input module reading the HUD's controls ([data-act], #stickZone)
// instead of the demo's stand-in pointer handlers. Play it on a phone, or let test/e2e/hud.cjs drive it with real touches.
//   node tools/shot.cjs demo/hud.input.demo.js --steps play
import './hud.demo.js';
import { Input } from '../src/client/input.js';

window.__demo.useInput(Input);
window.__demo.Input = Input;
