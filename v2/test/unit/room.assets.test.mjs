// Real cover: the files that ship are the ones the notice names, the pieces beside the game fit together, and what may not be in the source is not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { readFileSync, readdirSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..'), ROOM = join(ROOT, 'assets/room'), sha = (b) => createHash('sha256').update(b).digest('hex');
const { buildRoom } = createRequire(import.meta.url)('../../build.cjs');
const files = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.(js|css|html)$/.test(f) ? [p] : []; });

test('every file is the one the notice names, byte for byte, and under GitHub\'s 100 MB', () => {
  const note = readFileSync(join(ROOM, 'NOTICE.txt'), 'utf8'), rows = [...note.matchAll(/^\s*(\S+\.gz)\s+\S+\s+(\d+) bytes\s+([0-9a-f]{64})$/gm)]; assert.equal(rows.length, 6);
  for (const [, name, bytes, sum] of rows) { const z = readFileSync(join(ROOM, name)), raw = gunzipSync(z); assert.equal(raw.length, +bytes, name); assert.equal(sha(raw), sum, name); assert.ok(z.length < 30e6); }
  assert.match(note, /Apache License 2\.0/); assert.match(note, /MIT License/); assert.match(note, /CHANGED for this game by tools\/room-net\.py/, 'the licence wants to be told'); assert.match(note, /EfficientDet-Lite0 \(the finder of people\), Apache License 2\.0/); assert.match(note, /CHANGED for this game by tools\/room-people\.py/);
  assert.match(note, /RTMPose-t \(the points of the body\), Apache License 2\.0/); assert.match(note, /five of the face are never given out/); assert.match(note, /CHANGED for this game by tools\/room-pose\.py/);
});
test('the pieces of dist/: right length and sum, half a MB each at most, so that a slow line shows how far it is, and together the file again; the same input gives the same pieces', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-'));
  try {
    const t = await buildRoom(dir), names = readdirSync(dir), again = await buildRoom(dir); assert.deepEqual(again, t); let n = 0;
    for (const route of ['gpu', 'cpu']) for (const kind of ['run', 'ort', 'net']) {
      const parts = t[route][kind].parts.map(([len, sum], i) => { const b = readFileSync(join(dir, `room-${route}-${kind}-${i + 1}.bin`)); assert.equal(b.length, len); assert.equal(sha(b), sum); assert.ok(len <= 0.53e6); n++; return b; });
      const raw = gunzipSync(Buffer.concat(parts)); assert.equal(raw.length, t[route][kind].len);
      if (kind === 'run') { const js = raw.toString(); assert.ok(raw.length < 200e3, 'worker ' + raw.length); assert.match(js, /ONNX Runtime Web v1\.31\.1/); }
    }
    const said = readFileSync(join(dir, 'room-notice.txt'), 'utf8'); assert.match(said, /Depth Anything V2 Small/); assert.match(said, /Apache License/);
    for (const [who, words] of [['protocolbuffers/protobuf', 'Google Inc'], ['Eigen', 'MPL'], ['google/flatbuffers', 'Apache License'], ['abseil-cpp', 'Apache License'], ['nlohmann/json', 'Niels Lohmann'], ['dawn', 'Dawn']]) { const at = said.indexOf('\n' + who + '\n'); assert.ok(at > 0, 'the parts inside ONNX Runtime are named, with their licences: ' + who); assert.ok(said.indexOf(words, at) > at, who + ': ' + words); }
    { const run = gunzipSync(readFileSync(join(dir, 'room-find-run-1.bin'))).toString(); assert.ok(run.length < 120e3, 'the finder\'s worker ' + run.length); assert.match(run, /ONNX Runtime Web v1\.31\.1/); assert.deepEqual(t.find.ort, { ...t.cpu.ort, of: 'cpu' }, 'the runtime lies there once'); let net = t.find.net.parts.map(([len, sum], i) => { const b = readFileSync(join(dir, `room-find-net-${i + 1}.bin`)); assert.equal(b.length, len); assert.equal(sha(b), sum); assert.ok(len <= 0.53e6); n++; return b; }); n++; net = gunzipSync(Buffer.concat(net)); assert.equal(net.length, t.find.net.len); assert.ok(['run', 'ort', 'net'].reduce((s, k) => s + t.find[k].parts.reduce((q, p) => q + p[0], 0), 0) < 10.2e6, 'no more to load than the finder before'); }
    { assert.deepEqual(Object.keys(t.pose), ['net'], 'the points of the body bring their network and nothing else: the worker and the runtime are the finder\'s'); const b = t.pose.net.parts.map(([len, sum], i) => { const q = readFileSync(join(dir, `room-pose-net-${i + 1}.bin`)); assert.equal(q.length, len); assert.equal(sha(q), sum); assert.ok(len <= 0.53e6); n++; return q; }); assert.equal(gunzipSync(Buffer.concat(b)).length, t.pose.net.len); assert.ok(Buffer.concat(b).length < 3.5e6); }
    assert.equal(names.filter((f) => /\.bin$/.test(f)).length, n);
    const mb = (r) => ['run', 'ort', 'net'].reduce((s, k) => s + t[r][k].parts.reduce((q, p) => q + p[0], 0), 0) / 1e6; assert.ok(mb('gpu') < 23 && mb('cpu') < 27, mb('gpu') + ' ' + mb('cpu'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('no picture can leave the phone: the source has no call that could send or store one, and reads pictures only in the known places', () => {
  const reads = {};
  for (const f of files(join(ROOT, 'src'))) {
    const s = readFileSync(f, 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, ''), name = f.slice(ROOT.length + 5);
    for (const w of ['fetch(', 'XMLHttpRequest', 'toDataURL', 'toBlob', 'MediaRecorder', 'sendBeacon', 'WebSocket(', 'convertToBlob']) assert.ok(!s.includes(w), name + ' contains ' + w);
    const n = (s.match(/getImageData|readPixels|copyTo\(/g) || []).length; if (n) reads[name] = n;
  }
  assert.deepEqual(reads, {
    'client/finder.worker.js': 1,    // the cut of the camera picture for the finder of people, as numbers: in the worker, overwritten by the next look
    'client/sensors.js': 1,          // 32 x 32 grey, while the lens moves: has it moved yet?
    'client/vision.js': 2,           // 8 x 8: how bright is the room? And 16 x 8: what colour are the tops (only when three friends or more have said theirs); the same small canvas, written over by the next
    'render/night.js': 1,            // one pixel, once, of the picture's coarsest copy: does this phone hand its camera over at all, or only black?
    'render/fx.js': 2,               // our own pictures of smoke, no camera
    'room/worker.js': 1,             // the small camera picture for the network: in the worker, overwritten by the next look
    'ui/gunpic.js': 1,               // our own pictures of the weapons
  });
  const w = readFileSync(join(ROOT, 'src/room/worker.js'), 'utf8'); assert.ok(!/caches\.(put|open)|indexedDB|localStorage/.test(w)); assert.match(w, /no picture and no distance leaves the phone/);
});
