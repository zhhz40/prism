# Bakes -> the two pictures the game loads. a: detail, roughness, occlusion. b: normal x, normal y, second-colour mask.
import sys,os; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE); import numpy as np
from PIL import Image
import sys; O=next((a[3:] for a in sys.argv if a.startswith('to=')),HERE+'/../out/'); L=lambda n:np.load(O+'b_%s.npy'%n).astype(np.float32)
pos,slot,nrm_,det,rgh,ao=[L(n) for n in ('pos','slot','normal','detail','rough','ao')]; N=pos.shape[0]
if ao.shape[0]<N: ao=np.asarray(Image.fromarray(np.clip(ao[...,0]*255+.5,0,255).astype(np.uint8)).resize((N,N),Image.BICUBIC)).astype(np.float32)[...,None]/255
S=np.rint(slot[...,0]*16).astype(int)-1; ok=S>=0; P=np.stack([pos[...,0],pos[...,2],-pos[...,1]],-1) # game space
def dilate(A,ok,n=10):
    A=A.copy(); ok=ok.copy()
    for _ in range(n):
        for dx,dy in ((1,0),(-1,0),(0,1),(0,-1)):
            r=np.roll(ok,(dy,dx),(0,1)); f=~ok&r; A[f]=np.roll(A,(dy,dx),(0,1))[f]; ok=ok|f
    return A,ok
def blur(A,s):
    n=int(3*s)+1; k=np.exp(-.5*(np.arange(-n,n+1)/s)**2); k/=k.sum()
    for ax in (0,1): A=np.apply_along_axis(lambda r:np.convolve(r,k,'same'),ax,A)
    return A
def mblur(A,s,m): w=blur(m.astype(np.float32),s)+1e-4; return blur(A*m,s)/w
P,_=dilate(P,ok); det,_=dilate(det,ok); rgh,_=dilate(rgh,ok); S2,_=dilate(S,ok)
rng=np.random.default_rng(11); T=rng.random((64,64,64)).astype(np.float32)
def vn(q): 
    i=np.floor(q).astype(int); f=q-i; f=f*f*(3-2*f); r=0
    for a in (0,1):
        for b in (0,1):
            for c in (0,1): r=r+T[(i[...,0]+a)&63,(i[...,1]+b)&63,(i[...,2]+c)&63]*(f[...,0] if a else 1-f[...,0])*(f[...,1] if b else 1-f[...,1])*(f[...,2] if c else 1-f[...,2])
    return r
def fbm(q,o=4): 
    r=0;a=.5;t=0
    for k in range(o): r=r+a*vn(q*2**k+k*7.3); t+=a; a*=.5
    return r/t
# our own two-tone pattern: long broken drifts across, small chips on their edges
w=np.stack([fbm(P*9+3,2),fbm(P*9+17,2),fbm(P*9+31,2)],-1)-.5
q=P*np.array([5.2,11.,5.2])+w*1.3+40; big=fbm(q,3); chips=fbm(P*np.array([26,44,26])+w*3+9,2)
f=big+.18*(chips-.5); st=lambda x,a,b:np.clip((x-a)/(b-a),0,1)
camo=.5*st(f,.485,.503)+.5*st(f,.575,.590)
n=nrm_[...,:2]*2-1; 
def curv(s):
    s=s*N/1024
    a=mblur(n[...,0],s,ok); b=mblur(n[...,1],s,ok); m=blur(ok.astype(np.float32),1.5)>.92
    return (np.gradient(a,axis=1)-np.gradient(b,axis=0))*m*N/1024
