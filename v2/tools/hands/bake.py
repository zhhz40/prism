"""Step 1: model -> raw maps.   bake.sh forge/bake.py <weapon> <outdir> [size=2048] [--fast]
Builds the weapon, throws away what nobody can ever see, unwraps the game mesh (more texels where the player looks), and
bakes geometry only: position, surface id, tangent normal with rounded edges, wide / narrow / edge occlusion. All the look is
made afterwards by paint.py from these maps, in seconds, without Blender.
Writes <outdir>/<weapon>.raw.npz (maps, float) and <outdir>/<weapon>.mesh.npz (game mesh)."""
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import *
from mathutils.bvhtree import BVHTree
import importlib

def tree(objs, off=(0, 0, 0)):
    V, P = [], []
    for o in objs:
        b = len(V); V += [o.matrix_world @ v.co + Vector(off) for v in o.data.vertices]; P += [[b + i for i in q.vertices] for q in o.data.polygons]
    return BVHTree.FromPolygons(V, P)
def sphere(n):
    g = math.pi * (3 - 5 ** 0.5); return [Vector((math.cos(i * g) * math.sqrt(1 - (1 - 2 * (i + .5) / n) ** 2), math.sin(i * g) * math.sqrt(1 - (1 - 2 * (i + .5) / n) ** 2), 1 - 2 * (i + .5) / n)) for i in range(n)]

def cull(F, W):
    """Drop faces of the game mesh that no eye can reach, for any position of the moving parts."""
    dirs = sphere(56); motion = getattr(W, 'MOTION', {}); gone = 0
    for g, objs in F.lo.items():
        occ = [tree(F.lo[g])]                                                   # hidden by its own group always counts
        shells = [[tree(F.lo['body'], [-a for a in off])] for off in motion.get(g, [])] if g != 'body' else []
        for o in objs:
            bm = bmesh.new(); bm.from_mesh(o.data); dead = []
            for f in bm.faces:
                c = f.calc_center_median(); pts = [c] + [c.lerp(v.co, 0.85) for v in f.verts]; seen = False
                for p in pts:
                    q = p + f.normal * 0.0002
                    for d in dirs:
                        if d.dot(f.normal) < 0.08: continue
                        if occ[0].ray_cast(q, d, 0.6)[0] is not None: continue
                        if shells and all(s[0].ray_cast(q, d, 0.6)[0] is not None for s in shells): continue
                        seen = True; break
                    if seen: break
                if not seen: dead.append(f)
            gone += sum(len(f.verts) - 2 for f in dead); bmesh.ops.delete(bm, geom=dead, context='FACES'); bm.to_mesh(o.data); bm.free()
    log('hidden triangles dropped', gone)

def merge(F):
    """One object per group, triangulated, with face attributes for the surface kind."""
    out = {}
    for g, objs in F.lo.items():
        for o in objs:
            a = o.data.attributes.new('accent', 'INT', 'FACE'); a.data.foreach_set('value', [o['accent']] * len(o.data.polygons))
            hole = [m.name == 'hole' for m in o.data.materials]; a = o.data.attributes.new('hole', 'INT', 'FACE'); a.data.foreach_set('value', [int(hole[p.material_index]) for p in o.data.polygons]); a = o.data.attributes.new('lamp', 'INT', 'FACE'); lampy = o.data.materials[0].name == 'lamp'; a.data.foreach_set('value', [int(lampy)] * len(o.data.polygons))
        o = join(objs); o.name = 'lo.' + g; bm = bmesh.new(); bm.from_mesh(o.data)
        bmesh.ops.dissolve_degenerate(bm, dist=2e-5, edges=bm.edges)
        bmesh.ops.triangulate(bm, faces=bm.faces, quad_method='BEAUTY', ngon_method='BEAUTY'); bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
        bm.to_mesh(o.data); bm.free(); out[g] = o
    return out

