// Two friends and nobody else: a duel. What the lobby, the play screen and the results say then, in names instead of teams (SPEC 15.9). Pure: no DOM, no state.
import { MODES, oneLife } from './const.js';

const real = (p) => !!p && !p.bot && !p.perk;
/** The other one, when `list` is I (id me) and one more real person and no bot. null = no duel. */
export function rival(list, me, mode) {
  const a = list.length === 2 && list.every(real) && !(MODES[mode] || MODES.ffa).coop ? list : null;
  return a && a.some((p) => p.id === me) ? a.find((p) => p.id !== me) : null;
}
/** What the two play for, in one line (SPEC 15.9). */
export const duelFor = (set) => (set.mode === 'zone' ? 'Stand in the marked zone to score. First to ' + MODES.zone.limit + '.' : oneLife(set) ? 'One life each.' : 'Most tags wins.');
/** How a duel ended: { title, line }, both with his name where one of the two says it. null = no duel, or there is nothing of its own to say (it was broken off). */
export function duelEnd(r, me) {
  const board = r.board || [], foe = rival(board, me, r.mode), w = r.winner || {}; if (!foe || r.reason === 'quit' || r.reason === 'lost') return null;
  const mine = board.find((b) => b.id === me), teams = (MODES[r.mode] || MODES.ffa).teams, won = !w.draw && (teams ? w.team === mine.team : w.id === me), ts = r.teamScore || {};
  if (r.reason === 'left') return w.draw ? null : { title: foe.name + ' left', line: '' };
  if (r.reason === 'last') {
    if (w.draw) return mine.d > 0 && foe.d > 0 ? { title: 'You got each other', line: '' } : null;
    if (won) return { title: foe.d > 0 ? (mine.k > 0 ? 'You got ' + foe.name : foe.name + ' is out') : foe.name + ' left', line: '' };
    return mine.d > 0 ? { title: foe.k > 0 ? foe.name + ' got you' : 'You are out', line: '' } : { title: 'Round over', line: foe.name + ' was still in.' };
  }
  const n = (b) => (teams ? ts[b.team] || 0 : b.k || 0);
  return { title: w.draw ? 'Draw' : won ? 'Victory' : 'Defeat', line: (r.reason === 'limit' ? '' : 'Time is up. ') + 'You ' + n(mine) + ', ' + foe.name + ' ' + n(foe) + '.' };
}
/** The last tag of a round, in the words of who reads it: "Mia got Omar", "You got Omar", "Mia got you". '' = nobody did it. */
export const lastTag = (by, to, me) => (!by || !to || by.id === to.id ? '' : (by.id === me ? 'You' : by.name) + ' got ' + (to.id === me ? 'you' : to.name));
