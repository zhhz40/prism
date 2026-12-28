// Real cover on the screens (SPEC, the real room): the one question on the results of the first match in the real world, the thin line while its files come, the line in the
// lobby that asks for the floor look (in a match the HUD has it), and the row in Settings. What it is and does is in src/room/room.js; here are only words.
//   makeCoverCard(kit)      the question as a card -> el: once if this phone can and has not been asked, and once more when the game has a better network than the one that is here (call it only while room.offer() says so)
//   makeCoverRow(kit)       the switch in Settings -> { el, set() }: set() paints what is true now
//   makeFloorAsk(h)         ring and words -> { el, set(part) }: part 0..1, or null when there is nothing to ask
//   makeLoadLine(h)         -> { el, set(load) }: load = { part } or null
export const FLOOR = 'Point at the floor and turn slowly';
const R = 9, ROUND = 2 * Math.PI * R;
/** A ring that fills. */
export const ringSvg = () => `<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="bk" cx="12" cy="12" r="${R}"/><circle cx="12" cy="12" r="${R}"/><circle class="on" cx="12" cy="12" r="${R}" stroke-dasharray="${ROUND.toFixed(1)}" stroke-dashoffset="${ROUND.toFixed(1)}"/></svg>`;
export const ringAt = (svg, part) => svg.lastChild.setAttribute('stroke-dashoffset', (ROUND * (1 - part)).toFixed(1));

export function makeCoverCard({ h, button, room }) {
  const q = room.offer(), text = h('p', { class: 'sc-p' }), row = h('div', { class: 'sc-row' }), el = h('section', { class: 'sc-plate sc-cover-card', 'aria-label': 'Real cover' }, h('b', { text: q.again ? 'Real cover got better' : 'Real cover' }), text, row);
  text.textContent = (q.again ? 'One new download of ' : 'Bots hide behind your real sofa and walls. One download of ') + q.size.replace(' ', '\u00a0') + '. Your picture stays on this phone.';
  const go = (yes) => () => { room.answered(yes); if (yes) room.turnOn(); row.remove(); text.textContent = yes ? 'It is on its way. You can play meanwhile.' : 'You can switch it on in Settings.'; };
  row.append(button('Not now', { id: 'btnCoverNo', on: go(false) }), button('Get it', { id: 'btnCoverGet', on: go(true) }));
  return el;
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
