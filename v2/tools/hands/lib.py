"""forge/lib.py - the shared weapon workshop (Blender 5.3 as a module, run through bin/bake.sh).
One script per weapon describes its parts ONCE; every part goes into two models:
  hi  everything, with all cuts, screws and small steps          (baked from)
  lo  only what changes the outline or shows parallax            (goes into the game)
Rounded edges are not modelled: the bake rounds every edge with the material's radius (Bevel node), so booleans stay simple.
Gun space, as the game uses it: metres, +x right, +y up, -z forward (muzzle), origin on the bore axis above the trigger.
Profiles are [u, v, corner radius?] with u = forward (so z = -u) and v = up.
"""
import bpy, bmesh, math, os, sys, time, random
import numpy as np
from mathutils import Vector, Matrix, Euler

T0 = time.time()
def log(*a): print('[%.1fs]' % (time.time() - T0), *a, flush=True)

def reset(samples=16):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.render.threads_mode = 'FIXED'; s.render.threads = 2
    s.cycles.samples = samples; s.cycles.use_denoising = False
    s.view_settings.view_transform = 'Standard'
    return s

# ------------------------------------------------------------------ surfaces: id, edge radius (m), solid colour for rough previews
MATS = {
    'anod':  (1, 0.0009, (0.055, 0.058, 0.062), 0.45, 0.6),    # machined aluminium, hard anodised (takes a finish)
    'poly':  (2, 0.0012, (0.035, 0.036, 0.037), 0.62, 0.0),    # black glass-filled polymer
    'tone':  (3, 0.0012, (0.115, 0.108, 0.085), 0.60, 0.0),    # the muted second tone, polymer (takes a finish)
    'phos':  (4, 0.0007, (0.030, 0.031, 0.033), 0.52, 0.7),    # phosphated or nitrided steel
    'steel': (5, 0.0006, (0.45, 0.45, 0.46), 0.30, 1.0),       # bare steel
    'rubber':(6, 0.0012, (0.020, 0.020, 0.020), 0.85, 0.0),
    'hole':  (7, 0.0004, (0.004, 0.004, 0.004), 0.90, 0.0),    # dark insides
    'lens':  (8, 0.0004, (0.010, 0.014, 0.020), 0.08, 0.0),
    'lamp':  (9, 0.0003, (0.10, 0.60, 0.20), 0.40, 0.0),
    'brass': (10, 0.0005, (0.60, 0.40, 0.16), 0.30, 1.0),
    'paint': (11, 0.0013, (0.090, 0.098, 0.080), 0.58, 0.0),   # thick service paint on sheet steel: chips to primer and metal (takes a finish)
    'blue':  (12, 0.0006, (0.030, 0.034, 0.044), 0.28, 0.9),   # polished blued steel
    'comp':  (13, 0.0014, (0.070, 0.040, 0.024), 0.50, 0.0),   # dark brown layered composite: stocks and fore-ends (takes a finish)
    'glove': (20, 0.0015, (0.060, 0.062, 0.062), 0.85, 0.0),
}
def material(name):
    m = bpy.data.materials.get(name)
    if m: return m
    mid, rad, col, r, me = MATS[name]
    m = bpy.data.materials.new(name); m.use_nodes = True; m['mid'] = mid; m['rad'] = rad
    b = m.node_tree.nodes.get('Principled BSDF'); b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Roughness'].default_value = r; b.inputs['Metallic'].default_value = me
    return m

# ------------------------------------------------------------------ 2D outlines
def outline(pts, cs=3):
    """[[x, y, corner radius?], ...] -> list of (x, y); corners with a radius become short arcs of cs steps."""
    n, out = len(pts), []
    for i, p in enumerate(pts):
        r = p[2] if len(p) > 2 else 0
        if r <= 0: out.append((p[0], p[1])); continue
        a, b, c = Vector(pts[i - 1][:2]), Vector(p[:2]), Vector(pts[(i + 1) % n][:2])
        da, dc = (a - b), (c - b); la, lc = da.length, dc.length; da /= la; dc /= lc
        ang = da.angle(dc); d = min(r / math.tan(ang / 2), la * 0.49, lc * 0.49)
        s, e = b + da * d, b + dc * d
        for k in range(cs + 1):
            t = k / cs; q = s.lerp(b, t).lerp(b.lerp(e, t), t); out.append((q.x, q.y))
    return out
