// The phone check, opened from Settings on the home screen: twelve lines (and one about the last real-world match, once there was one) and a short code on one screen, made to be photographed. What is measured, and
// how, is in src/client/check.js. Nothing is sent anywhere; the foot of the page says so.
import { rowsOf, checkCode, heldLine, EMPTY } from '../client/check.js';

const LINES = { run: 'Turn slowly from left to right. About 20 seconds. The camera picture stays on this phone.', done: 'Nothing was sent. A picture of this screen is enough to show it to somebody.', sent: 'Nothing was sent.', copied: 'Copied.', kept: 'Copying is blocked here. Take a picture of the screen.' };
const SAID = { ok: 'good', meh: 'fair', bad: 'problem', wait: '' };                // the colour and the sign in words, for a screen reader
/** K: the DOM kit of screens.js (h, button, openModal). o: { run(say, stop) -> what was found or null, back(): to Settings, opener }. Call it from a tap. */
export function openCheck(K, o) {
  const { h } = K;
  return K.openModal('check', 'Phone check', (body, foot, m) => {
    let stop = null, code = '';
    const cells = rowsOf({ ...EMPTY, last: { first: 0, end: 0, held: 0 } }, false).map((r) => { const v = h('b', { class: 'ck-v', id: 'ck-' + r.k }), w = h('span', { class: 'ck-w' }), el = h('div', { class: 'ck-row' + (r.k === 'last' ? ' ck-last' : ''), hidden: r.k === 'last' }, h('span', { class: 'ck-k', text: r.label }), v, w); body.append(el); return { el, v, w }; });
    const say = h('p', { class: 'sc-hint ck-say', id: 'ckSay', role: 'status' }), num = h('b', { class: 'ck-code sc-mono', id: 'ckCode' }), bar = h('i', { class: 'ck-bar', 'aria-hidden': 'true' });
    const copy = K.button('Copy', { id: 'ckCopy', on: async () => { let ok = false; try { await navigator.clipboard.writeText(code); ok = true; } catch (e) { /* not allowed here */ } if (say.isConnected) say.textContent = ok ? LINES.copied : LINES.kept; } });
    const again = K.button('Check again', { id: 'ckAgain', on: () => begin() });
    const show = (r, done) => rowsOf(r, done).forEach((x, i) => { const c = cells[i]; if (c.el.hidden) c.el.hidden = false; if (c.v.textContent !== x.value) c.v.textContent = x.value; if (c.el.dataset.mark !== x.mark) { c.el.dataset.mark = x.mark; c.w.textContent = SAID[x.mark]; } });
    const halt = () => { if (!stop) return; stop.now = true; if (stop.end) stop.end(); };                       // the camera is let go now, not when it has opened at last
    function begin() {
      if (m.box.isConnected) m.box.focus({ preventScroll: true });                         // the button that was pressed goes away
      halt(); const my = stop = { now: false }; code = ''; num.textContent = ''; say.textContent = LINES.run; copy.hidden = again.hidden = true; m.box.dataset.busy = '1'; bar.style.transform = 'scaleX(0)';
      Promise.resolve(o.run((r, part) => { if (my.now) return; show(r, false); bar.style.transform = `scaleX(${part})`; }, my)).then((r) => {
        if (my.now || !r) return; show(r, true); code = checkCode(r); num.textContent = code; const why = r.help || heldLine(r); say.textContent = why ? why + ' ' + LINES.sent : LINES.done; copy.hidden = !code; again.hidden = false; delete m.box.dataset.busy;
      }, () => { if (!my.now) { say.textContent = 'The check stopped. Try again.'; again.hidden = false; delete m.box.dataset.busy; } });
    }
    const head = m.box.querySelector('.sc-modal-head');
    if (o.back) head.insertBefore(K.button('', { id: 'ckBack', cls: 'sh-back', icon: 'back', aria: 'Back to settings', snd: 'ui_back', on: o.back }), head.firstChild);
    foot.append(bar, h('div', { class: 'ck-foot' }, num, say), copy, again);
    m.esc = o.back ? () => { o.back(); return true; } : null;
    m.onclose = halt;
    begin();
  }, o.opener);
}
