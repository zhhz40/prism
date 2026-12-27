// Boot + frame loop, and coming back after a call or another app (SPEC 14.13).
import * as C from './core/const.js';
import * as Arena from './core/arena.js';
import * as U from './core/util.js';
import { bus } from './core/bus.js';
import { View } from './core/view.js';
import { Store, loadProfile, saveProfile } from './core/store.js';
import { G, resetSelf } from './core/state.js';
import { Flow } from './flow.js';
import { Net } from './net/net.js';
import { Host } from './host/host.js';
import { Bots } from './host/bots.js';
import { Client } from './client/client.js';
import { Input } from './client/input.js';
import { Sensors } from './client/sensors.js';
import { Engine } from './render/engine.js';
import { Arena3D } from './render/arena3d.js';
import { Actors } from './render/actors.js';
import { Viewmodel } from './render/viewmodel.js';
import { Fx } from './render/fx.js';
import { Props } from './render/props.js';
import { Hud } from './hud/hud.js';
import { Pointers } from './hud/pointers.js';
import { Lock } from './render/lock.js';
import { Screens } from './ui/screens.js';
import { Sound } from './audio/audio.js';
import { Pay } from './client/pay.js';
import { Ads } from './client/ads.js';
import { App, installed } from './client/app.js';
import { arrive } from './client/move.js';
import { makeLast } from './client/lastmatch.js';
import { depthHere } from './room/depth.js';
import { Room } from './room/room.js';

const errors = [];
function report(where, err) {
  if (errors.length < 50) errors.push(where + ': ' + (err && err.message ? err.message : err));
  console.error('[' + where + ']', err);
}
const safe = (where, fn) => { try { return fn(); } catch (err) { report(where, err); return undefined; } };

