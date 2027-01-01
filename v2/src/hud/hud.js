// Prism Tag v2 — in-match HUD and touch controls (SPEC 6.12, the thin look and its places: SPEC 13.18).
// The whole DOM is built once inside #hud; update() then writes only the values that changed.
// Input reads the controls through [data-act] (fire | ads | reload | slot:0 | slot:1 | slot:2 | pause | board | g:<gadget>).
import { WEAPONS, GADGETS, GADGET_IDS, MODES, MODE_IDS, RULES, TEAM, HOSTILE, FRIENDLY, DROPS, BOT_LEVELS, LINES, STREAKS, MARKS, BOOSTS, REACH,
  END_MOMENT, FIRST_WAVE, oneLife, spaceOf, bossOf, BOSSES, PERKS, PERK_IDS, PICK_S, SIMPLE_GADGET, AT_SPOT } from '../core/const.js';
import { G, isFoe, gunOf, unplaced } from '../core/state.js';
import { CASH } from '../core/economy.js';
import { duelEnd, duelFor, lastTag, rival } from '../core/duel.js';
import { bus } from '../core/bus.js';
import { View } from '../core/view.js';
import { ARENA, canSee } from '../core/arena.js';
import { DEG, clamp, angDiff, bearing, fmtClock, located } from '../core/util.js';
import { calmer, newCover, coverMore, coverStep } from '../core/calm.js';
import { Lock, markScale } from '../render/lock.js';
import { Who } from '../client/stands.js';
import { noneOfUs } from '../client/dress.js';
import { Where } from '../client/whereis.js';
import { passed } from '../client/sights.js';
import { FLOOR, ringSvg, ringAt } from '../ui/realcover.js';
import { GUN_ICON } from './gunicons.js';
import { drawCross, OPEN_MAX } from './cross.js';
import { drawScope } from './scopes.js';
import { inkOf } from './ink.js';
import { arcAt, edges } from './arcs.js';

const TAU = Math.PI * 2;
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const ARCS = 2, FEED = 4, ALERTS = 4, ROWS = 8, CHIPS = 6, QUEUE = 4;
const SIM_RANGE = 34, AR_RANGE = 48;          // radar radius in metres; out there it grows for an opponent it shows further away:
/** How far the radar of the real world looks (m) when the furthest opponent on it stands `far` metres away. */
export const radarReach = (far) => clamp(far * 1.12, AR_RANGE, REACH);
/** ... from one drawing to the next, dt seconds later: it opens at once and closes over many seconds, or a friend beside me would slide in and out with every shot from afar. */
export const radarStep = (reach, far, dt = 1 / 30) => { const to = radarReach(far); return reach + (to - reach) * (1 - Math.exp(-dt * (to > reach ? 4.9 : 0.15))); };
const MARKS_OUT = 4, OUT_SAID = 0.8, NAME_SAID = 1.4, BACK_SAID = 1.2, GO_SAID = 0.4, PULSE_GAP = 0.5;     // marks over people who are out; seconds the word of a tag stands, of one with a person's name in it, of somebody back in, of "Go"; no two hit flashes closer than this
const AIM_NEW = 0.6, AIM_HIT = 1.1;           // seconds the thin health line under the dot stands for somebody new in the sights, and after their health has changed
const GPS_OFF = 20;                           // degrees: over somebody the camera does not see now the mark stands only where GPS points better than this
const FEED_LIFE = 7, SEEN_RANGE = 30, SHOT_PING = 2;
const PIPS = RULES.maxPlayers, OUT_CARD = 3.5, IN_NAMES = 4, BOSS_TIP = 6;      // one-life pips a side; seconds the out card stays up; names of those still in; seconds the boss hint stays up
const TICKS = 10, NOTE_ROWS = 3, TAG_ROWS = 2, GEAR_KEY = 4;      // parts of the ammo bar; lines the simple screen's notes corner holds, and how many of them may be tags
const LOW_AMMO = 0.2, LOW_SAID = 1.6, STATUS_READ = 6;     // share of a magazine that is low; seconds a word is read that comes once a match; seconds a status note stands in play
const HP_STEPS = [0.6, 0.35, 0.18];           // share of full health under which the read-out turns amber, orange, red
const INK = '#eef1f3', HOT = '#e9d5a4', WARN = '#f3c33c';
const GAD_SIDE = { shield: 'm', flash: 'm', turret: 'm', nade: 'a', rocket: 'a', strike: 'a' };
const SRC_NAME = { nade: 'Grenade', rocket: 'Rocket', turret: 'Turret', strike: 'Airstrike' };
const WHY = { tag: 'Tag', kill: 'Tag', assist: 'Assist', zone: 'Zone', wave: 'Wave' };
const QUIET_ENERGY = { tick: 1, time: 1, regen: 1, passive: 1, alive: 1, drop: 1, pickup: 1, cell: 1 };
const DROP_NOTE = { energy: ['Energy cell', ''], health: ['Med kit', 'health restored'], overcharge: ['Overcharge', 'damage up'] };
const DROP_ICON = { energy: 'bolt', health: 'plus', overcharge: 'over' };
const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'];
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const STREAK_LINES = {}; STREAKS.forEach((s) => { STREAK_LINES[s.line] = 1; });
// Announcer lines that are only heard (SPEC 13.17): the screen already shows them - the count, a banner (streak, boss,
// upgrade, pick), the grenade alert, the hit arc, the feed, the "caught by" card, the drop note, the health bar.
const SPOKEN_ONLY = { ...STREAK_LINES };
['three', 'two', 'one', 'go', 'first', 'perk', 'nade_near', 'nade_out', 'flash_out', 'out', 'behind', 'side_l', 'side_r', 'low_hp', 'low_hp_solo', 'mate_down',
  'foe_down', 'overcharge', 'clutch', 'flawless'].forEach((l) => { SPOKEN_ONLY[l] = 1; });
BOSSES.forEach((b) => { SPOKEN_ONLY['boss_' + b.id] = 1; });
PERK_IDS.forEach((id) => { SPOKEN_ONLY['perk_' + id] = 1; });
const own = (o, k) => (typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);

// ---------------------------------------------------------------- icons (original stencil glyphs, one sprite)
const SYM = {
  shield: ['0 0 24 24', '<path d="M11 2.6 4 5.2V11c0 5 2.9 8.6 7 10.4zM13 2.6l7 2.6V11c0 5-2.9 8.6-7 10.4z"/>'],
  flash: ['0 0 24 24', '<path fill-rule="evenodd" d="M22 12l-5.9 1.7 3 5.4-5.4-3L12 22l-1.7-5.9-5.4 3 3-5.4L2 12l5.9-1.7-3-5.4 5.4 3L12 2l1.7 5.9 5.4-3-3 5.4zM12 9.8a2.2 2.2 0 100 4.4 2.2 2.2 0 000-4.4z"/>'],
  nade: ['0 0 24 24', '<path d="M5.26 13.6a6.8 6.8 0 0113.48 0zM5.26 15.4a6.8 6.8 0 0013.48 0zM9.4 4.4h4.6V7H9.4zM15 4.4l4.3 1.8v4.4h-1.8V7.4L15 6.4z"/><circle cx="6.4" cy="5.4" r="1.9" fill="none" stroke="currentColor" stroke-width="1.3"/>'],
  rocket: ['0 0 24 24', '<g transform="rotate(-45 12 12)"><path d="M5.6 9.8h4v4.4h-4zM10.8 9.8h5v4.4h-5zM17 9.4l5.6 2.6-5.6 2.6zM5.6 8.8 2.4 5.4v3.2l1.9 1.2zM5.6 15.2l-3.2 3.4v-3.2l1.9-1.2zM1 11.1h3.4v1.8H1z"/></g>'],
  turret: ['0 0 24 24', '<path d="M5.4 5h8.3l2 2v3.8H5.4zM16.9 6.8h5.5v2.3h-5.5zM9.6 11.9h3v2.1h-3z"/><path d="M11.1 14.6 5.2 21.2M11.1 15v6.6M11.1 14.6l5.9 6.6" fill="none" stroke="currentColor" stroke-width="1.9"/>'],
  strike: ['0 0 24 24', '<path d="M5.4 2.2h2.2v5.9l1.7-.1-2.8 4.3-2.8-4.3 1.7.1zM10.9 4.4h2.2v7.1l1.7-.1-2.8 4.4-2.8-4.4 1.7.1zM16.4 2.2h2.2v5.9l1.7-.1-2.8 4.3-2.8-4.3 1.7.1z"/><ellipse cx="12" cy="19.4" rx="8.8" ry="2.6" fill="none" stroke="currentColor" stroke-width="1.6"/>'],
  reload: ['0 0 24 24', '<path d="M19.4 12a7.4 7.4 0 11-2.9-5.9" fill="none" stroke="currentColor" stroke-width="2.3"/><path d="M20.9 9.3 18.6 2.4 13.4 8.8z"/>'],
  swapar: ['0 0 24 24', '<path d="M3 8.5h15M14.2 4.6l4 3.9-4 3.9M21 15.5H6M9.8 11.6l-4 3.9 4 3.9" fill="none" stroke="currentColor" stroke-width="2"/>'],
  pause: ['0 0 24 24', '<path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z"/>'],
  board: ['0 0 24 24', '<path d="M3.5 12h5v8.5h-5zM9.5 4.5h5v16h-5zM15.5 14.5h5v6h-5z"/>'],
  cash: ['0 0 24 24', '<path fill-rule="evenodd" d="M12 2.2a9.8 9.8 0 110 19.6 9.8 9.8 0 010-19.6zm0 2.6a7.2 7.2 0 100 14.4 7.2 7.2 0 000-14.4z"/><path d="M10.8 7.2h2.4v9.6h-2.4z"/>'],
  bolt: ['0 0 24 24', '<path d="M13.6 1.5 4.6 13.6h5.9L9 22.5l10.4-13h-6.3z"/>'],
  plus: ['0 0 24 24', '<path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z"/>'],
  over: ['0 0 24 24', '<path d="M12 3l8 8h-5l-3-3-3 3H4zM12 12l8 8h-5l-3-3-3 3H4z"/>'],
  head: ['0 0 24 24', '<circle cx="12" cy="7.4" r="4.6"/><path d="M3.4 21.6c0-5 3.7-8.2 8.6-8.2s8.6 3.2 8.6 8.2z"/>'],
  nav: ['0 0 24 24', '<path d="M12 2.5 20 20l-8-4.2L4 20z"/>'],
  auto: ['0 0 24 12', '<path d="M1 0h4v12H1zM8 0h4v12H8zM15 2h3v8h-3zM20 4h3v4h-3z"/>'],
  burst: ['0 0 24 12', '<path d="M1 0h4v12H1zM8 0h4v12H8zM15 0h4v12h-4z"/>'],
};
// the flat pictures of the blasters (SPEC 14.8): one symbol each
for (const id of Object.keys(GUN_ICON)) SYM[id] = [`0 0 ${GUN_ICON[id].w} ${GUN_ICON[id].h}`, `<path fill-rule="evenodd" d="${GUN_ICON[id].d}"/>`];
const gunSym = (id) => (GUN_ICON[id] ? id : 'pulse');
const sprite = () => '<svg class="h-sprite" aria-hidden="true"><defs>'
  + Object.keys(SYM).map((k) => `<symbol id="hi-${k}" viewBox="${SYM[k][0]}" overflow="visible">${SYM[k][1].replace(/stroke-width="([\d.]+)"/g, 'style="stroke-width:calc($1px + var(--e, 0px))"')}</symbol>`).join('') + '</defs></svg>';
// a glyph is drawn twice: first as its own dark edge (.h-bk, a wider stroke), then itself. No filter: that would have to be worked out again at every redraw
const ic = (id, cls) => `<svg class="h-ic${cls ? ' ' + cls : ''}" aria-hidden="true"><use class="h-bk" href="#hi-${id}"/><use href="#hi-${id}"/></svg>`;

// ---------------------------------------------------------------- template (built once)
const btn = (act, cls, label, inner) => `<button type="button" tabindex="-1" class="${cls}" data-act="${act}" aria-label="${label}">${inner}</button>`;
// The ring of a button is a thin stroke the CSS draws; this arc only shows progress on it (a reload, a gadget's charge).
const ring = (r) => `<svg class="h-rg" viewBox="0 0 50 50" aria-hidden="true"><circle class="h-pg" cx="25" cy="25" r="${r}" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg>`;
const word = (t) => `<span class="h-wd">${t}</span>`;