c1=curv(.8); c2=curv(2.2); 
hard=np.isin(S2,(2,3,8,10,11)); soft=np.isin(S2,(0,1,7)); lea=S2==4
D=det[...,0]*2; A=.32+.68*ao[...,0]   # never quite black: what a strap hides shows when the strap slides in a deep bend
grime=fbm(P*14+5,4); fine=fbm(P*60+5,2)
# worn cloth: small creases and a grain, as relief and as tone (the folds themselves are in the mesh)
rid=lambda q,o:1-np.abs(2*fbm(q,o)-1); folds=.6*rid(P*np.array([17,24,17])+w*2.2+3,2)**3+.4*rid(P*np.array([34,46,34])+w*3+31,2)**3; grain=fbm(P*170+9,2)
hgt=(folds*.0062+fine*.0024+grain*.0011)*np.where(S2==0,1.,np.where(np.isin(S2,(1,7,4)),.45,0)); px=.0021*2048/N      # metres; one texel is about 2.1 mm in the 2048 bake
inn=blur(ok.astype(np.float32),1.2)>.93; bump=np.stack([-np.gradient(hgt,axis=1),np.gradient(hgt,axis=0)],-1)/px*inn[...,None]
D=np.where(hard,D*.75+.25,D); D=np.where(soft,1+.26*(fine-.5)+.62*(grain-.5)+.30*(folds-.2),D); D=np.where(S2==4,1+(D-1)*.62,D)   # the scan's own threads are finer than a pixel here and would draw rings: the game lays its weave on top
edge=np.clip(c1*2.2+c2*2.,-1,1)
D*=1+np.where(hard,.0,.5)*np.clip(edge,-.6,.7)
wear=np.where(hard,st(np.clip(edge,0,1)*(.55+1.1*fine),.16,.42),0)
D=D*(1+wear*1.15)*(.86+.28*grime)
D*=1-.45*(1-A)**1.3
dust=np.where(np.isin(S2,(0,4,2)),np.clip((.42-P[...,1])/.42,0,1)**1.3,0)*st(grime,.35,.7); knee=np.where(S2==2,np.exp(-((P[...,1]-.55)/.06)**2)*(P[...,1]<.7),0)*st(fine,.45,.7)*.5
D*=1+dust*np.where(lea,.9,.28)+knee
R=np.where(soft,.88,rgh[...,0]); R=R+dust*.12+.06*(grime-.5)-wear*np.where(S2==8,.10,.04); R=np.where(S2==5,.07,R)
a=np.stack([np.clip(D*.5,0,1),np.clip(R,0,1),np.clip(A,0,1)],-1); gn=np.where(S2==0,1.7,np.where(soft|(S2==4),1.4,1.15))[...,None]; nn=(nrm_*2-1)*np.concatenate([gn,gn,np.ones_like(gn)],-1); nn[...,:2]+=np.clip(bump,-.5,.5); nn/=np.linalg.norm(nn,axis=-1,keepdims=True)+1e-9; nn=nn*.5+.5
b=np.stack([np.clip(nn[...,0],0,1),np.clip(nn[...,1],0,1),camo],-1)
a[S2==9]=(.5,.5,1)
def half(X):
    if N<=1024: return X
    w=ok[...,None].astype(np.float32)+1e-4; q=lambda Z:Z.reshape(N//2,2,N//2,2,-1).mean((1,3)); return q(X*w)/q(w)
a=half(a); b=half(b); ok=ok.reshape(N//2,2,N//2,2).any((1,3)) if N>1024 else ok
z=np.sqrt(np.clip(1-((b[...,:2]*2-1)**2).sum(-1),0,1))
def pad(X): # 5 px of true edge colour, then a smooth average: small mips do not bleed and the picture packs tighter
    Y,o2=dilate(X,ok,5); o2=o2.astype(bool); from gear_blur import gb
    n=gb(o2.astype(np.float32),9)[...,None]+1e-4; return np.where(o2[...,None],Y,np.where(n>.002,gb(Y*o2[...,None],9)/n,X*0+Y[o2].mean(0)))
a=pad(a); b=pad(b)
for n_,X in (('a',a),('b',b)): Image.fromarray((X*255+.5).astype(np.uint8)).save(O+n_+'.png')
s=Image.new('RGB',(3072,1024))
for i,X in enumerate((a[...,0],b,a[...,2])): s.paste(Image.fromarray((X*255).astype(np.uint8)).convert('RGB')  ,(1024*i,0))
s.save(HERE+'/../pics/maps.png')
for q in (60,70,80):
    for sub in (0,2): print(q,sub,[ (Image.open(O+x+'.png').save(O+'t.jpg',quality=q,subsampling=sub),os.path.getsize(O+'t.jpg'))[1] for x in 'ab'],'webp',[ (Image.open(O+x+'.png').save(O+'t.webp',quality=q,method=6),os.path.getsize(O+'t.webp'))[1] for x in 'ab'] if sub==0 else '')
