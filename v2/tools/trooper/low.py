# From the detailed parts to the light mesh: decimate per part, unwrap, bake (normal, detail, roughness, position, slot, AO) in groups.
import sys,os,time,json; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
from bl import *; import mats,bmesh
from rig import IX,BONES
from mathutils.kdtree import KDTree
OUT=HERE+'/../out/'; RES=int(sys.argv[1]) if len(sys.argv)>1 else 1024; QUICK='quick' in sys.argv; UVONLY='uv' in sys.argv; TO=next((a[3:] for a in sys.argv if a.startswith('to=')),OUT)
t0=time.time(); bpy.ops.wm.open_mainfile(filepath=OUT+'high.blend'); s=bpy.context.scene; d=np.load(OUT+'body.npz')
objs=[o for o in bpy.data.objects if o.type=='MESH']; cutters=[o for o in objs if o.get('cutter')]; src={o['lowof']:o for o in objs if 'lowof' in o}; hi=[o for o in objs if not o.get('cutter') and 'lowof' not in o]
cr2=lambda q:(q[:,1,0]-q[:,0,0])*(q[:,2,1]-q[:,0,1])-(q[:,1,1]-q[:,0,1])*(q[:,2,0]-q[:,0,0])
lows={}; dg=bpy.context.evaluated_depsgraph_get()
def newobj(name,m,src): o=bpy.data.objects.new(name,m); s.collection.objects.link(o); [o.__setitem__(k,src[k]) for k in ('slot','skin','tris','set')]; o['cg']=int(src.get('cage',0)); return o
for o in hi:
    if o['tris']<=0 or 'into' in o: continue
    if o.get('cage'): m=o.data.copy()
    else: m=src[o.name].data.copy() if o.name in src else bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    m.materials.clear(); L=newobj('low_'+o.name,m,o)
    if not o.get('cage'):
        bm=bmesh.new(); bm.from_mesh(m)
        if o.get('floor') is None and o.name.startswith(('pack','vest')): pass
        bmesh.ops.triangulate(bm,faces=bm.faces); bm.to_mesh(m); n=len(bm.faces); bm.free()
        md=L.modifiers.new('d','DECIMATE'); md.ratio=min(1,o['tris']/n); md.use_collapse_triangulate=True
        dg=bpy.context.evaluated_depsgraph_get(); m2=bpy.data.meshes.new_from_object(L.evaluated_get(dg)); L.modifiers.clear(); L.data=m2; m=m2
    bm=bmesh.new(); bm.from_mesh(m); bmesh.ops.triangulate(bm,faces=bm.faces)
    lim=math.radians(48 if o.get('cage') or o.get('tube') else 179)
    for e in bm.edges: sh=len(e.link_faces)==2 and e.calc_face_angle(0)>lim; e.smooth=not sh
    for f in bm.faces: f.smooth=True
    bm.to_mesh(m); bm.free(); lows[o.name]=L
print('low parts',len(lows),'tris',sum(len(l.data.polygons) for l in lows.values()),round(time.time()-t0,1))
dg=bpy.context.evaluated_depsgraph_get()
for o in hi: # apply modifiers of the detailed ones once
    if o.modifiers: m=bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); o.data=m