function boot() {
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(window.location.search);
  G.test = query.has('test');
  safe('Move.arrive', () => arrive(installed()));                          // progress in the address, before anything looks at either (14.13)
  G.profile = loadProfile(); G.cfg = G.profile.cfg; resetSelf(G.profile.slots);
  const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
  const mods = { Net, Host, Bots, Client, Input, Sensors, Engine, Arena3D, Actors, Viewmodel, Fx, Props, Hud, Pointers, Lock, Screens, Sound, Flow, Pay, Ads, App, Depth: depthHere(Store), Room };
  const ctx = { G, bus, View, Store, C, Arena, U, Flow, dom, mods, query, R: null };
  window.__pt = { G, bus, ctx, mods, C, Arena, View, errors, frames: 0 };

  View.init(dom.stage);
  safe('Flow.init', () => Flow.init(ctx));
  ctx.R = safe('Engine.init', () => Engine.init(ctx)) || null;
  // What has to be there for the 3D view, slowest first. In a test all of it at once; else one a frame behind the home
  // page, which is up and answers taps meanwhile. A match that starts earlier waits for the rest.
  const later = !ctx.R ? [] : [['Arena3D', Arena3D], ['Actors', Actors], ['Viewmodel', Viewmodel], ['Fx', Fx], ['Props', Props], ['Lock', Lock]];
  const bring = () => {
    const [name, m] = later.shift(); safe(name + '.init', () => m.init(ctx, ctx.R)); up.add(m);
    if (m === Viewmodel) for (const a of asked.splice(0)) pic.apply(m, a);
    if (!later.length) { Engine.wait(false); window.__pt.ready = true; }
  };
  const up = new Set(), bringAll = () => { while (later.length) bring(); };
  if (ctx.R) Engine.wait(true);
  const pic = Viewmodel.picture, asked = [];                           // the shop can be opened before the blasters are up: its pictures wait
  if (pic && later.length) Viewmodel.picture = (...a) => { if (up.has(Viewmodel)) return pic.apply(Viewmodel, a); asked.push(a); };
  if (G.test) bringAll();
  else { const reset = Flow.reset; Flow.reset = function () { bringAll(); Flow.reset = reset; return reset.call(this); }; bus.on('phase', bringAll); }
  safe('Sound.init', () => Sound.init(ctx));
  safe('Sensors.init', () => Sensors.init(ctx));
  safe('Net.init', () => Net.init(ctx));
  safe('Host.init', () => Host.init(ctx));
  safe('Client.init', () => Client.init(ctx));
  safe('Pay.init', () => Pay.init(ctx));
  safe('Ads.init', () => Ads.init(ctx));
  safe('Hud.init', () => Hud.init(ctx));
  safe('Pointers.init', () => Pointers.init(ctx));
  if (!ctx.R) safe('Lock.init', () => Lock.init(ctx));
  safe('Screens.init', () => Screens.init(ctx));
  safe('Input.init', () => Input.init(ctx));
  safe('App.init', () => App.init(ctx));
  safe('Room.init', () => Room.init(ctx));

  Net.onHost = (id, msg) => safe('Host.onMessage', () => Host.onMessage(id, msg));
  Net.onClient = (msg) => safe('Client.onMessage', () => Client.onMessage(msg));
  Net.onPeer = (id, what) => safe('Host.onPeer', () => Host.onPeer(id, what));
  Net.hello = () => Client.hello();
  Net.onStatus = (status, detail) => {
    G.net.status = status; bus.emit('net', { status, detail });
    if (status === 'lost') Flow.hostGone(detail || 'Lost the connection to the host.');
    if (status === 'hostbye') Flow.hostGone(detail || 'The host ended the match.');
  };

  const unlock = () => safe('Sound.unlock', () => Sound.unlock());
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock);

  // How this real-world match runs, for the phone check (client/lastmatch.js): kept on this phone only.
  const lately = makeLast((r) => { G.profile.last = r; saveProfile(G.profile); }), told = () => {
    const e = Engine.stats(), f = Sensors.film(), V = Sensors.vision, D = mods.Depth;
    return { held: e.held, tier: e.tier, heat: e.heat, w: f.w, h: f.h, film: f.n, find: [V.ms, V.passes], cover: [D.ms, D.looks] };
  };

  let last = performance.now();
  const stepErr = {};
  const step = (name, fn) => { try { fn(); } catch (err) { stepErr[name] = (stepErr[name] || 0) + 1; if (stepErr[name] <= 3) report(name, err); } };
  function frame(t) {
    window.requestAnimationFrame(frame);
    if (ctx.R) Engine.beat(t);                                         // it only listens: every frame the browser hands out is drawn
    const began = performance.now();
    if (later.length && window.__pt.frames > 1) bring();
    const now = t / 1000, cut = U.cutFrame(t - last), real = cut.real, slices = cut.slices, d = cut.step, dt = cut.seen; last = t;
    window.__pt.frames++;
    // A slow device still plays in real time: the player and the match clock are stepped in equal slices of at most
    // 50 ms until the frame time is covered (a stall of more than a quarter second is not caught up). At 20 frames
    // a second and above this is one slice. What is only drawn moves by the whole time at once (core/util.js cutFrame).
    for (let i = 1; i <= slices; i++) {
      const at = now - real + d * i;
      G.now = at; G.dt = d;
      if (i === 1) step('Sensors.update', () => Sensors.update(d, now));      // once, for the time of the picture: the view turns as far as the phone did, also in a long frame. Before Input, which publishes the turn
      step('Input.update', () => Input.update(d, at));
      if (i === 1) step('Net.update', () => Net.update(at));
      step('Client.update', () => Client.update(d, at));
    }
    G.now = now; G.dt = dt;
    if (Host.active) step('Host.update', () => Host.update(now));
    if (ctx.R) {
      if (up.has(Arena3D)) step('Arena3D.update', () => Arena3D.update(dt, now));     // it moves the camera first: whatever follows sees where it looks in this frame
      step('Room.update', () => Room.update(dt, now));
      if (up.has(Lock)) step('Lock.update', () => Lock.update(dt, now));
      if (up.has(Actors)) step('Actors.update', () => Actors.update(dt, now));
      if (up.has(Viewmodel)) step('Viewmodel.update', () => Viewmodel.update(dt, now));
      if (up.has(Fx)) step('Fx.update', () => Fx.update(dt, now));
      if (up.has(Props)) step('Props.update', () => Props.update(dt, now));
      step('Engine.render', () => Engine.render(dt, now)); step('Client.shown', () => Client.shown(now));
    }
    step('Hud.update', () => Hud.update(dt, now));
    step('Pointers.update', () => Pointers.update(dt, now));
    step('Screens.update', () => Screens.update(dt, now));
    step('Sound.update', () => Sound.update(dt, now));
    if (ctx.R) { Engine.worked(performance.now() - began); step('last match', () => lately.frame(now, G.world !== 'ar' || G.phase !== 'play' ? '' : G.paused ? 'wait' : 'play', told)); }
  }
  window.requestAnimationFrame(frame);
  // Keep the host and the connection alive while this tab is hidden (no animation frames there).
  window.setInterval(() => {
    if (!document.hidden) return;
    const now = performance.now() / 1000; G.now = now;
    // A call, the lock screen, another app: a match alone waits, with the pause page up on return. With friends it goes on.
    if (G.role === 'solo' && G.phase === 'play' && !G.paused) Flow.pause(true);
    step('Net.update', () => Net.update(now));
    if (Host.active) step('Host.update', () => Host.update(now));
  }, 100);
  // Back in front, or the phone was turned or the screen was split: phones report the new size late and more than once.
  const again = () => { if (document.hidden) return; for (const ms of [0, 150, 400, 1000]) window.setTimeout(() => View.measure(), ms); if (G.phase !== 'home') unlock(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) safe('last match', () => lately.hide()); again(); });
  window.addEventListener('pageshow', again);
  window.addEventListener('orientationchange', again);
  if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) window.screen.orientation.addEventListener('change', again);
  if (!later.length) window.__pt.ready = true;
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
