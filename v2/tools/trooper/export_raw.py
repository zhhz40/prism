# low0.blend + body weights -> out/raw.json + raw.bin: every light part as plain vertices and triangles, with the set it belongs to. lod.mjs makes the pack.
import sys,os,json; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
from bl import *
from rig import IX,BONES,PARENT
from mathutils.kdtree import KDTree
OUT=HERE+'/../out/'; TO=next((a[3:] for a in sys.argv if a.startswith('to=')),OUT); bpy.ops.wm.open_mainfile(filepath=TO+'low0.blend'); d=np.load(OUT+'body.npz'); V=d['V']; W=d['W']; ids=np.unique(d['body'])
EXTRA=['kneeL','kneeR','elbL','elbR','mag','plA','plB','cape']; ALL=BONES+EXTRA; IA={b:i for i,b in enumerate(ALL)}
kd=KDTree(len(ids)); [kd.insert(V[i],int(i)) for i in ids]; kd.balance(); sm=lambda x,a,b:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
def weights(P,skin):
    w=np.zeros((len(P),len(ALL)))
    if skin in ('body','near'):
        for i,p in enumerate(P): q=kd.find_n(p,10); ww=np.array([1/(x[2]+.004)**2 for x in q]); w[i,:len(BONES)]=(W[[x[1] for x in q]]*ww[:,None]).sum(0)/ww.sum()
        for up,lo,mid in [(a+S,b+S,c+S) for S in 'LR' for a,b,c in (('thigh','shin','knee'),('uarm','farm','elb'))]: m=np.minimum(w[:,IA[up]],w[:,IA[lo]]); w[:,IA[mid]]+=2*m; w[:,IA[up]]-=m; w[:,IA[lo]]-=m   # a joint bone turns half way: no pinched knee, no thin elbow
    elif skin=='torso': c=sm(P[:,1],1.10,1.30); w[:,IA['chest']]=c; w[:,IA['spine']]=1-c
    elif skin=='cape': c=sm(P[:,1],1.12,1.46); w[:,IA['chest']]=c; w[:,IA['cape']]=1-c
    else: w[:,IA[skin]]=1
    j=np.argsort(-w,1)[:,:3]; x=np.take_along_axis(w,j,1); x=np.where(x<.04,0,x); x/=x.sum(1,keepdims=True); j=np.where(x>0,j,j[:,:1]); return j,x
def octa(n,k): n=n/(np.abs(n).sum(1,keepdims=True)+1e-9); a=n[:,:2].copy(); m=n[:,2]<0; a[m]=(1-np.abs(n[m][:,[1,0]]))*np.where(n[m][:,:2]>=0,1,-1); return np.rint(np.clip(a,-1,1)*k).astype(int)
cols={k:[] for k in ('p','uv','n','t','s','j','w','set','part')}; tris=[]; base=0; names=[]; sets=sorted({o['set'] for o in bpy.data.objects if o.name.startswith('low_')},key=lambda s:(s!='base',s!='std',s[:2]!='g:',s))
for o in sorted((o for o in bpy.data.objects if o.name.startswith('low_')),key=lambda o:sets.index(o['set'])):
    m=o.data; m.calc_tangents(uvmap=m.uv_layers[0].name); n=len(m.loops); g=lambda k,c:(lambda a:(m.loops.foreach_get(k,a),a.reshape(-1,c))[1])(np.empty(n*c))
    vi=np.empty(n,int); m.loops.foreach_get('vertex_index',vi); P=verts(o); uv=np.empty(n*2); m.uv_layers[0].data.foreach_get('uv',uv); uv=uv.reshape(-1,2)
    N=octa(b2g(g('normal',3)),63); T=octa(b2g(g('tangent',3)),31); sg=g('bitangent_sign',1)[:,0]>0; j,w=weights(P,o['skin']); tri=np.array([list(p.loop_indices) for p in m.polygons]).ravel()
    # corners of a point that differ only a little share one: the mean direction
    key={}; idx=np.empty(n,int); grp=[]
    for l in range(n):
        c=(vi[l],int(uv[l,0]*4096+.5),int(uv[l,1]*4096+.5),bool(sg[l])); hit=None
        for r in key.get(c,()):
            if np.abs(N[l]-N[grp[r][0]]).max()<=7 : hit=r; break
        if hit is None: hit=len(grp); grp.append([l]); key.setdefault(c,[]).append(hit)
        else: grp[hit].append(l)
        idx[l]=hit
    f=np.array([q[0] for q in grp]); cols['p'].append(P[vi[f]]); cols['uv'].append(uv[f]); cols['n'].append(N[f]); cols['t'].append(T[f]); cols['s'].append(np.array([o['slot']|(128 if sg[l] else 0) for l in f])); cols['j'].append(j[vi[f]]); cols['w'].append(w[vi[f]])
    cols['part'].append(np.full(len(f),len(names))); names.append(o.name[4:]); t=idx[tri].reshape(-1,3)+base; tris.append(np.c_[t,np.full(len(t),sets.index(o['set']))]); base+=len(f)
C={k:np.concatenate(v) for k,v in cols.items() if v}; F=np.concatenate(tris); buf=b''; man={}
for k,a,t in [('p',C['p'],'<f4'),('uv',C['uv'],'<f4'),('n',C['n'],'<i4'),('t',C['t'],'<i4'),('s',C['s'],'<i4'),('j',C['j'],'<i4'),('w',C['w'],'<f4'),('part',C['part'],'<i4'),('f',F,'<i4')]: b=np.ascontiguousarray(a).astype(t).tobytes(); man[k]=[len(buf),a.size,t]; buf+=b
B=json.load(open(OUT+'bind.json')); bind={b:[round(x,5) for r in np.array(B['bind'][b])[:3] for x in r] for b in BONES}
open(TO+'raw.bin','wb').write(buf); json.dump(dict(cols=man,sets=sets,parts=names,bones=BONES,parent=PARENT,len=B['len'],bind=bind),open(TO+'raw.json','w')); print('verts',base,'tris',len(F),{s:int((F[:,3]==i).sum()) for i,s in enumerate(sets)})