for c in cutters+list(src.values()): bpy.data.objects.remove(c)
# ---- unwrap: every part on its own, then one pack; what is looked at gets more room
bpy.ops.object.select_all(action='DESELECT')
Jn=lambda b:d['bind'][IX[b]][:3,3]
def charts(n,L):
    V=verts(L); F=np.array([list(p.vertices) for p in L.data.polygons]); c=V[F].mean(1); nn=np.cross(V[F[:,1]]-V[F[:,0]],V[F[:,2]]-V[F[:,0]]); nn/=np.linalg.norm(nn,axis=1,keepdims=True)+1e-9
    if n=='trousers':
        S=(c[:,0]>0).astype(int); ax=np.where(S[:,None]>0,Jn('shinR'),Jn('shinL')); return S*2+(c[:,2]>np.interp(c[:,1],[.2,.5,.8,.95],[.030,.0,-.015,-.005])).astype(int)
    if n=='jacket':
        kd=KDTree(len(d['V'])); [kd.insert(p,i) for i,p in enumerate(d['V'])]; kd.balance(); W=d['W'][[kd.find(p)[1] for p in c]]; lab=(c[:,2]>-.03).astype(int)
        for k,S in enumerate('LR'):
            u=W[:,IX['uarm'+S]]; f=W[:,IX['farm'+S]]+W[:,IX['ftw'+S]]+W[:,IX['hand'+S]]; a,b,h=Jn('uarm'+S),Jn('farm'+S),Jn('hand'+S); w=np.cross(b-a,h-b); w/=np.linalg.norm(w); arm_=u+f>.5
            lab=np.where(arm_,2+2*k+((c-b)@w>0),lab)
        return lab
    if n.startswith('glove'): B=d['bind'][IX['hand'+n[-1]]][:3,:3]; return (nn@B[:,2]>.05).astype(int)
    if n.startswith('boot'): B=d['bind'][IX['foot'+n[-1]]]; q=(c-B[:3,3])@B[:3,:3]; return (q[:,0]>0).astype(int)
    if n=='knit': return (c[:,2]>-.045).astype(int)
    if n=='helmet': return None
    return None
BIG={'helmet':1.25,'mask':1.45,'goggles':1.4,'lens':1.0,'knit':.75,'lamp':1.,'underL':.5,'underR':.5,'soleL':.8,'soleR':.8,'vest_b':.8,'vest_f':.9,'pack':.95,'aerial':.6,'p_b':.85,'jacket':1.,'trousers':1.0,'g_guard':.6,'patch_L':1.2,'patch_R':1.2,'patch_b':1.2,'gloveL':1.05,'gloveR':1.05}
for n,L in lows.items():
    c0=np.empty(len(L.data.vertices)*3,np.float32); L.data.vertices.foreach_get('co',c0); L.data.vertices.foreach_set('co',c0*30); L.data.update()
    bpy.context.view_layer.objects.active=L; L.select_set(True); L.data.uv_layers.new(name='uv') if not L.data.uv_layers else None
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); 
    if L['cg'] or bpy.data.objects[n].get('tube'): bpy.ops.uv.smart_project(angle_limit=math.radians(80),island_margin=.0,area_weight=.0,correct_aspect=True,scale_to_bounds=False)
    else:
        bpy.ops.object.mode_set(mode='OBJECT'); L.data.vertices.foreach_set('co',c0); L.data.update(); lab=charts(n,L); L.data.vertices.foreach_set('co',c0*30); L.data.update()
        if lab is not None:
            bm=bmesh.new(); bm.from_mesh(L.data); bm.faces.ensure_lookup_table()
            for _ in range(6): # iron out ragged borders
                new=lab.copy()
                for f in bm.faces:
                    q=[lab[g.index] for e in f.edges for g in e.link_faces if g!=f]
                    if q:
                        m_=max(set(q),key=q.count)
                        if q.count(m_)>=2: new[f.index]=m_
                lab=new
            for _ in range(3): # no crumbs
                seen=np.zeros(len(lab),bool)
                for f in bm.faces:
                    if seen[f.index]: continue
                    st=[f]; comp=[]; seen[f.index]=True; nb=[]
                    while st:
                        g=st.pop(); comp.append(g.index)
                        for e in g.edges:
                            for h in e.link_faces:
                                if h is g: continue
                                if lab[h.index]==lab[f.index]:
                                    if not seen[h.index]: seen[h.index]=True; st.append(h)
                                else: nb.append(lab[h.index])
                    if len(comp)<22 and nb: lab[comp]=max(set(nb),key=nb.count)
            for e in bm.edges: e.seam=bool(len(e.link_faces)==2 and lab[e.link_faces[0].index]!=lab[e.link_faces[1].index])
            bm.to_mesh(L.data); bm.free()
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.unwrap(method='ANGLE_BASED' if L['skin']!='body' else 'CONFORMAL',margin=0.)
    bpy.ops.object.mode_set(mode='OBJECT'); L.select_set(False); L.data.vertices.foreach_set('co',c0); L.data.update()
    m=L.data; uv=np.empty(len(m.loops)*2); m.uv_layers[0].data.foreach_get('uv',uv); uv=uv.reshape(-1,2); m.calc_loop_triangles(); a3=sum(p.area for p in m.polygons)
    tri=np.array([list(p.loop_indices) for p in m.polygons]); q=uv[tri]; a2=.5*np.abs(cr2(q)).sum() if q.size else 1
    st=L['set']; k=np.sqrt(a3/max(a2,1e-12))*BIG.get(n,1.)*({'g:rifle':1.05,'hv':.55,'base':1.,'std':1.}.get(st,.80 if st[0]=='g' else .60))*(.35 if n.endswith('_in') else 1)*(1.3 if st[0]=='b' and st!='base' and L['skin']=='head' else 1); uv*=k; m.uv_layers[0].data.foreach_set('uv',uv.ravel())