function tplFx() {
  const arc = '<svg viewBox="0 0 120 34" aria-hidden="true"><path d="M4 33Q60-16 116 33Q60 9 4 33z"/></svg>';
  return '<div class="h-fx" aria-hidden="true"><div class="h-dim"></div>'
    + '<div class="h-scope" id="hudScope"><i class="h-frame"></i><div class="h-glass"><canvas id="hudLines"></canvas></div><div class="h-glass"><canvas id="hudTube"></canvas></div>'
    + '<div class="h-scope-rd"><b id="hudScopeX"></b><span class="h-steps"><i></i><i></i></span><span id="hudScopeM"></span></div></div>'
    + '<div class="h-low" id="hudLow"></div><div class="h-hurt" id="hudHurt"></div><div class="h-off"></div><div class="h-wink" id="hudWink"></div><div class="h-in-l" id="hudInL"></div><div class="h-blind" id="hudBlind"></div>'
    + `<div class="h-arcs" id="hudArcs">${('<i class="h-arc">' + arc + '</i>').repeat(ARCS)}<i class="h-arc is-warn" id="hudWarnArc">${arc}</i></div></div>`;
}
function tplMid() {
  const mark = '<div class="h-om"><span class="h-om-in"><span class="h-om-n"></span><span class="h-om-b"><b></b><i></i><em class="h-om-g"></em></span><svg viewBox="0 0 16 8" aria-hidden="true"><path d="M0 0h16L8 8z"/></svg></span></div>';
  return `<div class="h-oms" id="hudOuts" aria-hidden="true">${mark.repeat(MARKS_OUT)}</div>`
    + '<div class="h-cross" id="hudCross"><canvas id="hudMarks"></canvas>'
    + '<svg class="h-rl" viewBox="0 0 60 60" aria-hidden="true"><circle class="h-rl-bk" cx="30" cy="30" r="27"/><circle class="h-rl-bg" cx="30" cy="30" r="27"/><circle class="h-rl-fg" id="hudReload" cx="30" cy="30" r="27" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg></div>'
    + '<div class="h-hit" id="hudHit"><i></i><i></i><i></i><i></i><b></b></div>'
    + '<div class="h-target" id="hudTarget" data-block="target"><span class="h-nm"></span><span class="h-bar"><i></i></span><span class="h-m"></span></div>'
    + `<div class="h-alert" id="hudAlert" data-block="alert"><i class="h-stripe"></i>${ic('nade', 'h-gl')}<span class="h-t"></span><b class="h-m"></b>${ic('nav', 'h-dir')}<i class="h-tm"></i></div>`
    + `<div class="h-confirm" id="hudConfirm" data-block="confirm"><b></b><i>OUT</i>${ic('head', 'h-hd')}<em></em></div>`
    + '<div class="h-prompt" id="hudPrompt" data-block="prompt"><kbd></kbd><i class="rc-ring">' + ringSvg() + '</i><span></span></div>'
    + '<div class="h-say" id="hudSay" data-block="say"></div>'
    + '<div class="h-banner" id="hudBanner" data-block="banner"><b></b><i></i></div>'
    + '<div class="h-pick" id="hudPick" data-block="pick"><b>Pick an upgrade</b><span class="h-sub">Tag one to take it<em id="hudPickN"></em></span><span class="h-bar"><i id="hudPickBar"></i></span></div>'
    + `<div class="h-boss" id="hudBoss" data-block="boss"><span class="h-row"><b id="hudBossName"></b><em>${ic('head')}Aim for the head</em></span><span class="h-bar"><i id="hudBossFill"></i></span></div>`
    + `<div class="h-toast" id="hudToast" data-block="toast">${ic('bolt', 'h-gl')}<b></b><span></span><em></em></div>`;
}
function tplTop() {
  const col = (lab, val) => `<span class="h-col"><span class="h-lab">${lab}</span>${val}</span>`;
  const team = (t) => `<span class="h-col"><span class="h-tn h-t${t}" id="hudT${t}Name">${TEAM[t].name}</span><span class="h-tbar h-t${t}"><i id="hudB${t}"></i></span>`
    + `<span class="h-ins h-t${t}" id="hudIn${t}">${'<i></i>'.repeat(PIPS)}</span></span>`;
  const lives = '<i></i>'.repeat(MODES.horde.lives);
  return '<div class="h-top"><div class="h-score" id="hudScore" data-block="score">'
    + `<div class="h-side h-sl h-m-ffa">${col('Rank', '<b class="h-val h-rank" id="hudFfaRank">1st</b>')}${col('<span class="h-you">You</span><span class="h-full">Tags</span>', '<b class="h-val" id="hudFfaTags">0</b>')}</div>`
    + `<div class="h-side h-sl h-m-team">${team(1)}<b class="h-big h-t1" id="hudT1">0</b></div>`
    + `<div class="h-side h-sl h-m-horde">${col('Lives', `<span class="h-lives" id="hudLives">${lives}</span>`)}${col('Wave', '<b class="h-val" id="hudWave">1</b>')}</div>`
    + '<div class="h-mid"><b class="h-clock" id="hudClock">0:00</b><span class="h-cap" id="hudCap"></span>'
    + '<span class="h-zone" id="hudZone"><i class="h-own"></i><i class="h-pip"></i><i class="h-pip"></i><i class="h-pip"></i><i class="h-pip"></i></span></div>'
    + `<div class="h-side h-sr h-m-ffa">${col('<span id="hudFfaLab">Leader</span>', '<span class="h-riv"><span id="hudFfaRival"></span><b class="h-val" id="hudFfaRivalTags"></b></span>')}</div>`
    + `<div class="h-side h-sr h-m-one" id="hudIn">${col('In', '<b class="h-val" id="hudInN">0</b>')}</div>`
    + `<div class="h-side h-sr h-m-team"><b class="h-big h-t2" id="hudT2">0</b>${team(2)}</div>`
    + `<div class="h-side h-sr h-m-horde">${col('<span id="hudLeftLab">Bots</span>', '<b class="h-val" id="hudLeft">0</b>')}</div>`
    + '</div><b class="h-try" id="hudTry"></b><span class="h-noheal" id="hudNoHeal" data-block="noheal">No healing</span>'
    + '<div class="h-compass" data-block="compass"><canvas id="hudTape"></canvas><i class="h-caret"></i></div></div>';
}
function tplCorners() {
  const line = `<div class="h-kl"><span class="h-nm"></span>${ic(gunSym('pulse'), 'h-gl')}${ic('head', 'h-hd')}<span class="h-nm"></span></div>`;
  const sys = (act, label) => btn(act, 'h-sbtn', label, ic(act));
  return '<div class="h-radar h-sm" id="hudRadar" data-block="radar"><canvas></canvas></div>'
    + `<div class="h-chips h-sm" id="hudChips" data-block="chips">${'<div class="h-chip"><i></i><span></span></div>'.repeat(CHIPS)}<div class="h-perks" id="hudPerks">`
    + PERK_IDS.map((id) => `<span class="h-perk" data-perk="${id}" style="--tint:${inkOf(PERKS[id].tint)}"><span>${PERKS[id].name}</span><b></b></span>`).join('') + '</div></div>'
    + `<div class="h-sys h-sa">${sys('board', 'Scores')}${sys('pause', 'Pause')}</div>`
    + `<div class="h-feed h-sa" id="hudFeed" data-block="feed">${line.repeat(FEED)}</div>`;
}
function tplDash() {
  return '<div class="h-dash" id="hudDash"><div class="h-vitals" id="hudVitals" data-block="vitals"><b id="hudHp">100</b>' + ic('shield', 'h-guard')
    + '<div class="h-hpw"><span class="h-shn" id="hudShieldN"></span><div class="h-shb"><i id="hudShield"></i></div>'
    + '<div class="h-hpb"><i class="h-trail" id="hudHpTrail"></i><i class="h-fill" id="hudHpFill"></i><i class="h-flash" id="hudHpFlash"></i>' + ic('plus', 'h-heal') + '</div></div>'
    + `<span class="h-en">${ic('bolt')}<span id="hudEnergyN">0</span></span><div class="h-cells" id="hudEnergy">${'<i></i>'.repeat(RULES.energyMax)}</div></div>`
    + `<div class="h-ammo" id="hudAmmo" data-block="ammo">${ic(gunSym('pulse'), 'h-gun')}<div class="h-mag"><b id="hudMag">0</b><span class="h-mm">${ic('auto', 'h-md')}<span id="hudMagMax">/0</span></span></div>`
    + `<div class="h-tks" id="hudTicks">${'<i></i>'.repeat(TICKS)}</div>`
    + `<i class="h-mkt" id="hudMarkTag"></i><span class="h-wn"><span id="hudWeapon"></span><i class="h-mk" id="hudMark"></i></span><span class="h-alt">${ic(gunSym('scatter'))}<span id="hudAltMag">0</span></span><i class="h-rbar" id="hudAmmoBar"></i></div></div>`;
}
function tplControls() {
  let gadgets = '';
  GADGET_IDS.forEach((id, i) => {
    const g = GADGETS[id];
    gadgets += btn('g:' + id, `h-btn h-gad h-g-${id} h-s${GAD_SIDE[id]}`, `${g.name}, ${g.cost} energy`,
      `${ring(24.2)}${ic(id)}<span class="h-cost">${g.cost}</span><kbd class="h-key">${i + GEAR_KEY}</kbd>`).replace('<button ', `<button style="--i:${GADGET_IDS.length - 1 - i}" `);
  });
  // the places: two blasters and the blade. A tap on another one switches, holding the one in hand shows it off (input.js)
  const slot = (i) => btn('slot:' + i, 'h-slot', '', `${ic(gunSym(i > 1 ? 'edge' : 'pulse'))}<span></span><kbd class="h-key">${i + 1}</kbd>`);
  const key = (k, t) => `<span><kbd>${k}</kbd>${t}</span>`;
  return btn('fire', 'h-btn h-fire h-sa', 'Fire', word('Fire'))
    + btn('ads', 'h-btn h-ads h-sa', 'Scope', word('Scope'))
    + btn('reload', 'h-btn h-reload h-sa', 'Reload', ring(24.2) + ic('reload'))
    + `<div class="h-slots h-sa" id="hudSlots">${slot(0)}${slot(1)}${slot(2)}</div><div class="h-name" id="hudName" data-block="name"><b></b><span></span></div>`
    + gadgets
    + `<div class="h-keys h-k1" data-block="keys">${key('WASD', 'Move')}${key('Tab', 'Scores')}${key('Esc', 'Pause')}</div>`
    + `<div class="h-keys h-k2" data-block="keys2">${key('LMB', 'Fire')}${key('RMB', 'Aim')}${key('R', 'Reload')}${key('Q', 'Last used')}${key('F', 'Look')}</div>`;
}
function tplOverlays() {
  const th = '<div class="h-bd-th"><span class="h-tn"><span></span><b></b></span><em>Tags</em><em>Downs</em><em>Assists</em><em>Score</em></div>';
  const row = '<div class="h-bd-row"><i class="h-rk"></i><span class="h-nm"><span></span><em></em></span><b></b><b></b><b></b><b class="h-sc"></b></div>';
  const tab = `<div class="h-bd-tab">${th}${row.repeat(ROWS)}</div>`;
  return '<div class="h-respawn" id="hudRespawn" data-block="respawn"><b class="h-out" id="hudRsOut">You are out</b>'
    + '<span class="h-who"><span class="h-lab" id="hudRsLab">Caught by</span><b class="h-by" id="hudRsBy"></b></span>'
    + `<span class="h-how">${ic(gunSym('pulse'), 'h-gl')}<span id="hudRsHow"></span><em>Headshot</em></span>`
    + '<span class="h-in"><span id="hudRsInLab">Back in</span><b id="hudRsN">0</b></span><span class="h-bar"><i id="hudRsBar"></i></span><span class="h-too" id="hudRsToo"></span></div>'
    + '<div class="h-count" id="hudCount"><b></b></div>'
    + '<div class="h-brief" id="hudBrief" data-block="brief"><b></b><span></span><em></em></div>'
    + '<div class="h-end" id="hudEnd" data-block="end"><b id="hudEndT"></b><span id="hudEndS"></span></div>'
    + `<div class="h-board" id="hudBoard"><div class="h-bd-head"><b></b><span></span><i></i></div><div class="h-bd-tabs">${tab}${tab}</div><div class="h-bd-foot"></div></div>`;
}

// ---------------------------------------------------------------- state
let ctx = null, root = null;
const el = {};
const gad = [], gadById = {};      // {id, cost, btn, arc, state, prog, from, until, total}
const arcs = [];                   // damage direction: {node, on, yaw, t0, dur, k, rot, op}
const alerts = [];                 // incoming explosives: {on, g, x, z, r, total, until}
const feed = [];                   // oldest first: {by, to, byRel, toRel, icon, sq, head, mine, t}
const outs = [];                   // marks over real people who are out: {node, in, nm, w, sec, safe, id, back, met (their guard was seen), until, n, x, y, far (m), on}
const queue = [];                  // pending toasts (ring): {icon, val, text}
const seenAt = new Map();          // foe id -> last time it stood in my view cone
const plist = [], bufA = [], bufB = [];
const rd = { g: null, c: 0, R: 0, k: 1, d: 1, sn: 0, cs: 1, bx: 0, by: 0, out: false, far: 0 };
const AT = [0, 0, 0];
const S = {};

function freshState() {
  Object.assign(S, {
    layout: true, short: false, chipW: -1, feedMax: FEED, mode: '', friend: '', foe: '', hfov: 45, drones: 0, myTurret: false,
    slowAt: 0, sightAt: 0, reach: AR_RANGE,
    cross: 0, open: -1, scope: -1, scopeM: -2, scopeX: '', scopeId: '', zoomStep: -1, swX: 0, swY: 0, qx: 0, qy: 0, lookX: 0, lookY: 0, step: 0, dpr: 1,
    hp: -1, trail: 0, trailQ: -1, trailHold: 0, shield: -1, energy: -1,
    weapon: '', gun: null, melee: false, boostAt: 0, alt: '', mag: -1, altMag: -1, reload: -2, low: false, tkN: 0, lit: -1, hpLv: -1, rows: -1, feedCap: FEED,
    lowUntil: 0, lowSaid: false, hpUntil: 0, hpSaid: false, streak: null, waved: false, noteKey: '', noteUntil: 0,
    cover: newCover(), blind: -1,
    tgtId: null, tgtHp: -1, tgtM: -1, tgtKind: '', tgtUntil: 0, confirmUntil: 0, tagName: '', tagWho: '', tagN: 0, tagCash: 0, mayAt: 0, mayQuiet: 0, buzz: null, hurtAt: -9, myK: -1, sumT: -1, lockOut: null, late: '', lateUntil: 0, lateAt: -9, outSaid: false, chanceAt: -9, too: '',
    promptKind: '', needUntil: 0, needTxt: '', learnUntil: 0, sightN: 0, pullAt: -9, sightUntil: 0, sightQuiet: 0, foundAt: -99, shotAt: -9, aimAt: -9, noteAt: -9, ring: -1, wroteNew: false,
    alertIdx: -1, alertM: -1, alertTm: -1, alertRot: 999, warnRot: 999, warnOn: false,
    clock: -1, respawnN: -1, respawnBar: -1, cdN: -99, goUntil: 0, killer: null, offer: false,
    b1: -1, b2: -1, boardOn: false, qHead: 0, qLen: 0, toastUntil: 0, toastAt: 0, newsAt: -9, sayNext: '',
    one: false, inN: 0, in1: 0, in2: 0, sz1: 0, sz2: 0, downAt: 0, watch: false, endAt: 0,
    bossId: null, bossHp: -1, bossSeen: false, tipUntil: 0, pickN: -1, pickBar: -1, perkN: 0, chipMax: CHIPS,
  });
}

// ---------------------------------------------------------------- write-on-change helpers
function put(node, v) { if (node._t !== v) { node._t = v; node.textContent = v; } }
function flag(node, name, on) {
  const k = node._k || (node._k = {}); on = !!on;
  if (k[name] === on) return false;
  k[name] = on; node.classList.toggle(name, on); return true;
}
function attr(node, name, v) { const k = node._a || (node._a = {}); if (k[name] !== v) { k[name] = v; node.setAttribute(name, v); } }
function use(node, id) { if (node._u !== id) { node._u = id; node.setAttribute('href', '#hi-' + id); node.nextSibling.setAttribute('href', '#hi-' + id); } }      // the edge and the glyph
const running = new WeakMap();
function play(node, frames, ms, easing) {
  if (!node.animate) return;
  if (calmer()) frames = frames.map(({ transform, ...f }) => f);       // reduced motion: it still appears and goes, nothing moves
  const old = running.get(node); if (old) old.cancel();
  running.set(node, node.animate(frames, { duration: ms, easing: easing || 'ease-out' }));
}
const KF = {
  hit: [{ opacity: 1, transform: 'scale(1.18)' }, { opacity: 1, transform: 'scale(1)', offset: 0.4 }, { opacity: 0, transform: 'scale(.95)' }],
  head: [{ opacity: 1, transform: 'scale(1.28)' }, { opacity: 1, transform: 'scale(1.05)', offset: 0.35 }, { opacity: 0, transform: 'scale(1)' }],
  kill: [{ opacity: 1, transform: 'scale(1.5)' }, { opacity: 1, transform: 'scale(1)', offset: 0.18 }, { opacity: 1, transform: 'scale(1)', offset: 0.75 }, { opacity: 0, transform: 'scale(1.12)' }],
  ring: [{ opacity: 1, transform: 'scale(.55)' }, { opacity: 0, transform: 'scale(2.6)' }],
  flash: [{ opacity: 0.95 }, { opacity: 0 }],
  hurt: [{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }],
  hurt2: [{ opacity: 0.76 }, { opacity: 0.76, offset: 0.4 }, { opacity: 0 }],
  graze: [{ opacity: 0.45 }, { opacity: 0.45, offset: 0.3 }, { opacity: 0 }],
  wink: [{ opacity: 0.78 }, { opacity: 0 }],
  shield: [{ opacity: 1, transform: 'scale(1)' }, { opacity: 1, transform: 'scale(1.06)', offset: 0.45 }, { opacity: 0, transform: 'scale(1.14)' }],
  tag: [{ opacity: 1, transform: 'scale(1.15)' }, { opacity: 1, transform: 'scale(1)', offset: 0.08 }, { opacity: 1, transform: 'scale(1)', offset: 0.88 }, { opacity: 0, transform: 'scale(1)' }],
  drop: [{ opacity: 1, transform: 'scale(1.25)' }, { opacity: 1, transform: 'scale(1)' }],
  card: [{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'scale(1)' }],      // never larger than where it settles: it would lie over what stands beside it
  jump: [{ transform: 'scale(1)' }, { transform: 'scale(1.32)', offset: 0.25 }, { transform: 'scale(1)' }],
  pop: [{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }],
  gain: [{ transform: 'scale(1.35)', backgroundColor: '#fff' }, { transform: 'scale(1)', backgroundColor: HOT }],
  nudge: [{ transform: 'translateX(0)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(-2px)' }, { transform: 'translateX(0)' }],
  swap: [{ opacity: 0.2, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'translateY(0)' }],
  banner: [{ opacity: 0, transform: 'translateY(5px)', easing: 'cubic-bezier(.2,.75,.2,1)' }, { opacity: 1, transform: 'translateY(0)', offset: 0.1 }, { opacity: 1, transform: 'translateY(0)', offset: 0.9 }, { opacity: 0, transform: 'translateY(0)' }],
  line: [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)', offset: 0.07 }, { opacity: 1, transform: 'translateY(0)', offset: 0.88 }, { opacity: 0, transform: 'translateY(0)' }],
  count: [{ opacity: 0, transform: 'translate(-50%,-50%) scale(1.14)' }, { opacity: 1, transform: 'translate(-50%,-50%) scale(1)' }],
  end: [{ opacity: 0, transform: 'scale(1.07)' }, { opacity: 1, transform: 'scale(1)' }],
};

// ---------------------------------------------------------------- init
function collect() {
  const $ = (id) => root.querySelector('#' + id), q = (sel, base) => (base || root).querySelector(sel), all = (sel, base) => Array.from((base || root).querySelectorAll(sel));
  const useOf = (node) => node.querySelector('use');
  Object.assign(el, {
    scope: $('hudScope'), scopeM: $('hudScopeM'), scopeX: $('hudScopeX'), steps: q('.h-steps'), frame: q('.h-frame'), lines: $('hudLines'), tube: $('hudTube'), marks: $('hudMarks'), low: $('hudLow'), hurt: $('hudHurt'), blind: $('hudBlind'), warnArc: $('hudWarnArc'),
    cross: $('hudCross'), reload: $('hudReload'), hit: $('hudHit'), hitRing: q('#hudHit b'),
    target: $('hudTarget'), tgtName: q('#hudTarget .h-nm'), tgtBar: q('#hudTarget .h-bar i'), tgtM: q('#hudTarget .h-m'),
    wink: $('hudWink'), inL: $('hudInL'), rsOut: $('hudRsOut'), rsToo: $('hudRsToo'),
    confirm: $('hudConfirm'), confirmOut: q('#hudConfirm i'), confirmCash: q('.h-confirm em'), confirmName: q('#hudConfirm b'),
    alert: $('hudAlert'), alertUse: useOf(q('#hudAlert .h-gl')), alertTxt: q('#hudAlert .h-t'), alertM: q('#hudAlert .h-m'), alertDir: q('#hudAlert .h-dir'), alertTm: q('#hudAlert .h-tm'),
    prompt: $('hudPrompt'), promptRing: q('#hudPrompt svg'), promptKey: q('#hudPrompt kbd'), promptTxt: q('#hudPrompt span'),
    say: $('hudSay'), banner: $('hudBanner'), bannerB: q('#hudBanner b'), bannerI: q('#hudBanner i'),
    pick: $('hudPick'), pickN: $('hudPickN'), pickBar: $('hudPickBar'), boss: $('hudBoss'), bossName: $('hudBossName'), bossFill: $('hudBossFill'),
    inN: $('hudInN'), ins: [null, all('#hudIn1 i'), all('#hudIn2 i')], perks: all('.h-perk').map((node) => ({ node, n: node.querySelector('b') })),
    rsInLab: $('hudRsInLab'), end: $('hudEnd'), endT: $('hudEndT'), endS: $('hudEndS'),
    toast: $('hudToast'), toastUse: useOf($('hudToast')), toastVal: q('#hudToast b'), toastTxt: q('#hudToast span'), toastMore: q('#hudToast em'),
    score: $('hudScore'), tryName: $('hudTry'), clock: $('hudClock'), cap: $('hudCap'), zone: $('hudZone'), zonePips: all('#hudZone .h-pip'),
    ffaRank: $('hudFfaRank'), ffaTags: $('hudFfaTags'), ffaLab: $('hudFfaLab'), ffaRival: $('hudFfaRival'), ffaRivalTags: $('hudFfaRivalTags'),
    t1: $('hudT1'), t2: $('hudT2'), b1: $('hudB1'), b2: $('hudB2'), t1Name: $('hudT1Name'), t2Name: $('hudT2Name'),
    wave: $('hudWave'), left: $('hudLeft'), leftLab: $('hudLeftLab'), lives: all('#hudLives i'),
    tapeCv: $('hudTape'), radarCv: q('#hudRadar canvas'), chipsBox: $('hudChips'), feedBox: $('hudFeed'),
    chips: all('.h-chip').map((node) => ({ node, txt: node.querySelector('span') })),
    feed: all('.h-kl').map((node) => { const nm = node.querySelectorAll('.h-nm'), gl = node.querySelector('.h-gl'); return { node, a: nm[0], v: nm[1], gl, use: useOf(gl) }; }),
    boardBtn: q('.h-sys [data-act="board"]'), fire: q('[data-act="fire"]'), ads: q('[data-act="ads"]'), reloadBtn: q('[data-act="reload"]'),
    reloadArc: q('[data-act="reload"] .h-pg'), fireW: q('.h-fire .h-wd'), adsW: q('.h-ads .h-wd'),
    slots: all('.h-slot').map((node) => ({ node, use: useOf(node), n: node.querySelector('span') })), slotBox: $('hudSlots'), name: $('hudName'), nameB: q('#hudName b'), nameF: q('#hudName span'),
    vitals: $('hudVitals'), hp: $('hudHp'), hpFill: $('hudHpFill'), hpTrail: $('hudHpTrail'), hpFlash: $('hudHpFlash'), shield: $('hudShield'), shieldN: $('hudShieldN'),
    energyN: $('hudEnergyN'), cells: all('#hudEnergy i'),
    ammo: $('hudAmmo'), gunUse: useOf(q('#hudAmmo .h-gun')), mag: $('hudMag'), magMax: $('hudMagMax'), weapon: $('hudWeapon'), mark: $('hudMark'), markTag: $('hudMarkTag'), modeUse: useOf(q('#hudAmmo .h-md')), mode: q('#hudAmmo .h-md'), altUse: useOf(q('#hudAmmo .h-alt')), altMag: $('hudAltMag'), ammoBar: $('hudAmmoBar'), ticks: all('#hudTicks i'),
    respawn: $('hudRespawn'), rsLab: $('hudRsLab'), rsBy: $('hudRsBy'), rsHow: $('hudRsHow'), rsGl: q('#hudRespawn .h-gl'), rsUse: useOf(q('#hudRespawn .h-gl')), rsN: $('hudRsN'), rsBar: $('hudRsBar'),
    count: $('hudCount'), countN: q('#hudCount b'), brief: $('hudBrief'), briefB: q('#hudBrief b'), briefT: q('#hudBrief span'), briefE: q('#hudBrief em'),
    board: $('hudBoard'), bdTitle: q('.h-bd-head b'), bdSub: q('.h-bd-head span'), bdClock: q('.h-bd-head i'), bdFoot: q('.h-bd-foot'),
    tabs: all('.h-bd-tab').map((node) => ({
      node, name: node.querySelector('.h-tn span'), total: node.querySelector('.h-tn b'),
      rows: Array.from(node.querySelectorAll('.h-bd-row')).map((r) => { const b = r.querySelectorAll('b'); return { node: r, rk: r.querySelector('.h-rk'), nm: r.querySelector('.h-nm span'), tag: r.querySelector('.h-nm em'), t: b[0], d: b[1], a: b[2], sc: b[3] }; }),
    })),
  });
  el.radarG = el.radarCv.getContext('2d'); el.tapeG = el.tapeCv.getContext('2d');
  all('#hudArcs .h-arc:not(.is-warn)').forEach((node) => arcs.push({ node, on: false, by: null, yaw: 0, t0: -9, dur: 1, k: 1, rot: 999, op: 0 }));
  GADGET_IDS.forEach((id) => {
    const b = q(`[data-act="g:${id}"]`), rec = { id, cost: GADGETS[id].cost, btn: b, arc: b.querySelector('.h-pg'), badge: b.querySelector('.h-cost'), state: '', prog: -1, from: -9, until: 0, total: 1, n: -1 };
    gad.push(rec); gadById[id] = rec;
  });
  all('.h-om').forEach((node) => outs.push({ node, in: node.firstChild, nm: q('.h-om-n', node), w: q('b', node), sec: q('i', node), safe: q('.h-om-g', node), id: null, back: false, met: false, until: 0, n: -1, x: -1, y: -1, to: 0, far: 0, on: false }));
  for (let i = 0; i < ALERTS; i++) alerts.push({ on: false, g: 'nade', x: 0, z: 0, r: 1, total: 1, until: 0 });
  for (let i = 0; i < QUEUE; i++) queue.push({ icon: 'bolt', val: '', text: '', more: '' });
}

