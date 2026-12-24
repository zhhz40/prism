# A collar over the edge where the jacket meets the knitted mask: added to raw.bin after the unwrap, it borrows a plain piece of the jacket's picture.  collar.py <folder>
import sys,json,numpy as np; from PIL import Image
O=sys.argv[1]; J=json.load(open(O+'/raw.json')); buf=open(O+'/raw.bin','rb').read(); C={k:np.frombuffer(buf,t,n,o) for k,(o,n,t) in J['cols'].items()}
if 'collar' in J['parts']: sys.exit('has a collar')
W={'p':3,'uv':2,'n':2,'t':2,'s':1,'j':3,'w':3,'part':1,'f':4}; C={k:C[k].reshape(-1,c) for k,c in W.items()}; P=C['p'].astype(float); part=C['part'][:,0]; ids=[J['parts'].index(x) for x in ('jacket','knit')]
f=C['f'][np.isin(part[C['f'][:,0]],ids)][:,:3]; T=P[f]; T=T[(T[...,1].max(1)>1.45)&(T[...,1].min(1)<1.72)]
def far(o,d):          # the outermost surface along a ray from the middle of the neck
    e1,e2=T[:,1]-T[:,0],T[:,2]-T[:,0]; h=np.cross(d,e2); a=(e1*h).sum(1); a=np.where(np.abs(a)<1e-12,1e-12,a); s=o-T[:,0]; u=(s*h).sum(1)/a; q=np.cross(s,e1); v=(q*d).sum(1)/a; t=(e2*q).sum(1)/a; m=(u>=-1e-3)&(v>=-1e-3)&(u+v<=1.002)&(t>0)&(t<.13); return t[m].max() if m.any() else np.nan
n=20; th=np.pi+np.arange(n)/n*2*np.pi; back=.5+.5*np.cos(th)          # starts at the throat, where a jacket has its seam
kn=P[part==ids[1]]; mid=lambda y:(lambda q:np.array([0,y,(q[:,2].min()+q[:,2].max())/2]))(kn[np.abs(kn[:,1]-1.60)<.03])
lo=1.535+.040*back; hi=1.588+.052*back; rows=[]
sm=lambda r:(np.roll(r,1)+2*r+np.roll(r,-1))/4
for k,(y,out) in enumerate(((lo,.003),(lo+.4*(hi-lo),.0075),(hi,.0085),(hi-.004,.0005))):
    r=np.array([far(mid(y[i]),np.array([np.sin(a),0,np.cos(a)])) for i,a in enumerate(th)]); print(k,np.round(r,3)); r=np.where(np.isnan(r),np.interp(np.arange(n),np.arange(n)[~np.isnan(r)],r[~np.isnan(r)]),r); r=np.maximum(sm(sm(r)),r if k<3 else 0)+out
    rows.append(np.stack([np.sin(th)*r,y,mid(0)[2]+np.cos(th)*r],1))