def fuse_hi(F):
    """One detailed object per group (the baker asks every object for every texel, so many are slow)."""
    for g, objs in F.hi.items():
        for o in objs:
            a = o.data.attributes.new('what', 'FLOAT_COLOR', 'CORNER'); a.data.foreach_set('color', list(o.color) * len(o.data.loops))
        F.hi[g] = [join(objs)]

def opened(objs):
    """Second look, on the final triangles: how much of each can be seen at all. Nothing of it -> gone; a little -> few texels."""
    dirs = sphere(40); rng = np.random.default_rng(1); bary = rng.dirichlet((0.7, 0.7, 0.7), 22); gone = 0; res = {}
    for g, o in objs.items():
        occ = tree([o]); bm = bmesh.new(); bm.from_mesh(o.data); bm.faces.ensure_lookup_table(); dead, keep = [], []
        for f in bm.faces:
            up = [d for d in dirs if d.dot(f.normal) > 0.12]; a, b, c = [v.co for v in f.verts]; n = 0
            for w in bary: p = a * w[0] + b * w[1] + c * w[2] + f.normal * 0.0002; n += any(occ.ray_cast(p, d, 0.6)[0] is None for d in up)
            (keep.append(n / len(bary)) if n else dead.append(f))
        gone += len(dead); bmesh.ops.delete(bm, geom=dead, context='FACES'); bm.to_mesh(o.data); bm.free(); res[g] = np.array(keep)
    log('nearly hidden triangles dropped', gone); return res

def need(W, objs):
    """How closely the player sees each face: 1 = as close and square as anything gets."""
    eyes = []
    for p, r, k in getattr(W, 'EYES'):
        m = (Matrix.Translation(p) @ Euler([math.radians(a) for a in r], 'ZXY').to_matrix().to_4x4()).inverted(); eyes.append((m @ Vector((0, 0, 0)), k))
    occ = tree(list(objs.values())); res = {}
    for g, o in objs.items():
        val = np.zeros(len(o.data.polygons))
        for i, f in enumerate(o.data.polygons):
            c = f.center + f.normal * 0.0004; best = 0
            for e, k in eyes:
                d = e - c; L = d.length; cs = f.normal.dot(d) / L
                if cs > 0.03 and occ.ray_cast(c, d / L, L)[0] is None: best = max(best, k * (0.35 + 0.65 * cs) * 0.22 / max(L, 0.16))
            if f.normal.x < -0.3: best = max(best, 0.55)                       # the side the shop shows
            val[i] = best * (0.3 if o.data.attributes['hole'].data[i].value else 1)
        res[g] = val
    return res

def islands(me):
    """Island number per face from shared UV corners."""
    uv = me.uv_layers.active.data; parent = list(range(len(me.polygons)))
    def find(a):
        while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
        return a
    seen = {}
    for p in me.polygons:
        for li in p.loop_indices:
            k = (me.loops[li].vertex_index, round(uv[li].uv.x, 6), round(uv[li].uv.y, 6))
            if k in seen: parent[find(p.index)] = find(seen[k])
            else: seen[k] = p.index
    return [find(i) for i in range(len(parent))]

