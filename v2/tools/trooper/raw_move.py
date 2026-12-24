# raw.bin of one low0.blend carried over to another unwrap of the very same mesh, without Blender: raw_move.py <from folder> <to folder>
import sys,os,json; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
import numpy as np, struct
from blend import Blend
A,B=sys.argv[1:3]
def meshes(path):
    b=Blend(path); r=b.r; M=b.fields('Mesh'); O=b.fields('Object'); I=b.fields('ID'); S=b.fields('AttributeStorage'); T=b.fields('Attribute'); R=b.fields('AttributeArray'); asz=b.tl[b.types.index('Attribute')]; out={}
    u=lambda f,p:struct.unpack_from(f,r,p)[0]
    own={}                                       # an address may be used again: every data-block has its own list of what follows it
    for x in b.blocks:
        if x[0]!=b'DATA': cur=own[x[2]]={'':x}
        else: cur[x[2]]=x
    for c,sd,old,ln,nr,p in b.blocks:
        if c[:2]!=b'OB': continue
        name=r[p+I['name'][0]+2:p+I['name'][0]+80].split(b'\0')[0].decode()
        if not name.startswith('low_'): continue
        at_=own[u('<Q',p+O['*data'][0])]; m=at_[''][5]; s=m+M['attribute_storage'][0]; at=at_[u('<Q',s)][5]; D={}
        for i in range(u('<i',s+8)):
            q=at+i*asz; nb=at_[u('<Q',q)]; nm=r[nb[5]:nb[5]+nb[3]].split(b'\0')[0].decode(); dt,dom=u('<h',q+8),u('<b',q+10); ar=at_[u('<Q',q+16)][5]; dp=u('<Q',ar); D[nm]=(dt,dom,at_[dp] if dp in at_ else None)
        cv=D['.corner_vert'][2]; n=D['uv'][2][3]//8; vi=np.frombuffer(r,'<i4',n,cv[5]); uv=D['uv']; ps=D['position'][2]; po=np.frombuffer(r,'<f4',ps[3]//4,ps[5]).reshape(-1,3)[:,[0,2,1]]*np.array([1,1,-1.]); out[name[4:]]=(vi,np.frombuffer(r,'<f4',2*n,uv[2][5]).reshape(-1,2).astype(float),po[vi])
    return out
def octa(n,k): n=n/(np.abs(n).sum(1,keepdims=True)+1e-9); a=n[:,:2].copy(); m=n[:,2]<0; a[m]=(1-np.abs(n[m][:,[1,0]]))*np.where(n[m][:,:2]>=0,1,-1); return np.rint(np.clip(a,-1,1)*k).astype(int)
def unocta(a,k): a=a/k; z=1-np.abs(a).sum(1); t=np.maximum(-z,0); n=np.c_[a+np.where(a>=0,-t[:,None],t[:,None]),z]; return n/np.linalg.norm(n,axis=1,keepdims=True)
def smooth(P,vi,lim=-1.):
    p=P.reshape(-1,3,3); fn=np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0]); fn/=np.linalg.norm(fn,axis=1,keepdims=True)+1e-20; a=np.roll(p,-1,1)-p; b=np.roll(p,1,1)-p; an=np.arccos(np.clip((a*b).sum(2)/(np.linalg.norm(a,axis=2)*np.linalg.norm(b,axis=2)+1e-20),-1,1)); n=np.repeat(fn,3,0); w=an.ravel(); s=np.array([(n[m]*w[m,None]).sum(0) for m in (((vi==v)&(n@n[l]>lim)) for l,v in enumerate(vi))]); return s/(np.linalg.norm(s,axis=1,keepdims=True)+1e-20)