rows[3]=np.minimum(np.linalg.norm(rows[3][:,[0,2]]-[0,mid(0)[2]],axis=1),np.linalg.norm(rows[2][:,[0,2]]-[0,mid(0)[2]],axis=1)-.004)[:,None]*np.stack([np.sin(th),0*th,np.cos(th)],1)+np.array([0,0,mid(0)[2]])+np.stack([0*th,hi-.004,0*th],1)
G=np.stack(rows); G=np.concatenate([G,G[:,:1]],1)      # one more column: the seam of the picture
du=np.gradient(G,axis=1); du[:,0]=du[:,-1]=G[:,1]-G[:,-2]; dv=np.gradient(G,axis=0); N=np.cross(du,dv); N/=np.linalg.norm(N,axis=-1,keepdims=True); rad=G-np.array([0,0,mid(0)[2]]); rad[...,1]=0; N*=np.where((N[:3]*rad[:3]).sum()>0,1,-1); du/=np.linalg.norm(du,axis=-1,keepdims=True)
# the calmest piece of jacket in the pictures
sl=np.rint(np.load(O+'/b_slot.npy').astype(np.float32)[...,0]*16).astype(int)-1; st=sl.shape[0]//1024; ok=(sl[::st,::st]==0).astype(float); A=np.asarray(Image.open(O+'/a.png').convert('RGB')).astype(float)/255; B=np.asarray(Image.open(O+'/b.png').convert('RGB')).astype(float)/255
w,h=96,14; box=lambda X:(lambda c:(c[h:,w:]-c[:-h,w:]-c[h:,:-w]+c[:-h,:-w])/(w*h))(np.pad(X,((1,0),(1,0))).cumsum(0).cumsum(1)); var=sum(box(X**2)-box(X)**2 for X in (A[...,0],B[...,0],B[...,1])); bad=(box(ok)<.9999)|(box(A[...,2])<.80); var[bad]=9; y0,x0=np.unravel_index(var.argmin(),var.shape); print('piece at',x0,y0,'spread',var.min())
u=(x0+3+(w-6)*np.arange(n+1)/n)/1024; v=1-(y0+3+(h-6)*np.array([1,.55,.1,0]))/1024; UV=np.stack(np.broadcast_arrays(u[None],v[:,None]),-1)
def octa(n,k): n=n/(np.abs(n).sum(1,keepdims=True)+1e-9); a=n[:,:2].copy(); m=n[:,2]<0; a[m]=(1-np.abs(n[m][:,[1,0]]))*np.where(n[m][:,:2]>=0,1,-1); return np.rint(np.clip(a,-1,1)*k).astype(int)
g=G.reshape(-1,3); N=N.reshape(-1,3); du=du.reshape(-1,3); sign=(np.cross(N,du)*np.gradient(G,axis=0).reshape(-1,3)).sum(1)>0; cand=np.flatnonzero(part==ids[0]); near=cand[((P[cand][None]-g[:,None])**2).sum(-1).argmin(1)]
base=len(P); q=lambda r,c:base+r*(n+1)+c; F=[]
for r in range(3):
    for c in range(n): F+=[[q(r,c),q(r,c+1),q(r+1,c+1)],[q(r,c),q(r+1,c+1),q(r+1,c)]]
F=np.array(F); Q=np.r_[P,g][F[0]]; F=F if (np.cross(Q[1]-Q[0],Q[2]-Q[0])*N[F[0,0]-base]).sum()>0 else F[:,::-1]
new=dict(p=g,uv=UV.reshape(-1,2),n=octa(N,63),t=octa(du,31),s=np.where(sign,128,0)[:,None],j=C['j'][near],w=C['w'][near],part=np.full((len(g),1),len(J['parts'])),f=np.c_[F,np.full(len(F),J['sets'].index('base'))]); J['parts'].append('collar'); buf=b''; man={}
# trouser legs and the shafts of the boots follow the shin, not the foot: a boot does not come through the hem when the heel lifts
B=J['bones']; pp=np.array(J['parts'])[C['part'][:,0]]; C['j']=C['j'].copy(); C['w']=C['w'].copy()
for S in 'LR':
    foot,shin=B.index('foot'+S),B.index('shin'+S)
    for nm in ('trousers','boot'+S):
        for i in np.flatnonzero(pp==nm):
            k=1. if nm=='trousers' else float(np.clip((P[i,1]-.12)/.08,0,1)); m=C['j'][i]==foot; mv=C['w'][i][m].sum()*k
            if mv<=0: continue
            C['w'][i][m]*=1-k; h=np.flatnonzero((C['j'][i]==shin)&(C['w'][i]>0)); h=h[0] if len(h) else (np.flatnonzero(C['w'][i]<=1e-6)[0] if (C['w'][i]<=1e-6).any() else C['w'][i].argmin()); C['j'][i,h]=shin; C['w'][i,h]+=mv; C['w'][i]/=C['w'][i].sum(); o=np.argsort(-C['w'][i],kind='stable'); C['w'][i]=C['w'][i][o]; C['j'][i]=C['j'][i][o]
for k,(o,m,t) in J['cols'].items(): a=np.r_[C[k],new[k]]; b=np.ascontiguousarray(a).astype(t).tobytes(); man[k]=[len(buf),a.size,t]; buf+=b
J['cols']=man; open(O+'/raw.bin','wb').write(buf); json.dump(J,open(O+'/raw.json','w')); print('collar',len(g),'points',len(F),'triangles')