for L in lows.values(): L.select_set(True)
bpy.context.view_layer.objects.active=next(iter(lows.values())); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
bpy.ops.uv.pack_islands(rotate=True,scale=True,margin_method='FRACTION',margin=.0032,shape_method='CONCAVE' if not QUICK else 'AABB'); bpy.ops.object.mode_set(mode='OBJECT'); bpy.ops.object.select_all(action='DESELECT')
A=0;v=set()
for n,L in lows.items():
    m=L.data; uv=np.empty(len(m.loops)*2); m.uv_layers[0].data.foreach_get('uv',uv); uv=uv.reshape(-1,2); q=uv[np.array([list(p.loop_indices) for p in m.polygons])]; A+=.5*np.abs(cr2(q)).sum()
    vi=np.empty(len(m.loops),int); m.loops.foreach_get('vertex_index',vi); nr=np.empty(len(m.loops)*3); m.corner_normals.foreach_get('vector',nr); v|={(n,int(a),*b,*c) for a,b,c in zip(vi,uv.round(5).tolist(),nr.reshape(-1,3).round(2).tolist())}
dens={k:0 for k in ('base','kit','gun')}
for k,f in (('base',lambda L:L['set'] in('base','std') and not L.name.endswith('_in')),('kit',lambda L:L['set'][:2]=='b:'),('gun',lambda L:L['set'][:2]=='g:')):
    a2=a3=0
    for n,L in lows.items():
        if f(L): m=L.data; uv=np.empty(len(m.loops)*2); m.uv_layers[0].data.foreach_get('uv',uv); q=uv.reshape(-1,2)[np.array([list(p.loop_indices) for p in m.polygons])]; a2+=.5*np.abs(cr2(q)).sum(); a3+=sum(p.area for p in m.polygons)
    dens[k]=(round(a2,3),'px/m at 1024',round(1024*math.sqrt(a2/a3)))
