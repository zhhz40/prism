// How good the bots of a match alone are (SPEC 6.3.1). Pure logic, runs in Node.
// The skill picked in the menu is where they start. From there they get better every time the player tags one and milder every time
// one of them tags him, so that he goes down about GROW.want times for every bot he tags, whoever he is. With friends, in Last
// Stand and while trying things out nothing of this runs: the bots stay what was picked.
import { oneLife } from './const.js';
import { clamp } from './util.js';

/** want: how often the player goes down for every bot he tags where it comes to rest, by the skill picked (a Rookie match is won
 *  20 to about 6, a Veteran one 20 to about 11, an Elite one is open) · step: how much one of his own goes counts, in skill levels ·
 *  reach: how far from the skill picked they go, down and up: far enough to meet him, never so far that the word in the menu is a
 *  lie · lo, hi: nor below a mild Rookie or above what BOT_LEVELS and TRAITS are drawn out to · keep: the share of it the next match starts with. */
export const GROW = { want: [0, 0.3, 0.55, 0.9], step: 0.16, reach: [1, 1], lo: 0.4, hi: 3.6, keep: 0.8 };

const picked = (level) => clamp(Math.round(Number(level)) || 2, 1, 3);
const held = (level, q) => clamp(q, Math.max(GROW.lo, level - GROW.reach[0]), Math.min(GROW.hi, level + GROW.reach[1]));
/** The bots' skill at the start of a match: { level: the skill picked, q: how good they are now, 1 = Rookie .. 3 = Elite, one, foes, mates }. from: how far off the skill picked the last match alone at it ended.
 *  one: one life each: nothing moves in the round itself, and its end counts (onRound). foes, mates: how many bots are against him and with him. */
export function newForm(level, from = 0, one = false, foes = 1, mates = 0) { const l = picked(level); return { level: l, q: held(l, l + (Number.isFinite(from) ? from : 0) * (one ? 1 : GROW.keep)), one, foes: Math.max(1, foes), mates }; }
/** How good a bot of this level is now: in a match of his own the player may have mixed them. */
export const skillAt = (form, level) => (level === form.level ? form.q : held(level, level + form.q - form.level));
/** The player tagged a bot. */
export function onTag(form) { if (!form.one) form.q = held(form.level, form.q + GROW.step * GROW.want[form.level]); }
/** A bot tagged the player. */
export function onDown(form) { if (!form.one) form.q = held(form.level, form.q - GROW.step); }
/** One life: a round is over in half a minute and tells only one thing, so it counts a lot: three in a row settle it. won, by the skill picked: a Rookie round is won four times in five where it comes to rest,
 *  a Veteran one three times in five, an Elite one every other time. */
export const ROUND = { lost: 0.45, won: [0, 0.11, 0.3, 0.45] };
/** The end of such a round. */
export function onRound(form, won) { if (form.one) form.q = held(form.level, form.q + (won ? ROUND.won[form.level] : -ROUND.lost)); }
/** How far off the skill picked it ended: what newForm takes the next time. */
export const offOf = (form) => Math.round((form.q - form.level) * 100) / 100;
/** What a match came to is kept for the next one in the same world, at the same skill, with as many lives. */
export const formKey = (set, level) => set.world + level + (oneLife(set) ? 'one' : '');
