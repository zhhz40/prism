"""The gloved hand and jacket sleeve all weapons share.   bake.sh forge/hands.py <outdir> [size=2048] [--fast]
Start: the CC0 MakeHuman base mesh (right hand, joints, weights). It becomes a padded glove; the sleeve is a cloth simulation.
Hand space, as the game uses it: right hand, origin at the wrist, +Y to the fingers, +Z out of the back, +X little finger.
Writes hands.mesh.npz (rest mesh, 4 weights a vertex, joints) and hands.raw.npz (maps in the rest pose)."""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try: from lib import *
except ImportError: pass                                                                            # paint.py reads this file without Blender
import json, os, math
import numpy as np
SRC = os.environ.get('PT_MPFB') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'dl', 'mpfb')
BONES = ['palm'] + ['f%d%d' % (f, k) for f in range(5) for k in range(3)] + ['arm']          # f0 = thumb .. f4 = little finger

def source():
    V, F, g, cube = [], [], None, {}
    for l in open(os.path.join(SRC, 'base.obj')):
        p = l.split()
        if not p: continue
        if p[0] == 'v': V.append([float(a) * 0.1 for a in p[1:4]])
        elif p[0] == 'g': g = p[1]
        elif p[0] == 'f' and g == 'body': F.append([int(a.split('/')[0]) - 1 for a in p[1:]])
        elif p[0] == 'f' and g.startswith('joint-r'): cube.setdefault(g, set()).update(int(a.split('/')[0]) - 1 for a in p[1:])
    V = np.array(V); R = json.load(open(os.path.join(SRC, 'rig.json'))); R = R.get('bones', R); W = json.load(open(os.path.join(SRC, 'weights.json')))['weights']
    J = lambda n, e='head': V[sorted(cube[R[n + '.R'][e]['cube_name']])].mean(0)                         # joints are little cubes in the mesh file
    wrist = J('wrist'); y = J('finger3-1') - wrist; across = J('finger5-1') - J('finger2-1'); y /= np.linalg.norm(y); z = np.cross(across, y); z /= np.linalg.norm(z); x = np.cross(y, z); M = np.array([x, y, z])
    big = 0.190 / ((J('finger3-3', 'tail') - wrist) @ y); f = lambda p: (np.asarray(p) - wrist) @ M.T * big
    wt = np.zeros((len(V), len(BONES)))
    for k, L in W.items():
        if not k.endswith('.R'): continue
        n = k[:-2]; b = 0 if n.startswith(('metacarpal', 'wrist')) else (1 + (int(n[6]) - 1) * 3 + int(n[8]) - 1) if n.startswith('finger') else 16 if n.startswith('lowerarm02') else None
        if b is None: continue
        for i, w in L: wt[i, b] += w
    keep = (wt[:, :16].sum(1) > 0.02); P = f(V); keep &= P[:, 1] > -0.030
    fs = [q for q in F if all(keep[i] for i in q)]; ids = sorted({i for q in fs for i in q}); ix = {a: b for b, a in enumerate(ids)}
    joints = np.array([[f(J('finger%d-%d' % (k + 1, j + 1))) for j in range(3)] + [f(J('finger%d-3' % (k + 1), 'tail'))] for k in range(5)])
    w = wt[ids]; w /= np.maximum(w.sum(1, keepdims=True), 1e-6); return P[ids], [[ix[i] for i in q] for q in fs], w, joints

def smooth(V, F, w, times, lam=0.5):
    """Laplacian smoothing, per vertex strength w."""
    nb = [set() for _ in V]
    for q in F:
        for a, b in zip(q, q[1:] + q[:1]): nb[a].add(b); nb[b].add(a)
    nb = [list(s) for s in nb]
    for _ in range(times): m = np.array([V[s].mean(0) for s in nb]); V = V + (m - V) * (lam * w)[:, None]
    return V
def normals(V, F):
    N = np.zeros_like(V)
    for q in F: n = np.cross(V[q[2]] - V[q[0]], V[q[-1]] - V[q[1]]); N[q] += n
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)

def limb(P, J):
    """For every point: finger, bone, place along the bone (0..1), angle round it (0 = back, +-180 palm side), distance."""
    best = np.full(len(P), 9.0); out = np.zeros((len(P), 4)); Z = np.array([0, 0, 1.0])
    for f in range(5):
        for k in range(3):
            a, b = J[f, k], J[f, k + 1]; d = b - a; L = np.linalg.norm(d); d = d / L; t = (P - a) @ d; tc = np.clip(t, 0 if k else -0.004, L); r = P - a - tc[:, None] * d; D = np.linalg.norm(r, axis=1)
            back = Z if f else finger_back(J, 0); zz = back - d * (back @ d); zz /= np.linalg.norm(zz); xx = np.cross(d, zz); m = D < best; best[m] = D[m]
            out[m] = np.stack([np.full(len(P), f), np.full(len(P), k), t / L, np.degrees(np.arctan2(r @ xx, r @ zz))], 1)[m]
    return out, best
def finger_back(J, f):
    """The outward direction of a finger's own bend plane (the thumb's nail side)."""
    if f: return np.array([0, 0, 1.0])
    d1, d2 = J[f, 2] - J[f, 1], J[f, 3] - J[f, 2]; ax = np.cross(J[f, 1] - J[f, 0], d2); ax /= np.linalg.norm(ax); d = (J[f, 3] - J[f, 1]); b = np.cross(ax, d); b /= np.linalg.norm(b); return b if b @ np.array([-0.6, 0, 0.6]) > 0 else -b

