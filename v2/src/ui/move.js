// "Move my progress", opened from Settings on an iPhone or iPad (SPEC 14.13): the way by hand, for when the icon on the
// Home Screen came up empty or the player has a new phone. One code to copy, one field to paste it into. The field is only
// there where a code can take the place of nothing (src/client/move.js decides).
import { Move, stepsFor } from '../client/move.js';

const HELP = { bad: 'That is not a whole code. Copy it again and paste all of it.', own: 'That code is older than what is here. Nothing was changed.' };
/** K: the DOM kit of screens.js. o: { installed, blank, stale (the browser has an older state for the Home Screen), again(), opener, back(), done() }. */
export function openMove(K, o) {
  const { h, button } = K;
  return K.openModal('move', 'Move my progress', (body, foot, m) => {
    const sum = Move.words(), say = h('p', { class: 'sc-hint mv-say', id: 'mvSay', role: 'status' });
    if (!o.blank) {
      const code = Move.code(), field = h('input', { class: 'sc-in sc-mono mv-code', id: 'mvCode', type: 'text', readonly: true, value: code, 'aria-label': 'Your code', 'data-1p-ignore': '' });
      field.addEventListener('focus', () => field.select());
      const copy = button('Copy code', { id: 'mvCopy', cls: 'sc-primary', on: async () => { let ok = false; try { await navigator.clipboard.writeText(code); ok = true; } catch (e) { /* not allowed here */ } if (!copy.isConnected) return; if (!ok) field.focus(); say.textContent = ok ? 'Copied.' : 'Copying is blocked here. The code is selected: copy it by hand.'; } });
      const icon = !o.installed && Move.goes();              // the icon brings it: the code is only for when it did not
      body.append(h('section', { class: 'sc-group' }, h('h3', { class: 'sc-h', text: 'Take it with you' }),
        !icon ? null : h('p', { class: 'sc-p', text: (o.stale ? 'Play full screen, from your Home Screen.' : stepsFor(navigator.userAgent || '')) + ' Your progress goes along: ' + sum + '.' }),
        !icon || !o.stale ? null : button('Show me how', { id: 'mvHow', on: o.again }),
        h('p', { class: 'sc-p', id: 'mvWhat', text: o.installed ? 'This code holds ' + sum + ', your weapons and your settings.' : !icon ? 'You have more than an icon on the Home Screen can carry. Copy this code, open the game there and paste it: Settings, Move my progress.' : 'If the game starts from nothing there, copy this code and paste it there: Settings, Move my progress.' }),
        h('div', { class: 'mv-row' }, field, copy),
        h('p', { class: 'sc-hint', id: 'mvOwn', text: 'Keep this code to yourself: whoever has it has your things.' })));
    }
    if (!Move.busy()) {
      const field = h('input', { class: 'sc-in sc-mono mv-code', id: 'mvIn', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'Paste your code', 'aria-label': 'Paste your code' });
      const use = () => { const r = Move.bring(field.value); if (r === 'came') o.done(); else say.textContent = HELP[r]; };
      field.addEventListener('keydown', (e) => { if (e.key === 'Enter') use(); });
      body.append(h('section', { class: 'sc-group' }, h('h3', { class: 'sc-h', text: 'Bring it here' }),
        h('p', { class: 'sc-p', text: 'Where you played before, open Settings, Move my progress, and tap Copy code. Then paste it here.' }),
        h('div', { class: 'mv-row' }, field, button('Use this code', { id: 'mvUse', cls: 'sc-primary', on: use }))));
    } else body.append(h('p', { class: 'sc-hint', text: 'A code only works where nobody has played yet, so nothing you have won is ever lost. From then on the two places are separate.' }));
    body.append(say);
    m.esc = o.back ? () => { o.back(); return true; } : null;
    if (o.back) { const head = m.box.querySelector('.sc-modal-head'); head.insertBefore(button('', { id: 'mvBack', cls: 'sh-back', icon: 'back', aria: 'Back to settings', snd: 'ui_back', on: o.back }), head.firstChild); }
  }, o.opener);
}