def tangents(P,N,uv,vi):
    p=P.reshape(-1,3,3); q=uv.reshape(-1,3,2); e1,e2=p[:,1]-p[:,0],p[:,2]-p[:,0]; d1,d2=q[:,1]-q[:,0],q[:,2]-q[:,0]; det=d1[:,0]*d2[:,1]-d2[:,0]*d1[:,1]; sg=det>0
    t=(e1*d2[:,1:]-e2*d1[:,1:])*np.where(sg,1,-1)[:,None]; t=np.repeat(t,3,0); sg=np.repeat(sg,3); t-=N*(N*t).sum(1,keepdims=True); t/=np.linalg.norm(t,axis=1,keepdims=True)+1e-20
    a=np.roll(p,-1,1)-p; b=np.roll(p,1,1)-p; a=a.reshape(-1,3); b=b.reshape(-1,3); a=a-N*(N*a).sum(1,keepdims=True); b=b-N*(N*b).sum(1,keepdims=True); an=np.arccos(np.clip((a*b).sum(1)/(np.linalg.norm(a,axis=1)*np.linalg.norm(b,axis=1)+1e-20),-1,1))
    K=np.c_[vi,np.rint(uv*65536).astype(int),octa(N,63),sg]; _,g=np.unique(K,axis=0,return_inverse=True); g=g.ravel(); s=np.zeros((g.max()+1,3)); np.add.at(s,g,t*an[:,None]); s=s[g]; return s/(np.linalg.norm(s,axis=1,keepdims=True)+1e-20),sg
J=json.load(open(A+'/raw.json')); buf=open(A+'/raw.bin','rb').read(); C={k:np.frombuffer(buf,t,n,o) for k,(o,n,t) in J['cols'].items()}
f=C['f'].reshape(-1,4); part=C['part']; W={'p':3,'uv':2,'n':2,'t':2,'s':1,'j':3,'w':3}; C={k:C[k].reshape(-1,c) for k,c in W.items()}
ma,mb=meshes(A+'/low0.blend'),meshes(B+'/low0.blend'); out={k:[] for k in [*W,'part']}; tris=[]; base=0; err=[]; terr=[]
for i,nm in enumerate(J['parts']):
    F=f[part[f[:,0]]==i]; g=F[:,:3].ravel(); (va,ua,pa),(vb,ub,pb)=ma[nm],mb[nm]; same=len(g)==len(vb) and (va==vb).all() and np.abs(pa-pb).max()<2e-4
    N=unocta(C['n'][g].astype(float),63); Pa=C['p'][g].astype(float); err.append(max(np.abs(C['uv'][g]-ua).max(),np.abs(Pa-pa).max())); ta,_=tangents(Pa,N,ua,va); terr.append((ta*unocta(C['t'][g].astype(float),31)).sum(1))
    if not same:                      # this part was changed since: its own normals, and it hangs on one bone
        lim=max((-1.,np.cos(np.radians(48))),key=lambda q:(smooth(pa,va,q)*N).sum(1).mean()); nerr=(smooth(pa,va,lim)*N).sum(1); assert (C['j'][g]==C['j'][g[0]]).all() and (C['w'][g]==C['w'][g[0]]).all(),nm; print('changed:',nm,len(g)//3,len(vb)//3,'normals as before',nerr.mean()); g=np.full(len(vb),g[0]); N=smooth(pb,vb,lim); F=np.full((len(vb)//3,4),F[0,3])
    t,sg=tangents(pb,N,ub,vb); key=np.c_[vb if not same else g,octa(N,63)//(1 if same else 4),np.floor(ub*4096+.5).astype(int),sg]; _,first,inv=np.unique(key,axis=0,return_index=True,return_inverse=True); inv=inv.ravel(); o=np.argsort(first); rank=np.empty(len(o),int); rank[o]=np.arange(len(o)); first=first[o]; inv=rank[inv]
    out['p'].append(pb[first]); out['n'].append(octa(N[first],63))
    for k in ('j','w'): out[k].append(C[k][g[first]])
    out['uv'].append(ub[first]); out['t'].append(octa(t[first],31)); out['s'].append((C['s'][g[first],0]&127)|np.where(sg[first],128,0)); out['part'].append(np.full(len(first),i)); tris.append(np.c_[inv.reshape(-1,3)+base,F[:,3]]); base+=len(first)
terr=np.concatenate(terr); print('uv error',max(err),'tangent agreement: mean',terr.mean(),'below .9:',(terr<.9).mean())
out={k:np.concatenate(v) for k,v in out.items()}; out['f']=np.concatenate(tris); buf=b''; man={}
for k,(o0,n0,t) in J['cols'].items(): b=np.ascontiguousarray(out[k]).astype(t).tobytes(); man[k]=[len(buf),out[k].size,t]; buf+=b
J['cols']=man; open(B+'/raw.bin','wb').write(buf); json.dump(J,open(B+'/raw.json','w')); print('verts',base,'tris',len(out['f']))
