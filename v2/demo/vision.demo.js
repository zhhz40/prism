// Person-detector demo: the fake camera fills the page, the detector looks at the middle of it.
// Steps: on (wait until the detector has an answer), lock (portrait page with the stage turned), zoom3 (aiming down sights).
import { View } from '../src/core/view.js';
import { Vision } from '../src/client/vision.js';

const stage = document.getElementById('stage'), cam = document.getElementById('cam'), hud = document.getElementById('hud');
View.init(stage);
document.body.classList.add('ar');
const box = document.createElement('div'); box.style.cssText = 'position:absolute;border:2px solid #7be36b;box-sizing:border-box;display:none;pointer-events:none';
const cross = document.createElement('div'); cross.style.cssText = 'position:absolute;left:50%;top:50%;width:18px;height:18px;margin:-9px 0 0 -9px;border:2px solid #fff;border-radius:50%;box-shadow:0 0 0 1px #000';
const label = document.createElement('div'); label.style.cssText = 'position:absolute;left:12px;top:12px;font:700 18px var(--mono);color:#fff;background:rgba(0,0,0,.6);padding:6px 10px';
hud.append(box, cross, label);
let zoom = 1, started = 0;
const ask = new URLSearchParams(location.search), slow = +(ask.get('slow') || 0), tall = +(ask.get('cam') || 720); if (slow) Vision.slowMs = slow;   // software GL in tests
const P = { state: 'boot', err: '' };

async function boot() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: tall * 16 / 9 }, height: { ideal: tall } }, audio: false });
    cam.srcObject = stream; cam.muted = true; cam.playsInline = true; await cam.play();
    started = performance.now();
    P.state = await Vision.start(cam);
  } catch (e) { P.state = 'error'; P.err = String(e && e.message || e); }
  window.__ready = true;
}
function frame() {
  const now = performance.now() / 1000;
  Vision.update(now, zoom);
  cam.style.transform = zoom > 1 ? 'scale(' + zoom + ')' : '';
  const b = Vision.box;
  box.style.display = b ? 'block' : 'none';
  if (b) { box.style.left = b.x + 'px'; box.style.top = b.y + 'px'; box.style.width = b.w + 'px'; box.style.height = b.h + 'px'; }
  label.textContent = 'vision ' + Vision.state + ' · seen ' + Vision.seen + ' · ' + Vision.where + ' ' + Vision.delegate + ' ' + Vision.ms.toFixed(0) + ' ms · passes ' + Vision.passes + ' · zoom ' + zoom;
  requestAnimationFrame(frame);
}
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
window.__step = async (name) => {
  if (name === 'lock') { View.setLock(true); await settle(2500); }
  else if (name === 'unlock') { View.setLock(false); await settle(2500); }
  else if (name === 'zoom3') { zoom = 3; await settle(3000); }
  else if (name === 'zoom1') { zoom = 1; await settle(3000); }
  else await settle(2500);
};
window.__info = () => ({ state: Vision.state, seen: Vision.seen, box: Vision.box && { x: Math.round(Vision.box.x), y: Math.round(Vision.box.y), w: Math.round(Vision.box.w), h: Math.round(Vision.box.h), score: +Vision.box.score.toFixed(2) }, last: Vision.last.map((d) => ({ x: +d.x.toFixed(2), y: +d.y.toFixed(2), w: +d.w.toFixed(2), h: +d.h.toFixed(2), s: +d.score.toFixed(2) })), why: Vision.why, ms: Math.round(Vision.ms), passes: Vision.passes, delegate: Vision.delegate, where: Vision.where, view: { w: View.w, h: View.h, rot: View.rot }, video: { w: cam.videoWidth, h: cam.videoHeight }, zoom, err: P.err, bootMs: Math.round(performance.now() - started) });
boot(); requestAnimationFrame(frame);