function bindPress() {
  const held = new Map();
  root.addEventListener('pointerdown', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('[data-act]') : null; if (!b) return;
    held.set(e.pointerId, b); b.classList.add('is-dn');
    const act = b.dataset.act;
    if (act !== 'fire') tapSound();
    if (act.charCodeAt(1) === 58) pressGadget(gadById[act.slice(2)]);
  }, { passive: true });
  const up = (e) => { const b = held.get(e.pointerId); if (b) { b.classList.remove('is-dn'); held.delete(e.pointerId); } };
  window.addEventListener('pointerup', up, { passive: true });
  window.addEventListener('pointercancel', up, { passive: true });
}
function sound(id) {
  try { const snd = ctx && ctx.mods && ctx.mods.Sound; if (snd && typeof snd.play === 'function') snd.play(id); } catch (err) { /* sound is optional */ }
}
const tapSound = () => sound('ui_tap');
/** Client buzzes for the event itself; what a tag means comes a moment later in the same frame and takes its place. */
function tickBuzz() {
  if (!S.buzz) return;
  const p = S.buzz, inp = ctx && ctx.mods && ctx.mods.Input; S.buzz = null;
  if (inp && typeof inp.rumble === 'function') inp.rumble(p);
}
function pressGadget(rec) {
  if (!rec || rec.state !== 'no' || !G.self || !G.self.alive || G.phase !== 'play') return;
  play(rec.btn, KF.nudge, 220);
  S.needTxt = root.classList.contains('simple') ? 'No ' + GADGETS[rec.id].name.toLowerCase() + ' ready yet' : 'Need ' + rec.cost + ' energy'; S.needUntil = G.now + 1.3; S.promptKind = '';
}
/** Simple screen: the grenade was asked for (button, key or pad) and none is ready (SPEC 13.14). */
function onNeed(e) { if (live() && e) pressGadget(gadById[e.g]); }

function bindBus() {
  bus.on('phase', onPhase); bus.on('resize', () => { S.layout = true; }); bus.on('cfg', (e) => { if (e && e.key === 'cross') S.cross = 0; });
  bus.on('hitconfirm', onHit); bus.on('damage', onDamage); bus.on('kill', onKill);
  bus.on('streak', onStreak); bus.on('say', onSay); bus.on('wave', onWave);
  bus.on('gadget', onGadget); bus.on('boom', onBoom); bus.on('blind', onBlind);
  bus.on('drop', onDrop); bus.on('energy', onEnergy); bus.on('dry', onDry); bus.on('need', onNeed); bus.on('notyet', onNotYet); bus.on('spawn', onSpawn); bus.on('perk', onPerk);
  bus.on('chance', onChance); bus.on('soaked', onSoaked);
  bus.on('shot', onShot); bus.on('toast', onNote);
}

// ---------------------------------------------------------------- bus events (feedback starts in the same frame)
const live = () => !!root && (G.phase === 'play' || G.phase === 'countdown');

function onPhase(e) {
  if (!root || !e) return;
  if (e.to === 'countdown' || (e.to === 'play' && e.from !== 'countdown')) resetMatchView();
  if (e.to !== 'countdown' && e.to !== 'play') leaveMatch(e);
  if (e.to === 'play') S.foundAt = G.now;                    // "too dark" needs its seconds of play first
  if (e.to === 'play') S.boostAt = G.now + 0.6;              // a moment after "Go": the match has set G.self.boosts by then
  if (e.to === 'play' && e.from === 'countdown') {
    S.goUntil = G.now + GO_SAID; flag(el.count, 'is-go', true); flag(el.count, 'is-wait', false);
    put(el.countN, 'Go'); play(el.countN, KF.count, 200);
  }
}
/** The match is over or left: nothing of the fight may stay on the picture (a grey view, the scope, a held scoreboard). */
function leaveMatch(e) {
  for (const name of ['dead', 'said', 'watch', 'aiming', 'scoped', 'boarding', 'reloading', 'paused', 'boss', 'picking', 'noheal', 'offer', 'late', 'blank']) flag(root, name, false);
  S.aiming = false; S.scope = -1; S.reload = -2; S.bossId = null; S.pickN = -1; el.scope.style.opacity = 0;
  for (const m of outs) dropMark(m);
  S.offer = false;                                            // a run that ended at the second-chance card: the card is gone, the end word must show (SPEC 13.16)
  S.endAt = e.to === 'end' ? G.now : 0;                       // for a client that does not stamp G.endAt
}
function resetMatchView() {
  freshState(); flag(root, 'waved', false); flag(root, 'ending', false); flag(root, 'watch', false); flag(root, 'offer', false); flag(el.respawn, 'is-dock', false);
  feed.length = 0; seenAt.clear();
  for (const a of arcs) { a.on = false; a.op = 0; a.node.style.opacity = 0; }
  for (const a of alerts) a.on = false;
  for (const m of outs) dropMark(m);
  for (const g of gad) { g.until = 0; g.from = -9; }
  el.blind.style.opacity = 0; el.warnArc.style.opacity = 0;
  for (const node of [el.say, el.banner, el.toast, el.confirm, el.hit, el.hitRing, el.hurt, el.wink, el.inL, el.end]) { const r = running.get(node); if (r) r.cancel(); }
  flag(el.count, 'is-go', false); flag(el.alert, 'is-on', false); flag(el.prompt, 'is-on', false); flag(el.target, 'is-on', false);
  renderFeed(G.now);
}

function onHit(e) {
  if (!live() || !e) return;
  S.sightN = 0; S.sightUntil = 0; S.lateUntil = 0;                // it counted, perhaps a moment after the pull: nothing to explain, and no word about somebody else
  const head = !!e.head || e.zone === 'head', to = G.players.get(e.to), kind = e.kill ? 'kill' : to && to.shield > 0 ? 'shield' : head ? 'head' : 'hit';
  flag(el.hit, 'is-head', head); flag(el.hit, 'is-shield', kind === 'shield'); flag(el.hit, 'is-kill', kind === 'kill');
  play(el.hit, KF[kind === 'shield' ? 'hit' : kind], kind === 'kill' ? 620 : kind === 'head' ? 280 : 200);
  if (kind === 'kill') play(el.hitRing, KF.ring, 520); else if (kind === 'shield') play(el.hitRing, KF.shield, 220); else { const r = running.get(el.hitRing); if (r) r.cancel(); }
}
function onDamage(e) {
  if (!live() || !e || !e.me) return;
  const s = G.self, yaw = e.fromYaw != null ? e.fromYaw : s ? s.lastDamageYaw : null;
  const own = e.by === G.meId;
  const amt = e.amt || 0;
  if (yaw != null && !own) addArc(yaw, amt || 10, e.by);
  // the edge on the side it came from glows, in three strengths; in a burst it is one light, not a flicker
  if (G.now - S.hurtAt >= PULSE_GAP || amt >= 35) {
    const st = el.hurt.style; edges(yaw != null && !own && s ? angDiff(yaw, s.yaw || 0) : null, EDGE); st.setProperty('--ht', EDGE.top.toFixed(2)); st.setProperty('--hr', EDGE.right.toFixed(2)); st.setProperty('--hb', EDGE.bottom.toFixed(2)); st.setProperty('--hl', EDGE.left.toFixed(2)); st.setProperty('--hd', EDGE.deep * 100);
    if (G.now - S.hurtAt >= PULSE_GAP * 0.7) { S.hurtAt = G.now; play(el.hurt, calmer() || amt < 14 ? KF.graze : amt < 30 ? KF.hurt2 : KF.hurt, amt < 14 ? 360 : amt < 30 ? 540 : 700, 'linear'); }
  }
  if (amt > 0) play(el.hp, KF.pop, 260);
  if (e.absorbed && !(e.amt > e.absorbed)) play(el.shield.parentNode, KF.flash, 200);
}
const EDGE = {}, SPOT = [0, 0, 0], ARC = { lefty: false, scoped: false, low: false };      // arcs.js
/** One arc for each who hits me, two at most: the next hit of the same one, or from the same side, lights the same arc again. */
function addArc(yaw, amt, by) {
  let slot = arcs[0];
  for (const a of arcs) {
    if (a.on && ((by != null && a.by === by) || Math.abs(angDiff(a.yaw, yaw)) < 24)) { slot = a; break; }
    if (!a.on) { if (slot.on) slot = a; } else if (slot.on && a.t0 < slot.t0) slot = a;
  }
  slot.on = true; slot.by = by; slot.yaw = yaw; slot.t0 = G.now; slot.dur = 1.5; slot.k = clamp(0.7 + amt / 60, 0.7, 1); slot.op = -1; slot.rot = 999;
  slot.node.style.setProperty('--s', clamp(0.85 + amt / 90, 0.9, 1.25).toFixed(2));
}
const LEAD_GONE = LINES.lead_lost.replace('.', '');          // old as soon as I tag somebody
function onKill(e) {
  if (!live() || !e) return;
  const by = G.players.get(e.by), to = G.players.get(e.to);
  const self = e.by === e.to, byName = self ? '' : e.byName || (by && by.name) || (e.src === 'turret' ? 'Turret' : 'Bot'), toName = e.toName || (to && to.name) || 'Bot';
  // the simple screen tells each thing once: my own tag stands at the dot, who caught me on the out screen. A line is for what happens among the others, when friends play
  if (pro() || (!e.mine && !e.me && realOthers())) {
    const f = feed.length >= FEED ? feed.shift() : {};
    f.by = byName; f.to = toName; f.byRel = e.mine ? 'me' : rel(by); f.toRel = e.me ? 'me' : rel(to);
    f.icon = srcIcon(e.src); f.sq = !WEAPONS[e.src]; f.head = !!e.head; f.mine = !!(e.mine || e.me); f.t = G.now;
    feed.push(f); renderFeed(G.now);
  }
  S.slowAt = 0;                                              // the count and the marks over people follow in this frame
  S.got = lastTag({ id: e.by, name: byName }, { id: e.to, name: toName }, G.meId); S.gotAt = G.now;
  if (e.me) { S.killer = { name: byName, src: e.src, head: !!e.head }; outNow(); }
  else if (e.mine) { if (reading(el.say) && el.say.textContent === LEAD_GONE) running.get(el.say).cancel(); confirm(!!e.head, toName, !!to && !(to.bot > 0), self ? 0 : Math.round((CASH.tag + (e.head ? CASH.head : 0)) * (e.worth > 1 ? e.worth : 1))); }   // a better bot is worth more (SPEC 13.2)
  else if (e.assists && e.assists.indexOf && e.assists.indexOf(G.meId) >= 0 && !(reading(el.banner) && G.now - S.newsAt < 0.3)) banner('Assist', toName + (pro() ? '' : '  +' + CASH.assist));
}
/** I am out: one light over the whole picture, the long buzz, and then the screen of tickRespawn until I am back. */
function outNow() {
  if (S.outSaid) return;
  S.outSaid = true; S.buzz = BUZZ.out;
  for (const n of [el.hurt, el.inL]) { const r = running.get(n); if (r) r.cancel(); }
  if (!calmer()) play(el.wink, KF.wink, 420);
  play(el.respawn, KF.card, 180, 'cubic-bezier(.2,.75,.2,1)');
  if (G.now < S.confirmUntil && S.tagWho) S.too = S.tagWho;      // we tagged each other: my tag is not lost
}
const BUZZ = { tag: [45, 45, 170], out: [300, 90, 300, 90, 520], back: [70, 60, 70] };      // ms on, off, on ...: a hit is one short knock (client.js), a tag two, out three long ones
/** The news line, beside the clock: one thing at a time, the newest. On the pro screen the pick-ups keep their own place. */
function news(node, ms, loud) {
  if (node === el.say) flag(node, 'is-loud', !!loud);
  for (const n of [el.say, el.banner, el.toast]) if (n !== node && (n !== el.toast || !pro())) { const r = running.get(n); if (r) r.cancel(); }
  if (node !== el.say) S.sayNext = S.sayNext && node === el.banner ? S.sayNext : '';
  S.newsAt = G.now; S.wroteNew = true; play(node, KF.line, ms, 'linear');
}
const pro = () => !!G.cfg && G.cfg.controls === 'pro';
const reading = (node) => { const r = running.get(node); return !!r && r.playState === 'running'; };
/** My tag, told once: OUT under the dot and on the simple screen what it paid. The name only of a person who plays: a bot's says nothing.
 *  Tags in one breath share the line: it counts them and says what they paid together. */
