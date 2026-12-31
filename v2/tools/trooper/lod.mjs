// raw.bin + a.webp + b.webp -> trooper-pack.js. Four levels that share one set of vertices: a level is only a list of triangles.
//   node lod.mjs <out folder> <trooper-pack.js> [quality a] [quality b]      (needs meshoptimizer, MIT, a build tool: nothing of it ships)
import fs from 'node:fs'; import zlib from 'node:zlib'; import { createRequire } from 'node:module'; import path from 'node:path';
const [dir, dst] = process.argv.slice(2), need = createRequire(path.resolve(process.env.MESHOPT || dir, 'x.js'));
const { MeshoptSimplifier: S, MeshoptEncoder: E } = await import(need.resolve('meshoptimizer'));
await S.ready; await E.ready;
const R = JSON.parse(fs.readFileSync(dir + '/raw.json')), bin = fs.readFileSync(dir + '/raw.bin');
const col = (k) => { const [at, n, t] = R.cols[k], b = bin.buffer.slice(bin.byteOffset + at, bin.byteOffset + at + n * 4); return t === '<f4' ? new Float32Array(b) : new Int32Array(b); };
const p = col('p'), uv = col('uv'), nn = col('n'), tt = col('t'), sl = col('s'), jj = col('j'), ww = col('w'), part = col('part'), f = col('f'), nv = sl.length;
// attributes the simplifier minds: direction, a little of the picture's place
const dirOf = (x, y) => { x /= 63; y /= 63; const z = 1 - Math.abs(x) - Math.abs(y); if (z < 0) { const u = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1), v = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1); x = u; y = v; } const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
const at = new Float32Array(nv * 5); for (let i = 0; i < nv; i++) { at.set(dirOf(nn[i * 2], nn[i * 2 + 1]), i * 5); at[i * 5 + 3] = uv[i * 2]; at[i * 5 + 4] = uv[i * 2 + 1]; }
const LEVEL = { base: [1, 0.46, 0.19, 0.075], std: [1, 0.44, 0.20, 0.085], gun: [1, 0.62, 0.30, 0.13], boss: [1, 0.48, 0.22, 0.10], kit: [1, 0.5, 0.26, 0.12] };
// kit that not everybody wears: its triangles get lists of their own (k:...), so two men differ without a second set of vertices.
// The first three come out of the common helmet-and-pack set, the others out of the body's (a leader wears all of those).
const KIT = { wrap: /^wrap$/, pack: /^(pack|patch_b)$/, ears: /^ear[LR]$/, hol: /^(holster|pistol|hstrap)$/, radio: /^(radio|aerial)$/, knee: /^(knee|kstrap[ab])[LR]$/, mags: /^(mag|magtop)\d$/, belt: /^p_(b|br|l1|l2)$/ };
{ const from = { base: R.sets.indexOf('base'), std: R.sets.indexOf('std') }, at = {};
  for (const k in KIT) { at[k] = R.sets.length; R.sets.push('k:' + k); }
  for (let i = 0; i < f.length; i += 4) { if (f[i + 3] !== from.base && f[i + 3] !== from.std) continue; const n = R.parts[part[f[i]]]; for (const k in KIT) if (KIT[k].test(n)) { f[i + 3] = at[k]; break; } } }