def glove(V, F, w, J):
    """Skin -> glove: no nails, padded, the joints keep their shape; a moulded guard over the knuckles, a strap at the wrist."""
    tip = w[:, [3, 6, 9, 12, 15]].sum(1); fing = w[:, 1:16].sum(1)
    V = smooth(V, F, 0.20 + 0.80 * tip, 4); N = normals(V, F); V = V + N * (0.0015 + 0.0007 * tip + 0.0006 * (1 - fing))[:, None]
    V = smooth(V, F, np.full(len(V), 0.30), 1); N = normals(V, F); out = V.copy()
    kn = J[1:, 0]; h = np.zeros(len(V))                                          # the guard: four pads in one piece, highest over each knuckle
    for f in range(4): d = V - kn[f]; h = np.maximum(h, np.exp(-((d[:, 0] / 0.0118) ** 4 + ((d[:, 1] + 0.003) / 0.0125) ** 4)))
    h *= np.clip(N[:, 2] * 1.6 - 0.35, 0, 1); out += N * (h * 0.0038)[:, None]
    cuff = np.clip((0.004 - V[:, 1]) / 0.008, 0, 1); out += N * (cuff * 0.0009)[:, None]            # the cuff is thicker than the hand
    s = np.exp(-(((V[:, 1] - 0.0140) / 0.0100) ** 6)); out += N * (s * 0.0017)[:, None]          # the strap round the wrist
    return out

ARM_S = [-0.05, 0.0, 0.05, 0.12, 0.19, 0.27, 0.34, 0.46, 0.80]                     # metres behind the wrist joint
ARM_X = [0.030, 0.0295, 0.0325, 0.0400, 0.0455, 0.0435, 0.0460, 0.0510, 0.0540]     # half width of a fit adult's arm there
ARM_Z = [0.022, 0.0215, 0.0245, 0.0340, 0.0405, 0.0400, 0.0440, 0.0485, 0.0510]     # half thickness; the elbow is at 0.27
SLEEVE = 0.63; HEM = -0.006                                                         # the sleeve: how long, where its hem lies (y)
def arm_r(s): return float(np.interp(s, ARM_S, ARM_X)), float(np.interp(s, ARM_S, ARM_Z))
def sleeve(fast, cuff):
    """A jacket sleeve pushed together and turned a little on an arm: real folds. cuff: half sizes (x, z) the hem needs to go over the glove.
    Returns the detailed object, the light one and the rows of the light one."""
    s = bpy.context.scene; A, B = 48, 112; L = SLEEVE; Y0 = HEM
    more = lambda d: 1.10 + 0.34 * math.exp(-((d - 0.055) / 0.05) ** 2) + 0.30 * math.exp(-((d - 0.29) / 0.07) ** 2)      # cloth for each metre of arm: it bunches behind the cuff and at the elbow
    yr = [0.0]
    for i in range(1, B): yr.append(yr[-1] + L / (B - 1) * more((i - 0.5) / (B - 1) * L))
    def rad(t):
        d = t * L; ax, az = arm_r(d - Y0); ease = 0.0030 + 0.0042 * min(1, d / 0.05); return max(ax + ease, cuff[0] * (1 - min(1, d / 0.03)) + 0), max(az + ease, cuff[1] * (1 - min(1, d / 0.03)))
    V, F = [], []
    for i in range(B):
        t = i / (B - 1); rx, rz = rad(t)
        for k in range(A):
            a = k * 2 * math.pi / A; q = 1 + 0.030 * math.sin(3 * a + t * 13) * (t > 0.05); V.append((math.cos(a) * rx * q, Y0 - yr[i], math.sin(a) * rz * q))
    for i in range(B - 1):
        for k in range(A): F.append([i * A + k, i * A + (k + 1) % A, (i + 1) * A + (k + 1) % A, (i + 1) * A + k])
    me = bpy.data.meshes.new('sleeve'); me.from_pydata(V, [], F); o = bpy.data.objects.new('sleeve', me); s.collection.objects.link(o)
    pin = o.vertex_groups.new(name='pin'); pin.add([k for k in range(A * 5)] + [(B - 1) * A + k for k in range(A)], 1.0, 'REPLACE')
    av, af = [], []; R = 44                                                      # the arm inside
    for i in range(R):
        y = 0.03 - i / (R - 1) * (L + 0.08); rx, rz = arm_r(-y)
        for k in range(24): a = k * 2 * math.pi / 24; av.append((math.cos(a) * rx, y, math.sin(a) * rz))
    for i in range(R - 1):
        for k in range(24): af.append([i * 24 + k, i * 24 + (k + 1) % 24, (i + 1) * 24 + (k + 1) % 24, (i + 1) * 24 + k])
    am = bpy.data.meshes.new('arm'); am.from_pydata(av, [], af); arm = bpy.data.objects.new('arm', am); s.collection.objects.link(arm); arm.modifiers.new('c', 'COLLISION'); arm.collision.thickness_outer = 0.001; arm.collision.cloth_friction = 12
    o.shape_key_add(name='a'); k2 = o.shape_key_add(name='b')                    # the far end is pushed towards the cuff and turned, as an arm does that reaches forward
    for i, v in enumerate(V):
        t = (i // A) / (B - 1); tw = 0.42 * t; c, q = math.cos(tw), math.sin(tw); k2.data[i].co = (v[0] * c - v[2] * q, Y0 - t * L, v[0] * q + v[2] * c)
    k2.value = 0; k2.keyframe_insert('value', frame=1); k2.value = 1; k2.keyframe_insert('value', frame=30)
    c = o.modifiers.new('cloth', 'CLOTH'); st = c.settings; st.quality = 6; st.mass = 0.25; st.tension_stiffness = 18; st.compression_stiffness = 18; st.shear_stiffness = 6; st.bending_stiffness = 4.5; st.vertex_group_mass = 'pin'; st.effector_weights.gravity = 0.25
    c.collision_settings.distance_min = 0.001; c.collision_settings.use_self_collision = True; c.collision_settings.self_distance_min = 0.0022
    s.gravity = (0, 0, -9.8); end = 44; c.point_cache.frame_end = end
    for f in range(1, end + 1): s.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get(); m2 = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); P = np.array([v.co for v in m2.vertices]); bpy.data.objects.remove(o); bpy.data.objects.remove(arm); log('sleeve simulated')
    P = P.reshape(B, A, 3); tt = np.clip((Y0 - P[..., 1]) / L, 0, 1); P[..., 2] -= 0.0085 * (1 - 0.5 * np.clip(tt * 2, 0, 1)); P[..., 0] += 0.001        # on the wrist's own axis
    def build(P, name):
        b, a = P.shape[:2]; V = [tuple(q) for r in P for q in r]; F = [[i * a + k, i * a + (k + 1) % a, (i + 1) * a + (k + 1) % a, (i + 1) * a + k] for i in range(b - 1) for k in range(a)]
        me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); o = bpy.data.objects.new(name, me); s.collection.objects.link(o); return o
    hem = P[0].copy(); inn = hem.copy(); inn[:, 0] = 0.001 + (inn[:, 0] - 0.001) * 0.90; inn[:, 2] = -0.0085 + (inn[:, 2] + 0.0085) * 0.88; inn[:, 1] -= 0.012; hi = np.concatenate([inn[None], P])      # the hem turns in
    rows = [0, 1, 3, 5] + list(range(7, 48, 2)) + list(range(50, 63, 4)) + list(range(70, B + 1, 10)); rows = sorted(set(rows + [B])); lo = hi[np.array(rows)][:, ::3].copy(); a2 = A // 3
    # the light one takes the mean of what it stands for, so the big folds stay on its outline and the small ones go into the picture
    for ri, r in enumerate(rows):
        if r < 2: continue
        if r < 48: continue
        for k in range(a2): idx = [(k * 3 + d) % A for d in (-1, 0, 1)]; lo[ri, k] = hi[max(1, r - 2):min(B + 1, r + 3)][:, idx].reshape(-1, 3).mean(0) * 0.5 + hi[r, k * 3] * 0.5
    far = next(i for i, r in enumerate(rows) if r >= 58)                         # behind this row it is seldom seen: fewer dots of the picture
    return build(hi, 'sleeve.hi'), build(lo, 'sleeve.lo'), (len(rows), a2, far)