function confirm(head, name, person, cash) {
  const more = G.now < S.confirmUntil && S.tagN > 0, was = more ? S.tagName : '';
  S.tagN = more ? S.tagN + 1 : 1; S.tagCash = (more ? S.tagCash : 0) + cash; S.tagName = person ? name : was; S.tagWho = name;
  const two = !!was && person && was !== name, said = S.tagName ? NAME_SAID : OUT_SAID;
  put(el.confirmName, two ? was + ' + ' + name : S.tagName); put(el.confirmOut, S.tagN > (two ? 2 : 1) ? 'OUT x' + S.tagN : 'OUT'); put(el.confirmCash, S.tagCash > 0 && !pro() ? '+' + S.tagCash : '');
  flag(el.confirm, 'is-head', head); S.confirmUntil = G.now + said; S.promptKind = '?';
  if (S.buzz !== BUZZ.out) S.buzz = BUZZ.tag;
  if (G.self && !G.self.alive) S.too = name;                 // my grenade got them after I was out
  play(el.confirm, KF.tag, said * 1000, 'linear');
}
/** A run of tags from three up; it waits until the word at the dot has gone (tickToast). Two are told there: OUT x2. */
function onStreak(e) { if (live() && e && !(e.n < 3)) S.streak = { label: e.label || 'Streak', sub: e.n ? e.n + ' in a row' : '' }; }
function onWave(e) {
  if (!live() || !e) return;
  if (!e.boss) { banner('Wave ' + (e.n | 0), e.count ? plural(e.count, 'bot') : ''); S.waved = true; flag(root, 'waved', true); return; }      // read here once, the score line says it after that
  const p = G.players.get(e.boss), b = bossOf(e.boss) || bossOf(p && p.boss);        // the boss's kind or its player id
  banner(b ? b.name : 'Boss', 'Boss wave ' + (e.n | 0));
}
/** Upgrades (SPEC 13.4): the pick banner follows G.ents.wave.pick; here only the moment one is taken or the time runs out. */
function onPerk(e) {
  if (!live() || !e) return;
  const p = e.op === 'take' ? own(PERKS, e.id) : null;
  if (p) banner(p.name, p.text);
  else if (e.op === 'gone') { put(el.say, 'No upgrade taken'); news(el.say, 2400); }
}
/** Second chance (SPEC 13.16): the card itself is a sheet of the menus; the HUD only greets the player back. */
function onChance(e) { if (live() && e && e.op === 'take') { S.chanceAt = G.now; banner('Second chance', 'Full health. One life.'); } }
function banner(text, sub) { put(el.bannerB, text); put(el.bannerI, sub); news(el.banner, 1700); S.waved = false; flag(root, 'waved', false); }
function onSay(e) {
  if (!live() || !e) return;
  const line = e.line;
  if (SPOKEN_ONLY[line]) return;
  const text = e.text || LINES[line]; if (!text) return;
  const words = text.replace(/[.!]+$/, '');
  if (reading(el.banner) && el.bannerB.textContent.toLowerCase() === words.toLowerCase()) return;      // the line says it already
  if (reading(el.banner) && G.now - S.newsAt < 1.2) { S.sayNext = words; return; }                      // a run of tags or a wave is being read: the line comes after it
  put(el.say, words); news(el.say, 2400);
}
function onGadget(e) {
  if (!live() || !e) return;
  const g = GADGETS[e.g], rec = gadById[e.g]; if (!g) return;
  const now = G.now;
  if (e.mine) {
    const dur = e.g === 'shield' ? e.dur || g.dur : e.g === 'turret' ? g.life : e.g === 'strike' ? (e.dur || g.warn) + g.spreadT
      : e.g === 'rocket' ? Math.min(e.maxT || 2.4, 2.4) : (e.dur || g.flight) + g.fuse;
    rec.from = now; rec.until = now + dur; rec.total = dur;
  }
  if ((e.g === 'nade' || e.g === 'strike') && e.to) {
    const by = G.players.get(e.by);
    if (e.mine ? G.world === 'ar' : rel(by) === 'fr') return;      // cannot hurt me: a friend's, or my own in the real world (SPEC 13.14)
    // ...nor one from a person while we are not both placed, unless it lands on my own spot (I stand still for the rules then)
    if (!e.mine && unplaced(by) && Math.hypot(e.to[0] - G.self.x, e.to[2] - G.self.z) > AT_SPOT) return;
    let a = alerts[0];
    for (const x of alerts) { if (!x.on) { a = x; break; } if (x.until < a.until) a = x; }
    a.on = true; a.g = e.g; a.x = e.to[0]; a.z = e.to[2]; a.r = g.radius;
    a.total = e.g === 'nade' ? (e.dur || g.flight) + g.fuse + 0.1 : (e.dur || g.warn) + g.spreadT + 0.2;
    a.until = now + a.total;
  }
}
function onBoom(e) {
  if (!live() || !e) return;
  if (e.kind === 'rocket' || e.kind === 'flash') { const r = gadById[e.kind]; if (r.until > G.now) r.until = G.now; }
  if (e.kind !== 'nade' || !e.p) return;
  for (const a of alerts) if (a.on && a.g === 'nade' && Math.abs(a.x - e.p[0]) < 3 && Math.abs(a.z - e.p[2]) < 3) { a.on = false; break; }
}
function onBlind(e) {
  if (!live() || !e || !(e.me || e.id === G.meId)) return;
  coverMore(S.cover, G.now, e.dur || 1, calmer()); showCover(S.cover.k);
}
function onDrop(e) {
  if (!live() || !e || e.op !== 'pick' || !e.me) return;
  const note = DROP_NOTE[e.kind];
  toast(DROP_ICON[e.kind] || 'bolt', '', note ? note[0] : (DROPS[e.kind] && DROPS[e.kind].name) || 'Supply', note ? note[1] : '');
}
function onEnergy(e) {
  if (!live() || !e || !(e.amt > 0) || QUIET_ENERGY[e.why] || (e.amt < 2 && !WHY[e.why]) || (G.cfg && G.cfg.controls !== 'pro')) return;   // energy is a pro-controls thing
  toast('bolt', '+' + e.amt, WHY[e.why] ? 'Energy · ' + WHY[e.why] : 'Energy', '');
}
function toast(icon, val, text, more) {
  if (S.qLen >= QUEUE) return;
  const t = queue[(S.qHead + S.qLen) % QUEUE]; t.icon = icon; t.val = val; t.text = text; t.more = more || ''; S.qLen++;
}
function onDry() { if (live()) play(el.ammo, KF.nudge, 200); }
/** Real world, tags confirmed by the camera: three pulls in a row at nobody while there are people to tag, and the
 *  prompt says why nothing happens (SPEC 13.10). Hitting a drone or a turret is not a miss. */
function onShot(e) {
  if (!e || !e.mine || e.pellet || !live() || G.world !== 'ar') return;       // one count per pull
  S.shotAt = G.now;                                                             // whatever it met, and with nobody to tag too: the line about the floor waits
  const past = !!G.pose && passed(G.pose.box, View.w); if (past) S.lateUntil = 0;      // on to the next one: the words about the last one go
  if (Lock.out !== null && !past && !(G.pose && G.pose.seen === false) && !(e.hit && (e.hit.kind === 'player' || e.hit.kind === 'turret')) && lateShot()) return;
  if (G.set.hit === 'gps') return;
  const now = G.now, struck = !!e.hit && (e.hit.kind === 'player' || e.hit.kind === 'turret');
  if (struck || !G.pose || !(G.pose.seen === false || G.pose.blind || noneOfUs(G.pose.box)) || !someoneToTag() || droneInView(G.self)) { S.sightN = 0; return; }
  if (now - S.pullAt > SIGHT_GAP) S.sightN = 0;
  S.pullAt = now;
  if (++S.sightN < SIGHT_PULLS || now < S.sightQuiet) return;
  S.sightQuiet = now + SIGHT_QUIET; S.sightN = 0;
  const f = G.pose.found, gone = f && justSeen(now) && Number.isFinite(f.yaw) && Who.ask(f, f.yaw, f.away, now, true) > 1 ? G.players.get(Who.out) : null;
  if (gone) { S.late = gone.name; S.lateUntil = now + 1.4; } else S.sightUntil = now + SIGHT_SHOW;                                  // it is somebody who is out: "keep the dot on them" would be wrong
}
/** The line about the ground in the dark (engine.js, once a match) stands in the corner of the notes: until it has gone nothing here speaks about the dark, or about why a pull did nothing. */
/** A pull while my phone still loads its finder of people: no round was used (client.js notYet). */
function onNotYet() { if (live()) S.learnUntil = G.now + 1.8; }
function onNote(e) { if (e && live()) S.noteAt = G.now; if (e && e.ground && live()) { S.sightUntil = 0; S.sightQuiet = Math.max(S.sightQuiet, G.now + GROUND_READ); } }
/** Too dark to see players: only when it is so. The finder sees people in the dark too, some metres away: while it does, a pull at nobody is just that. */
const tooDark = (now) => !!G.pose && (G.pose.blind === true || (G.pose.dark === true && now - S.foundAt > DARK_NOBODY));
/** The camera has shown somebody a moment ago, in the sights or beside them, and not somebody who is none of us: "no player" would not be true. */
const justSeen = (now) => !!(G.pose && G.pose.found) && now - G.pose.found.at < 3 && !noneOfUs(G.pose.found);
/** The person in my sights is out: the shot says so at once instead of doing nothing. */
function lateShot() {
  const p = G.players.get(Lock.out), now = G.now; if (!p || p.alive !== false) return false;
  S.sightN = 0; S.late = p.name; S.lateUntil = now + 1.4;
  if (now - p.diedAt < 0.6 || now - S.lateAt < 0.8) return true;           // the last shots of the burst that got them; and once a moment is enough
  S.lateAt = now; sound('ui_deny');
  for (const m of outs) if (m.id === p.id && m.on) play(m.in.children[1], KF.nudge, 220);
  return true;
}
const SIGHT_PULLS = 3, SIGHT_GAP = 3, SIGHT_SHOW = 2.4, SIGHT_QUIET = 8;      // pulls, seconds between them, seconds shown, seconds until it may show again
const DARK_NOBODY = 20, GROUND_READ = 4;      // seconds nobody has been found in the dark before it is called too dark; seconds the line about the ground is read
function someoneToTag() {
  for (const p of G.players.values()) if (!p.bot && !p.isMe && p.alive && !p.away && p.foe) return true;
  return false;
}
/** A hostile drone in the picture: the pull was probably meant for it, not for a person. */
function droneInView(s) {
  for (const p of G.players.values()) {
    if (!(p.bot > 0) || !p.alive || !p.foe || p.outside) continue;
    if (Math.abs(angDiff(bearing(s.x, s.z, p.x, p.z), s.yaw)) < (S.hfov || 30)) return true;
  }
  return false;
}
function onSpawn(e) {
  if (!e) return;
  S.slowAt = 0;
  if (!(e.me || e.id === G.meId)) return;
  S.killer = null; S.cover = newCover(); S.too = '';
  if (!S.outSaid) return;                                    // the first time in, at the start: there is nothing to come back from
  S.outSaid = false;
  if (!live() || G.now - S.chanceAt < 1.5) return;           // a second chance has words of its own
  const c = running.get(el.confirm); if (c) c.cancel(); S.confirmUntil = 0;      // the out screen has named whom I got
  // nothing in the middle: the first bot stands there. The colour is back, light at the edges, the long knock, and the number of my health lands
  S.buzz = BUZZ.back; play(el.hp, KF.drop, 320); if (!calmer()) play(el.inL, KF.wink, 700);
}

// ---------------------------------------------------------------- relations and colours
function rel(p) {
  if (!p) return '';
  if (p.isMe || p.id === G.meId) return 'me';
  return (p.foe != null ? p.foe : isFoe(G.players.get(G.meId), p)) ? 'fo' : 'fr';
}
function srcIcon(src) { return GADGETS[src] ? src : gunSym(src); }
function srcName(src) { return (WEAPONS[src] && WEAPONS[src].name) || SRC_NAME[src] || 'Weapon'; }
function sideColours() {                       // for letters, see ink.js
  const m = G.players.get(G.meId), team = m ? m.team | 0 : 0, mode = MODES[G.set.mode];
  const friend = team && TEAM[team] ? inkOf(TEAM[team].int) : inkOf(FRIENDLY.int);
  const foe = mode && mode.teams && team ? inkOf(TEAM[team === 1 ? 2 : 1].int) : inkOf(HOSTILE.int);
  if (friend !== S.friend) { S.friend = friend; root.style.setProperty('--friend', friend); }
  if (foe !== S.foe) { S.foe = foe; root.style.setProperty('--foe', foe); }
}
function turretIsFoe(t) {
  if (t.owner === G.meId) return false;
  const o = G.players.get(t.owner); if (o) return rel(o) === 'fo';
  if (G.set.mode === 'horde') return false;
  const m = G.players.get(G.meId);
  return !(m && m.team && t.team === m.team);
}
/** The upright angle of the picture now; G.self.zoom is how far it is magnified (SPEC 14.6). */
function fovV(s) {
  const z = Math.max(1, s.zoom || 1);
  if (G.world === 'ar') return 2 * Math.atan(Math.tan(((G.cfg && G.cfg.arFov) || 66) * DEG / 2) * View.h / Math.max(1, View.w) / z) / DEG;
  return 62 / z;
}

// ---------------------------------------------------------------- frame update
function update(dt, now) {
  if (!root) return;
  if (!(G.phase === 'play' || G.phase === 'countdown')) { tickEnd(now); return; }
  const s = G.self; if (!s) return;
  const w = WEAPONS[s.weapon] || WEAPONS.pulse, ads = clamp(s.ads || 0, 0, 1);
  syncFlags(s, now);
  if (S.layout) layout();
  tickCross(s, w, ads); tickScope(s, w, ads, dt);
  const aiming = !!s.alive && ads > 0.5;                    // scoped in: what is news steps back; health, the clock, the sights and the ammo count stay
  if (aiming !== S.aiming) { S.aiming = aiming; flag(root, 'aiming', aiming); }
  tickVitals(s, dt, now); tickAmmo(s, w, now); tickReload(s, w, now); tickSlots(s, w); tickGadgets(s, now);
  tickBlind(s, now); tickArcs(s, now);
  tickTarget(s, now); tickAlert(s, now); tickPrompt(s, now); tickMaybe(s, now); tickToast(now);
  tickRespawn(s, now); tickCountdown(now); tickClock(); tickBoss(now); tickPick();
  tickCounts(); tickBuzz();
  if (S.boostAt && now >= S.boostAt) { S.boostAt = 0; boostLine(s); }
  const slow = now >= S.slowAt; if (slow) { S.slowAt = now + 0.25; tickSlow(s, now); }
  tickOuts(s, now); tickWrote(slow);
  if (now >= S.sightAt) { S.sightAt = now + 0.1; tickSight(s, now); }
  const cf = G.cfg || {}; if (cf.radar) drawRadar(s, now, dt); if (cf.controls === 'pro') drawCompass(s);
}

/** The running count jumps in the frame it changes in, not at the next slow pass. */
function tickCounts() {
  const me = G.players.get(G.meId), k = me ? me.k | 0 : 0, sum = (G.teamScore[1] | 0) + (G.teamScore[2] | 0);
  if (k !== S.myK || sum !== S.sumT || Lock.out !== S.lockOut) { S.myK = k; S.sumT = sum; S.lockOut = Lock.out; S.slowAt = 0; }
}
function syncFlags(s, now) {
  const cfg = G.cfg || {}, inp = G.input || {}, playing = G.phase === 'play';
  let re = flag(root, 'lefty', cfg.lefty && !inp.locked);
  re = flag(root, 'locked', inp.locked) || re;
  re = flag(root, 'ar', G.world === 'ar') || re;
  re = flag(root, 'simple', cfg.controls !== 'pro') || re;
  re = flag(root, 'nonade', cfg.nade === false) || re;
  flag(root, 'noradar', !cfg.radar);
  if (re) S.layout = true;
  flag(root, 'dead', !s.alive && playing); flag(root, 'said', G.now < S.confirmUntil); flag(root, 'cd', !playing); flag(root, 'walk', !playing && !!G.clock.walk); flag(root, 'paused', G.paused); flag(root, 'ending', false);
  S.one = oneLife(G.set); flag(root, 'one', S.one); flag(root, 'noheal', !!G.noHeal && playing);
  if (G.set.mode !== S.mode) { S.mode = G.set.mode; root.dataset.mode = S.mode; S.slowAt = 0; S.layout = true; }
  flag(el.fire, 'is-held', inp.fire && s.alive && playing);
  flag(el.ads, 'is-on', s.adsOn || inp.ads);
  flag(el.boardBtn, 'is-held', inp.board);
  S.boardOn = !!inp.board;
  if (flag(root, 'boarding', S.boardOn) && S.boardOn) { S.slowAt = 0; }
}