def ngon(n, r, turn=0.0, sx=1, sy=1): return [(math.cos(turn + i * 2 * math.pi / n) * r * sx, math.sin(turn + i * 2 * math.pi / n) * r * sy) for i in range(n)]
def slot2d(u0, u1, v0, v1, r=None, slant=0.0):
    """A long hole with round ends."""
    r = r or (v1 - v0) / 2
    return [[u0, v0, r], [u1, v0, r], [u1 + slant, v1, r], [u0 + slant, v1, r]]

PLANE = {   # (a, b, depth) -> gun space
    'side':  lambda a, b, w: (w, b, -a),            # profile u, v; thickness along x
    'top':   lambda a, b, w: (a, w, -b),            # profile x, u; thickness along y
    'front': lambda a, b, w: (a, b, -w),            # profile x, v; thickness along u
}

class Forge:
    def __init__(self, name):
        self.name = name; self.group = 'body'; self.hi = {}; self.lo = {}; self.n = 0; self.rng = random.Random(7)
        self.col_hi = bpy.data.collections.new('hi'); self.col_lo = bpy.data.collections.new('lo')
        bpy.context.scene.collection.children.link(self.col_hi); bpy.context.scene.collection.children.link(self.col_lo)
        self.keep = set()                         # low parts whose hidden faces stay
    def to(self, group): self.group = group; return self

    # ---- making objects
    def _obj(self, verts, faces, mat, hi):
        me = bpy.data.meshes.new(mat); me.from_pydata([tuple(v) for v in verts], [], faces); me.materials.append(material(mat))
        o = bpy.data.objects.new(self.group + '.' + mat, me); (self.col_hi if hi else self.col_lo).objects.link(o)
        bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
        return o
    def put(self, make, mat, lo=True, hi=True, accent=False, tone=None):
        """make(fine) -> (verts, faces). Registers the hi and lo copies and returns a handle for cuts."""
        h = {'hi': None, 'lo': None, 'mat': mat, 'group': self.group}
        rnd = tone if tone is not None else self.rng.random(); self.n += 1
        for key, on, store in (('hi', hi, self.hi), ('lo', lo, self.lo)):
            if not on: continue
            v, f = make(key == 'hi'); o = self._obj(v, f, mat, key == 'hi')
            o.color = (rnd, 1.0 if accent else 0.0, self.n / 255.0, 1); o['accent'] = 1 if accent else 0
            store.setdefault(self.group, []).append(o); h[key] = o
        return h

    # ---- shapes
    def ex(self, pts, width, mat, x=0.0, b=0.0, plane='side', at=0.0, cs=(5, 2), r=None, **kw):
        """Slab: outline extruded to `width`, centred on x (or `at` along the thickness), with a chamfer b round both faces."""
        def make(fine):
            p = outline(pts, cs[0] if fine else cs[1]); n = len(p); bm = bmesh.new(); w = width / 2
            A = [bm.verts.new((a, c, -w)) for a, c in p]; B = [bm.verts.new((a, c, w)) for a, c in p]
            fa = bm.faces.new(A); fb = bm.faces.new(B)
            for i in range(n): bm.faces.new((A[i], A[(i + 1) % n], B[(i + 1) % n], B[i]))
            if b > 0:
                edges = list(set(fa.edges) | set(fb.edges)); bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
                bmesh.ops.bevel(bm, geom=edges, offset=b, segments=4 if fine else (1 if b < 0.0042 else 2), profile=0.5, affect='EDGES', clamp_overlap=True)
            bm.verts.index_update(); f = PLANE[plane]; off = x if plane == 'side' else at
            V = [f(v.co.x, v.co.y, v.co.z + off) for v in bm.verts]; F = [[v.index for v in q.verts] for q in bm.faces]; bm.free()
            return self._turn(V, r), F
        return self.put(make, mat, **kw)
    def _turn(self, V, r):
        if not r: return V
        c, e = Vector(r[0]), Euler([math.radians(a) for a in r[1]]).to_matrix()
        return [tuple(e @ (Vector(v) - c) + c) for v in V]
    def box(self, c, size, mat, b=0.0, r=None, **kw):
        """Box centred on c = (x, v, u), size = (along x, up, forward), turned by r degrees about its centre."""
        def make(fine):
            bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
            bmesh.ops.scale(bm, vec=size, verts=bm.verts)
            if b > 0: bmesh.ops.bevel(bm, geom=list(bm.edges), offset=b, segments=2 if fine else 1, profile=0.5, affect='EDGES', clamp_overlap=True)
            m = Matrix.Translation((c[0], c[1], -c[2]))
            if r: m = m @ Euler([math.radians(a) for a in r]).to_matrix().to_4x4()
            bm.transform(m); bm.verts.index_update(); V = [tuple(v.co) for v in bm.verts]; F = [[v.index for v in q.verts] for q in bm.faces]; bm.free(); return V, F
        return self.put(make, mat, **kw)
    def lathe(self, pts, mat, seg=(48, 16), at=(0, 0), axis='u', cap=True, turn=0.0, **kw):
        """Turned part. pts [[along, radius], ...]; axis 'u' forward (at = x, v), 'x' to the right (at = u, v), 'y' up (at = x, u)."""
        def make(fine):
            S = seg[0] if fine else seg[1]; V, F = [], []
            for a, r in pts:
                for k in range(S):
                    t = turn + (k + 0.5) * 2 * math.pi / S; c, s = math.cos(t) * r, math.sin(t) * r
                    V.append((at[0] + c, at[1] + s, -a) if axis == 'u' else (a, at[1] + s, -(at[0] + c)) if axis == 'x' else (at[0] + c, a, -(at[1] + s)))
            for i in range(len(pts) - 1):
                for k in range(S): F.append([i * S + k, i * S + (k + 1) % S, (i + 1) * S + (k + 1) % S, (i + 1) * S + k])
            if cap: F.append(list(range(S))); F.append([(len(pts) - 1) * S + k for k in range(S)])
            return V, F
        return self.put(make, mat, **kw)
    def tube(self, path, rad, mat, seg=(16, 6), **kw):
        """Round wire along a list of (x, v, u) points."""
        def make(fine):
            S = seg[0] if fine else seg[1]; P = [Vector((p[0], p[1], -p[2])) for p in path]; V, F = [], []
            up = Vector((1, 0, 0))
            for i, p in enumerate(P):
                d = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized(); a = d.cross(up).normalized(); b = d.cross(a)
                for k in range(S): t = k * 2 * math.pi / S; V.append(tuple(p + a * math.cos(t) * rad + b * math.sin(t) * rad))
            for i in range(len(P) - 1):
                for k in range(S): F.append([i * S + k, i * S + (k + 1) % S, (i + 1) * S + (k + 1) % S, (i + 1) * S + k])
            F.append(list(range(S))); F.append([(len(P) - 1) * S + k for k in range(S)])
            return V, F
        return self.put(make, mat, **kw)
    def loft(self, rings, mat, cs=(1, 1), **kw):
        """Skin through closed rings of equal length: rings = [[(x, v, u), ...], ...]."""
        def make(fine):
            V, F, n = [], [], len(rings[0])
            for r in rings: V += [(p[0], p[1], -p[2]) for p in r]
            for i in range(len(rings) - 1):
                for k in range(n): F.append([i * n + k, i * n + (k + 1) % n, (i + 1) * n + (k + 1) % n, (i + 1) * n + k])
            F.append(list(range(n))); F.append([(len(rings) - 1) * n + k for k in range(n)])
            return V, F
        return self.put(make, mat, **kw)

    # ---- changing them
    def cut(self, h, cutter, lo=False, hi=True, inner=None):
        """Subtract cutter(s) from part h. cutter: a function making parts with this Forge (they are used up), or handles."""
        if callable(cutter):
            keep = (self.hi, self.lo, self.group); self.hi, self.lo = {}, {}; r = cutter(); hs = r if isinstance(r, (list, tuple)) else [r]; self.hi, self.lo, self.group = keep
        else: hs = cutter if isinstance(cutter, (list, tuple)) else [cutter]
        flat = lambda q: [y for x in q for y in (flat(x) if isinstance(x, (list, tuple)) else [x])]; hs = [c for c in flat(hs) if c]
        for key, on in (('hi', hi), ('lo', lo)):
            tgt = h[key]; tools = [c[key] for c in hs if c[key]]
            if on and tgt and tools:
                tool = join(tools)
                if inner: tool.data.materials.clear(); tool.data.materials.append(material(inner))
                md = tgt.modifiers.new('cut', 'BOOLEAN'); md.operation = 'DIFFERENCE'; md.solver = 'EXACT'; md.object = tool; md.use_self = True
                md.material_mode = 'TRANSFER'
                apply(tgt); bpy.data.objects.remove(tool, do_unlink=True)
            else:
                for c in tools: bpy.data.objects.remove(c, do_unlink=True)
        return h
    def warp(self, h, fn):
        """Move every vertex of a part: fn(x, v, u) -> (x, v, u)."""
        for key in ('hi', 'lo'):
            o = h[key]
            if o:
                for v in o.data.vertices: a = fn(v.co.x, v.co.y, -v.co.z); v.co = (a[0], a[1], -a[2])
        return h
    def mirror(self, fn):
        """Run fn(side) for the right (+1) and the left (-1)."""
        return [fn(1), fn(-1)]

    # ---- ready parts
    def marks(self, at, tilt=-38):
        """The plates for upgrade 2 and 3 at (x, v, u), tipped towards the eye: groups mk2 and mk3."""
        x, v, u = at; c, s = math.cos(math.radians(tilt)), math.sin(math.radians(tilt)); put = lambda dx, dv, du: (x + dx, v + dv * c - du * s, u + dv * s + du * c)
        for n in (2, 3):
            self.to('mk%d' % n); w = n * 0.0052 + 0.0046; self.box(put(0, 0.0056, 0), (w, 0.0116, 0.0022), 'phos', b=0.0008, r=(tilt, 0, 0))
            for i in range(n): self.box(put((i - (n - 1) / 2) * 0.0052, 0.0056, -0.0012), (0.0026, 0.0078, 0.0008), 'brass', b=0.0003, r=(tilt, 0, 0))
        self.to('body')
    def rail(self, u0, u1, v0, mat='anod', w=0.0212, x=0.0, start=0.0045, **kw):
        """Accessory rail, 10 mm pitch, base at v0: a dovetail with cross slots."""
        hb, ht, pitch, tooth = 0.0040, 0.0094, 0.0100, 0.0050
        sec = [[-w / 2 + 0.0030, 0], [w / 2 - 0.0030, 0], [w / 2 - 0.0030, 0.0040], [w / 2, 0.0066], [w / 2, 0.0072], [w / 2 - 0.0022, ht], [-w / 2 + 0.0022, ht], [-w / 2, 0.0072], [-w / 2, 0.0066], [-w / 2 + 0.0030, 0.0040]]
        lo_sec = [[-w / 2, hb * 0.6], [w / 2, hb * 0.6], [w / 2, 0.0072], [w / 2 - 0.0022, ht], [-w / 2 + 0.0022, ht], [-w / 2, 0.0072]]
        out = [self.ex([[x + p[0], v0 + p[1]] for p in [[-w / 2 + 0.003, 0], [w / 2 - 0.003, 0], [w / 2 - 0.003, hb], [-w / 2 + 0.003, hb]]], u1 - u0, mat, plane='front', at=(u0 + u1) / 2, tone=0.5, **kw)]
        def teeth(fine):
            V, F = [], []; s = sec if fine else lo_sec; n = len(s); u = u0 + start
            spans = [(u0, u0 + start - (pitch - tooth))] if start > pitch - tooth + 0.001 else []
            while u + tooth <= u1 + 1e-6: spans.append((u, u + tooth)); u += pitch
            for a, b in spans:
                o = len(V); V += [(x + p[0], v0 + p[1], -a) for p in s] + [(x + p[0], v0 + p[1], -b) for p in s]
                F.append([o + k for k in range(n)]); F.append([o + n + k for k in range(n)])
                for k in range(n): F.append([o + k, o + (k + 1) % n, o + n + (k + 1) % n, o + n + k])
            return V, F
        out.append(self.put(teeth, mat, tone=0.5, **kw)); return out
    def screw(self, p, rad=0.0028, axis='x', side=1, mat='phos', drive='hex', depth=0.0006, lo=False, sunk=True):
        """Socket screw head standing `depth` proud at p = (x, v, u) (hi only). drive: 'hex' | 'slot' | 'pin'."""
        a = {'x': p[0], 'y': p[1], 'u': p[2]}[axis]; at = {'x': (p[2], p[1]), 'y': (p[0], p[2]), 'u': (p[0], p[1])}[axis]; s = side
        h = self.lathe([[a - s * 0.004, rad], [a + s * (depth - 0.0004), rad], [a + s * depth, rad - 0.0004]], mat, seg=(28, 8), at=at, axis=axis, lo=lo)
        if drive == 'hex': self.cut(h, lambda: self.lathe([[a - s * 0.0012, rad * 0.52], [a + s * 0.003, rad * 0.52]], 'hole', seg=(6, 6), at=at, axis=axis))
        elif drive == 'slot': self.cut(h, lambda: self.box((a + s * depth, p[1], p[2]) if axis == 'x' else (p[0], a + s * depth, p[2]) if axis == 'y' else (p[0], p[1], a + s * depth), (0.0014 if axis == 'x' else rad * 2.4, 0.0009 if axis != 'y' else 0.0014, rad * 2.4 if axis != 'u' else 0.0014), 'hole', 0, (35, 0, 0) if axis == 'x' else None))
        elif drive == 'pin': self.cut(h, lambda: self.lathe([[a - s * 0.0004, rad * 0.45], [a + s * 0.003, rad * 0.45]], 'hole', seg=(16, 8), at=at, axis=axis))
        return h
    def pin(self, p, rad=0.0025, mat='steel', side=1, axis='x', depth=0.0004): return self.screw(p, rad, axis, side, mat, 'pin', depth)
    # ---- small fixings and pressed detail: detailed model only, unless lo=True (see also stamp.py: the same things drawn, for nothing)
    def bead(self, a, b, x, side=1, w=0.0040, rise=0.0009, mat='anod', **kw):
        """A pressed rib on a side wall at x, from a to b = (u, v), round ends."""
        d = (Vector(b) - Vector(a)); L = d.length; d /= L; n = Vector((-d.y, d.x)) * (w / 2); e = d * (w / 2); a, b = Vector(a) - e, Vector(b) + e; r = w * 0.49
        return self.ex([[*(a - n), r], [*(b - n), r], [*(b + n), r], [*(a + n), r]], rise * 2, mat, x=side * abs(x), b=rise * 0.85, **{'lo': False, **kw})
    def pocket(self, h, pts, x, depth=0.0014, side=1, step=None, **kw):
        """Mill a pocket into the side wall of part h at x (outline u, v, r); step = (inset, extra depth) for a second floor."""
        def tools(): return [self.ex(pts, depth * 2, h['mat'], x=side * abs(x))]
        self.cut(h, tools, inner=h['mat'], **kw)
        if step:
            c = [sum(p[i] for p in pts) / len(pts) for i in (0, 1)]; k = step[0]; q = [[p[0] + math.copysign(min(k, abs(c[0] - p[0])), c[0] - p[0]), p[1] + math.copysign(min(k, abs(c[1] - p[1])), c[1] - p[1]), *p[2:]] for p in pts]
            self.cut(h, lambda: [self.ex(q, (depth + step[1]) * 2, h['mat'], x=side * abs(x))], inner=h['mat'], **kw)
        return h
    def plate(self, c, size, side=1, mat='phos', pins=True, t=0.0007, **kw):
        """A thin plate on a side wall: c = (x, v, u), size = (height, length), with a pin at both ends."""
        out = [self.box((c[0], c[1], c[2]), (t * 2, size[0], size[1]), mat, b=t * 0.6, **{'lo': False, **kw})]
        if pins: out += [self.pin((c[0] + side * t, c[1], c[2] + k * (size[1] / 2 - 0.0028)), 0.0012, side=side, depth=0.0003) for k in (1, -1)]
        return out
    def hexhead(self, p, rad=0.0036, axis='x', side=1, mat='phos', washer=True, h=0.0024, **kw):
        """A six-sided bolt head with a washer at p = (x, v, u) on the wall."""
        a = {'x': p[0], 'y': p[1], 'u': p[2]}[axis]; at = {'x': (p[2], p[1]), 'y': (p[0], p[2]), 'u': (p[0], p[1])}[axis]; s = side; kw = {'lo': False, **kw}
        if washer: self.lathe([[a - s * 0.001, rad * 1.35], [a + s * 0.0006, rad * 1.35]], 'steel', seg=(32, 10), at=at, axis=axis, **kw)
        return self.lathe([[a - s * 0.001, rad], [a + s * (h - 0.0006), rad], [a + s * h, rad * 0.84]], mat, seg=(6, 6), at=at, axis=axis, **kw)
    def strap(self, pts, width, t, mat, x=0.0, **kw):
        """Sheet metal bent along (u, v) points, t thick and `width` wide across x: guards, clips, sling loops."""
        P = [Vector(p[:2]) for p in pts]; n = len(P); N = []
        for i in range(n):
            a = (P[i] - P[i - 1]).normalized() if i else (P[1] - P[0]).normalized(); b = (P[i + 1] - P[i]).normalized() if i < n - 1 else a; m = (a + b); m = m.normalized() if m.length > 1e-6 else a; N.append(Vector((-m.y, m.x)) * (t / 2 / max(0.5, m.dot(a))))
        r = [p[2] if len(p) > 2 else 0 for p in pts]; k = lambda i, s: [*(P[i] + N[i] * s), r[i]] if r[i] else [*(P[i] + N[i] * s)]
        return self.ex([k(i, 1) for i in range(n)] + [k(i, -1) for i in reversed(range(n))], width, mat, x=x, **{'b': t * 0.25, **kw})
    def grooves(self, h, c, n, step, size, axis='u', r=None, lo=False):
        """Cut n parallel grooves into part h: centred on c = (x, v, u), size (x, v, u) of one, step along `axis`."""
        k = {'x': 0, 'v': 1, 'u': 2}[axis]
        def tools():
            out = []
            for i in range(n):
                p = list(c); p[k] += (i - (n - 1) / 2) * step; out.append(self.box(p, size, 'hole', 0, r))
            return out
        return self.cut(h, tools, lo=lo, inner=h['mat'])

# ------------------------------------------------------------------ mesh helpers
def select(objs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = active or (objs[0] if objs else None)
def join(objs):
    if len(objs) == 1: return objs[0]
    select(objs); bpy.ops.object.join(); return bpy.context.view_layer.objects.active
def apply(o):
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); old = o.data; o.data = me; bpy.data.meshes.remove(old)
def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
