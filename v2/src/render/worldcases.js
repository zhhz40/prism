// Prism Tag - the spent cases of weapons other people and bots fire, as solid things: brass that leaves the port, tumbles,
// knocks on the floor and the stones, lies there for a few seconds and is gone. One instanced draw call, only while there is
// any. Fx owns them; the weapon in my own hands throws its own (viewmodel.js).
// A case is turned in the vertex shader from one of three outlines, so all kinds share the same little tube of triangles.
const CAP = 20, SOFT = [0, 12, 20], LIFE = [0, 4, 6], SIDES = 6, RINGS = 8, ST = 18;
// outline per kind, tail to mouth: radius, height (m, drawn a little over life size so it reads on a phone)
const SHAPE = {
  rifle: [[0.0048, 0], [0.0058, 0.0008], [0.0058, 0.0024], [0.0048, 0.0036], [0.0057, 0.0056], [0.0054, 0.040], [0.0036, 0.046], [0.0036, 0.0535]],
  pistol: [[0.0046, 0], [0.0058, 0.0008], [0.0058, 0.0022], [0.0048, 0.0034], [0.0057, 0.0052], [0.0057, 0.012], [0.0056, 0.018], [0.0055, 0.0235]],
  shell: [[0.0095, 0], [0.0126, 0.0010], [0.0126, 0.0034], [0.0115, 0.0044], [0.0115, 0.0210], [0.0117, 0.0214], [0.0117, 0.0600], [0.0108, 0.0700]],
};
const CASE_KINDS = Object.keys(SHAPE);
const X = 0, QX = 6, W = 10, AGE = 13, KIND = 14, LEN = 15, TINT = 16, LIVE = 17;       // position + velocity 0..5, quaternion, spin, ...

const VERT = `
attribute vec2 aAt;                                        // ring, turn (radians)
attribute vec3 iPos; attribute vec4 iQuat; attribute vec3 iKind;   // kind, size, tint
uniform vec4 uShape[${RINGS * 3}];                         // radius, height, normal (out, up)
varying vec3 vN, vP; varying vec3 vK;
vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  vec4 s = uShape[int(iKind.x * ${RINGS}.0 + aAt.x + 0.5)];
  float mid = uShape[int(iKind.x * ${RINGS}.0 + ${RINGS - 1}.0 + 0.5)].y * 0.5, c = cos(aAt.y), n = sin(aAt.y);
  vec4 mv = viewMatrix * modelMatrix * vec4(iPos + turn(iQuat, vec3(c * s.x, s.y - mid, n * s.x) * iKind.y), 1.0);
  vN = (viewMatrix * vec4(turn(iQuat, vec3(c * s.z, s.w, n * s.z)), 0.0)).xyz; vP = mv.xyz;
  vK = vec3(iKind.x, aAt.x, iKind.z);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = `
uniform vec3 uSunV, uUpV, uAmb, uSunC;
varying vec3 vN, vP; varying vec3 vK;
void main() {
  vec3 V = normalize(-vP), N = normalize(vN); float inner = gl_FrontFacing ? 1.0 : 0.0; if (inner < 0.5) N = -N;
  bool hull = vK.x > 1.5 && vK.y > 4.5;
  vec3 base = hull ? vec3(0.33, 0.055, 0.04) : vec3(0.86, 0.60, 0.27) * vK.z;
  vec3 R = reflect(-V, N); float up = dot(R, uUpV), nl = max(dot(N, uSunV), 0.0), sp = max(dot(R, uSunV), 0.0);
  // brass mirrors what is round it: bright sky above, a dark band at the horizon, warm floor below
  vec3 env = mix(vec3(0.34, 0.29, 0.22), vec3(0.95, 1.0, 1.05), smoothstep(-0.15, 0.55, up)) * (1.0 - 0.55 * exp(-up * up * 60.0));
  vec3 c = hull ? base * (uAmb * (0.7 + 0.5 * dot(N, uUpV)) * 1.4 + uSunC * nl * 2.0) + uSunC * pow(sp, 18.0) * 0.16
                : base * (env * uAmb * 1.7 + uSunC * (nl * 0.65 + pow(sp, 14.0) * 2.2));
  gl_FragColor = vec4(c * mix(0.22, 1.0, inner), 1.0);
}`;

export function makeWorldCases(THREE, world) {
  const d = new Float32Array(CAP * ST), body = new Float32Array(CAP * 10);
  const step = new Float64Array(1);                        // seconds of this frame; handed over in an array, a plain number with a fraction is garbage
  let next = 0, live = 0, seed = 1, busy = false;
  const rnd = (a, b) => { seed = Math.imul(seed, 48271) + 11 | 0; return a + (b - a) * ((seed >>> 8) / 16777216); };
  // --- the tube
  const at = [], ix = [], shape = [];
  for (let r = 0; r < RINGS; r++) for (let s = 0; s <= SIDES; s++) at.push(r, s / SIDES * Math.PI * 2);
  for (let r = 0; r < RINGS - 1; r++) for (let s = 0; s < SIDES; s++) { const a = r * (SIDES + 1) + s, b = a + SIDES + 1; ix.push(a, b, a + 1, b, b + 1, a + 1); }
  for (let s = 1; s < SIDES - 1; s++) ix.push(0, s, s + 1);                    // the head
  for (const k of CASE_KINDS) SHAPE[k].forEach((p, i, o) => { const a = o[Math.max(0, i - 1)], b = o[Math.min(RINGS - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; shape.push(new THREE.Vector4(p[0], p[1], i ? (b[1] - a[1]) / l : 0.4, i ? (a[0] - b[0]) / l : -0.92)); });
  const geo = new THREE.InstancedBufferGeometry(); geo.setAttribute('aAt', new THREE.Float32BufferAttribute(at, 2)); geo.setIndex(ix);
  const buf = new THREE.InstancedInterleavedBuffer(body, 10, 1); buf.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPos', new THREE.InterleavedBufferAttribute(buf, 3, 0)); geo.setAttribute('iQuat', new THREE.InterleavedBufferAttribute(buf, 4, 3)); geo.setAttribute('iKind', new THREE.InterleavedBufferAttribute(buf, 3, 7));
  geo.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, fog: false,
    uniforms: { uShape: { value: shape }, uSunV: { value: new THREE.Vector3(0, 1, 0) }, uUpV: { value: new THREE.Vector3(0, 1, 0) }, uAmb: { value: new THREE.Vector3(0.5, 0.5, 0.5) }, uSunC: { value: new THREE.Vector3(0.6, 0.6, 0.5) } } });
  const mesh = new THREE.Mesh(geo, mat); mesh.name = 'fx-cases'; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.visible = false; mesh.renderOrder = 4; world.add(mesh);

  function add(kind, x, y, z, vx, vy, vz, q) {
    if (!SOFT[q]) return;                                 // none on the lowest quality: they would cost it a draw call
    const k = Math.max(0, CASE_KINDS.indexOf(kind)), cap = SOFT[q]; if (next >= cap) next = 0;
    const o = next++ * ST; seed = (seed + Math.floor(Math.abs(x * 977 + z * 353) * 100)) | 1;
    busy = true; d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz;
    let a = rnd(-1, 1), b = rnd(-0.3, 0.3), c = rnd(-1, 1), w = rnd(0.2, 1); const l = Math.hypot(a, b, c, w); d[o + QX] = a / l; d[o + QX + 1] = b / l; d[o + QX + 2] = c / l; d[o + QX + 3] = w / l;
    d[o + W] = rnd(-30, 30); d[o + W + 1] = rnd(-12, 12); d[o + W + 2] = rnd(-30, 30); d[o + AGE] = 0; d[o + KIND] = k; d[o + LEN] = SHAPE[CASE_KINDS[k]][RINGS - 1][1]; d[o + TINT] = rnd(0.86, 1.08); d[o + LIVE] = 1;
  }
  function spin(o) {                                      // turn the quaternion by the spin
    const dt = step[0];
    const x = d[o + W] * dt * 0.5, y = d[o + W + 1] * dt * 0.5, z = d[o + W + 2] * dt * 0.5, a = d[o + QX], b = d[o + QX + 1], c = d[o + QX + 2], w = d[o + QX + 3];
    const na = a + x * w + y * c - z * b, nb = b + y * w + z * a - x * c, nc = c + z * w + x * b - y * a, nw = w - x * a - y * b - z * c, l = 1 / Math.sqrt(na * na + nb * nb + nc * nc + nw * nw);
    d[o + QX] = na * l; d[o + QX + 1] = nb * l; d[o + QX + 2] = nc * l; d[o + QX + 3] = nw * l;
  }
  function update(ph, q) {
    const io = ph.io, dt = step[0]; let n = 0;
    for (let i = 0; i < CAP; i++) {
      const o = i * ST; if (!d[o + LIVE]) continue;
      const age = d[o + AGE] += dt, life = LIFE[q]; if (age >= life || i >= SOFT[q]) { d[o + LIVE] = 0; continue; }
      if (dt > 0 && d[o + LIVE] === 1) {
        const r = d[o + KIND] > 1 ? 0.013 : 0.0065, big = d[o + KIND] > 1;
        io[0] = dt; io[1] = r; io[2] = big ? 0.28 : 0.42; io[3] = 0.38; ph.run(d, o); const knock = io[4];
        if (knock > 0) {
          // on the ground it falls over onto its side and rolls to a stop; a hard knock sets it spinning another way
          const a = d[o + QX], b = d[o + QX + 1], c = d[o + QX + 2], w = d[o + QX + 3], ax = 2 * (a * b - c * w), ay = 1 - 2 * (a * a + c * c), az = 2 * (b * c + a * w);      // its long axis
          const hl = Math.sqrt(ax * ax + az * az) || 1, sp = Math.sqrt(d[o + 3] * d[o + 3] + d[o + 5] * d[o + 5]);
          if (knock > 0.8) { d[o + W] = rnd(-1, 1) * knock * 9; d[o + W + 1] = rnd(-1, 1) * knock * 5; d[o + W + 2] = rnd(-1, 1) * knock * 9; }
          else { const lay = ay * 14, roll = sp / r * 0.35 * Math.sign(d[o + 3] * az - d[o + 5] * ax || 1); d[o + W] = az / hl * lay + ax * roll; d[o + W + 1] = 0; d[o + W + 2] = -ax / hl * lay + az * roll; }
          if (sp === 0 && d[o + 4] === 0 && Math.abs(ay) < 0.03) d[o + LIVE] = 2;     // lies still: no more sums for it
        }
        spin(o);
      }
      const j = n++ * 10, end = Math.min(1, (life - age) * 4);
      body[j] = d[o]; body[j + 1] = d[o + 1]; body[j + 2] = d[o + 2]; body[j + 3] = d[o + QX]; body[j + 4] = d[o + QX + 1]; body[j + 5] = d[o + QX + 2]; body[j + 6] = d[o + QX + 3]; body[j + 7] = d[o + KIND]; body[j + 8] = 1.12 * end; body[j + 9] = d[o + TINT];
    }
    live = n; busy = n > 0; geo.instanceCount = n; mesh.visible = n > 0;
    if (n) { buf.updateRange.offset = 0; buf.updateRange.count = n * 10; buf.needsUpdate = true; }
  }
  return { add, update, step, mesh, uniforms: mat.uniforms, clear() { d.fill(0); live = next = 0; busy = false; geo.instanceCount = 0; mesh.visible = false; }, get count() { return live; },
    /** Something to do: with none about, update() need not be called. */
    get busy() { return busy; }, triangles: ix.length / 3, data: d, STRIDE: ST };
}