/** Geometry that depends on the stage: which dashboard fits between the thumb clusters, chip label length, canvas sizes. */
function layout() {
  if (!root.offsetWidth) return;                 // not displayed yet: measure on a later frame
  S.layout = false;
  const f = clamp(View.h * 0.002564, 1, 1.22), W = View.w, locked = root.classList.contains('locked');
  const a = gadById.nade.btn, m = gadById.shield.btn, simple = root.classList.contains('simple');
  // pro screen: the free channel in the middle, between the two gear clusters, decides which dashboard fits
  const channel = Math.max(a.offsetLeft, m.offsetLeft) - Math.min(a.offsetLeft + a.offsetWidth, m.offsetLeft + m.offsetWidth);
  flag(root, 'slim', !simple && !locked && channel < 302 * f + 20);
  const cb = el.chipsBox, side = simple !== root.classList.contains('lefty') ? W - cb.offsetLeft - cb.offsetWidth : cb.offsetLeft;      // its distance from its own edge
  // chips end where the score block starts; on the simple screen they stand in the far top corner and end at the pills of the top centre
  const avail = Math.floor(simple ? W / 2 - 112 * f - side : (W - el.score.offsetWidth) / 2 - side - 6);
  S.short = avail < 122 * f;
  flag(root, 'short', S.short); flag(cb, 'is-off', avail < 56 * f);
  if (avail !== S.chipW) { S.chipW = avail; cb.style.maxWidth = Math.max(0, avail) + 'px'; }
  flag(root, 'tight', !locked && el.toast.offsetTop < el.alert.offsetTop + el.alert.offsetHeight + 2);
  sayRoom(W, View.h, f);
  const sg = gadById[SIMPLE_GADGET].btn, sk = sg.querySelector('.h-key');   // its key: G on the simple screen, its number among the pro gear
  put(sk, simple ? 'G' : String(GADGET_IDS.indexOf(SIMPLE_GADGET) + GEAR_KEY));
  // the feed ends above the highest button on its side; on the simple screen it shares the notes corner with the chips (tickChips)
  const room = locked ? 1e4 : Math.min(gadById.strike.btn.offsetTop, el.slotBox.offsetTop) - el.feedBox.offsetTop - 4;
  S.feedCap = simple ? TAG_ROWS : clamp(Math.floor((room + 2) / (17 * f + 2)), 2, FEED); S.feedMax = S.feedCap; S.rows = -1;
  S.slowAt = 0; S.dpr = Math.min(4, window.devicePixelRatio || 1); S.cross = 0; S.scopeId = '';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  fit(el.radarCv, dpr); fit(el.tapeCv, dpr);
  const cv = el.radarCv, c = cv.width / 2, g = el.radarG;
  if (g) { S.cone = g.createRadialGradient(c, c, 0, c, c, c); S.cone.addColorStop(0, 'rgba(233,238,228,.26)'); S.cone.addColorStop(1, 'rgba(233,238,228,.03)'); }
  S.tapeFont = '700 ' + Math.round(11.5 * dpr * tapeScale()) + 'px "Prism UI","Arial Narrow",sans-serif';
  S.rimFont = '700 ' + Math.round(9.5 * dpr) + 'px "Prism UI","Arial Narrow",sans-serif';
}
/** My tag stands right under the dot: as wide as the buttons on both sides leave it, never on one of them. */
function sayRoom(W, H, f) {
  const y0 = H / 2 + 26, y1 = H / 2 + 42 + 72 * f; let d = W / 2 - 12;
  for (const b of root.querySelectorAll('[data-act]')) {
    if (!b.offsetWidth) continue;
    let x = 0, y = 0; for (let n = b; n && n !== root; n = n.offsetParent) { x += n.offsetLeft; y += n.offsetTop; }
    if (y < y1 && y + b.offsetHeight > y0) d = Math.min(d, x > W / 2 ? x - W / 2 : W / 2 - x - b.offsetWidth);
  }
  const w = Math.max(120, Math.floor((2 * d - 8) / 1.15));      // it lands a little larger (KF.tag)
  el.confirm.style.maxWidth = w + 'px';
}
const tapeScale = () => clamp(View.h / 390, 1, 1.22);
function fit(cv, dpr) {
  const w = Math.max(1, Math.round(cv.clientWidth * dpr)), h = Math.max(1, Math.round(cv.clientHeight * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  cv._dpr = dpr;
}

// ---------------------------------------------------------------- crosshair, scope
/** The player's own crosshair (SPEC 14.7) is drawn once and again only when it changes, or opens with the spread. */
function tickCross(s, w, ads) {
  const half = Math.tan(fovV(s) * DEG / 2), cross = (G.cfg && G.cfg.cross) || null;
  S.hfov = Math.atan(half * View.w / Math.max(1, View.h)) / DEG;
  const k = clamp(View.h / 390, 0.92, 1.3), shown = s.alive && G.phase === 'play' && !(w.scope && ads > 0.85);
  let open = 0;
  if (cross && cross.move && shown && !w.melee) {               // how much wider than at rest the shots go now, in crosshair px
    const g = gunOf(s), px = (d) => View.h * 0.5 * Math.tan(clamp(d || 0, 0, 30) * DEG) / half / k;
    open = Math.round(clamp(px(s.spread) - px(s.adsOn ? g.spreadAds : g.spreadHip), 0, OPEN_MAX));
  }
  if (cross !== S.cross || open !== S.open) { S.cross = cross; S.open = open; drawCross(el.marks, cross, open, k, View.w, View.h, S.dpr); }
  flag(el.cross, 'is-off', !shown);
  flag(el.cross, 'is-bare', ads > 0.85 && (w.sight === 'dot' || w.sight === 'ring'));      // the lit mark of the blaster's own sight stands there now
  flag(el.cross, 'is-seen', G.world === 'ar' && !!G.pose && G.pose.seen === true && !s.target && !noneOfUs(G.pose.box));
}
const LAG = 0.05;                                               // how far the tube may trail the hand, as a share of the glass
/** Scopes (SPEC 14.6): two still pictures, drawn when the blaster is taken in hand; after that only transforms and the read-outs. */
function tickScope(s, w, ads, dt) {
  if (w.scope && w.id !== S.scopeId) {
    S.scopeId = w.id; S.glass = drawScope(el.lines, el.tube, w.id, View.w, View.h, S.dpr);
    const r = S.glass * (1 + LAG) + 2; el.frame.style.borderWidth = Math.max(0, Math.ceil(View.h / 2 - r)) + 'px ' + Math.max(0, Math.ceil(View.w / 2 - r)) + 'px';
    el.scope.style.setProperty('--r', S.glass.toFixed(1) + 'px'); flag(el.steps, 'is-on', !!w.zooms);
  }
  const k = w.scope && s.alive ? clamp((ads - 0.85) / 0.13, 0, 1) : 0, q = Math.round(k * 20) / 20;
  if (q !== S.scope) {
    S.scope = q; flag(root, 'scoped', q > 0);
    el.scope.style.opacity = q; el.scope.style.transform = q < 1 ? 'scale(' + (1.16 - 0.16 * q).toFixed(3) + ')' : '';
  }
  // the tube trails a turning hand and nods a little with the steps; the lines never leave the middle
  const dx = angDiff(s.yaw || 0, S.lookX), dy = (s.pitch || 0) - S.lookY; S.lookX = s.yaw || 0; S.lookY = s.pitch || 0;
  if (q <= 0) { S.swX = S.swY = 0; return; }
  const max = S.glass * LAG, ease = Math.exp(-9 * dt), go = clamp((s.speed || 0) / RULES.walk, 0, 1); S.step += dt * 9;
  S.swX = clamp((S.swX - dx * max * 0.35) * ease, -max, max); S.swY = clamp((S.swY + dy * max * 0.35) * ease, -max, max);
  const x = Math.round(clamp(S.swX + Math.sin(S.step) * go * max * 0.3, -max, max)), y = Math.round(clamp(S.swY + Math.abs(Math.cos(S.step)) * go * max * 0.3, -max, max));
  if (x !== S.qx || y !== S.qy) { S.qx = x; S.qy = y; el.tube.style.transform = 'translate(' + x + 'px,' + y + 'px)'; }
  const t = s.target, m = t ? Math.round(Lock.on(t.id) ? Lock.dist : t.dist) : s.aim && s.aim.ok ? Math.round(s.aim.dist) : -1;
  if (m !== S.scopeM) { S.scopeM = m; el.scopeM.textContent = m < 0 ? '--- m' : m + ' m'; }
  put(el.scopeX, (s.zoom || 1).toFixed(1) + 'x');
  flag(el.steps, 'is-2', s.zoomLv === 2);
}

// ---------------------------------------------------------------- vitals, ammo, gadgets
function tickVitals(s, dt, now) {
  const hp = s.alive ? clamp(Math.ceil(s.hp || 0), 0, 999) : 0;
  if (hp !== S.hp) {
    if (S.hp >= 0 && hp < S.hp) { S.trailHold = now + 0.45; play(el.hpFlash, KF.flash, 260); } else S.trail = hp;
    S.hp = hp; el.hp.textContent = hp;
    const share = Math.min(1, hp / RULES.hp), lv = share >= HP_STEPS[0] ? 0 : share >= HP_STEPS[1] ? 1 : share >= HP_STEPS[2] ? 2 : 3;
    el.hpFill.style.setProperty('--k', share);              // the bar lies (pro) or stands (simple): the CSS picks the axis
    if (lv !== S.hpLv) { S.hpLv = lv; attr(el.vitals, 'data-lv', lv + ''); }       // white, amber, orange, red
    const low = hp > 0 && hp < 35;
    flag(el.vitals, 'is-low', low); flag(el.low, 'is-on', low);
    if (low && !S.hpSaid && G.phase === 'play') { S.hpSaid = true; S.hpUntil = now + LOW_SAID; }      // in words once a match; after that the edge, the colour and the voice are enough
    el.low.style.opacity = low ? (0.5 + 0.5 * (35 - hp) / 35).toFixed(2) : 0;
    el.low.style.setProperty('--beat', hp < 15 ? '.55s' : '.95s');
  }
  if (S.trail > hp && now > S.trailHold) S.trail = Math.max(hp, S.trail - 75 * dt);
  const tq = Math.round(Math.min(RULES.hp, Math.max(S.trail, hp)) * 2);
  if (tq !== S.trailQ) { S.trailQ = tq; el.hpTrail.style.setProperty('--k', tq / (2 * RULES.hp)); }
  flag(el.vitals, 'is-heal', !!s.healing && !!s.alive); flag(el.vitals, 'is-guard', !!s.guard && !!s.alive && G.phase === 'play');      // just back in, nobody can hurt me: blue, with a small shield
  const sh = Math.max(0, Math.round(s.shield || 0));
  if (sh !== S.shield) {
    S.shield = sh; flag(el.vitals, 'is-sh', sh > 0);
    if (sh > 0) { el.shieldN.textContent = '+' + sh; el.shield.style.setProperty('--k', Math.min(1, sh / RULES.hp)); }
  }
  const en = clamp(Math.floor(s.energy || 0), 0, RULES.energyMax);
  if (en !== S.energy) {
    const from = S.energy; S.energy = en; el.energyN.textContent = en;
    for (let i = 0; i < el.cells.length; i++) { flag(el.cells[i], 'is-on', i < en); if (from >= 0 && i >= from && i < en) play(el.cells[i], KF.gain, 420); }
  }
}
/** The bar under the count: as many parts as the magazine has shots, ten at most. While I reload it fills with the reload. */
function light(n) { if (n === S.lit) return; S.lit = n; for (let i = 0; i < S.tkN; i++) flag(el.ticks[i], 'is-on', i < n); }
const litNow = () => Math.min(S.tkN, Math.ceil(S.mag * S.tkN / Math.max(1, S.gun.mag)));
function tickAmmo(s, w, now) {
  if (w.id !== S.weapon) {
    const first = !S.weapon, g = gunOf(s); S.weapon = w.id; S.melee = !!w.melee; S.mag = -1;
    use(el.gunUse, gunSym(w.id));
    if (!first) {
      play(el.ammo, KF.swap, 200);
      put(el.nameB, g.mk > 1 ? w.name + ' ' + MARKS[g.mk].name : w.name); put(el.nameF, w.cls === w.name ? '' : w.cls); play(el.name, KF.line, 1150, 'linear');
    }
    flag(root, 'blade', S.melee);                         // the blade: no shots to count, nothing to reload, two kinds of swing
    put(el.fireW, S.melee ? 'Swing' : 'Fire'); put(el.adsW, S.melee ? 'Heavy' : 'Scope');
    attr(el.fire, 'aria-label', S.melee ? 'Swing' : 'Fire'); attr(el.ads, 'aria-label', S.melee ? 'Heavy swing' : 'Scope');
    const mode = w.melee ? '' : w.burst > 1 ? 'burst' : w.auto ? 'auto' : ''; flag(el.mode, 'is-on', !!mode); if (mode) use(el.modeUse, mode);
  }
  const gun = gunOf(s);                                   // the blaster in hand with its upgrade mark (shared, frozen)
  if (gun !== S.gun) {
    S.gun = gun; S.mag = -1;
    const mk = gun.mk > 1 ? MARKS[gun.mk].name : '';     // "Pulse Rifle Mk II": a tag by the glyph, or after the name on the slim plate
    put(el.weapon, w.name); put(el.mark, mk ? ' ' + mk : ''); put(el.markTag, mk); flag(el.ammo, 'is-mk', !!mk); put(el.magMax, '/' + gun.mag);
    S.tkN = Math.min(TICKS, gun.mag); S.lit = -1;
    for (let i = 0; i < TICKS; i++) flag(el.ticks[i], 'is-off', i >= S.tkN);
  }
  const mag = Math.max(0, (s.ammo && s.ammo[w.id]) | 0);
  if (mag !== S.mag) {
    S.mag = mag; el.mag.textContent = mag;
    S.low = !S.melee && mag > 0 && mag <= Math.ceil(gun.mag * LOW_AMMO);
    if (S.low && !S.lowSaid && G.phase === 'play') { S.lowSaid = true; S.lowUntil = now + LOW_SAID; }
    flag(el.ammo, 'is-low', S.low); flag(el.ammo, 'is-empty', mag === 0 && !S.melee);
    light(litNow());
  }
  const slots = s.slots || [], alt = w.melee ? s.lastGun || slots[0] : slots[0] === w.id ? slots[1] : slots[0];
  if (alt !== S.alt) { S.alt = alt; S.altMag = -1; if (alt) use(el.altUse, gunSym(alt)); }
  const am = alt && s.ammo ? s.ammo[alt] | 0 : 0;
  if (am !== S.altMag) { S.altMag = am; el.altMag.textContent = am; }
  flag(el.ammo, 'is-oc', !!s.overcharge);
}
function tickReload(s, w, now) {
  const busy = s.alive && !w.melee && s.reloadUntil > now && s.reloadDur > 0;
  const rq = busy ? Math.round(clamp(1 - (s.reloadUntil - now) / s.reloadDur, 0, 1) * 100) : -1;
  if (rq !== S.reload) {
    S.reload = rq; flag(root, 'reloading', rq >= 0);
    light(rq >= 0 ? Math.floor(rq * S.tkN / 100) : litNow());
    if (rq >= 0) { el.reload.style.strokeDashoffset = 100 - rq; el.reloadArc.style.strokeDashoffset = 100 - rq; el.ammoBar.style.transform = 'scaleX(' + rq / 100 + ')'; }
  }
  // the buttons say it themselves: Reload is red when there is nothing left, amber when it runs low, faint when the magazine is full; Fire is faint while nothing would come out
  const idle = !w.melee && rq < 0 && s.alive;
  flag(el.reloadBtn, 'is-need', idle && S.mag === 0); flag(el.reloadBtn, 'is-low', idle && S.low); flag(el.reloadBtn, 'is-full', idle && S.mag >= S.gun.mag); flag(el.fire, 'is-dry', !w.melee && s.alive && (S.mag === 0 || rq >= 0));
}
/** The switcher. Pro: all three places, the one in hand bright. Simple: what I could take, the blaster that comes next large with its shots; the place in hand lies unseen on the count, where a
 *  resting thumb looks at the weapon (input.js). */
function tickSlots(s, w) {
  for (let i = 0; i < 3; i++) {
    const c = el.slots[i], id = i < 2 ? s.slots && s.slots[i] : s.blade || 'edge', g = id && WEAPONS[id], mine = id === w.id, n = g && !g.melee && !mine ? (s.ammo && s.ammo[id]) | 0 : -1;
    flag(c.node, 'is-none', !g); if (!g) continue;
    use(c.use, gunSym(id)); flag(c.node, 'is-in', mine); flag(c.node, 'is-next', !mine && id === S.alt); flag(c.node, 'is-dry', n === 0);
    if (n !== c.v || id !== c.id || mine !== c.mine) { c.v = n; c.id = id; c.mine = mine; put(c.n, n < 0 ? '' : String(n)); attr(c.node, 'aria-label', g.name + (mine ? ', in hand' : '')); }
  }
}
function tickGadgets(s, now) {
  const ready = s.alive && G.phase === 'play', en = S.energy, simple = G.cfg && G.cfg.controls !== 'pro';
  for (let i = 0; i < gad.length; i++) {
    const g = gad[i], count = simple && g.id === SIMPLE_GADGET;     // the simple screen counts grenades, it does not show energy
    let on = !count && g.until > now;
    if (on && g.id === 'shield') on = s.shield > 0 || now - g.from < 0.4;
    if (on && g.id === 'turret') on = S.myTurret || now - g.from < 1.2;
    const state = on ? 'on' : ready && en >= g.cost ? 'ok' : 'no';
    if (state !== g.state) { g.state = state; g.btn.dataset.s = state; }
    const prog = on ? Math.round(100 * (g.until - now) / g.total) : state === 'no' ? Math.round(100 * Math.min(1, en / g.cost)) : 0;
    if (prog !== g.prog) { g.prog = prog; g.arc.style.strokeDashoffset = 100 - prog; }
    const n = count ? Math.floor(Math.max(0, en) / g.cost) : -1;     // how many are ready (SPEC 13.14); -1 = show the price
    if (n !== g.n) {
      if (n > g.n && g.n >= 0 && ready) play(g.badge, KF.gain, 420);                  // one more is ready
      g.n = n; g.badge.textContent = n < 0 ? g.cost : n;
      g.btn.setAttribute('aria-label', n < 0 ? GADGETS[g.id].name + ', ' + g.cost + ' energy' : GADGETS[g.id].name + ', ' + n + ' ready');
    }
  }
}

// ---------------------------------------------------------------- blind, damage arcs
function showCover(k) { const q = Math.round(k * 25) / 25; if (q !== S.blind) { S.blind = q; el.blind.style.opacity = q; } }
function tickBlind(s, now) {
  const calm = calmer(); flag(el.blind, 'is-calm', calm); showCover(coverStep(S.cover, now, s.blindUntil, calm));
}
function tickArcs(s, now) {
  const scoped = S.scope > 0, low = pro() || S.bossId !== null, lefty = !!(root._k && root._k.lefty);      // low: along the top there is something already
  if (scoped !== ARC.scoped || low !== ARC.low || lefty !== ARC.lefty) { ARC.scoped = scoped; ARC.low = low; ARC.lefty = lefty; for (const a of arcs) a.rot = 999; }
  for (let i = 0; i < arcs.length; i++) {
    const a = arcs[i]; if (!a.on) continue;
    const t = (now - a.t0) / a.dur;
    if (t >= 1 || !s.alive) { a.on = false; a.op = 0; a.node.style.opacity = 0; continue; }
    const rot = Math.round(angDiff(a.yaw, s.yaw)), op = Math.round((t < 0.15 ? 1 : 1 - (t - 0.15) / 0.85) * a.k * 20) / 20;
    if (op !== a.op) { a.op = op; a.node.style.opacity = op; }
    if (rot !== a.rot) { a.rot = rot; arcAt(rot, View.w, View.h, ARC, SPOT); a.node.style.transform = `translate(calc(${SPOT[0].toFixed(1)}px - ${SPOT[2].toFixed(2)} * var(--in)), ${SPOT[1].toFixed(1)}px) rotate(${rot}deg)`; }
  }
}

// ---------------------------------------------------------------- centre column
function tickTarget(s, now) {
  const t = s.alive && now >= S.confirmUntil && G.phase === 'play' ? s.target : null;      // nobody's name before "Go": the count stands there
  if (t) {
    const p = G.players.get(t.id), again = now - S.aimAt > 1.2; S.aimAt = now;
    let hp = 0, name = 'Turret';
    if (p) { hp = clamp((p.hp || 0) / (p.hpMax || RULES.hp), 0, 1); name = p.name; } else { const tu = findTurret(t.id); hp = tu ? clamp(tu.hp / GADGETS.turret.hp, 0, 1) : 1; }
    if (t.id !== S.tgtId) {
      const perk = p ? own(PERKS, p.perk) : null;             // an upgrade target: its name and what it does, no health bar
      S.tgtId = t.id; S.tgtM = -1; S.tgtHp = -1; S.tgtVague = false; S.tgtKind = perk ? 'perk' : p && !(p.bot > 0) ? 'person' : 'bot'; put(el.tgtName, perk ? perk.name : name); flag(el.target, 'is-perk', !!perk); flag(el.target, 'is-thin', S.tgtKind === 'bot');
      if (perk) { put(el.tgtM, perk.text); el.target.style.setProperty('--tint', inkOf(perk.tint)); S.tgtM = -2; }
    }
    if (S.tgtKind === 'person' && S.tgtVague !== !!t.vague) { S.tgtVague = !!t.vague; put(el.tgtName, S.tgtVague ? '' : name); }      // two of us fit as well: no name, only the health
    const hq = Math.round(hp * 40), m = S.tgtM === -2 ? -2 : Math.round(t.dist || 0);
    if (S.tgtHp < 0 || again) S.tgtUntil = now + AIM_NEW; else if (hq !== S.tgtHp) S.tgtUntil = now + AIM_HIT;
    if (hq !== S.tgtHp) { S.tgtHp = hq; el.tgtBar.style.transform = 'scaleX(' + hq / 40 + ')'; }
    if (m !== S.tgtM) { S.tgtM = m; put(el.tgtM, m + ' m'); }
  }
  // a friend whose plate hangs over them in the picture needs no second label (SPEC 13.10), and no friend's name stands on somebody who is out, or may be
  // a bot: only a thin line and the metres, for a moment, when it is new in the sights and when its health changes; nothing hangs over its head meanwhile (Hud.aims, actors.js)
  flag(el.target, 'is-on', !!t && (S.tgtKind !== 'bot' || (now < S.tgtUntil && !S.warnOn && !(s.ads > 0.5))) && !Lock.on(t.id) && !Lock.near && !((Lock.out !== null || Lock.maybe !== null) && isReal(t.id)));
}
const isReal = (id) => { const p = G.players.get(id); return !!p && !(p.bot > 0) && G.world === 'ar'; };
/** Somebody is out and nothing tells whether it is them in my sights (Lock.maybe): no name stands on that person, and the news line says who is out. */
function tickMaybe(s, now) {
  const p = s.alive && G.phase === 'play' && Lock.maybe !== null ? G.players.get(Lock.maybe) : null;
  if (!p || p.alive !== false) { S.mayAt = 0; return; }
  if (!S.mayAt) S.mayAt = now;
  if (now - S.mayAt < 0.25 || now < S.mayQuiet || now < S.confirmUntil || now < S.newsAt + 1.2) return;
  S.mayQuiet = now + (now - p.diedAt > 10 ? 30 : 5);
  put(el.say, p.name + ' is out'); news(el.say, 2500, true);      // white, as large as the clock: I look at the middle of the picture, not at a corner
}
function findTurret(id) { const list = (G.ents && G.ents.turrets) || []; for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }

function tickAlert(s, now) {
  let best = -1, bd = 1e9;
  for (let i = 0; i < alerts.length; i++) {
    const a = alerts[i]; if (!a.on) continue;
    if (now > a.until) { a.on = false; continue; }
    const dx = a.x - s.x, dz = a.z - s.z, d = Math.sqrt(dx * dx + dz * dz);
    if (d < a.r * 1.7 && d < bd) { bd = d; best = i; }
  }
  if (!s.alive) best = -1;
  if (best !== S.alertIdx) {
    S.alertIdx = best; S.alertM = -1; S.promptKind = '?';
    flag(el.alert, 'is-on', best >= 0);
    if (best >= 0) { use(el.alertUse, alerts[best].g); put(el.alertTxt, GADGETS[alerts[best].g].name); }
  }
  const warn = best >= 0;
  if (warn !== S.warnOn) { S.warnOn = warn; el.warnArc.style.opacity = warn ? 0.95 : 0; }
  if (!warn) return;
  const a = alerts[best], m = Math.round(bd), rel360 = Math.round(angDiff(bearing(s.x, s.z, a.x, a.z), s.yaw));
  if (m !== S.alertM) { S.alertM = m; el.alertM.textContent = m + ' m'; }
  flag(el.alert, 'is-in', bd < a.r);
  if (rel360 !== S.warnRot) { S.warnRot = rel360; el.warnArc.style.transform = 'rotate(' + rel360 + 'deg)'; el.alertDir.style.transform = 'rotate(' + rel360 + 'deg)'; }
  const tq = Math.round(clamp((a.until - now) / a.total, 0, 1) * 40);
  if (tq !== S.alertTm) { S.alertTm = tq; el.alertTm.style.transform = 'scaleX(' + tq / 40 + ')'; }
}
/** The real room asks for a look at the floor (Room.ask, SPEC 17.3): advice, so it has the last place of all. Not while anybody is in the sights, I shoot or am being hit, not beside a word of the match or
 *  a note, not in a pause. The room hears in every frame whether the line is there: only those seconds count for it. */
const FLOOR_REST = 3, NOTE_READ = 4;      // s of quiet, nobody in the sights, no shot, no hit, before it comes: a fighter would see it for a blink now and then and never read it
function floorLine(now) {
  const R = ctx && ctx.mods && ctx.mods.Room, ask = R && G.phase === 'play' ? R.ask : null; if (!ask) return null;
  return !G.paused && !G.self.target && now - S.aimAt > FLOOR_REST && now - S.shotAt > FLOOR_REST && now - S.hurtAt > FLOOR_REST && now - S.noteAt > NOTE_READ && !S.sayNext && !S.qLen && !reading(el.say) && !reading(el.banner) && !reading(el.toast) ? ask : null;
}
function tickPrompt(s, now) {
  const ask = floorLine(now); promptKind(s, now, ask); const on = !!ask && S.promptKind === 'floor'; if (on) { const n = Math.round(ask.part * 60); if (n !== S.ring) { S.ring = n; ringAt(el.promptRing, n / 60); } }
  const R = ctx && ctx.mods && ctx.mods.Room; if (R && R.read) R.read(on);
}
function promptKind(s, now, ask) {
  let kind = ''; const f = G.pose && G.pose.found; if (f && f.at > S.foundAt) S.foundAt = f.at;
  // under the centre dot, one word at a time, the most urgent one: somebody at arm's length, the empty magazine in red, low health the first time, why a pull did nothing, the low magazine the first time
  if (S.alertIdx < 0 && s.alive && G.phase === 'play') kind = Lock.near && now >= S.confirmUntil ? 'near' : now < S.needUntil ? 'energy' : now < S.learnUntil && G.pose.vision === 'loading' ? 'learn' : now < S.confirmUntil ? '' : now < S.lateUntil ? 'late' : S.mag === 0 && !S.melee && S.reload < 0 ? 'reload' : now < S.hpUntil ? 'hp' : now < S.sightUntil ? 'sight' : S.low && now < S.lowUntil && S.reload < 0 ? 'low' : ask ? 'floor' : '';
  if (kind === S.promptKind) return;
  S.promptKind = kind; flag(el.prompt, 'is-on', !!kind); attr(el.prompt, 'data-k', kind);
  if (kind === 'reload') { put(el.promptKey, 'R'); put(el.promptTxt, 'Reload'); }
  if (kind === 'near') { put(el.promptKey, ''); put(el.promptTxt, 'Too close. Step back.'); const I = ctx.mods && ctx.mods.Input; if (I && I.rumble) I.rumble(40); }
  if (kind === 'late') { put(el.promptKey, ''); put(el.promptTxt, S.late + ' is out'); }
  if (kind === 'learn') { put(el.promptKey, ''); put(el.promptTxt, 'One moment, your phone learns to see people.'); }
  if (kind === 'hp') { put(el.promptKey, ''); put(el.promptTxt, 'Take cover'); }
  if (kind === 'low') { put(el.promptKey, ''); put(el.promptTxt, 'Low ammo'); }
  if (kind === 'floor') { put(el.promptKey, ''); put(el.promptTxt, FLOOR); }
  if (kind === 'energy') { put(el.promptKey, ''); put(el.promptTxt, S.needTxt); }
  if (kind === 'sight') { put(el.promptKey, ''); put(el.promptTxt, justSeen(now) ? 'Keep the dot on them' : tooDark(now) ? 'Too dark to see players. Play near a lamp.' : 'No player in your sights'); }
}
function tickToast(now) {
  if (S.streak && now >= S.confirmUntil && !reading(el.confirm)) { const k = S.streak; S.streak = null; banner(k.label, k.sub); }
  if (S.waved && now >= S.newsAt + 1.55) { S.waved = false; flag(root, 'waved', false); }
  if (S.sayNext && now >= S.newsAt + 1.2) { put(el.say, S.sayNext); S.sayNext = ''; news(el.say, 2000); }
  if (!S.qLen || now < S.toastAt + 0.9 || (!pro() && now < S.newsAt + 0.9)) return;
  if ((S.alertIdx >= 0 || S.promptKind || (S.downAt && !S.watch)) && root.classList.contains('tight')) return;      // short stage: the warning line or the card owns that strip
  const t = queue[S.qHead]; S.qHead = (S.qHead + 1) % QUEUE; S.qLen--;
  use(el.toastUse, t.icon); put(el.toastVal, t.val); put(el.toastTxt, t.text); put(el.toastMore, t.more);
  S.toastAt = now; if (pro()) play(el.toast, KF.line, 2100, 'linear'); else news(el.toast, 2100);
}

// ---------------------------------------------------------------- respawn, countdown, clock
function tickRespawn(s, now) {
  const offer = !!G.chance && G.phase === 'play';                 // the second chance card is up (SPEC 13.16): the HUD's own card makes room
  if (offer !== S.offer) { S.offer = offer; flag(root, 'offer', offer); }
  if (s.alive && S.outSaid && G.phase === 'play') onSpawn({ me: true });      // the players' list said it before (or without) the event
  if (s.alive || G.phase !== 'play') { S.respawnN = -1; S.downAt = 0; watching(false); cameLate(false); return; }
  if (!S.downAt) S.downAt = now;
  put(el.rsToo, S.too ? 'You also got ' + S.too : '');
  const k = S.killer, one = S.one, out = G.set.mode === 'horde' && (s.lives | 0) <= 0;
  const pals = one && G.world === 'ar' && realOthers();
  flag(el.respawn, 'is-out', out); flag(el.respawn, 'is-one', one); flag(el.respawn, 'is-pals', pals); put(el.rsOut, pals ? 'You are out' : one ? 'Out this round' : 'You are out');
  if (out) { put(el.rsLab, 'Out of lives'); put(el.rsBy, 'Stand by'); put(el.rsHow, 'Your squad fights on'); flag(el.respawn, 'is-head', false); flag(el.respawn, 'is-plain', true); return; }
  const src = k ? k.src : null, name = k ? k.name : s.killedBy, late = one && !name && !src;      // came in while the round was running
  if (!late) outNow();                                     // the players' list said it before (or without) the event
  cameLate(late && pals);
  put(el.rsLab, late ? '' : name ? 'Caught by' : 'Down'); put(el.rsBy, late ? '' : name || (src ? 'Your own ' + srcName(src).toLowerCase() : 'Tagged'));
  put(el.rsHow, late ? 'You join the next round' : src ? srcName(src) : 'Weapon'); use(el.rsUse, srcIcon(src)); flag(el.rsGl, 'is-sq', !!src && !WEAPONS[src]);
  flag(el.respawn, 'is-head', !!(k && k.head)); flag(el.respawn, 'is-plain', late);
  put(el.rsInLab, pals ? 'Still in: ' + S.inNames : one ? 'still in' : 'Back in');
  if (pals) {                                                // friends in the real world: what to do now, and who is still in by name (SPEC 15.9)
    if (late) { put(el.rsOut, 'You are in the next round'); put(el.rsHow, fmtClock(Math.max(0, Math.ceil(G.clock.left || 0))) + ' left'); } else { put(el.rsHow, 'Step aside and watch'); flag(el.respawn, 'is-plain', true); }
    if (S.respawnN !== -2) { S.respawnN = -2; el.rsN.textContent = ''; }
    watching(now - S.downAt > OUT_CARD && !(late && G.pose.camera === false)); return;
  }
  if (one) {                                                 // out for the round: who is left, and after a moment the card makes room to watch
    if (S.inN !== S.respawnN) { S.respawnN = S.inN; el.rsN.textContent = S.inN; }
    watching(now - S.downAt > OUT_CARD); return;
  }
  const left = Math.max(0, (s.respawnAt || 0) - now), n = Math.ceil(left);
  if (n !== S.respawnN) { S.respawnN = n; el.rsN.textContent = n; play(el.rsN, KF.pop, 200); }
  const q = Math.round(clamp(1 - left / RULES.respawn, 0, 1) * 60);
  if (q !== S.respawnBar) { S.respawnBar = q; el.rsBar.style.transform = 'scaleX(' + q / 60 + ')'; }
}
// ---------------------------------------------------------------- the marks over real people who are out (SPEC 13.20)
/** Whoever is out carries OUT and the seconds until they are back, on every phone that sees them, and BACK IN for a moment after it, with a small shield as long as nobody can hurt them. */
function pickOuts(s, now) {
  for (const m of outs) {
    if (m.id === null) continue;
    const p = G.players.get(m.id);
    if (!p || p.away) dropMark(m);
    else if (p.alive !== false) { if (m.back) { flag(m.node, 'is-safe', !!p.guard); if (p.guard) m.met = true; else if (now >= m.until - (m.met ? BACK_SAID / 2 : 0)) dropMark(m); } else if (m.on) { m.back = true; m.met = false; m.until = now + BACK_SAID; dressMark(m, p); } else dropMark(m); }
    else if (m.back) { m.back = false; dressMark(m, p); }
    else if (!standsOut(p, s)) dropMark(m);
  }
  const lk = Lock.out !== null ? G.players.get(Lock.out) : null;
  if (lk) giveMark(lk);
  for (let i = 0; i < plist.length; i++) if (plist[i] !== lk && standsOut(plist[i], s)) giveMark(plist[i]);
}
/** Out, a real person, and I know where they stand: the camera has them, or GPS points at them and at nobody who is still in. */
function standsOut(p, s) {
  if (p.alive !== false || p.bot > 0 || p.isMe || p.away || G.world !== 'ar') return false;
  if (Lock.on(p.id)) return !Lock.of(p.id).going;
  if (!located(p) || unplaced(p)) return false;
  const x = p.rx != null ? p.rx : p.x, z = p.rz != null ? p.rz : p.z, off = Math.atan(((p.acc || 0) + 5) / Math.max(1, Math.hypot(x - s.x, z - s.z))) / DEG;
  if (off > GPS_OFF) return false;
  const at = bearing(s.x, s.z, x, z);
  if (Lock.id !== null && Math.abs(angDiff(at, bearing(s.x, s.z, Lock.x, Lock.z))) < off) return false;      // the camera says who stands there
  if (Lock.maybe !== null && Math.abs(angDiff(at, s.yaw)) < off + 8) return false;                            // ... or shows somebody there, and it may be another
  for (let i = 0; i < plist.length; i++) {
    const q = plist[i]; if (q === p || q.bot > 0 || q.isMe || q.alive === false) continue;
    if (!located(q) || Math.abs(angDiff(at, bearing(s.x, s.z, q.x, q.z))) < off + 8) return false;
  }
  return true;
}
function giveMark(p) {
  let m = null;
  for (const q of outs) { if (q.id === p.id) return; if (q.id === null && !m) m = q; }
  if (!m) return;
  m.id = p.id; m.back = false; m.x = m.y = -1; m.n = -1; dressMark(m, p);
}
function dressMark(m, p) { put(m.nm, p.name); put(m.w, m.back ? 'BACK IN' : 'OUT'); flag(m.node, 'is-back', m.back); m.n = -1; play(m.in, KF.drop, 160); }
/** My shot at somebody who is just back in does not count: their shield jumps. */
function onSoaked(e) { for (const m of outs) if (m.back && e && m.id === e.id) play(m.safe, KF.jump, 200); }
function dropMark(m) { m.id = null; m.back = false; if (m.on) { m.on = false; flag(m.node, 'is-on', false); } }
/** The name of somebody who plays, over the one I aim at (drawPlateFor, actors.js): RED.x, y: what it hangs from, half: half as wide, top: where it ends; on: it is there. */
function redName(s, R) {
  const t = s.target, p = t && !(t.bot > 0) ? G.players.get(t.id) : null; RED.on = !!p && !(p.bot > 0) && p.alive !== false && Lock.id === p.id && Lock.out === null; if (!RED.on) return;
  Lock.anchor(p.id, p.x, 2.15, p.z, false, AT); R.toScreen(AT[0], AT[1], AT[2], ON); const sc = markScale(Lock.dist); RED.on = !ON.behind; RED.x = ON.x; RED.y = ON.y; RED.half = 62 * sc; RED.top = ON.y - 51 * sc - 3;
}
/** Every frame: over the head of the person in the picture, on the stage, and never on the dot, a button or the name of the one I aim at. Two that would lie on each other: the further one goes
 *  above the nearer one, and where there is no room for that it waits. */
function tickOuts(s, now) {
  const R = ctx && ctx.R; if (!R || !R.toScreen) return;
  const f = clamp(View.h * 0.002564, 1, 1.22), high = Math.round(58 * f); redName(s, R);
  for (let i = 0; i < outs.length; i++) {
    const m = outs[i]; if (m.id === null) continue;
    const p = G.players.get(m.id); if (!p) { dropMark(m); continue; }
    Lock.anchor(m.id, p.rx != null ? p.rx : p.x, 2.15, p.rz != null ? p.rz : p.z, located(p) && !unplaced(p), AT);
    R.toScreen(AT[0], AT[1], AT[2], ON);
    const W = View.w, H = View.h, half = 52; let x = Math.round(clamp(ON.x, W * 0.17 + half, W * 0.83 - half)), y = Math.round(clamp(ON.y, H * 0.27, H * (0.86 - 0.38 * clamp((Math.abs(x / W - 0.5) - 0.1) / 0.05, 0, 1))));      // the buttons are low at the sides
    let on = !ON.behind && ON.x > -20 && ON.x < W + 20 && ON.y > -40 && ON.y < H * 1.1 && (Lock.on(m.id) ? !Lock.of(m.id).going : m.back || located(p));      // the lock lets go: the mark fades where it stands
    if (Math.abs(x - W / 2) < half + 16 && y > H / 2 - 18 && y < H / 2 + 84) y = Math.round(H / 2 - 18);
    m.far = Lock.on(m.id) ? Lock.of(m.id).dist : Math.hypot((p.rx != null ? p.rx : p.x) - s.x, (p.rz != null ? p.rz : p.z) - s.z);
    for (let k = 0; k < outs.length; k++) { const o = outs[k]; if (o !== m && o.id !== null && o.on && (o.far < m.far || (o.far === m.far && k < i)) && Math.abs(o.x - x) < 112 * f && Math.abs(o.y - y) < high) y = o.y - high; }
    if (RED.on && Lock.id !== m.id && y > RED.top && y - high < RED.y && Math.abs(x - RED.x) < RED.half + half * f) { if (RED.top >= high) y = Math.round(RED.top); else x = Math.round(RED.x + (x < RED.x ? -1 : 1) * (RED.half + half * f)); }
    if (y < high) on = false;
    if (on !== m.on) { m.on = on; flag(m.node, 'is-on', on); }
    if (!on) continue;
    if (x !== m.x || y !== m.y) { m.x = x; m.y = y; m.node.style.transform = 'translate(' + x + 'px,' + y + 'px)'; }
    const to = ON.x < x - 24 ? -1 : ON.x > x + 24 ? 1 : 0; if (to !== m.to) { m.to = to; flag(m.node, 'is-l', to < 0); flag(m.node, 'is-r', to > 0); }      // held in: they stand further out than the mark can go
    const n = m.back || S.one || (G.set.mode === 'horde' && (p.lives | 0) <= 0) ? 0 : Math.ceil(p.diedAt + RULES.respawn - now), k = n > 0 && n <= RULES.respawn ? n : 0;
    if (k !== m.n) { m.n = k; put(m.sec, k > 0 ? k : ''); }
  }
}
const ON = { x: 0, y: 0, behind: false }, RED = { on: false, x: 0, y: 0, half: 0, top: 0 };

/** A friend who came in while a round runs (SPEC 15.9): no weapon and no buttons, and while his camera is off a plain page instead of a black picture. */
function cameLate(on) { S.lateOn = on; flag(root, 'late', on); flag(root, 'blank', on && G.pose.camera === false); }
function watching(on) { if (on !== S.watch) { S.watch = on; flag(root, 'watch', on); flag(el.respawn, 'is-dock', on); } }

// ---------------------------------------------------------------- boss bar, upgrade pick, the end moment
function tickBoss(now) {
  const w = G.ents && G.ents.wave, p = w && w.boss != null ? G.players.get(w.boss) : null, on = !!p && !!p.alive && G.phase === 'play';
  flag(root, 'boss', on);
  if (!on) { S.bossId = null; return; }
  if (p.id !== S.bossId) {
    const b = bossOf(p.boss);
    S.bossId = p.id; S.bossHp = -1; put(el.bossName, p.name || (b ? b.name : 'Boss'));
    el.boss.style.setProperty('--tint', inkOf(b ? b.tint : HOSTILE.int));
    if (!S.bossSeen) { S.bossSeen = true; S.tipUntil = now + BOSS_TIP; }
  }
  flag(el.boss, 'is-tip', now < S.tipUntil);
  const q = Math.round(clamp((p.hp || 0) / (p.hpMax || RULES.hp), 0, 1) * 200);
  if (q !== S.bossHp) { S.bossHp = q; el.bossFill.style.transform = 'scaleX(' + q / 200 + ')'; }
}
function tickPick() {
  const w = G.ents && G.ents.wave, left = w && G.phase === 'play' ? +w.pick || 0 : 0, n = left > 0 ? Math.ceil(left) : 0;
  if (n !== S.pickN) { S.pickN = n; flag(root, 'picking', n > 0); if (n > 0) put(el.pickN, n + ' s'); }
  if (n <= 0) return;
  const q = Math.round(clamp(left / PICK_S, 0, 1) * 60);
  if (q !== S.pickBar) { S.pickBar = q; el.pickBar.style.transform = 'scaleX(' + q / 60 + ')'; }
}
/** The win / lose moment: for END_MOMENT s after the result the HUD stays over the live view, controls hidden (SPEC 13.5). */
function tickEnd(now) {
  const at = G.phase === 'end' && G.result && !G.result.late ? G.endAt || S.endAt : 0, on = at > 0 && now - at < END_MOMENT;
  if (flag(root, 'ending', on) && on) showEnd(G.result);
}
function showEnd(r) {
  if (G.self) tickSlow(G.self, G.now);                       // the last score, as the result left it
  const m = (MODE_IDS.indexOf(r.mode) >= 0 ? MODES[r.mode] : MODES[G.set.mode]) || MODES.ffa, w = r.winner || {}, board = Array.isArray(r.board) ? r.board : [];
  const mine = G.players.get(G.meId);
  let team = mine ? mine.team | 0 : 0, humans = 0, drones = 0;
  for (let i = 0; i < board.length; i++) { const row = board[i]; if (!row) continue; if (row.bot) drones++; else humans++; if (row.id === G.meId) team = row.team | 0; }
  const said = r.outcome === 'win' || r.outcome === 'lose' || r.outcome === 'draw' ? r.outcome : '';      // Client's verdict, the one the results show
  const kind = m.coop ? 'wave' : said || (w.draw ? 'draw' : (m.teams ? !!w.team && w.team === team : w.id != null && w.id === G.meId) ? 'win' : 'lose');
  put(el.endT, kind === 'wave' ? (r.waves > 0 ? 'Wave ' + (r.waves | 0) : 'Over') : kind === 'win' ? 'Victory' : kind === 'lose' ? 'Defeat' : r.reason === 'quit' || r.reason === 'lost' || r.reason === 'left' ? 'Match ended' : 'Draw');
  let line = m.name + ' · ' + humans + (humans === 1 ? ' player' : ' players');
  if (drones) line += ' · ' + plural(drones, 'bot');
  if (m.coop && r.bosses > 0) line += ' · ' + (r.bosses | 0) + (r.bosses === 1 ? ' boss down' : ' bosses down');
  // with real friends in the place the band stands at the top, off the friend and the OUT over him; two friends read each other's name, more of them who got whom last
  const due = duelEnd(r, G.meId), friends = realOthers();
  if (due) { put(el.endT, due.title); line = due.line; } else if (friends && G.world === 'ar' && S.got && G.now - S.gotAt < 4 && (r.reason === 'last' || r.reason === 'limit')) line = S.got;
  put(el.endS, line); flag(el.end, 'is-high', friends && G.world === 'ar');
  flag(el.end, 'is-win', kind === 'win'); flag(el.end, 'is-lose', kind === 'lose');
  play(el.end, KF.end, 320, 'cubic-bezier(.2,.75,.2,1)');
}
function tickCountdown(now) {
  if (G.phase === 'countdown') {
    const n = Math.ceil(G.clock.countdown || 0);
    if (n === S.cdN && G.clock.wait === S.cdWait) return;
    S.cdN = n; S.cdWait = G.clock.wait;
    const wait = n > 3 || n <= 0;
    flag(el.count, 'is-wait', wait); flag(el.count, 'is-go', false);
    put(el.countN, G.clock.walk ? '' : wait ? (pro() ? 'Get ready' : '') : n); play(el.countN, KF.count, 200);
    if (G.clock.walk) walkApart(n); else brief();
  } else if (S.goUntil && now > S.goUntil) { S.goUntil = 0; flag(el.count, 'is-go', false); }
}
/** One short line at match start that names the boosts in effect ("Boosts on: Armor + Double XP"), then it is gone. */
function boostLine(s) {
  const list = s.boosts; if (!list || !list.length) return;
  let text = '', n = 0;
  for (let i = 0; i < list.length; i++) { const b = BOOSTS[list[i]]; if (b) { text += (n ? ' + ' : '') + b.name; n++; } }
  if (!n) return;
  put(el.say, (n > 1 ? 'Boosts on: ' : 'Boost on: ') + text); news(el.say, 3400);
}
/** With friends in the real world the first seconds are for walking apart: one large line with the seconds, one small one, and nothing else on a clear picture (SPEC 13.5). */
function waitLine(ids) {
  const p = ids.length === 1 && G.players.get(ids[0]);
  return 'Getting ' + (ids.length > 1 ? ids.length + ' phones' : ids[0] === G.meId ? 'your phone' : p && p.name ? p.name + "'s phone" : 'a phone') + ' ready';
}
function walkApart(n) {
  put(el.briefB, 'Walk apart'); put(el.briefE, n); put(el.briefT, G.clock.wait ? waitLine(G.clock.wait) : spaceOf(G.set).id === 'room' ? 'Look up. Three big steps or more.' : 'Look up. Spread out.');
  flag(el.briefE, 'h-t1', false); flag(el.briefE, 'h-t2', false);
}
function brief() {
  const m = MODES[G.set.mode] || MODES.ffa, p = G.players.get(G.meId), foe = duelist(), team = p && m.teams && !foe ? p.team | 0 : 0;
  put(el.briefB, foe ? 'You against ' + foe.name : m.name); put(el.briefT, foe ? duelFor(G.set) : m.coop && !realOthers() ? 'Hold out against the waves. You have ' + m.lives + ' lives.' : !oneLife(G.set) ? m.desc : m.teams ? 'One life each. Last team standing wins.' : 'One life each. Last one standing wins.');
  put(el.briefE, team ? 'You are ' + TEAM[team].name : '');
  flag(el.briefE, 'h-t1', team === 1); flag(el.briefE, 'h-t2', team === 2);
}
/** Two friends and nobody else: the other one (SPEC 15.9). Names stand for teams then. */
const duelist = () => (G.players.size === 2 && G.role !== 'solo' ? rival([...G.players.values()], G.meId, G.set.mode) : null);
function tickClock() {
  const playing = G.phase === 'play', left = Math.max(0, Math.ceil(playing ? G.clock.left || 0 : G.clock.left || (G.set.mins || 0) * 60));
  if (left === S.clock) return;
  S.clock = left; el.clock.textContent = fmtClock(left);
  flag(el.clock, 'is-hot', playing && left <= 30); flag(el.clock, 'is-last', playing && left <= 10);
}

// ---------------------------------------------------------------- four times a second: score, chips, feed, board
function tickSlow(s, now) {
  plist.length = 0; let bots = 0;
  for (const p of G.players.values()) { plist.push(p); if (p.bot) bots++; }
  S.drones = bots;
  const tur = (G.ents && G.ents.turrets) || []; S.myTurret = false;
  for (let i = 0; i < tur.length; i++) if (tur[i].owner === G.meId) S.myTurret = true;
  pickOuts(s, now);
  flag(root, 'trying', !!G.tryOut); put(el.tryName, G.tryOut && WEAPONS[G.tryOut] ? WEAPONS[G.tryOut].name : '');      // trying a weapon: no clock and no score, its name
  S.rival = duelist(); flag(root, 'pals', G.world === 'ar' && realOthers()); sideColours(); tickScore(s); tickPerks(); tickChips(s);
  if (feed.length && now - feed[0].t > FEED_LIFE) feed.shift();
  renderFeed(now);
  if (S.boardOn) fillBoard();
}
function tickScore(s) {
  const mode = G.set.mode, m = MODES[mode] || MODES.ffa;
  if (S.one) countIn();
  if (mode === 'horde') scoreHorde(s); else if (m.teams) scoreTeam(m, mode === 'zone'); else scoreFfa(m);
}
/** One-life rounds: who is still in, all together and a side. */
function countIn() {
  let n = 0, a = 0, b = 0, sa = 0, sb = 0, who = '', more = 0; const down = !!G.self && !G.self.alive;
  for (let i = 0; i < plist.length; i++) {
    const p = plist[i], t = p.team | 0;
    if (t === 1) sa++; else if (t === 2) sb++;
    if (!p.alive) continue;
    n++; if (t === 1) a++; else if (t === 2) b++;
    if (down) { if (n <= IN_NAMES) who += (n > 1 ? ', ' : '') + p.name; else more++; }
  }
  if (down) S.inNames = who + (more ? ' + ' + more : '');
  S.inN = n; S.in1 = a; S.in2 = b; S.sz1 = sa; S.sz2 = sb;
}
function inPips(list, size, n) { for (let i = 0; i < list.length; i++) { flag(list[i], 'is-on', i < size); flag(list[i], 'is-in', i < n); } }
/** A count that jumps when it goes up. */
function tally(node, v) { if (node._t !== v) { const up = typeof node._t === 'number' && v > node._t; put(node, v); if (up) play(node, KF.jump, 700); } }
function scoreFfa(m) {
  const meP = G.players.get(G.meId), mine = meP ? meP.k | 0 : 0;
  let rank = 1, best = null;
  for (let i = 0; i < plist.length; i++) {
    const p = plist[i]; if (p === meP) continue;
    if ((p.k | 0) > mine) rank++;
    if (!best || (p.k | 0) > (best.k | 0)) best = p;
  }
  put(el.ffaRank, ORD[rank] || rank + 'th'); flag(el.ffaRank, 'is-top', rank === 1 && !!best);
  tally(el.ffaTags, mine);
  put(el.ffaLab, rank === 1 ? 'Runner-up' : 'Leader');
  put(el.ffaRival, best ? best.name : 'No rivals'); put(el.ffaRivalTags, best ? best.k | 0 : '');
  put(el.cap, S.one ? 'One life' : 'First to ' + m.limit);
  if (S.one) put(el.inN, S.inN);
}
function scoreTeam(m, zone) {
  const a = G.teamScore[1] | 0, b = G.teamScore[2] | 0, lim = m.limit || 1, meP = G.players.get(G.meId), team = meP ? meP.team | 0 : 0;
  // the simple screen: You and Them, my side first. The names of the teams are for the lobby and the results
  const plain = team > 0 && (!pro() || !!S.rival), them = S.rival ? S.rival.name : 'Them'; put(el.t1Name, plain ? (team === 1 ? 'You' : them) : TEAM[1].name); put(el.t2Name, plain ? (team === 2 ? 'You' : them) : TEAM[2].name); flag(root, 'mine2', plain && team === 2);
  flag(el.t1Name, 'is-me', team === 1); flag(el.t2Name, 'is-me', team === 2);
  if (S.one) {                                               // the big numbers are the players still in, a pip for everyone on the side
    put(el.t1, S.in1); put(el.t2, S.in2); inPips(el.ins[1], S.sz1, S.in1); inPips(el.ins[2], S.sz2, S.in2);
    put(el.cap, 'One life'); return;
  }
  tally(el.t1, a); tally(el.t2, b);
  const fa = Math.round(clamp(a / lim, 0, 1) * 100), fb = Math.round(clamp(b / lim, 0, 1) * 100);
  if (fa !== S.b1) { S.b1 = fa; el.b1.style.transform = 'scaleX(' + fa / 100 + ')'; }
  if (fb !== S.b2) { S.b2 = fb; el.b2.style.transform = 'scaleX(' + fb / 100 + ')'; }
  put(el.cap, 'First to ' + lim);
  if (!zone) return;
  const z = G.ents && G.ents.zone, pips = z ? Math.round(clamp(z.prog || 0, 0, 1) * 4) : 0;
  attr(el.zone, 'data-own', z ? (z.owner | 0) + '' : '0'); attr(el.zone, 'data-cap', z ? (z.cap | 0) + '' : '0');
  flag(el.zone, 'is-con', !!(z && z.contested));
  for (let i = 0; i < 4; i++) flag(el.zonePips[i], 'is-on', i < pips);
}
function scoreHorde(s) {
  const w = G.ents && G.ents.wave, rest = !w || w.next > 0, lives = s.lives | 0;      // no wave yet, or before the first: it is wave 1 from the 3-2-1 on
  put(el.wave, Math.max(1, w ? w.n | 0 : 1));
  put(el.leftLab, rest ? (G.cfg && G.cfg.controls === 'pro' ? 'Next wave' : 'Next') : 'Bots'); put(el.left, rest ? Math.ceil(w ? w.next : FIRST_WAVE) + ' s' : w.left | 0);
  for (let i = 0; i < el.lives.length; i++) flag(el.lives[i], 'is-on', i < lives);
  put(el.cap, 'Last stand');
}
function tickChips(s) {
  const ar = G.world === 'ar', cfg = G.cfg || {}, inp = G.input || {}, pose = G.pose || {};
  const simple = cfg.controls !== 'pro', perkRows = !S.perkN ? 0 : S.perkN > 2 ? 2 : 1;
  // pro: upgrade chips share the column with the notes. Simple: the notes corner holds NOTE_ROWS lines in all - upgrades, then
  // what needs attention, then the newest tags - so that it ends above the ammo read-out.
  S.chipMax = simple ? NOTE_ROWS - perkRows : !S.perkN ? CHIPS : 4;
  const sh = S.short, level = G.role === 'solo' && G.set.mode !== 'horde' ? BOT_LEVELS[G.set.botLevel] : null;
  let n = 0;
  if (s.overcharge > 0 && s.alive) chip(n++, sh ? 'Charged' : 'Overcharge ' + Math.ceil(s.overcharge) + ' s', 'hot');
  const pro = cfg.controls === 'pro', people = realOthers();
  if (ar) {
    if (pro) chip(n++, 'Real world', '');
    if (pose.camera === false && !S.lateOn) chip(n++, sh ? 'No camera' : 'Camera is off', 'warn');
    // on the simple screen these are for the 3-2-1, or for a few seconds when they come up: in the fight nobody can do anything about them
    const gps = !people || S.lateOn || (G.set.hit === 'cam' && G.set.mode !== 'zone') ? '' : pose.anchor || !pose.fix ? 'none' : pose.acc > 12 ? 'poor' : '', wait = G.phase !== 'play'; if (gps !== S.noteKey) { S.noteKey = gps; S.noteUntil = G.now + STATUS_READ; }
    const told = simple && !wait && G.now > S.noteUntil;
    if (people && pose.vision === 'failed') chip(n++, sh ? 'People not seen' : 'This phone can\'t see people', 'warn');      // it stays: shots and places go by GPS alone, and whoever plays has to know why they are off
    if (gps === 'none' && !told) chip(n++, sh ? 'No GPS' : 'Waiting for GPS', 'warn');
    else if (gps === 'poor' && !told) chip(n++, 'GPS ±' + Math.round(pose.acc || 0) + ' m', 'warn');
    else if (pro && people) chip(n++, 'GPS ±' + Math.round(pose.acc || 0) + ' m', 'ok');
  }
  if (pro && S.drones) chip(n++, level && !sh ? 'Bots · ' + level.name : 'Bots', '');
  if (pro && cfg.aimAssist && inp.touch && (!ar || S.drones)) chip(n++, sh ? 'Assist' : 'Aim assist', 'ok');
  for (let i = Math.min(n, S.chipMax); i < CHIPS; i++) flag(el.chips[i].node, 'is-on', false);
  if (!simple) { S.feedMax = S.feedCap; return; }
  const rows = Math.min(n, S.chipMax) + perkRows;
  if (rows !== S.rows) { S.rows = rows; root.style.setProperty('--rows', rows); S.feedMax = clamp(NOTE_ROWS - rows, 0, TAG_ROWS); }
}
/** Another real person plays: only then does a place on the map matter. Bots stand where the phone puts them, and a match
 *  hosted for friends who have not come yet is no different from one alone. */
function realOthers() {
  if (G.role === 'solo') return false;
  for (const p of G.players.values()) if (!p.isMe && !(p.bot > 0) && !p.away) return true;
  return false;
}
/** Upgrades the squad owns (Last Stand): a chip each, with how often it was taken. */
function tickPerks() {
  const w = G.ents && G.ents.wave, have = w && w.perks;
  let kinds = 0;
  for (let i = 0; i < PERK_IDS.length; i++) {
    const c = el.perks[i], n = have ? have[PERK_IDS[i]] | 0 : 0;
    flag(c.node, 'is-on', n > 0); if (n > 0) { put(c.n, n); kinds++; }
  }
  S.perkN = kinds;
}
function chip(i, text, tone) {
  if (i >= S.chipMax) return;
  const c = el.chips[i]; put(c.txt, text);
  flag(c.node, 'is-on', true); flag(c.node, 'is-ok', tone === 'ok'); flag(c.node, 'is-warn', tone === 'warn'); flag(c.node, 'is-hot', tone === 'hot');
}
function renderFeed(now) {
  const skip = Math.max(0, feed.length - S.feedMax);          // a short stage keeps the newest lines
  for (let i = 0; i < FEED; i++) {
    const row = el.feed[i], f = feed[i + skip];
    flag(row.node, 'is-on', !!f); if (!f) continue;
    put(row.a, f.byRel === 'me' ? 'You' : f.by); put(row.v, f.toRel === 'me' ? 'You' : f.to); relClass(row.a, f.byRel); relClass(row.v, f.toRel);
    use(row.use, f.icon); flag(row.gl, 'is-sq', f.sq);
    flag(row.node, 'is-head', f.head); flag(row.node, 'is-mine', f.mine); flag(row.node, 'is-old', now - f.t > FEED_LIFE - 2);
  }
}
function relClass(node, r) { flag(node, 'is-me', r === 'me'); flag(node, 'is-fr', r === 'fr'); flag(node, 'is-fo', r === 'fo'); }

const byScore = (a, b) => (S.one ? !!b.alive - !!a.alive : 0) || (b.score | 0) - (a.score | 0) || (b.k | 0) - (a.k | 0) || (a.d | 0) - (b.d | 0);
function fillBoard() {
  const mode = G.set.mode, m = MODES[mode] || MODES.ffa, w = G.ents && G.ents.wave;
  bufA.length = 0; bufB.length = 0;
  for (let i = 0; i < plist.length; i++) { const p = plist[i]; if (mode === 'horde' && p.bot) continue; (m.teams && p.team === 2 ? bufB : bufA).push(p); }
  bufA.sort(byScore); bufB.sort(byScore);
  fillTab(el.tabs[0], bufA, m.teams ? 1 : 0, true); fillTab(el.tabs[1], bufB, m.teams ? 2 : 0, m.teams);
  put(el.bdTitle, S.rival ? 'You against ' + S.rival.name : m.name); put(el.bdSub, mode === 'horde' ? 'Wave ' + Math.max(1, w ? w.n | 0 : 1) : S.one ? 'One life' : 'First to ' + m.limit); put(el.bdClock, fmtClock(G.clock.left || 0));
  put(el.bdFoot, mode === 'horde' && w ? plural(w.left | 0, 'bot') + ' left' : G.net && G.net.code && G.role !== 'solo' ? 'Match code ' + G.net.code : '');
}
function fillTab(tab, list, team, show) {
  flag(tab.node, 'is-on', show); flag(tab.node, 'is-t1', team === 1); flag(tab.node, 'is-t2', team === 2);
  if (!show) return;
  put(tab.name, team ? (S.rival ? (S.rival.team === team ? S.rival.name : 'You') : TEAM[team].name) : G.set.mode === 'horde' ? 'Squad' : 'Players'); put(tab.total, team ? G.teamScore[team] | 0 : '');
  for (let i = 0; i < ROWS; i++) {
    const r = tab.rows[i], p = list[i];
    flag(r.node, 'is-on', !!p); if (!p) continue;
    put(r.rk, i + 1); put(r.nm, p.name); put(r.tag, p.away ? 'Away' : S.one && !p.alive ? 'Out' : p.bot ? 'Bot' : '');
    put(r.t, p.k | 0); put(r.d, p.d | 0); put(r.a, p.a | 0); put(r.sc, p.score | 0);
    flag(r.node, 'is-me', rel(p) === 'me'); flag(r.node, 'is-away', !!p.away); flag(r.node, 'is-down', !p.alive);
  }
}

// ---------------------------------------------------------------- radar + compass (canvas, drawn in every frame: they turn with the view)
function tickSight(s, now) {
  const sim = G.world === 'sim';
  for (let i = 0; i < plist.length; i++) {
    const p = plist[i]; if (!p.alive || p.perk || p.outside || rel(p) !== 'fo') continue;
    const w = Where.real(p) ? Where.place(p, now, STOOD) : null, px = w ? w.x : p.rx != null ? p.rx : p.x, pz = w ? w.z : p.rz != null ? p.rz : p.z, dx = px - s.x, dz = pz - s.z;
    if (Lock.on(p.id)) { seenAt.set(p.id, now); continue; }                   // the camera has them in my sights, however far
    if ((w && !w.sure) || !(dx * dx + dz * dz <= SEEN_RANGE * SEEN_RANGE)) continue;
    if (Math.abs(angDiff(bearing(s.x, s.z, px, pz), s.yaw)) > S.hfov) continue;
    if (sim && !canSee('sim', s.x, s.z, px, pz)) continue;
    seenAt.set(p.id, now);
  }
}
function yardMap() {
  if (S.map) return S.map;
  const sc = 4, cv = document.createElement('canvas'); cv.width = (ARENA.w + 2) * sc; cv.height = (ARENA.d + 2) * sc;
  const g = cv.getContext('2d'); g.scale(sc, sc); g.translate(1 - ARENA.minX, 1 - ARENA.minZ);
  g.fillStyle = 'rgba(233,238,228,.08)'; g.fillRect(ARENA.minX, ARENA.minZ, ARENA.w, ARENA.d);
  g.strokeStyle = 'rgba(233,238,228,.5)'; g.lineWidth = 0.45; g.strokeRect(ARENA.minX, ARENA.minZ, ARENA.w, ARENA.d);
  for (const b of ARENA.boxes) { g.fillStyle = b.h >= 2 ? 'rgba(233,238,228,.46)' : 'rgba(233,238,228,.25)'; g.fillRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d); }
  return (S.map = cv);
}
function place(dx, dz) {
  let x = (dx * rd.cs + dz * rd.sn) * rd.k, y = (dz * rd.cs - dx * rd.sn) * rd.k;
  const len = Math.sqrt(x * x + y * y), lim = rd.R - 5 * rd.d;
  rd.out = len > lim; if (rd.out) { x *= lim / len; y *= lim / len; }
  rd.bx = rd.c + x; rd.by = rd.c + y;
}
function diamond(g, x, y, r) { g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); }