print(dens)
print('uv use',round(A,3),'export verts',len(v),round(time.time()-t0,1),flush=True)
bpy.ops.wm.save_as_mainfile(filepath=TO+'low0.blend')
if UVONLY: sys.exit()
# ---- groups that do not touch each other. Every weapon and every leader's kit is moved to a place of its own and baked in the same round.
sets=sorted({L['set'] for L in lows.values()}); shift={k:0. for k in ('base','std')}; [shift.__setitem__(k,4.*(i+1)) for i,k in enumerate(k for k in sets if k not in shift)]
fam=lambda n:'base' if lows[n]['set'] in('base','std') else lows[n]['set']
names=[n for n in lows if lows[n]['set'][:2]!='g:']; hp={n:verts(bpy.data.objects[n]) for n in names}
def close(a,b):
    A,B=hp[a][::max(1,len(hp[a])//1500)],hp[b][::max(1,len(hp[b])//1500)]
    if (A.min(0)-.02>B.max(0)).any() or (B.min(0)-.02>A.max(0)).any(): return False
    return min(np.linalg.norm(B[None]-A[i:i+200,None],axis=2).min() for i in range(0,len(A),200))<.022
adj={n:{m for m in names if m!=n and fam(m)==fam(n) and close(n,m)} for n in names}; groups=[]
for n in sorted(names,key=lambda n:-len(adj[n])):
    for g in groups:
        if not adj[n]&set(g): g.append(n); break
    else: groups.append([n])
groups=[(g,.013) for g in groups]+[([n for n in lows if lows[n]['set'][:2]=='g:'],.0035)]; print('groups',[len(g[0]) for g in groups],round(time.time()-t0,1),flush=True)
for o in list(hi)+list(lows.values()): o.location=(shift[o['set']],0,0)
twins=[]
for k,x in shift.items():
    if k[:2]!='b:' and k!='hv': continue
    for o in [o for o in hi if o['set']=='base']: c=o.copy(); c.location=(x,0,0); s.collection.objects.link(c); c.hide_render=True; twins.append(c)
ex={}
for o in hi:
    if 'into' in o: ex.setdefault(o['into'],[]).append(o)
s.render.bake.use_selected_to_active=True; s.render.bake.margin=10; s.render.bake.margin_type='EXTEND'; s.render.bake.use_clear=False; s.cycles.use_denoising=False
s.render.bake.normal_space='TANGENT'
w=bpy.data.worlds.new('w'); s.world=w; w.light_settings.distance=.22
MS={k:mats.build(k) for k in ('normal','trio')}
pos={}
for k in range(12): # position (metres/2)
    m=bpy.data.materials.new('pos%d'%k); m.use_nodes=True; nt=m.node_tree; e=nt.nodes.new('ShaderNodeEmission'); tc=nt.nodes.new('ShaderNodeTexCoord'); nt.links.new(tc.outputs['Object'],e.inputs[0]); nt.links.new(e.outputs[0],nt.nodes['Material Output'].inputs[0]); pos[k]=m
MS['pos']=pos
imgs={}; 
for n in ('normal','trio','pos','ao'):
    im=bpy.data.images.new('b_'+n,RES,RES,float_buffer=True,alpha=False); im.colorspace_settings.name='Non-Color'; im.generated_color=(.5,.5,1,1) if n=='normal' else (0,0,0,1); imgs[n]=im
bm_=bpy.data.materials.new('target'); bm_.use_nodes=True; tn=bm_.node_tree.nodes.new('ShaderNodeTexImage'); bm_.node_tree.nodes.active=tn
for L in lows.values(): L.data.materials.clear(); L.data.materials.append(bm_); L.hide_render=True
for ps,typ,spp in (('normal','NORMAL',4 if not QUICK else 1),('trio','EMIT',1),('pos','EMIT',1),('ao','AO',10 if not QUICK else 4)):
    if ps!='ao': mats.assign(MS[ps],hi)
    tn.image=imgs[ps]; s.cycles.samples=spp; s.render.bake.margin=0 if ps in('pos','trio') else 10
    for g,cage in groups:
        sel=[bpy.data.objects[n] for n in g]+[e for n in g for e in ex.get(n,[])]
        for o in hi: o.hide_render=o not in sel if ps!='ao' else False
        for o in twins: o.hide_render=ps!='ao'
        # one light object per group
        cp=[lows[n].copy() for n in g]
        for c in cp: c.data=c.data.copy(); s.collection.objects.link(c); c.hide_render=False
        bpy.ops.object.select_all(action='DESELECT'); [c.select_set(True) for c in cp]; bpy.context.view_layer.objects.active=cp[0]
        if len(cp)>1: bpy.ops.object.join()
        act=bpy.context.view_layer.objects.active; [o.select_set(True) for o in sel]; bpy.context.view_layer.objects.active=act
        s.render.bake.cage_extrusion=cage; s.render.bake.max_ray_distance=cage*2.2
        bpy.ops.object.bake(type=typ); bpy.data.objects.remove(act)
    a=np.empty(RES*RES*4,np.float32); imgs[ps].pixels.foreach_get(a); A3=a.reshape(RES,RES,4)[::-1,:,:3]; [np.save(TO+'b_%s.npy'%n,v) for n,v in ({ps:A3} if ps!='trio' else {n:np.repeat(A3[...,i:i+1],3,-1) for i,n in enumerate(('detail','rough','slot'))}).items()]; print(ps,round(time.time()-t0,1),flush=True)
