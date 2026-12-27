// Real cover on the screens (SPEC, the real room): the one question before a match in the real world, the thin line while its files come, the line in the
// lobby that asks for the floor look (in a match the HUD has it), and the row in Settings. What it is and does is in src/room/room.js; here are only words.
//   coverFirst(kit, then)   asks once if this phone can and has not been asked, and once more when the game has a better network than the one that is here (never over a match that runs), then goes on; then() always runs inside a tap, it may ask for the camera
//   makeCoverRow(kit)       the switch in Settings -> { el, set() }: set() paints what is true now
//   makeFloorAsk(h)         ring and words -> { el, set(part) }: part 0..1, or null when there is nothing to ask
//   makeLoadLine(h)         -> { el, set(load) }: load = { part } or null
export const FLOOR = 'Point at the floor and turn slowly';
const R = 9, ROUND = 2 * Math.PI * R;
/** A ring that fills. */
export const ringSvg = () => `<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="bk" cx="12" cy="12" r="${R}"/><circle cx="12" cy="12" r="${R}"/><circle class="on" cx="12" cy="12" r="${R}" stroke-dasharray="${ROUND.toFixed(1)}" stroke-dashoffset="${ROUND.toFixed(1)}"/></svg>`;
export const ringAt = (svg, part) => svg.lastChild.setAttribute('stroke-dashoffset', (ROUND * (1 - part)).toFixed(1));

export function coverFirst({ h, button, openModal, closeModal, room }, then, opener) {
  const q = room && room.offer(); if (!q) { then(); return; }
  openModal('cover', 'Real cover', (body, foot, m) => {
    body.append(h('p', { class: 'sc-p', text: q.again ? 'Real cover got better. It needs one new download of ' + q.size + '.' : 'Bots can hide behind your real sofa, walls and doors.' }),
      h('p', { class: 'sc-note', text: (q.again ? 'Real cover is off until it is here. You can play meanwhile.' : 'It needs one download of ' + q.size + '. You can play while it comes.') + ' Your camera picture stays on this phone.' }));
    m.onclose = () => room.answered();
    const go = (yes) => () => { room.answered(yes); closeModal(); if (yes) room.turnOn(); then(); }, get = button('Get it', { id: 'btnCoverGet', cls: 'sc-primary', on: go(true) });
    get.setAttribute('data-autofocus', ''); foot.append(button('Not now', { id: 'btnCoverNo', on: go(false) }), get);
  }, opener);
}

export function makeCoverRow({ toggle, room, label }) {
  const c = toggle({ label, hint: ' ', value: false, id: 'cfg-cover', onchange: (on) => { if (on) room.turnOn().then(set, set); else room.turnOff(); set(); } }), hint = c.el.querySelector('small');
  let was = ''; function set() { const a = room ? room.about() : { can: false, on: false, hint: 'Not on this phone.' }, key = a.hint + a.on + a.can; if (key === was && c.el.getAttribute('aria-checked') === String(a.on)) return; was = key; hint.textContent = a.hint; c.el.disabled = !a.can; c.set(a.on); }
  set(); if (room) room.learn().then(set); return { k: 'cover', el: c.el, set };
}

export function makeFloorAsk(h) {
  const ring = h('span', { class: 'rc-ring' }), el = h('div', { class: 'rc-ask', role: 'status', hidden: true }, ring, h('span', { text: FLOOR })); ring.innerHTML = ringSvg(); let was = -1;
  return { el, set(part) { const n = part === null ? -1 : Math.round(part * 60); if (n === was) return; was = n; el.hidden = n < 0; if (n >= 0) ringAt(ring.firstChild, n / 60); } };
}

export function makeLoadLine(h) {
  const bar = h('i'), text = h('span'), el = h('div', { class: 'rc-load', role: 'status', hidden: true }, text, h('b', {}, bar)); let was = -1;
  return { el, set(load) { const n = load ? Math.round(load.part * 100) : -1; if (n === was) return; was = n; el.hidden = n < 0; if (n >= 0) { text.textContent = 'Real cover ' + n + ' %'; bar.style.transform = `scaleX(${n / 100})`; } } };
}