function drawRadar(s, now, dt) {
  const cv = el.radarCv, g = el.radarG, W = cv.width; if (!g || W < 16) return;
  const d = cv._dpr || 1, c = W / 2, R = c - 2 * d, ar = G.world === 'ar', yaw = s.yaw * DEG;
  rd.g = g; rd.c = c; rd.R = R; rd.d = d; if (ar) S.reach = radarStep(S.reach, rd.far, dt); rd.far = 0; rd.k = (R - 4 * d) / (ar ? S.reach : SIM_RANGE); rd.sn = Math.sin(yaw); rd.cs = Math.cos(yaw);
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, W);
  g.save(); g.beginPath(); g.arc(c, c, R, 0, TAU); g.clip();
  g.fillStyle = 'rgba(10,12,14,.4)'; g.fillRect(0, 0, W, W);
  g.translate(c, c); g.rotate(-yaw); g.scale(rd.k, rd.k); g.translate(-s.x, -s.z);
  if (!ar) g.drawImage(yardMap(), ARENA.minX - 1, ARENA.minZ - 1, ARENA.w + 2, ARENA.d + 2);
  const z = G.ents && G.ents.zone, zc = z ? (z.contested ? WARN : z.owner && TEAM[z.owner] ? TEAM[z.owner].hex : INK) : INK;
  if (z) {
    g.beginPath(); g.arc(z.x, z.z, z.r, 0, TAU);
    g.globalAlpha = z.owner ? 0.3 : 0.12; g.fillStyle = zc; g.fill();
    g.globalAlpha = 1; g.lineWidth = 1.6 * d / rd.k; g.strokeStyle = zc; g.stroke();
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  const hf = S.hfov * DEG;
  g.beginPath(); g.moveTo(c, c); g.arc(c, c, R, -Math.PI / 2 - hf, -Math.PI / 2 + hf); g.closePath(); g.fillStyle = S.cone || 'rgba(233,238,228,.1)'; g.fill();
  g.strokeStyle = 'rgba(233,238,228,.13)'; g.lineWidth = d;
  for (let i = 1; i <= (ar ? 2 : 1); i++) { g.beginPath(); g.arc(c, c, (R - 4 * d) * i / (ar ? 3 : 2), 0, TAU); g.stroke(); }
  if (z) { place(z.x - s.x, z.z - s.z); if (rd.out) { g.fillStyle = zc; diamond(g, rd.bx, rd.by, 4 * d); g.fill(); } }
  radarRose(ar);                                     // under the dots: an opponent due east is not hidden by the E
  radarEnts(s, now); radarPlayers(s, now, ar);
  g.restore();
  g.lineWidth = 3.5 * d; g.strokeStyle = 'rgba(6,8,10,.8)'; g.beginPath(); g.arc(c, c, R, 0, TAU); g.stroke();
  g.lineWidth = 1.5 * d; g.strokeStyle = '#fff'; g.beginPath(); g.arc(c, c, R, 0, TAU); g.stroke();
  g.fillStyle = INK; g.strokeStyle = 'rgba(0,0,0,.75)'; g.lineWidth = d;
  g.beginPath(); g.moveTo(c, c - 6 * d); g.lineTo(c + 4.4 * d, c + 4.6 * d); g.lineTo(c, c + 2.2 * d); g.lineTo(c - 4.4 * d, c + 4.6 * d); g.closePath(); g.fill(); g.stroke();
}
function radarRose(ar) {
  const g = rd.g, c = rd.c, d = rd.d, r = rd.R - 8.5 * d;
  g.font = S.rimFont; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 0; i < 4; i++) {
    if (i && !ar) break;
    const sn = i === 0 ? rd.sn : i === 1 ? -rd.cs : i === 2 ? -rd.sn : rd.cs, cs = i === 0 ? rd.cs : i === 1 ? rd.sn : i === 2 ? -rd.cs : -rd.sn;
    const x = c - sn * r, y = c - cs * r;
    g.fillStyle = 'rgba(6,8,10,.72)'; g.beginPath(); g.arc(x, y, 6.5 * d, 0, TAU); g.fill();
    g.fillStyle = i ? '#fff' : HOT; g.fillText(i === 0 ? 'N' : i === 1 ? 'E' : i === 2 ? 'S' : 'W', x, y + 0.5 * d);
  }
}
function radarEnts(s, now) {
  const g = rd.g, d = rd.d, E = G.ents || {}, tur = E.turrets || [], drops = E.drops || [];
  g.lineWidth = d;
  for (let i = 0; i < tur.length; i++) {
    const t = tur[i]; place(t.x - s.x, t.z - s.z); if (rd.out) continue;
    const a = 3 * d; g.fillStyle = turretIsFoe(t) ? S.foe : S.friend; g.strokeStyle = 'rgba(0,0,0,.75)';
    g.fillRect(rd.bx - a, rd.by - a, 2 * a, 2 * a); g.strokeRect(rd.bx - a, rd.by - a, 2 * a, 2 * a);
  }
  for (let i = 0; i < drops.length; i++) {
    const p = drops[i]; place(p.x - s.x, p.z - s.z);
    diamond(g, rd.bx, rd.by, (rd.out ? 3 : 4.2) * d);
    if (p.state === 'ground') { g.fillStyle = INK; g.fill(); g.strokeStyle = 'rgba(0,0,0,.75)'; g.stroke(); } else if ((now * 3 | 0) % 2 === 0) { g.strokeStyle = INK; g.lineWidth = 1.5 * d; g.stroke(); g.lineWidth = d; }
  }
}
const STOOD = {};
/** Real people: where whereis.js has them, in a cloud as wide as that may be wrong; nobody knows: the cloud alone, no dot. */
function radarPlayers(s, now, ar) {
  const g = rd.g, d = rd.d;
  for (let i = 0; i < plist.length; i++) {
    const p = plist[i]; if (!p.alive || p.perk || p.outside) continue;
    const r = rel(p); if (r === 'me' || !r) continue;
    let px = p.rx != null ? p.rx : p.x, pz = p.rz != null ? p.rz : p.z; if (px == null || pz == null) continue;
    const w = Where.real(p) ? Where.place(p, now, STOOD) : null, on = ar && Lock.on(p.id), sure = !w || on || w.sure > 0; if (w) { if (!sure && w.off > 90) continue; px = w.x; pz = w.z; }
    if (on) { Lock.anchor(p.id, px, 0, pz, !w || w.sure > 0, AT); px = AT[0]; pz = AT[2]; }        // where the camera sees them, not where GPS puts them
    let ping = 0;
    if (r === 'fo') {
      const shot = now - (p.lastShot != null ? p.lastShot : -9);
      if (shot >= 0 && shot < SHOT_PING) ping = 1 - shot / SHOT_PING; else if (now - (seenAt.get(p.id) || -9) > 0.35) continue;
    }
    if (ar && r === 'fo' && sure) rd.far = Math.max(rd.far, Math.hypot(px - s.x, pz - s.z));
    place(px - s.x, pz - s.z);
    if (rd.out && r === 'fo' && !ping) continue;
    const col = r === 'fo' ? S.foe : S.friend; g.fillStyle = col;
    if (w && !on && !rd.out) { g.globalAlpha = 0.16; g.beginPath(); g.arc(rd.bx, rd.by, clamp(w.off * rd.k, 0, rd.R * 0.4), 0, TAU); g.fill(); g.globalAlpha = 1; } if (!sure) continue;
    g.beginPath(); g.arc(rd.bx, rd.by, (rd.out ? 2.3 : 3.3) * d, 0, TAU); g.fill();
    g.lineWidth = d; g.strokeStyle = 'rgba(0,0,0,.7)'; g.stroke();
    if (ping) { g.globalAlpha = ping; g.strokeStyle = col; g.lineWidth = 1.4 * d; g.beginPath(); g.arc(rd.bx, rd.by, (4 + 7 * (1 - ping)) * d, 0, TAU); g.stroke(); g.globalAlpha = 1; }
  }
}
function drawCompass(s) {
  const cv = el.tapeCv, g = el.tapeG, W = cv.width, H = cv.height; if (!g || W < 16) return;
  const d = cv._dpr || 1, ppd = W / 116, mid = W / 2, yaw = s.yaw;
  g.clearRect(0, 0, W, H); g.fillStyle = 'rgba(6,8,7,.22)'; g.fillRect(0, 0, W, H);
  g.font = S.tapeFont; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let a = Math.ceil((yaw - 60) / 15) * 15; a <= yaw + 60; a += 15) {
    const x = Math.round(mid + (a - yaw) * ppd), m = ((a % 360) + 360) % 360;
    if (m % 45 === 0) { g.fillStyle = m === 0 ? HOT : INK; g.fillText(CARD[m / 45], x, H * 0.5 + d); } else { g.fillStyle = 'rgba(233,238,228,.55)'; g.fillRect(x - d / 2, H * 0.5 - 2.5 * d, d, 5 * d); }
  }
  const z = G.ents && G.ents.zone;
  if (z) tapeMark(g, s, z.x, z.z, z.contested ? WARN : z.owner && TEAM[z.owner] ? TEAM[z.owner].hex : INK, mid, ppd, H, d);
  const drops = (G.ents && G.ents.drops) || [];
  for (let i = 0; i < drops.length; i++) tapeMark(g, s, drops[i].x, drops[i].z, INK, mid, ppd, H, d);
}
function tapeMark(g, s, x, z, col, mid, ppd, H, d) {
  const off = clamp(angDiff(bearing(s.x, s.z, x, z), s.yaw), -46, 46);
  g.fillStyle = col; diamond(g, mid + off * ppd, H - 3.2 * d, 3 * d); g.fill();
}