def unwrap(W, objs, margin, opened_):
    want = need(W, objs); see = opened_; want = {g: want[g] * (0.25 + 0.75 * see[g]) for g in want}; L = list(objs.values()); select(L)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(58), island_margin=0.002, area_weight=0.6, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
    for g, o in objs.items():
        me = o.data; isl = islands(me); uv = me.uv_layers.active.data; acc = {}
        for i, p in enumerate(me.polygons): a = acc.setdefault(isl[i], [0, 0, 0, 0, 0]); a[0] += p.area; a[1] += p.area * want[g][i]; a[2] = max(a[2], want[g][i])
        for i, p in enumerate(me.polygons):
            a = acc[isl[i]]
            if a[4] == 0:
                a[4] = 1
            n = 0.6 * a[1] / a[0] + 0.4 * a[2]; k = 0.30 + 0.95 * min(1, n)
            for li in p.loop_indices: uv[li].uv = uv[li].uv * k
    select(L); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='CARDINAL', scale=True, margin_method='FRACTION', margin=margin, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    # hard edges exactly where the unwrap cuts, smooth everywhere else: what the tangent normals need
    for o in L:
        me = o.data; me.shade_smooth(); uv = me.uv_layers.active.data; ek = {}
        for p in me.polygons:
            ls = list(p.loop_indices)
            for a, b in zip(ls, ls[1:] + ls[:1]):
                va, vb = me.loops[a].vertex_index, me.loops[b].vertex_index; k = (min(va, vb), max(va, vb)); t = (tuple(round(c, 6) for c in uv[a].uv), tuple(round(c, 6) for c in uv[b].uv)); t = t if va < vb else t[::-1]; ek.setdefault(k, []).append((t, p.normal.copy()))
        sh = me.attributes.get('sharp_edge') or me.attributes.new('sharp_edge', 'BOOLEAN', 'EDGE')
        sh.data.foreach_set('value', [len(ek[tuple(sorted(e.vertices))]) != 2 or (ek[tuple(sorted(e.vertices))][0][0] != ek[tuple(sorted(e.vertices))][1][0] and ek[tuple(sorted(e.vertices))][0][1].dot(ek[tuple(sorted(e.vertices))][1][1]) < 0.94) for e in me.edges])
        me.update()

def nodes(kind):
    """Give every surface of the detailed model the shader that writes one kind of map."""
    for m in bpy.data.materials:
        if 'mid' not in m: continue
        nt = m.node_tree; nt.nodes.clear(); out = nt.nodes.new('ShaderNodeOutputMaterial'); N, L = nt.nodes.new, nt.links.new
        if kind == 'normal':
            b = N('ShaderNodeBsdfDiffuse'); v = N('ShaderNodeBevel'); v.samples = 6; v.inputs['Radius'].default_value = m['rad']; L(v.outputs['Normal'], b.inputs['Normal']); L(b.outputs[0], out.inputs['Surface']); continue
        e = N('ShaderNodeEmission'); L(e.outputs[0], out.inputs['Surface'])
        if kind == 'pos': g = N('ShaderNodeNewGeometry'); L(g.outputs['Position'], e.inputs['Color'])
        elif kind == 'nob':
            v = N('ShaderNodeBevel'); v.samples = 4; v.inputs['Radius'].default_value = m['rad']; L(v.outputs['Normal'], e.inputs['Color'])
        elif kind == 'id':
            i = N('ShaderNodeAttribute'); i.attribute_name = 'what'; s = N('ShaderNodeSeparateColor'); c = N('ShaderNodeCombineColor'); L(i.outputs['Color'], s.inputs[0]); c.inputs[0].default_value = m['mid']; L(s.outputs[0], c.inputs[1]); L(s.outputs[1], c.inputs[2]); L(c.outputs[0], e.inputs['Color'])
        elif kind == 'ao':
            c = N('ShaderNodeCombineColor'); L(c.outputs[0], e.inputs['Color'])
            for k, (dist, inside) in enumerate(((0.045, False), (0.004, False), (0.0022, True))):
                a = N('ShaderNodeAmbientOcclusion'); a.samples = 3; a.inside = inside; a.inputs['Distance'].default_value = dist; L(a.outputs['AO'], c.inputs[k])

