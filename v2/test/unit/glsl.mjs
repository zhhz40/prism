// Runs a small fragment shader in plain JavaScript, so that a unit test can ask what it paints at one point (floor.test.mjs).
// Knows what the soft shadows use: float, vec2..vec4, swizzles, functions, globals, + - * /, ?:, comparisons, if, return, discard, #ifdef.
const COMP = { x: 0, y: 1, z: 2, w: 3, r: 0, g: 1, b: 2, a: 3 };
const two = (f) => (a, b) => (Array.isArray(a) ? a.map((v, i) => f(v, Array.isArray(b) ? b[i] : b)) : Array.isArray(b) ? b.map((v) => f(a, v)) : f(a, b));
const one = (f) => (a) => (Array.isArray(a) ? a.map(f) : f(a)), dot = (a, b) => (Array.isArray(a) ? a.reduce((s, v, i) => s + v * b[i], 0) : a * b);
const vec = (n) => (...a) => { const f = a.flat(); return f.length === 1 ? Array(n).fill(f[0]) : f.slice(0, n); };
const L = {
  add: two((a, b) => a + b), sub: two((a, b) => a - b), mul: two((a, b) => a * b), div: two((a, b) => a / b), neg: one((v) => -v), sw: (a, s) => (s.length === 1 ? a[COMP[s]] : [...s].map((c) => a[COMP[c]])),
  float: (a) => a, vec2: vec(2), vec3: vec(3), vec4: vec(4), dot, length: (a) => Math.sqrt(dot(a, a)), distance: (a, b) => { const d = L.sub(a, b); return Math.sqrt(dot(d, d)); }, normalize: (a) => L.div(a, Math.sqrt(dot(a, a))),
  min: two(Math.min), max: two(Math.max), abs: one(Math.abs), exp: one(Math.exp), sqrt: one(Math.sqrt), floor: one(Math.floor), fract: one((v) => v - Math.floor(v)), step: two((e, x) => (x < e ? 0 : 1)), pow: two(Math.pow),
  clamp: (a, lo, hi) => L.min(L.max(a, lo), hi), mix: (a, b, t) => L.add(a, L.mul(L.sub(b, a), t)), smoothstep: (e0, e1, x) => { const t = L.clamp(L.div(L.sub(x, e0), L.sub(e1, e0)), 0, 1); return L.mul(L.mul(t, t), L.sub(3, L.mul(2, t))); },
};
const TYPE = /^(float|vec[234]|void|bool|int)$/;
/** src with its #ifdef / #ifndef / #else / #endif settled for these defines, and their values put in. */
export function preprocess(src, defs = {}) {
  const on = [true], out = [];
  for (const l of src.split('\n')) {
    const m = /^\s*#\s*(\w+)\s*(\w*)/.exec(l); if (!m) { if (on.every(Boolean)) out.push(l); continue; }
    if (m[1] === 'ifdef') on.push(m[2] in defs); else if (m[1] === 'ifndef') on.push(!(m[2] in defs)); else if (m[1] === 'else') on[on.length - 1] = !on[on.length - 1]; else if (m[1] === 'endif') on.pop(); else throw new Error('glsl: ' + l);
  }
  if (on.length !== 1) throw new Error('glsl: an #ifdef is not closed'); return out.join('\n').replace(/[A-Za-z_]\w*/g, (w) => (w in defs && defs[w] !== '' ? String(defs[w]) : w));
}
/** The shader as a function: vars (uniforms and varyings by name) -> gl_FragColor, or null where it discards. */
export function shader(src, defs) {
  const tok = preprocess(src, defs).replace(/\/\*[^]*?\*\/|\/\/.*/g, '').match(/\d+\.\d*(?:e[+-]?\d+)?|\.\d+|\d+(?:e[+-]?\d+)?|[A-Za-z_]\w*|&&|\|\||[<>=!]=|[-+*/]=|[^\s]/g); let p = 0;
  const need = (t) => { if (tok[p++] !== t) throw new Error(`glsl: ${t} expected, got ${tok.slice(p - 4, p + 3).join(' ')}`); };
  const names = new Set(), BIN = [{ '||': 0 }, { '&&': 0 }, { '==': 0, '!=': 0 }, { '<': 0, '>': 0, '<=': 0, '>=': 0 }, { '+': 'add', '-': 'sub' }, { '*': 'mul', '/': 'div' }];
  const args = () => { const a = []; need('('); while (tok[p] !== ')') { a.push(expr()); if (tok[p] === ',') p++; } p++; return a.join(', '); };
  function atom() {
    let t = tok[p++], s; if (t === '(') { s = '(' + expr() + ')'; need(')'); } else if (t === '-') return `L.neg(${atom()})`; else if (t === '!') return '!' + atom(); else if (/^[\d.]/.test(t)) s = String(+t); else if (tok[p] === '(') s = (t in L ? 'L.' : 'f_') + t + '(' + args() + ')'; else s = 'v_' + t;
    while (tok[p] === '.') { p++; s = `L.sw(${s}, '${tok[p++]}')`; } return s;
  }
  function bin(l) { if (l === BIN.length) return atom(); let a = bin(l + 1); while (tok[p] in BIN[l]) { const o = tok[p++], b = bin(l + 1), f = BIN[l][o]; a = f ? `L.${f}(${a}, ${b})` : `(${a} ${o} ${b})`; } return a; }
  function expr() { const c = bin(0); if (tok[p] !== '?') return c; p++; const a = expr(); need(':'); return `(${c} ? ${a} : ${expr()})`; }
  const decl = () => { p++; const d = []; do { const n = tok[p++]; names.add(n); if (tok[p] === '=') { p++; d.push(`v_${n} = ${expr()}`); } else d.push(`v_${n} = 0`); } while (tok[p++] === ','); return 'let ' + d.join(', ') + ';'; };      // (the ; is taken by the last look for a comma)
  const block = () => { if (tok[p] !== '{') return stmt(); p++; let s = '{'; while (tok[p] !== '}') s += stmt(); p++; return s + '}'; };
  function stmt() {
    const t = tok[p]; if (t === '{') return block(); if (t === 'const') p++; if (TYPE.test(tok[p])) return decl();
    if (t === 'if') { p++; need('('); const c = expr(); need(')'); let s = `if (${c}) ${block()}`; if (tok[p] === 'else') { p++; s += ' else ' + block(); } return s; }
    if (t === 'discard') { p++; need(';'); return 'throw DISCARD;'; } if (t === 'return') { p++; const e = tok[p] === ';' ? '' : expr(); need(';'); return `return ${e};`; }
    if (tok[p + 1] === '(') { const e = expr(); need(';'); return e + ';'; }
    const n = tok[p++], o = tok[p++], f = { '=': 0, '+=': 'add', '-=': 'sub', '*=': 'mul', '/=': 'div' }[o]; if (f === undefined) throw new Error('glsl: ' + n + ' ' + o); const e = expr(); need(';'); return `v_${n} = ${f ? `L.${f}(v_${n}, ${e})` : e};`;
  }
  let js = '', given = [];
  while (p < tok.length) {
    if (/^(uniform|varying|attribute)$/.test(tok[p])) { p += 2; do given.push(tok[p++]); while (tok[p++] === ','); } else if (tok[p] === 'const') p++; else if (tok[p] === 'precision') { while (tok[p++] !== ';'); }
    else if (TYPE.test(tok[p]) && tok[p + 2] === '(') { const n = tok[p + 1], a = []; p += 3; while (tok[p] !== ')') { if (tok[p] === ',') p++; p++; a.push('v_' + tok[p++]); } p++; js += `function f_${n}(${a.join(', ')}) ${block()}\n`; } else js += decl() + '\n';
  }
  const DISCARD = {}, run = new Function('L', 'DISCARD', 'G', `let v_gl_FragColor = 0; const { ${given.map((n) => `${n}: v_${n}`).join(', ')} } = G;\n${js}f_main(); return v_gl_FragColor;`);
  return (vars) => { for (const n of given) if (!(n in vars)) throw new Error('glsl: nobody gave ' + n); try { return run(L, DISCARD, vars); } catch (e) { if (e === DISCARD) return null; throw e; } };
}
