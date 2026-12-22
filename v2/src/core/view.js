// Stage size + "landscape lock". When lock is on and the real viewport is portrait, the whole #stage is
// rotated 90deg clockwise so the match always plays in landscape (works with rotation lock and in app webviews).
// READ-ONLY for module authors. Everyone must use View.w / View.h (never innerWidth) and View.point()/View.delta()
// for pointer maths. CSS inside #stage must use var(--vw)/var(--vh) and var(--sa-*) instead of vw/vh/env().
import { bus } from './bus.js';

export const View = {
  w: 0, h: 0,          // stage size in CSS px (after any rotation)
  rot: 0,              // 0 or 90
  lock: false,
  el: null,
  init(stageEl) {
    this.el = stageEl;
    const again = () => this.measure();
    window.addEventListener('resize', again);
    window.addEventListener('orientationchange', () => setTimeout(again, 120));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', again);
    this.measure();
  },
  /** Force landscape presentation (used from countdown until the match screen is left). */
  setLock(on) { this.lock = !!on; this.measure(); },
  measure() {
    const W = window.innerWidth || 1, H = window.innerHeight || 1;
    const rot = this.lock && H > W ? 90 : 0;
    const w = rot ? H : W, h = rot ? W : H;
    const changed = w !== this.w || h !== this.h || rot !== this.rot;
    this.w = w; this.h = h; this.rot = rot;
    const s = this.el && this.el.style;
    if (s) {
      s.width = w + 'px'; s.height = h + 'px';
      s.transform = rot ? 'translateX(' + W + 'px) rotate(90deg)' : 'none';
      s.setProperty('--vw', (w / 100) + 'px'); s.setProperty('--vh', (h / 100) + 'px');
      this.el.classList.toggle('rot90', !!rot);
      this.el.classList.toggle('portrait', h > w);
      this.el.classList.toggle('compact', h < 400);
      this.el.classList.toggle('narrow', w < 720);
    }
    if (changed) bus.emit('resize', { w, h, rot });
  },
  /** Real client coords -> stage coords. */
  point(cx, cy) { return this.rot ? { x: cy, y: (window.innerWidth || 1) - cx } : { x: cx, y: cy }; },
  /** Real pointer delta -> stage delta. */
  delta(dx, dy) { return this.rot ? { x: dy, y: -dx } : { x: dx, y: dy }; },
  /** Screen orientation angle to use for device sensors (90 when the stage is virtually rotated). */
  screenAngle() {
    if (this.rot) return 90;
    const o = window.screen && window.screen.orientation;
    if (o && typeof o.angle === 'number') return o.angle;
    return typeof window.orientation === 'number' ? window.orientation : 0;
  },
};