def bake(F, objs, size, fast, show=('bolt', 'trigger'), cage=0.0014, reach=0.0042):
    s = bpy.context.scene; bk = s.render.bake; maps = {}
    bk.use_selected_to_active = True; 
    if not isinstance(cage, dict): bk.cage_extrusion = cage; bk.max_ray_distance = reach
    bk.margin = 0; bk.use_clear = False
    tm = bpy.data.materials.new('target'); tm.use_nodes = True; nt = tm.node_tree; tn = nt.nodes.new('ShaderNodeTexImage'); nt.nodes.active = tn
    for o in objs.values(): o.data.materials.clear(); o.data.materials.append(tm); o.hide_render = False
    for kind, spp in (('pos', 1), ('id', 1), ('nob', 1), ('normal', 4 if fast else 12), ('ao', 8 if fast else 28)):
        t = time.time(); im = bpy.data.images.new(kind, size, size, alpha=True, float_buffer=True); im.colorspace_settings.name = 'Non-Color'; im.generated_color = (0, 0, 0, 0); tn.image = im
        nodes(kind); s.cycles.samples = spp; s.cycles.use_adaptive_sampling = False
        for g, o in objs.items():
            for h, L in F.hi.items():
                for q in L: q.hide_render = not (h == g or (h == 'body' and g in show))
            for h, q in objs.items(): q.hide_render = h != g
            if isinstance(cage, dict): bk.cage_extrusion, bk.max_ray_distance = cage[g]
            select(F.hi[g] + [o], o)
            bpy.ops.object.bake(type='NORMAL' if kind == 'normal' else 'EMIT', use_clear=False)
        a = np.empty(size * size * 4, np.float32); im.pixels.foreach_get(a); maps[kind] = a.reshape(size, size, 4)[::-1].copy()   # row 0 = top
        log('baked', kind, '%.1f s' % (time.time() - t))
    return maps

def game_mesh(objs, order):
    """Welded vertices of the game mesh: position, normal, uv, tangent (MikkTSpace, as baked), part, kind."""
    V, I, look = [], [], {}
    for g in order:
        o = objs[g]; me = o.data; me.calc_tangents(); uv = me.uv_layers.active.data; ac = me.attributes['accent'].data; lp = me.attributes['lamp'].data
        for p in me.polygons:
            for li in p.loop_indices:
                l = me.loops[li]; c = me.vertices[l.vertex_index].co; u = uv[li].uv
                k = (*[round(x, 6) for x in c], *[round(x, 3) for x in l.normal], round(u.x, 5), round(1 - u.y, 5), *[round(x, 2) for x in l.tangent], int(l.bitangent_sign), order.index(g), 2 if lp[p.index].value else ac[p.index].value)
                i = look.get(k)
                if i is None: i = look[k] = len(V); V.append(k)
                I.append(i)
    V = np.array(V, np.float32); return dict(pos=V[:, :3], nrm=V[:, 3:6], uv=V[:, 6:8], tan=V[:, 8:12], part=V[:, 12].astype(np.uint8), kind=V[:, 13].astype(np.uint8), index=np.array(I, np.uint32), names=np.array(order))

if __name__ == '__main__':
    name, out = sys.argv[1:3]; size = int(next((a for a in sys.argv[3:] if a.isdigit()), 2048)); fast = '--fast' in sys.argv
    reset(); W = importlib.import_module(name); F = Forge(name); W.build(F); log('built', F.n, 'parts; detailed model', sum(tris(o) for L in F.hi.values() for o in L), 'triangles')
    cull(F, W); fuse_hi(F); objs = merge(F); print('game mesh', {g: tris(o) for g, o in objs.items()}, sum(tris(o) for o in objs.values()))
    unwrap(W, objs, 0.0028, opened(objs)); log('unwrapped')
    mesh = game_mesh(objs, list(objs)); os.makedirs(out, exist_ok=True); np.savez(os.path.join(out, name + '.mesh.npz'), **mesh); log('mesh', len(mesh['pos']), 'vertices', len(mesh['index']) // 3, 'triangles')
    maps = bake(F, objs, size, fast)
    np.savez(os.path.join(out, name + '.raw.npz'), pos=maps['pos'][..., :3], hit=(maps['pos'][..., 3] > 0.5), id=maps['id'][..., :3], nob=maps['nob'][..., :3], normal=maps['normal'][..., :3], ao=maps['ao'][..., :3])
    log('cover %.0f %% of the square' % (100 * (maps['pos'][..., 3] > 0.5).mean()))
