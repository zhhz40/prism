// Prism Tag - "What colour is your top?" (SPEC 15.3): with three people or more in the lobby every player is asked once an evening. Eight fields and "Skip". Only the number of the field goes to the friends' phones, which tell by it who
// is who in the picture (client/tops.js).
import { Tops } from '../client/tops.js';

const FIELD = [['#1b1c1f', '#fff'], ['#f4f4f0', '#111'], ['#8f949a', '#111'], ['#c4262c', '#fff'], ['linear-gradient(115deg, #f6c91f 52%, #f2851d 52%)', '#111'], ['#2c8442', '#fff'], ['#2458c4', '#fff'], ['linear-gradient(115deg, #f48abb 52%, #a76bd0 52%)', '#111']];

/** ui: {h, button, openModal, closeModal}; o: {opener, say (after an answer), skip (is it a "no" when the sheet is closed without one?)}. */
export function openTop(ui, o = {}) {
  const { h, button, openModal, closeModal } = ui, mine = Tops.mine(); let said = false;
  const answer = (c) => () => { said = true; Tops.say(c); closeModal(); if (o.say) o.say(c); };
  const m = openModal('top', 'What colour is your top?', (body, foot) => {
    body.append(h('div', { class: 'sc-tops', role: 'group', 'aria-label': 'Colours' }, FIELD.map(([back, ink], i) => {
      const b = h('button', { type: 'button', class: 'sc-topc' + (i === mine ? ' is-on' : ''), 'data-top': String(i), 'aria-pressed': String(i === mine), text: Tops.names[i] });
      b.style.background = back; b.style.color = ink; b.addEventListener('click', answer(i)); return b;
    })));
    foot.append(h('p', { class: 'sc-hint', text: 'So the game can tell you apart.' }), button('Skip', { id: 'btnTopSkip', snd: 'ui_back', on: answer(-1) }));
  }, o.opener);
  m.onclose = () => { if (!said && o.skip && o.skip()) Tops.say(-1); };
  return m;
}
