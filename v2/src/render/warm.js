// Getting everything onto the graphics chip before it is needed (SPEC 14.13). The first draw of a material compiles its
// shader, uploads its pictures and builds a pipeline: hundreds of milliseconds in the middle of a fight. Here that is
// done ahead of time, a few milliseconds a frame:
//   1. a few shaders at a time are handed to the driver, without waiting (KHR_parallel_shader_compile where offered);
//   2. when the driver says one is done, its object is drawn once into one pixel that the frame then paints over.
//      Safari and older browsers without the extension go straight to 2, one object a slice.
// Written for three.js r128: its compile() waits for every program, see kick().

const ACTIVE_UNIFORMS = 0x8B86, STOP = { stop: true };
const now = () => performance.now();
const drawable = (o) => (o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.material && o.geometry;

const FLIGHT = 4;                          // shaders the driver works on at a time: few enough that what a match needs can still go first

export function makeWarmer(T, renderer) {
  let gl = null, ext = null, armed = false;
  let seen = new Set(), queue = [], flight = [];
  const stage = new T.Scene();
  stage.autoUpdate = false;
  function context() {
    gl = renderer.getContext(); ext = gl.getExtension('KHR_parallel_shader_compile');
    const real = gl.getProgramParameter;
    if (!real.warm) { gl.getProgramParameter = function (p, what) { if (armed && what === ACTIVE_UNIFORMS) throw STOP; return real.call(gl, p, what); }; gl.getProgramParameter.warm = true; }
  }
  context();
  const mats = (o) => (Array.isArray(o.material) ? o.material : [o.material]);
  /** What makes a draw new to the driver: the material (and its version), the geometry, and what the object adds. */
  const keyOf = (o, m) => m.uuid + ':' + m.version + ':' + (o.isInstancedMesh ? 'i' : '') + (o.instanceColor ? 'c' : '') + (o.isSkinnedMesh ? 's' : '') + (o.receiveShadow ? 'r' : '') + (o.castShadow ? 'k' : '');
  /** compile() for one object without its wait: r128 asks the new program for its uniforms at once, which blocks until
   *  the link is done. Stopping it right there leaves the program linking in the background, and three.js picks it up
   *  from its own list the next time the material is used. */
  function kick(job) {
    const view = Object.create(job.scene);
    armed = true;
    for (const m of mats(job.o)) {
      const one = Object.create(job.o, { material: { value: m } });
      view.traverse = (f) => f(one); view.traverseVisible = (f) => job.lights.forEach(f);
      try { renderer.compile(view, job.cam); } catch (e) { if (e !== STOP) { armed = false; throw e; } }
    }
    armed = false;
  }
  const linked = (job, t) => t - job.at > 4000 || job.made.every((p) => !p.program || !gl.isProgram(p.program) || gl.getProgramParameter(p.program, ext.COMPLETION_STATUS_KHR) !== false);
  const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
  function draw(job) {
    const o = job.o, vis = o.visible, cull = o.frustumCulled, kids = o.children, lamps = job.lights, on = lamps.map((l) => l.visible);
    stage.environment = job.scene.environment; stage.fog = job.scene.fog; stage.background = null;
    stage.children = lamps.concat(o);
    for (const l of lamps) l.visible = true;
    o.visible = true; o.frustumCulled = false; o.children = [];
    try { renderer.render(stage, job.cam); } finally { lamps.forEach((l, i) => { l.visible = on[i]; }); o.visible = vis; o.frustumCulled = cull; o.children = kids; stage.children = []; }
  }
  return {
    get left() { return queue.length + flight.length; },
    /** Look for anything not seen before in `scene`, hidden things too. shown: only what is on show now, as it is lit now.
     *  Else each thing is made ready twice where the scene has a lamp that comes and goes (the flash of a shot): every
     *  number of lamps is another shader, and the second one would be built at the first shot of the match.
     *  last: a group that can wait until everything else is ready (the range: blasters and drones are in every match); soon: leave it out if it is hidden. */
    scan(scene, cam, only, last, soon) {
      const lights = [], flash = []; let found = []; const rear = [], walk = (o, vis, late) => {
        vis = vis && o.visible; if (only && !vis) return;
        if (o.isLight) { if (o.isPointLight && !only) flash.push(o); else if (vis) lights.push(o); }
        late = late || o === last; if (drawable(o)) (late ? rear : found).push(o);
        for (const c of o.children) walk(c, vis, late);
      };
      walk(scene, true, false); const front = found.length; found = found.concat(soon && !(rear.length && shown(rear[0])) ? [] : rear);
      for (const l of lights.slice()) if (l.target && l.target.parent) lights.push(l.target);
      for (const lamps of flash.length ? [lights, lights.concat(flash)] : [lights]) {
        const count = '/' + lamps.filter((l) => l.isPointLight).length;
        for (let i = 0; i < found.length; i++) {
          const o = found[i], keys = [], geo = o.geometry.uuid; let fresh = false, shader = false;
          for (const m of mats(o)) { const lit = m.lights === true || m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial, k = keyOf(o, m) + (lit ? count : ''); if (!seen.has(k)) { seen.add(k); keys.push(k); fresh = shader = true; } }
          if (!seen.has(geo)) { seen.add(geo); keys.push(geo); fresh = true; }
          if (fresh) queue.push({ o, scene, cam, lights: lamps, shader, late: i >= front, keys, made: [], at: 0 });
        }
      }
      return this.left;
    },
    /** A match is about to start: what can be seen now goes first, and a range nobody will see waits for the next lobby. */
    hurry() {
      const soon = [], later = [];
      for (const j of queue) { if (shown(j.o)) soon.push(j); else if (j.late) for (const k of j.keys) seen.delete(k); else later.push(j); }
      queue = soon.concat(later);
    },
    /** Work for about `ms`. Call it before the frame is cleared: what it draws is painted over. */
    step(ms) {
      if (!this.left) return;
      const from = now(), end = from + ms, W = renderer.getSize(new T.Vector2());
      renderer.setViewport(0, 0, 1, 1);
      try {
        do {
          let job = null;
          if (ext) {
            while (queue.length && flight.length < FLIGHT && now() < end) {
              const next = queue.shift(), had = new Set(renderer.info.programs);
              if (next.shader) { kick(next); next.made = renderer.info.programs.filter((p) => !had.has(p)); next.at = now(); }
              flight.push(next);
            }
            const i = flight.findIndex((j) => linked(j, from)); if (i < 0) return;
            job = flight.splice(i, 1)[0];
          } else job = queue.shift();
          if (now() >= end) { (ext ? flight : queue).unshift(job); return; }
          draw(job);
        } while (this.left && now() < end);
      } finally { renderer.setViewport(0, 0, W.x, W.y); }
    },
    /** The context came back empty: everything is new again. */
    reset() { seen = new Set(); queue = []; flight = []; context(); },
  };
}