def mesh_obj(name, V, F):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in V], [], [list(q) for q in F]); o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o

def main(out, size, fast):
    import bake as BK
    reset(); s = bpy.context.scene
    V, F, w, J = source(); G = glove(V, F, w, J); log('glove', len(G), 'points', len(F), 'faces')
    ring = G[np.abs(G[:, 1] - HEM) < 0.007]; cuff = (float(np.abs(ring[:, 0] - 0.001).max()) + 0.0030, float(np.abs(ring[:, 2] + 0.0085).max()) + 0.0030); log('cuff', cuff)
    lo = mesh_obj('glove', G, F)
    for b in range(17): vg = lo.vertex_groups.new(name=BONES[b]); [vg.add([int(i)], float(w[i, b]), 'REPLACE') for i in np.flatnonzero(w[:, b] > 0.004)]
    hi = lo.copy(); hi.data = lo.data.copy(); hi.name = 'glove.hi'; s.collection.objects.link(hi); m = hi.modifiers.new('s', 'SUBSURF'); m.levels = m.render_levels = 1 if fast else 2; apply(hi); hi.data.shade_smooth()
    # cut the light glove like a real one: back and palm halves
    fd = lo.modifiers.new('d', 'DECIMATE'); fd.ratio = 0.61; dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(lo.evaluated_get(dg)); lo.modifiers.clear(); lo.data = me
    C = np.array([p.center for p in me.polygons]); N = np.array([p.normal for p in me.polygons]); info, _ = limb(C, J); tb = finger_back(J, 0); back = N[:, 2] > 0; th = (info[:, 0] == 0) & ~((info[:, 1] == 0) & (info[:, 2] < 0.45)); back[th] = (N[th] @ tb) > 0
    nb = {}
    for p in me.polygons:
        for e in p.edge_keys: nb.setdefault(e, []).append(p.index)
    for _ in range(6):                                                                                   # even out the border between the halves
        vote = np.zeros(len(back))
        for a in nb.values():
            if len(a) == 2: vote[a[0]] += 1 if back[a[1]] else -1; vote[a[1]] += 1 if back[a[0]] else -1
        back = np.where(vote >= 1.5, True, np.where(vote <= -1.5, False, back))
    seam = me.attributes.new('uv_seam', 'BOOLEAN', 'EDGE') if not me.attributes.get('uv_seam') else me.attributes['uv_seam']; seam.data.foreach_set('value', [bool(len(nb[tuple(sorted(e.vertices))]) == 2 and back[nb[tuple(sorted(e.vertices))][0]] != back[nb[tuple(sorted(e.vertices))][1]]) for e in me.edges])
    shi, slo, (nr, na, far) = sleeve(fast, cuff); m = shi.modifiers.new('s', 'SUBSURF'); m.levels = m.render_levels = 2; apply(shi); shi.data.shade_smooth(); slo.data.shade_smooth()
    sm = slo.data; at = sm.attributes.new('uv_seam', 'BOOLEAN', 'EDGE'); col = na * 3 // 4                # under the arm, and a ring where the far part begins
    at.data.foreach_set('value', [all(v % na == col for v in e.vertices) or all(v // na == far for v in e.vertices) for e in sm.edges])
    for o in (lo, slo):
        o.data.uv_layers.new(name='uv'); select([o]); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0.004); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
    # one square: the hand gets more of it than the sleeve, and the sleeve's far part least
    def dens(o): uv = o.data.uv_layers.active.data; A = sum(p.area for p in o.data.polygons); q = 0; [q := q + abs(sum(uv[a].uv.x * uv[b].uv.y - uv[b].uv.x * uv[a].uv.y for a, b in zip(list(p.loop_indices), list(p.loop_indices)[1:] + [p.loop_indices[0]]))) / 2 for p in o.data.polygons]; return (q / A) ** 0.5
    for o, k in ((lo, 1.0), (slo, 0.56)):
        d = dens(o); [setattr(l, 'uv', l.uv * (k / d * 0.3)) for l in o.data.uv_layers.active.data]
    uv = slo.data.uv_layers.active.data
    for p in slo.data.polygons:
        if min(v // na for v in p.vertices) >= far:
            for li in p.loop_indices: uv[li].uv = uv[li].uv * 0.52 + Vector((3.0, 3.0))
    select([lo, slo], lo); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.pack_islands(rotate=True, rotate_method='CARDINAL', scale=True, margin_method='FRACTION', margin=0.004, shape_method='CONCAVE'); bpy.ops.object.mode_set(mode='OBJECT')
    objs = {'glove': lo, 'sleeve': slo}; W = {}
    for g, o in objs.items():
        bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.triangulate(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free(); o.data.shade_smooth()
        for n in ('accent', 'lamp'): o.data.attributes.new(n, 'INT', 'FACE')
        a = np.zeros((len(o.data.vertices), 17))
        if g == 'glove':
            for v in o.data.vertices:
                for e in v.groups: a[v.index, int(o.vertex_groups[e.group].name and BONES.index(o.vertex_groups[e.group].name))] = e.weight
        # glove cuff and sleeve share one soft bend, so the wrist never opens a gap
        P = np.array([v.co for v in o.data.vertices]); t = np.clip((0.022 - P[:, 1]) / 0.075, 0, 1); t = t * t * (3 - 2 * t); r = a[:, 1:16].sum(1)
        if g == 'sleeve': a[:, 0], a[:, 16] = 1 - t, t
        else: rest = 1 - np.clip(r / np.maximum(a.sum(1), 1e-6), 0, 1); a[:, 1:16] /= np.maximum(a.sum(1), 1e-6)[:, None]; a[:, 0], a[:, 16] = rest * (1 - t), rest * t
        W[g] = (np.array([v.co for v in o.data.vertices]), a)
    mesh = BK.game_mesh(objs, ['glove', 'sleeve'])
    wt = np.zeros((len(mesh['pos']), 17))
    for gi, g in enumerate(('glove', 'sleeve')):
        P, a = W[g]; key = {tuple(np.round(p, 5)): i for i, p in enumerate(P)}
        for i in np.flatnonzero(mesh['part'] == gi):
            k = key.get(tuple(np.round(mesh['pos'][i], 5))); k = int(np.argmin(((P - mesh['pos'][i]) ** 2).sum(1))) if k is None else k; wt[i] = a[k]
    top = np.argsort(-wt, axis=1)[:, :4]; val = np.take_along_axis(wt, top, 1); val /= np.maximum(val.sum(1, keepdims=True), 1e-6); mesh['bones'] = top.astype(np.uint8); mesh['weights'] = val; mesh['joints'] = J; mesh['tback'] = tb
    np.savez(os.path.join(out, 'hands.mesh.npz'), **mesh); log('hand mesh', len(mesh['pos']), 'vertices', len(mesh['index']) // 3, 'triangles', {g: tris(o) for g, o in objs.items()})
    if '--mesh' in sys.argv: return
    # bake: glove from its smooth twin, sleeve from the cloth
    class H: pass
    for o, mt in ((hi, 'glove'), (shi, 'rubber')):
        o.data.materials.clear(); o.data.materials.append(material(mt)); o.color = (0.5, 0, 0, 1); a = o.data.attributes.new('what', 'FLOAT_COLOR', 'CORNER')
    f = H(); f.hi = {'glove': [hi], 'sleeve': [shi]}; f.lo = {}; MATS_R = {'glove': 0.0, 'rubber': 0.0}
    for k in MATS_R: bpy.data.materials[k]['rad'] = 0.0002
    bk = s.render.bake
    maps = BK.bake(f, objs, size, fast, show=(), cage={'glove': (0.0016, 0.0045), 'sleeve': (0.0080, 0.0180)})
    np.savez(os.path.join(out, 'hands.raw.npz'), pos=maps['pos'][..., :3], hit=(maps['pos'][..., 3] > 0.5), id=maps['id'][..., :3], nob=maps['nob'][..., :3], normal=maps['normal'][..., :3], ao=maps['ao'][..., :3]); log('cover %.0f %%' % (100 * (maps['pos'][..., 3] > 0.5).mean()))
# ------------------------------------------------------------------ how it looks (called by paint.py)
def surfaces(s, W):
    """A work glove of woven mesh, stretch sides, suede palm and moulded guards; a ranger green field jacket sleeve with cuff tab, seam and elbow patch.
    Every measure is in metres on the hand itself, so weave, stitches and pads have their true size."""
    import __main__ as K
    lin, ss, mix = K.lin, K.ss, K.mix; n = len(s.ix); d = np.load(os.path.join(s.dir, 'hands.mesh.npz')); J = d['joints'].astype(float); hand = s.id == 20; cloth = ~hand
    P = s.P.astype(float); I, D = limb(P, J); f, k, t, a = I[:, 0].astype(int), I[:, 1].astype(int), I[:, 2], np.abs(I[:, 3]); L = np.linalg.norm(np.diff(J, axis=1), axis=2); x, y, z = P[:, 0], P[:, 1], s.N[:, 2]
    before = np.concatenate([np.zeros((5, 1)), np.cumsum(L, 1)[:, :2]], 1); along = before[f, k] + t * L[f, k]; onf = np.where(f > 0, ss(-0.002, 0.012, along), ss(0.022, 0.036, along))
    clouds, blot, fine, folds = s.noise(0.028, 1), s.noise(0.008, 2), s.noise(0.0022, 7, 2), s.noise(0.011, 5, 2); run = mix(y, along, onf)
    col = np.zeros((n, 3), np.float32); rough = np.full(n, 0.85, np.float32); metal = np.zeros(n, np.float32); fuzz = np.zeros(n, np.float32)
    PI = math.pi / 180
    # ---- the glove: three panels round every finger (back, side, palm), sewn together
    ang = mix(np.degrees(np.arccos(np.clip(z, -1, 1))), a, onf); rad = mix(0.022, np.where(f == 0, 0.0112, 0.0096), onf)
    d1 = (ang - mix(84, 56, onf)) * PI * rad; d2 = (ang - mix(112, 126, onf)) * PI * rad                      # metres from the two seams
    cap = (k == 2) * ss(0.56, 0.64, t) * onf                                                                      # the palm's leather runs round the fingertips
    back = ss(0.0003, -0.0003, d1) * (1 - cap); palm = np.maximum(ss(-0.0003, 0.0003, d2), cap); side = np.clip(1 - back - palm, 0, 1)
    knit = s.tri('Fabric070', 'Displacement', 0.105); fab = s.tri('Fabric061', 'Displacement', 0.030); sue = s.tri('Leather039', 'Displacement', 0.050); suc = s.tri('Leather039', 'Color', 0.050); grain = s.tri('Leather037', 'Displacement', 0.070); web = s.tri('Fabric077', 'Displacement', 0.030)
    c_back = lin(100, 94, 84) * (1 + 1.1 * knit + 0.10 * clouds + 0.05 * blot)[:, None]; c_side = lin(39, 40, 42) * (1 + 0.8 * fab + 0.10 * clouds)[:, None]; c_palm = lin(80, 74, 66) * (1 + 1.8 * suc + 0.9 * sue + 0.16 * clouds + 0.12 * blot)[:, None]
    m = hand; col[m] = (c_back * back[:, None] + c_side * side[:, None] + c_palm * palm[:, None])[m]
    rough[m] = (0.93 * back + 0.86 * side + (0.80 + 0.5 * sue + 0.06 * clouds) * palm)[m]; fuzz[m] = (0.75 * back + 0.45 * side + 0.60 * palm)[m]
    s.h[m] += ((0.00030 * knit + 0.00020) * back + 0.00016 * fab * side + (0.00050 * sue + 0.00030) * palm + 0.00035 * folds * ss(0.3, 0.9, 1 - onf) * (1 - back))[m]
    def stitch(dist, u, colour, where, pitch=0.0034, wide=0.00046, power=0.92):
        nonlocal col
        th = np.exp(-(dist / wide) ** 4) * ss(0.12, 0.24, 0.5 - np.abs((u / pitch) % 1 - 0.5)) * where; s.h[:] += th * 0.00026 - np.exp(-(dist / (wide * 2.2)) ** 2) * where * 0.00014; col = mix(col, colour, th[:, None] * power)
    def seam(dist, where, deep=0.00062, wide=0.00070):
        nonlocal col
        e = np.exp(-(dist / wide) ** 4) * where; s.h[:] -= np.exp(-(dist / (wide * 1.45)) ** 2) * where * deep; col *= (1 - 0.66 * e)[:, None]; return e
    thread = lin(140, 132, 120)
    for dq, sg in ((d1, -1), (d2, 1)): seam(dq, hand * (1 - cap)); stitch(sg * dq - 0.0017, run, thread, hand * (1 - cap) * np.maximum(onf, ss(0.034, 0.044, y)), power=0.92)      # sewn on the pale side of each seam; the thread ends before the strap
    pipe = np.exp(-((d1 + 0.0002) / 0.00072) ** 4) * hand * (1 - cap); col = mix(col, lin(24, 25, 27), (pipe * 0.92)[:, None]); s.h += pipe * 0.00050; rough = mix(rough, 0.62, pipe); fuzz *= 1 - 0.8 * pipe
    seam((t - 0.60) * L[f, 2], hand * (k == 2) * onf * (a < 150)); stitch((t - 0.60) * L[f, 2] - 0.0016, a * PI * rad, thread, hand * (k == 2) * onf * (a < 140))
    # flex ribs over the middle joints, on the back; creases under every joint, on the palm
    u2 = np.where(k == 1, t * L[f, 1], np.where(k == 0, (t - 1) * L[f, 0], 9)); rib = np.exp(-(u2 / 0.0064) ** 4) * hand * (f > 0) * back; s.h += rib * 0.00045 * np.sin(u2 * 2 * math.pi / 0.0028); col *= (1 - 0.22 * rib * (0.5 + 0.5 * np.sin(u2 * 2 * math.pi / 0.0028 + 2)))[:, None]
    u3 = np.where(k > 0, t * L[f, k], np.where(k == 0, (t - 0.04) * L[f, 0], 9)); cr = np.maximum(np.exp(-(u3 / 0.0007) ** 2), 0.7 * np.exp(-((np.abs(u3) - 0.0023) / 0.0006) ** 2)) * hand * (f > 0) * ss(104, 132, a) * onf; s.h -= cr * 0.00040; col *= (1 - 0.30 * cr)[:, None]
    # moulded guards: one over the knuckles, a small one on each first finger bone; they are rubber, a little shiny, cut by grooves
    def guard(g, rise, tone=(27, 28, 30)):
        nonlocal col, rough, fuzz
        e = ss(0.40, 0.50, g); s.h[:] += rise * ss(0.34, 0.74, g); groove = np.exp(-((g - 0.40) / 0.05) ** 2); col = mix(col, lin(*tone) * (1 + 0.10 * clouds + 0.05 * fine)[:, None], e[:, None]); rough = mix(rough, 0.50 + 0.07 * blot, e); fuzz *= 1 - e; col *= (1 - 0.40 * groove)[:, None]; return e
    kn = J[1:, 0]; g = np.zeros(n); lines = np.zeros(n)
    for i in range(4): dx, dy = x - kn[i, 0], y - kn[i, 1] + 0.003; g = np.maximum(g, np.exp(-((dx / 0.0112) ** 4 + (dy / 0.0118) ** 4))); lines = np.maximum(lines, (np.abs(dx) < 0.0070) * np.exp(-((np.abs(np.abs(dy) - 0.0032)) / 0.0006) ** 2))
    e = guard(g * ss(0.15, 0.5, z) * hand, 0.0010); s.h -= lines * e * 0.00050; col *= (1 - 0.40 * lines * e)[:, None]
    pt = np.where(k == 0, np.abs(t - 0.62) / 0.25, 9); pad = np.exp(-(pt ** 6 + (a / 40) ** 6)) * hand * (f > 0); e2 = guard(pad, 0.0008); gl = np.exp(-(((t - 0.62) * L[f, 0]) / 0.0006) ** 2) * e2; s.h -= gl * 0.0004; col *= (1 - 0.35 * gl)[:, None]
    # padding on the back of the hand: a quilted field between the guard and the strap
    qx = ss(0.45, 0.7, z) * hand * (1 - onf); top = kn[:, 1].min() - 0.0150; qf = ss(0.0310, 0.0330, y) * ss(top, top - 0.0020, y) * qx
    for i in range(3):
        w_ = np.clip((y - 0.030) / (top - 0.030), 0, 1); cx = mix(kn[:, 0].mean() + (i - 1) * 0.0135, (kn[i, 0] + kn[i + 1, 0]) / 2, w_); seam(x - cx, qf)
        for o in (-0.0019, 0.0019): stitch(x - cx + o, y, thread, qf)
    s.h += 0.00035 * qf
    # the thumb is set in with a seam of its own, and the edge over the strap is a hem sewn twice
    ring = along - 0.0190 - 0.0035 * np.sin(a * PI * 2); ts_ = hand * (f == 0) * (1 - side) * (k < 2); thumb = ss(-0.0003, 0.0003, ring) * ts_ * palm; col *= (1 - 0.22 * thumb)[:, None]; s.h += 0.00030 * thumb      # the thumb's own piece of leather lies over the palm's
    seam(ring, ts_)
    for o in (0.0018, 0.0042): stitch(ring - o, a * PI * rad, thread, ts_)
    hm = hand * (1 - onf) * ss(-0.2, 0.2, z); seam(y - 0.0312, hm, 0.0005); s.h += 0.00040 * hm * ss(0.0312, 0.0306, y) * ss(0.0236, 0.0242, y)
    for o in (0.0262, 0.0291): stitch(y - o, np.arctan2(P[:, 2] + 0.0085, x - 0.001) * np.hypot(P[:, 2] + 0.0085, x - 0.001), thread, hm)
    # palm: two patches of grain leather where a grip rubs, sewn on; the heel and under the knuckles
    def patch(cx, cy, rx, ry):
        nonlocal col, rough, fuzz
        q = 1 - np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2); dist = q * min(rx, ry); e = ss(0, 0.0006, dist) * hand * ss(-0.35, -0.6, z) * (1 - onf)
        col = mix(col, lin(56, 51, 45) * (1 + 0.9 * grain + 0.14 * clouds + 0.10 * blot)[:, None], e[:, None]); rough = mix(rough, 0.58 + 0.5 * grain + 0.08 * clouds, e); fuzz *= 1 - 0.8 * e; s.h[:] += e * (0.00045 + 0.0006 * grain)
        stitch(dist - 0.0020, np.arctan2(y - cy, x - cx) * (rx + ry) / 2, thread, hand * ss(-0.35, -0.6, z) * (1 - onf)); return e
    pk = patch(kn[:, 0].mean(), kn[:, 1].mean() - 0.020, 0.037, 0.013); ph = patch(0.016, 0.040, 0.021, 0.019)
    # the cuff: ribbed elastic, and a webbing strap with a rubber pull tab on the back of the wrist
    th = np.arctan2(P[:, 2] + 0.0085, x - 0.001); rw = np.hypot(P[:, 2] + 0.0085, x - 0.001)
    cf = ss(0.0050, 0.0030, y) * hand; col = mix(col, lin(31, 32, 34) * (1 + 0.6 * fab + 0.08 * clouds)[:, None], cf[:, None]); rough = mix(rough, 0.88, cf); fuzz = mix(fuzz, 0.5, cf); s.h += cf * 0.00022 * np.sin(th * rw / 0.0019 * 2 * math.pi)
    st = np.exp(-(((y - 0.0140) / 0.0102) ** 10)) * hand * (1 - onf); e3 = ss(0.4, 0.6, st); s.h += 0.0008 * ss(0.3, 0.7, st); col = mix(col, lin(58, 55, 50) * (1 + 0.9 * web + 0.08 * clouds)[:, None], e3[:, None]); rough = mix(rough, 0.84, e3); fuzz = mix(fuzz, 0.4, e3); s.h += e3 * 0.00030 * web
    for o in (0.0058, 0.0222): stitch(y - o, th * rw, lin(120, 106, 82), e3)
    ua = (th - 1.25) * rw; tab = np.exp(-((ua / 0.0105) ** 8 + ((y - 0.0140) / 0.0086) ** 8)) * hand * (1 - onf); e4 = guard(tab, 0.0011, (25, 26, 27))
    for o in (-0.004, 0.0, 0.004): gq = np.exp(-((ua - o) / 0.0007) ** 2) * e4 * (np.abs(y - 0.014) < 0.0055); s.h -= gq * 0.0005; col *= (1 - 0.35 * gq)[:, None]
    ub = (((th + 1.75 + math.pi) % (2 * math.pi)) - math.pi) * rw; lap = ss(0, 0.0005, np.minimum(0.019 - np.abs(ub), 0.0092 - np.abs(y - 0.0140))) * hand * (1 - onf); s.h += lap * 0.0007; col = mix(col, lin(50, 47, 43) * (1 + 0.9 * web + 0.08 * clouds)[:, None], lap[:, None] * 0.8)
    stitch(np.minimum(0.019 - np.abs(ub), 0.0092 - np.abs(y - 0.0140)) - 0.0016, ub + y, lin(120, 106, 82), hand * (1 - onf)); e5 = guard(np.exp(-(((ub - 0.024) / 0.0062) ** 8 + ((y - 0.0140) / 0.0074) ** 8)) * hand * (1 - onf), 0.0010, (25, 26, 27))
    # ---- the sleeve: woven cotton and nylon, a hem band with an adjusting tab, a felled seam along the forearm, a patch over the elbow
    m = cloth; sd = -y; weave = s.tri('Fabric074', 'Displacement', 0.050); wc = s.tri('Fabric074', 'Color', 0.050); cord = s.tri('Fabric075', 'Displacement', 0.060); ts = np.arctan2(P[:, 2] + 0.006, x - 0.001); rs = np.hypot(P[:, 2] + 0.006, x - 0.001)
    c = lin(70, 72, 56) * (1 + 1.6 * wc + 0.7 * weave + 0.13 * clouds + 0.06 * blot)[:, None]; col[m] = c[m]; rough[m] = (0.90 + 0.04 * clouds)[m]; fuzz[m] = 0.62; s.h[m] += (0.00032 * weave + 0.00010 * fine)[m]
    green_thread = lin(98, 101, 82)
    band = ss(0.030, 0.0315, sd) ; hemb = m * (1 - band); s.h += hemb * 0.00060; col *= (1 - 0.10 * hemb)[:, None]; seam(sd - 0.0312, m, 0.0005, 0.0009)
    for o in (0.0040, 0.0255, 0.0285): stitch(sd - o, ts * rs, green_thread, m)
    # the tab: sewn on at one end, pointed at the other, lying on a strip of loop tape
    u = (ts - 1.95) * rs; v = sd - 0.0185; point = np.clip(u - 0.030, 0, 1) * 0.55; din = np.minimum(np.minimum(u + 0.016, 0.046 - u), 0.0100 - np.abs(v) - point); tb_ = ss(0, 0.0005, din) * m
    loop = ss(0, 0.0005, np.minimum(np.minimum(u - 0.030, 0.088 - u), 0.0085 - np.abs(v))) * m * (1 - tb_); col = mix(col, lin(44, 47, 38) * (1 + 0.5 * fine + 0.1 * clouds)[:, None], loop[:, None]); rough = mix(rough, 0.96, loop); fuzz = mix(fuzz, 1.0, loop); s.h += loop * (0.00035 + 0.00012 * fine)
    s.h += tb_ * 0.00100; col = mix(col, col * 0.90, tb_[:, None]); seam(din, m * (din > -0.002), 0.00035, 0.0005); stitch(din - 0.0020, u + v, green_thread, m * (din > 0))
    # the seam along the forearm, on the thumb's side of the back
    us = (ts - 2.75) * rs; lap = ss(0.0, 0.0006, us) * ss(0.0072, 0.0066, us) * m * band; s.h += lap * 0.00042; seam(us, m * band, 0.00030, 0.0005)
    for o in (0.0012, 0.0058): stitch(us - o, sd, green_thread, m * band)
    # the elbow: a second layer of heavier cloth, rounded, sewn twice
    ue = (ts - 0.85) * rs; ve = sd - 0.300; dq = np.minimum(0.062 - np.abs(ue), 0.105 - np.abs(ve)); rr = 0.022; dc = np.where((np.abs(ue) > 0.062 - rr) & (np.abs(ve) > 0.105 - rr), rr - np.hypot(np.abs(ue) - (0.062 - rr), np.abs(ve) - (0.105 - rr)), dq); el = ss(0, 0.0006, dc) * m
    col = mix(col, lin(60, 62, 48) * (1 + 1.1 * cord + 0.8 * wc + 0.12 * clouds)[:, None], el[:, None]); s.h += el * (0.00060 + 0.00030 * cord); seam(dc, m, 0.00030, 0.0006)
    for o in (0.0022, 0.0062): stitch(dc - o, ue + ve, green_thread, m)
    # ---- use: palms and guards rub smooth, cloth fades on its ridges, dirt sits in seams and folds
    worn = ss(0.2, 0.7, s.edge) * ss(-0.4, 0.8, blot + 0.4 * clouds); col = mix(col, col * 1.40 + 0.004, (worn * 0.42)[:, None]); rough -= 0.10 * worn * (palm * hand + e + e2)
    rub = hand * palm * ss(-0.2, 0.7, clouds + 0.6 * blot) * (0.35 + 0.65 * np.maximum(pk, ph)); rough -= 0.16 * rub; col *= (1 - 0.16 * rub)[:, None]; fuzz *= 1 - 0.5 * rub
    # folds: the cloth's own height over the smooth sleeve (its distance from the arm's middle, less the mean round about), and which way it leans
    from scipy.ndimage import gaussian_filter
    hitf = s.hit.astype(np.float32); Rr = s.img(np.hypot(x - 0.001, P[:, 2] + 0.0085).astype(np.float32) * m); Mk = s.img(m.astype(np.float32)); sg = s.size / 2048 * 26
    dh = (Rr - gaussian_filter(Rr, sg) / np.maximum(gaussian_filter(Mk, sg), 1e-4)).reshape(-1)[s.ix] * m; ny = s.N[:, 1]
    valley = ss(-0.0008, -0.0050, dh) * m; ridge = ss(0.0010, 0.0050, dh) * m * ss(-0.8, 0.6, clouds + 0.5 * blot)
    col *= (1 - 0.36 * valley)[:, None]; col = mix(col, col * 1.24 + 0.006, (ridge * 0.7)[:, None]); rough += 0.04 * valley - 0.05 * ridge      # creases stay dark and keep their dirt, ridges fade and wear smooth
    col *= (1 - m * (0.50 * np.clip(-ny, 0, 0.5) - 0.14 * np.clip(ny, 0, 0.5)))[:, None]                                                  # the side of a fold that faces the wearer lies in its own shade
    # more folds than the cloth run kept: pressed creases behind the cuff and in the crook of the elbow, long drapes between. Each is a crest that
    # runs part of the way round the arm; its flanks are shaded, and the side that faces the wearer more
    rng = np.random.default_rng(11); hw = np.zeros(n); flank = np.zeros(n); lean_ = np.zeros(n)
    def crest(s0, lean, amp, wide, at, span, wob, ph):
        da = (ts - at + math.pi) % (2 * math.pi) - math.pi; d = sd - (s0 + lean * da * 0.043 + wob * np.sin(2 * da + ph)); env = np.exp(-(da / span) ** 4) * amp; p = np.exp(-(d / wide) ** 2) * env
        return p, np.exp(-(d / (wide * 2.3)) ** 2) * env * 0.62 - p, -2 * d / wide ** 2 * p
    for lo, hi, cnt, amp, wide, span, lean in ((0.045, 0.165, 8, (0.0022, 0.0036), (0.0042, 0.0068), (0.9, 1.7), 0.18), (0.17, 0.42, 8, (0.0018, 0.0030), (0.0065, 0.0105), (1.2, 2.3), 0.85), (0.40, 0.61, 9, (0.0020, 0.0034), (0.0055, 0.0085), (1.0, 1.9), 0.25)):
        for i in range(cnt):
            q = crest(lo + (hi - lo) * (i + rng.uniform(0.15, 0.85)) / cnt, rng.uniform(-lean, lean), rng.uniform(*amp), rng.uniform(*wide), rng.uniform(-math.pi, math.pi), rng.uniform(*span), rng.uniform(0.001, 0.005), rng.uniform(0, 6.28)); hw += q[0]; flank += q[1]; lean_ += q[2]
    keep = m * ss(0.034, 0.050, sd) * (1 - 0.6 * el); hw *= keep; flank *= keep; lean_ *= keep; s.h += hw.astype(np.float32)
    crease = ss(0.0001, 0.0009, flank); crown = ss(0.0008, 0.0022, hw) * ss(-1.4, 0.4, clouds + 0.5 * blot)
    col *= (1 - 0.50 * crease)[:, None]; col = mix(col, col * 1.30 + 0.008, (crown * 0.8)[:, None]); rough += (0.04 * crease - 0.05 * crown).astype(np.float32); col *= (1 - (0.40 * np.clip(-lean_, 0, 0.45) - 0.20 * np.clip(lean_, 0, 0.45)))[:, None]
    valley = np.maximum(valley, 0.8 * crease)
    cv = np.maximum(ss(0.10, 0.6, s.cave), 0.6 * valley); col *= (1 - 0.45 * ss(0.10, 0.6, s.cave))[:, None]; dust = np.clip(0.14 * ss(-0.2, 1, clouds + 0.5 * blot) + 0.20 * cv * ss(-0.5, 0.5, blot), 0, 1); col = mix(col, K.DUST * 0.8, (dust * 0.45)[:, None]); rough = mix(rough, 0.92, dust * 0.5)
    ao = np.clip(s.wide, 0, 1); col *= (0.70 + 0.30 * ao)[:, None]
    return s.finish(np.clip(col, 0.002, 0.95), np.clip(rough, 0.2, 0.98), metal, ao, np.clip(fuzz, 0, 1))

if __name__ == '__main__': main(sys.argv[1], int(next((a for a in sys.argv[2:] if a.isdigit()), 2048)), '--fast' in sys.argv)
