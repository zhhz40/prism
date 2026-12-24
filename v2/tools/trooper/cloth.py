# Clothes by simulation: the smooth body proxy, pushed out and grown a little, falls onto the body and folds by itself.
import sys,os,time; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
from bl import *; from rig import IX
import bmesh
which=sys.argv[1]; OUT=HERE+'/../out/'
s=reset(); d=np.load(OUT+'body.npz'); V=d['V']; W=d['W']; T=d['tights']
use=np.unique(T); g=lambda *n:W[:,[IX[a] for a in n]].sum(1)
body=mesh('body',V,d['body'])
if which=='legs': # the boot shaft is what the trouser leg lies on
    nn=np.empty(len(V)*3); body.data.vertices.foreach_get('normal',nn); nn=b2g(nn.reshape(-1,3)); VB=V+nn*(.013*np.clip((.33-V[:,1])/.04,0,1))[:,None]; body.data.vertices.foreach_set('co',g2b(VB).ravel()); body.data.update()

m=body.modifiers.new('c','COLLISION'); body.collision.thickness_outer=.004; body.collision.cloth_friction=12; body.collision.damping=.4
CF={'legs':dict(off=.013,grow=-.02,lv=3,fr=40),'top':dict(off=.010,grow=-.02,lv=3,fr=36)}[which]
y=V[:,1]
if which=='legs': keep=[f for f in T if y[f].mean()<1.055 and y[f].mean()>.195 and g('handL','handR','ftwL','ftwR','farmL','farmR')[f].mean()<.2]
else: keep=[f for f in T if y[f].mean()>.93 and g('thighL','thighR','shinL','shinR','head')[f].mean()<.45 and g('handL','handR')[f].mean()<.6 and not (y[f].mean()>1.56 and g('neck','head')[f].mean()>.6)]
ids=sorted({int(i) for f in keep for i in f}); mp={a:i for i,a in enumerate(ids)}
o=mesh('cloth',V[ids],[[mp[int(i)] for i in f] for f in keep])
bm=bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.normal_update()
if sum((f.normal.dot(f.calc_center_median()-Vector((0,0,1.2))) for f in bm.faces))<0: bmesh.ops.reverse_faces(bm,faces=bm.faces)
for e in range(CF['lv']-1): bmesh.ops.subdivide_edges(bm,edges=bm.edges[:],cuts=1,use_grid_fill=True,smooth=1.0)
bm.normal_update(); rng=np.random.default_rng(3)
# boundary = seams that hold: waist and cuffs (legs), collar and cuffs (top)
bv=[v for v in bm.verts if v.is_boundary]; pins=set()
for v in bm.verts:
    v.co+=v.normal*(CF['off']+((.006*max(0,min(1,(.30-v.co.z)/.08))-.004*max(0,min(1,(.235-v.co.z)/.02))) if which=='legs' else .016*math.exp(-((v.co.z-1.08)/.10)**2)))
bm.to_mesh(o.data); 
co=verts(o); pw=np.zeros(len(co)); hd=np.stack([d['bind'][IX['handL']][:3,3],d['bind'][IX['handR']][:3,3]])
dh=np.min([np.linalg.norm(co-h,axis=1) for h in hd],0)
if which=='legs': pw=np.clip((co[:,1]-.985)/.04,0,1); pw=np.maximum(pw,np.clip((.232-co[:,1])/.012,0,1))
else: pw=np.maximum(np.clip((co[:,1]-1.545)/.03,0,1)*(np.abs(co[:,0])<.10),np.clip((.05-dh)/.03,0,1)); pw=np.maximum(pw,np.clip((.965-co[:,1])/.02,0,1)*(dh>.3))
vg=o.vertex_groups.new(name='pin')
for i in np.nonzero(pw>0)[0]: vg.add([int(i)],float(pw[i]),'REPLACE')
# the pattern is cut longer than the limb: that length has to go somewhere, so it folds across, the way sleeves and trousers do
B=d['bind']; J=lambda b:B[IX[b]][:3,3]
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
kd=KDTree(len(ids)); [kd.insert(V[i],k) for k,i in enumerate(ids)]; kd.balance()
near=np.array([ids[kd.find(p)[1]] for p in co]); w=W[near]; R=co.copy()
if which=='legs':
    R[:,1]=1.0+(co[:,1]-1.0)*1.27
else:
    R[:,1]=1.5+(co[:,1]-1.5)*1.07
    for S in 'LR':
        a,b,c_=J('uarm'+S),J('farm'+S),J('hand'+S); du=(b-a)/np.linalg.norm(b-a); df=(c_-b)/np.linalg.norm(c_-b); Lu=np.linalg.norm(b-a)
        wu=w[:,IX['uarm'+S]]; wf=w[:,IX['farm'+S]]+w[:,IX['ftw'+S]]+w[:,IX['hand'+S]]; k=.30
        R=R*(1-(wu+wf))[:,None]+co*(wu+wf)[:,None]
        R+=wu[:,None]*du*(np.clip((co-a)@du,0,1)*k)[:,None]+wf[:,None]*(du*Lu*k+df*(((co-b)@df)*k)[:,None])
o.shape_key_add(name='Basis'); rk=o.shape_key_add(name='rest'); rk.data.foreach_set('co',g2b(R).ravel()); rk.value=0
bm.free(); c=o.modifiers.new('cl','CLOTH'); st=c.settings; st.quality=6; st.mass=.35; st.tension_stiffness=st.compression_stiffness=18; st.shear_stiffness=6; st.bending_stiffness=.6; c.settings.effector_weights.gravity=.22 if which=='legs' else .35; st.tension_damping=st.compression_damping=8; st.air_damping=2.5
st.shrink_min=CF['grow']; st.vertex_group_mass='pin'; st.rest_shape_key=rk; st.pin_stiffness=1
cs=c.collision_settings; cs.collision_quality=3; cs.distance_min=.004; cs.use_self_collision=False
s.frame_start=1; s.frame_end=CF['fr']; c.point_cache.frame_end=CF['fr']; t=time.time()
for f in range(1,CF['fr']+1): s.frame_set(f)
P=verts(o,True); print('verts',len(P),'sim',round(time.time()-t,1),'s moved',np.linalg.norm(P-co,axis=1).mean())
fc=[list(p.vertices) for p in o.data.polygons]
np.savez(OUT+which+'.npz',V=P,F=np.array(fc),base=co,C=np.array([[mp[int(i)] for i in f] for f in keep]))
o.modifiers.remove(c); o.shape_key_clear(); P2=g2b(P); o.data.vertices.foreach_set('co',P2.ravel()); o.data.update(); sm=o.modifiers.new('s','SUBSURF'); sm.levels=sm.render_levels=1
o.data.materials.append(mat('c',(.2,.2,.17),.9)); body.data.materials.append(mat('b',(.4,.38,.36))); studio()
at=(0,0,.6) if which=='legs' else (0,.1,1.25); 
for i,a in enumerate((15,-75,195)): shot(OUT+'c%d.png'%i,a,at[2]+.2,3.0 if which=='legs' else 2.4,at,samples=12,res=(420,620 if which=='legs' else 480))
sheet([OUT+'c%d.png'%i for i in range(3)],HERE+'/../pics/%s.png'%which)
