// Net lab: the real src/net/net.js on a bare page, wired the way main.js wires it, with a log you can read.
// Two tabs with ?local=1 talk over BroadcastChannel; without it they use PeerJS. test/e2e/net.cjs drives it through
// window.__lab (several independent Nets per page, optional fixed codes, a clock the test can take over).
import { Net, createNet } from '../src/net/net.js';
import { G } from '../src/core/state.js';

const query = new URLSearchParams(location.search);
const labs = new Map();
const lab = { auto: true, labs, G };

function el(tag, css, text) {
  const n = document.createElement(tag);
  if (css) n.style.cssText = css;
  if (text != null) n.textContent = text;
  return n;
}
const root = el('div', 'position:absolute;inset:0;padding:14px 18px;pointer-events:auto;display:flex;flex-direction:column;gap:10px;font:500 17px var(--ui);color:var(--ink);background:var(--base)');
const bar = el('div', 'display:flex;gap:10px;align-items:center;flex-wrap:wrap');
const title = el('div', 'font:900 30px var(--display);letter-spacing:.04em;margin-right:8px', 'NET LAB');
const state = el('div', 'font:700 16px var(--mono);color:var(--dim);margin-left:auto');
const view = el('div', 'flex:1;overflow:auto;font:500 13px var(--mono);line-height:1.45;white-space:pre-wrap;border:1px solid var(--line);border-radius:var(--r);padding:8px 10px;background:var(--base-2);-webkit-user-select:text;user-select:text');
const codeIn = el('input', 'width:92px;padding:6px 8px;font:700 20px var(--mono);letter-spacing:.2em;text-transform:uppercase;background:var(--base-2);border:1px solid var(--line);border-radius:var(--r)');
codeIn.maxLength = 4; codeIn.placeholder = 'CODE'; codeIn.autocapitalize = 'characters'; codeIn.spellcheck = false;
function button(label, run) {
  const b = el('button', 'padding:7px 14px;font:700 17px var(--ui);letter-spacing:.06em;text-transform:uppercase;border:1px solid var(--line);border-radius:var(--r);background:var(--panel-solid)', label);
  b.addEventListener('click', () => { Promise.resolve().then(run).catch((e) => note('main', 'error', e.message)); });
  return b;
}

function note(name, kind, data) {
  const L = labs.get(name);
  if (L) L.log.push([kind, data]);
  if (name !== 'main') return;
  const line = el('div', kind === 'error' ? 'color:var(--bad)' : kind === 'status' ? 'color:var(--hot)' : '');
  line.textContent = `${(performance.now() / 1000).toFixed(2).padStart(7)}  ${kind.padEnd(7)} ${typeof data === 'string' ? data : JSON.stringify(data)}`;
  view.appendChild(line);
  while (view.childNodes.length > 200) view.removeChild(view.firstChild);
  view.scrollTop = view.scrollHeight;
}

/** Wire a Net like main.js does and remember everything it reports. */
function wire(name, net) {
  const L = { net, log: [], hello: { t: 'hello', pid: 'pid-' + name + '-' + Math.random().toString(36).slice(2, 8), name, ver: '2.0', slots: ['pulse', 'scatter'], skin: 'volt', level: 1 } };
  labs.set(name, L);
  net.init({ query, G });
  net.onHost = (id, msg) => note(name, 'host', [id, msg]);
  net.onClient = (msg) => note(name, 'client', msg);
  net.onPeer = (id, what) => note(name, 'peer', [id, what]);
  net.onStatus = (status, detail) => note(name, 'status', detail ? [status, detail] : [status]);
  net.hello = () => L.hello;
  return L;
}
wire('main', Net);

Object.assign(lab, {
  /** Another independent Net on this page; codes (optional) are handed out in order when it hosts. */
  make(name, codes) {
    const left = (codes || []).slice();
    wire(name, createNet(left.length ? { newCode: () => left.shift() || 'ZZZZ' } : {}));
    return name;
  },
  net: (name = 'main') => labs.get(name).net,
  async host(name = 'main') { const n = lab.net(name), code = await n.host(); n.send(labs.get(name).hello); n.flush(); return code; },
  join: (code, name = 'main') => lab.net(name).join(code),
  solo: (name = 'main') => lab.net(name).solo(),
  close: (name = 'main') => lab.net(name).close(),
  send: (msg, name = 'main') => lab.net(name).send(msg),
  toAll: (msg, name = 'main') => { lab.net(name).toAll(msg); },
  to: (id, msg, name = 'main') => { lab.net(name).to(id, msg); },
  /** What a test wants to know: the live fields and the log (optionally only one kind of line). */
  state(name = 'main', kind) {
    const L = labs.get(name), n = L.net;
    return { role: n.role, id: n.id, code: n.code, status: n.status, ping: G.net.ping, log: kind ? L.log.filter((x) => x[0] === kind).map((x) => x[1]) : L.log.slice() };
  },
  /** Run the watchdog on a clock the test owns (set lab.auto = false first). */
  tick(now, name = 'main') { lab.net(name).update(now); return lab.net(name).status; },
  /** Block this page's thread, like a tab that janks or a phone that stalls. */
  freeze(ms) { const until = performance.now() + ms; while (performance.now() < until) { /* busy on purpose */ } return true; },
});

bar.append(
  title,
  button('Practice', () => lab.solo()),
  button('Host', () => lab.host()),
  codeIn,
  button('Join', () => lab.join(codeIn.value)),
  button('Say hi', () => { const n = Net; if (n.role === 'guest') n.send({ t: 'team', hi: n.id }); else n.toAll({ t: 'lobby', hi: n.id }); }),
  button('Leave', () => lab.close()),
  state,
);
root.append(bar, view);
document.getElementById('screens').appendChild(root);
note('main', 'info', query.has('local') ? 'local transport (BroadcastChannel): open this page in a second tab' : 'online transport (PeerJS): host here, join from another device');

function frame(t) {
  requestAnimationFrame(frame);
  if (lab.auto) for (const L of labs.values()) L.net.update(t / 1000);
  state.textContent = `${Net.role || 'idle'}  ${Net.code || '----'}  ${Net.status}${Net.role === 'guest' ? '  ' + G.net.ping + ' ms' : ''}`;
  if (Net.role === 'host' && codeIn.value !== Net.code && document.activeElement !== codeIn) codeIn.value = Net.code;
}
requestAnimationFrame(frame);

window.__lab = lab;
window.__step = async (name) => {
  if (name === 'solo') { await lab.solo(); Net.send(labs.get('main').hello); Net.toAll({ t: 'lobby', players: 1 }); Net.flush(); }
  if (name === 'host') { await lab.host(); Net.toAll({ t: 'lobby', players: 1 }); Net.flush(); }
};
window.__info = () => lab.state('main');
window.__ready = true;