const lists = [];                               // [set][level] -> Uint32Array
R.sets.forEach((name, k) => {
  const t = []; for (let i = 0; i < f.length; i += 4) if (f[i + 3] === k) t.push(f[i], f[i + 1], f[i + 2]);
  const full = new Uint32Array(t), lv = LEVEL[name] || (name[0] === 'g' ? LEVEL.gun : name[0] === 'k' ? LEVEL.kit : LEVEL.boss), out = [full];
  for (let l = 1; l < 4; l++) {
    const [q, err] = S.simplifyWithAttributes(full, p, 3, at, 5, [0.35, 0.35, 0.35, 0.25, 0.25], null, Math.max(8, Math.round(full.length / 3 * lv[l])) * 3, 0.2, name[0] === 'g' ? (l < 3 ? (l === 1 ? [] : ['Permissive']) : ['Prune', 'Permissive']) : l === 1 ? ['Prune'] : ['Prune', 'Permissive']);
    out.push(q); if (!process.env.QUIET) console.log(name, l, full.length / 3, '->', q.length / 3, 'error', err.toFixed(4));
  }
  lists.push(out);
});
// order: triangles for the vertex cache, vertices as they are first used by the finest level
const map = new Int32Array(nv).fill(-1); let used = 0; const opt = (q) => { const c = new Uint32Array(q); return new Uint32Array(E.reorderMesh ? c : c); };
const reorder = (q) => { const ids = [...new Set(q)], to = new Map(ids.map((v, i) => [v, i])), loc = new Uint32Array(q.length); q.forEach((v, i) => { loc[i] = to.get(v); }); const [rm] = E.reorderMesh(loc, true, true); const back = new Uint32Array(ids.length); ids.forEach((v, i) => { back[rm[i]] = v; }); return loc.map((v) => back[v]); };
const seq = lists.map((o) => o.map(reorder)); for (const o of seq) for (const v of o[0]) if (map[v] < 0) map[v] = used++;
const inv = new Int32Array(used); map.forEach((m, i) => { if (m >= 0) inv[m] = i; });
const lo = [9, 9, 9], hi = [-9, -9, -9]; for (let i = 0; i < used; i++) for (let k = 0; k < 3; k++) { const v = p[inv[i] * 3 + k]; lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }
const zz = (d) => (d < 0 ? -2 * d - 1 : 2 * d), blob = [];
const c16 = (a) => { const l = new Uint8Array(a.length), h = new Uint8Array(a.length); let b = 0; a.forEach((v, i) => { const d = zz(v - b); b = v; l[i] = d & 255; h[i] = d >> 8; }); blob.push(l, h); };
const c8 = (a) => { const l = new Uint8Array(a.length); let b = 0; a.forEach((v, i) => { l[i] = (v - b) & 255; b = v; }); blob.push(l); }, raw8 = (a) => blob.push(Uint8Array.from(a));
const PB = 13, UB = 12, pick = (g) => Array.from({ length: used }, (_, i) => g(inv[i]));
for (let k = 0; k < 3; k++) c16(pick((i) => Math.round((p[i * 3 + k] - lo[k]) / (hi[k] - lo[k]) * (2 ** PB - 1))));
for (let k = 0; k < 2; k++) c16(pick((i) => Math.round(Math.min(1, Math.max(0, uv[i * 2 + k])) * (2 ** UB - 1))));
for (let k = 0; k < 2; k++) c8(pick((i) => nn[i * 2 + k])); for (let k = 0; k < 2; k++) c8(pick((i) => tt[i * 2 + k]));
raw8(pick((i) => sl[i])); for (let k = 0; k < 3; k++) raw8(pick((i) => jj[i * 3 + k]));
const wq = pick((i) => { const a = Math.round(ww[i * 3] * 31), b = Math.min(31 - a, Math.round(ww[i * 3 + 1] * 31)); return [a, b]; }); raw8(wq.map((w) => w[0])); raw8(wq.map((w) => w[1]));
// triangles: how far below the highest number seen so far; the coarser levels as steps
const idx = [], ranges = {}; let top = 0; const code = []; let prev = 0;
for (let l = 0; l < 4; l++) R.sets.forEach((name, k) => { const q = seq[k][l]; (ranges[name] = ranges[name] || []).push([idx.length, q.length]); for (const v0 of q) { const v = map[v0]; idx.push(v); if (!l) { code.push(top - v); if (v === top) top++; } else { code.push(zz(v - prev)); } prev = v; } });
{ const l = Uint8Array.from(code, (v) => v & 255), h = Uint8Array.from(code, (v) => v >> 8); blob.push(l, h); }
const geo = Buffer.concat(blob.map((b) => Buffer.from(b))), z = zlib.deflateRawSync(geo, { level: 9, memLevel: 9 }), pic = (n) => 'data:image/webp;base64,' + fs.readFileSync(`${dir}/${n}.webp`).toString('base64');
const src = 'MakeHuman base mesh (CC0); ambientCG Fabric063, Fabric066, Leather032, Plastic018 (CC0); camouflage, wear, kit and weapons our own';      // mats.py has the scans
const pack = { v: 2, src, bones: R.bones, parent: R.parent, len: R.len, bind: R.bind, lo: lo.map((x) => +x.toFixed(5)), hi: hi.map((x) => +x.toFixed(5)), bits: [PB, UB], verts: used, idx: idx.length, sets: ranges, raw: geo.length, a: pic('a'), b: pic('b'), geo: z.toString('base64') };
const js = 'window.PT_TROOPER=' + JSON.stringify(pack) + ';\n'; fs.writeFileSync(dst, js);
const sum = (l, ...n) => n.reduce((s, k) => s + ranges[k][l][1] / 3, 0), ALL = Object.keys(KIT).map((k) => 'k:' + k), BODY = ALL.slice(3); for (let l = 0; l < 4; l++) console.log('level', l, 'man with rifle and all his kit', sum(l, 'base', 'std', ...ALL, 'g:rifle'), 'bosses', R.sets.filter((s) => s[0] === 'b' && s !== 'base').map((s) => s.slice(2) + ' ' + (sum(l, 'base', ...BODY, s, 'g:rifle') + (/anvil|colossus/.test(s) ? sum(l, 'hv') : 0))).join(', '));
console.log('verts', used, 'geometry', z.length, 'pictures', pack.a.length, pack.b.length, 'pack', js.length);
