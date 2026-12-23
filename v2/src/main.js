// Boot + frame loop. Owner: orchestrator (do not edit; report needed changes).
import * as C from './core/const.js';
import * as Arena from './core/arena.js';
import * as U from './core/util.js';
import { bus } from './core/bus.js';
import { View } from './core/view.js';
import { Store, loadProfile } from './core/store.js';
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
  G.profile = loadProfile(); G.cfg = G.profile.cfg; resetSelf(G.profile.slots);
  const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
  const mods = { Net, Host, Bots, Client, Input, Sensors, Engine, Arena3D, Actors, Viewmodel, Fx, Props, Hud, Pointers, Lock, Screens, Sound, Flow, Pay, Ads };
  const ctx = { G, bus, View, Store, C, Arena, U, Flow, dom, mods, query, R: null };
  window.__pt = { G, bus, ctx, mods, C, Arena, View, errors, frames: 0 };

  View.init(dom.stage);
  safe('Flow.init', () => Flow.init(ctx));
  ctx.R = safe('Engine.init', () => Engine.init(ctx)) || null;
  if (ctx.R) {
    safe('Arena3D.init', () => Arena3D.init(ctx, ctx.R));
    safe('Actors.init', () => Actors.init(ctx, ctx.R));
    safe('Viewmodel.init', () => Viewmodel.init(ctx, ctx.R));
    safe('Fx.init', () => Fx.init(ctx, ctx.R));
    safe('Props.init', () => Props.init(ctx, ctx.R));
  }
  safe('Sound.init', () => Sound.init(ctx));
  safe('Sensors.init', () => Sensors.init(ctx));
  safe('Net.init', () => Net.init(ctx));
  safe('Host.init', () => Host.init(ctx));
  safe('Client.init', () => Client.init(ctx));
  safe('Pay.init', () => Pay.init(ctx));
  safe('Ads.init', () => Ads.init(ctx));
  safe('Hud.init', () => Hud.init(ctx));
  safe('Pointers.init', () => Pointers.init(ctx));
  safe('Lock.init', () => Lock.init(ctx));
  safe('Screens.init', () => Screens.init(ctx));
  safe('Input.init', () => Input.init(ctx));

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

  let last = performance.now();
  const stepErr = {};
  const step = (name, fn) => { try { fn(); } catch (err) { stepErr[name] = (stepErr[name] || 0) + 1; if (stepErr[name] <= 3) report(name, err); } };
  function frame(t) {
    window.requestAnimationFrame(frame);
    const now = t / 1000, real = Math.min(0.25, Math.max(0.001, (t - last) / 1000)), dt = Math.min(0.05, real); last = t;
    window.__pt.frames++;
    // A slow device still plays in real time: the player and the match clock are stepped in equal slices of at most
    // 50 ms until the frame time is covered (a stall of more than a quarter second is not caught up). At 20 frames
    // a second and above this is one slice, exactly as before.
    const slices = Math.ceil(real / 0.05 - 1e-9), d = real / slices;
    for (let i = 1; i <= slices; i++) {
      const at = now - real + d * i;
      G.now = at; G.dt = d;
      step('Input.update', () => Input.update(d, at));
      if (i === 1) {
        step('Sensors.update', () => Sensors.update(d, at));
        step('Net.update', () => Net.update(at));
      }
      step('Client.update', () => Client.update(d, at));
    }
    G.now = now; G.dt = dt;
    if (Host.active) step('Host.update', () => Host.update(now));
    if (ctx.R) {
      step('Arena3D.update', () => Arena3D.update(dt, now));
      step('Lock.update', () => Lock.update(dt, now));
      step('Actors.update', () => Actors.update(dt, now));
      step('Viewmodel.update', () => Viewmodel.update(dt, now));
      step('Fx.update', () => Fx.update(dt, now));
      step('Props.update', () => Props.update(dt, now));
      step('Engine.render', () => Engine.render(dt, now));
    }
    step('Hud.update', () => Hud.update(dt, now));
    step('Pointers.update', () => Pointers.update(dt, now));
    step('Screens.update', () => Screens.update(dt, now));
    step('Sound.update', () => Sound.update(dt, now));
  }
  window.requestAnimationFrame(frame);
  // Keep the host and the connection alive while this tab is hidden (no animation frames there).
  window.setInterval(() => {
    if (!document.hidden) return;
    const now = performance.now() / 1000; G.now = now;
    step('Net.update', () => Net.update(now));
    if (Host.active) step('Host.update', () => Host.update(now));
  }, 100);
  window.__pt.ready = true;
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