// ---------------------------------------------------------------- what is written over the picture, for the renderer
/** What the play screen writes over the picture for a while: the news line, a note, a boss's bar, the line of the upgrades, the card of the 3-2-1, the board and
 *  "You are out". A bot's name over its head makes way under them (actors.js asks Hud.written): two things in one place are read as neither. A box is taken from
 *  the layout in the frame its words come or change, and four times a second while they stand (with tickSlow): never in every frame. Stage px. */
const wrote = [];      // { node, on(): its words stand, was, live: it has a box, x0, y0, x1, y1 }
function initWrote() {
  const has = (name) => () => !!(root._k && root._k[name]), runs = (node) => () => reading(node);
  wrote.length = 0;
  for (const [node, on] of [[el.say, runs(el.say)], [el.banner, runs(el.banner)], [el.toast, runs(el.toast)], [el.boss, has('boss')], [el.pick, has('picking')], [el.brief, has('cd')], [el.board, has('boarding')], [el.respawn, has('dead')]])
    wrote.push({ node, on, was: false, live: false, x0: 0, y0: 0, x1: 0, y1: 0 });
}
function tickWrote(slow) {
  const again = slow || S.wroteNew; S.wroteNew = false;
  for (let i = 0; i < wrote.length; i++) {
    const w = wrote[i], on = w.on();
    if (on && (again || !w.was)) { const n = w.node, wd = n.offsetWidth; w.x0 = n.offsetLeft; w.y0 = n.offsetTop; w.x1 = w.x0 + wd; w.y1 = w.y0 + n.offsetHeight; w.live = wd > 0; } else if (!on) w.live = false;
    w.was = on;
  }
}
function written(x0, y0, x1, y1) {
  if (!root || !(G.phase === 'play' || G.phase === 'countdown')) return false;
  for (let i = 0; i < wrote.length; i++) { const w = wrote[i]; if (w.live && x1 > w.x0 && x0 < w.x1 && y1 > w.y0 && y0 < w.y1) return true; }
  return false;
}

// ---------------------------------------------------------------- module
export const Hud = {
  init(c) {
    ctx = c; root = c && c.dom ? c.dom.hud : null; if (!root) return;
    root.innerHTML = sprite() + tplFx() + tplMid() + tplTop() + tplCorners() + tplDash() + tplControls() + tplOverlays();
    freshState(); collect(); initWrote(); bindPress(); bindBus();
  },
  update,
  /** Stands my mark (OUT, BACK IN) over this person now? Then their plate makes way for it (actors.js). */
  marked(id) { for (const m of outs) if (m.on && m.id === id) return true; return false; },
  /** Is this the one in my sights (or was it half a second ago), with its health told under the dot? A bot needs no plate over its head meanwhile (actors.js).
   *  Not through a scope and not under a grenade warning: the thin line never stands there (tickTarget), so the plate keeps its place and the health is still told once. */
  aims(id) {
    const s = G.self; if (!s || s.ads > 0.5 || S.warnOn) return false;
    return (!!s.target && s.target.id === id) || (S.tgtId === id && G.now - S.aimAt < 0.5);
  },
  /** Does something the play screen has written just now lie on this box of the stage (px)? A bot's name makes way under it (actors.js). */
  written,
};
