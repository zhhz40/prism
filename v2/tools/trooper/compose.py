# Bakes -> the two pictures the game loads (trooper.js says how it reads them).
#   a: tone (0.5 = the colour as dyed), second pattern, occlusion          b: relief x, relief y, first pattern
#   patterns are smooth fields the game cuts at fixed levels, so their edges stay sharp however close one stands:
#   cloth    first = large camouflage shapes (cut at .5), second = small dark shapes (above .62) and pale flecks (below .30)
#   hard     first = dirt and dullness (0 clean and glossy .. 1 dusty), second = paint chipped to the bare stuff (above .5)
#   leather  first = dust, second = scuffed (above .5)
#   compose.py to=<folder with b_*.npy, raw.json, raw.bin> [size=1024]
import sys,os,json; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE); import numpy as np
from PIL import Image
from scipy import ndimage as ndi
arg=lambda k,d:next((a[len(k)+1:] for a in sys.argv if a.startswith(k+'=')),d)
O=arg('to',HERE+'/../out/'); SIZE=int(arg('size','1024')); L=lambda n:np.load(O+'b_%s.npy'%n).astype(np.float32)
pos,slot,nrm_,det,rgh,ao=[L(n) for n in ('pos','slot','normal','detail','rough','ao')]; N=pos.shape[0]; MM=2.07*2048/N       # one texel of the bake in millimetres (cloth of the body)
if ao.shape[0]<N: ao=np.asarray(Image.fromarray(np.clip(ao[...,0]*255+.5,0,255).astype(np.uint8)).resize((N,N),Image.BICUBIC)).astype(np.float32)[...,None]/255
S=np.rint(slot[...,0]*16).astype(int)-1; ok=S>=0; P=np.stack([pos[...,0],pos[...,2],-pos[...,1]],-1) # game space: x right, y up, -z ahead
def dilate(A,ok,n=10):
    A=A.copy(); ok=ok.copy()
    for _ in range(n):
        for dx,dy in ((1,0),(-1,0),(0,1),(0,-1)):
            r=np.roll(ok,(dy,dx),(0,1)); f=~ok&r; A[f]=np.roll(A,(dy,dx),(0,1))[f]; ok=ok|f
    return A,ok
blur=lambda A,s:ndi.gaussian_filter(A,s,mode='nearest')
def mblur(A,s,m): w=blur(m.astype(np.float32),s)+1e-4; return blur(A*m,s)/w
P,_=dilate(P,ok); det,_=dilate(det,ok); rgh,_=dilate(rgh,ok); S2,_=dilate(S,ok)
# ---- which part of the model a texel belongs to, and how far it is from the edge of its piece of the picture
R=json.load(open(O+'raw.json')); buf=open(O+'raw.bin','rb').read(); col=lambda k:(lambda at,n,t:np.frombuffer(buf,dtype=t,count=n,offset=at))(*R['cols'][k])
uv=col('uv').reshape(-1,2); part=col('part'); F=col('f').reshape(-1,4); names=R['parts']; pid=np.full((N,N),-1,np.int32); U=uv[:,0]*N; V=(1-uv[:,1])*N
for a,b,c,_ in F:
    x=np.array([U[a],U[b],U[c]]); y=np.array([V[a],V[b],V[c]]); x0=max(0,int(x.min()-1)); x1=min(N-1,int(x.max()+1)); y0=max(0,int(y.min()-1)); y1=min(N-1,int(y.max()+1)); d=(y[1]-y[2])*(x[0]-x[2])+(x[2]-x[1])*(y[0]-y[2])
    if abs(d)<1e-9: continue
    gx,gy=np.meshgrid(np.arange(x0,x1+1)+.5,np.arange(y0,y1+1)+.5); w0=((y[1]-y[2])*(gx-x[2])+(x[2]-x[1])*(gy-y[2]))/d; w1=((y[2]-y[0])*(gx-x[2])+(x[0]-x[2])*(gy-y[2]))/d
    pid[y0:y1+1,x0:x1+1][(w0>=-.02)&(w1>=-.02)&(w0+w1<=1.02)]=part[a]
pid,_=dilate(pid,pid>=0,12); isl=lambda *n:np.isin(pid,[names.index(x) for x in n if x in names])
# millimetres to the edge of the piece, where cloth is sewn. The unwrap cuts along triangles and leaves teeth: the seam follows the smoothed edge,
# and the teeth of both sides together are the folded band between its two rows of stitches
calm=(ndi.gaussian_filter(ok.astype(np.float32),10/MM)>.5)&ok; edge_d=ndi.distance_transform_edt(calm).astype(np.float32)*MM
lab,nl=ndi.label(ok); area=ndi.sum(ok,lab,np.arange(nl+1)); wide=ndi.maximum(edge_d,lab,np.arange(nl+1)); big=(area[lab]*MM*MM>2500)&(wide[lab]>11)       # pieces large enough to carry a seam
# ---- noise in the space of the model, so nothing shows where the picture is cut
rng=np.random.default_rng(11); T=rng.random((64,64,64)).astype(np.float32)
def vn(q,T=T):
    i=np.floor(q).astype(int); f=q-i; f=f*f*(3-2*f); r=0
    for a in (0,1):
        for b in (0,1):
            for c in (0,1): r=r+T[(i[...,0]+a)&63,(i[...,1]+b)&63,(i[...,2]+c)&63]*(f[...,0] if a else 1-f[...,0])*(f[...,1] if b else 1-f[...,1])*(f[...,2] if c else 1-f[...,2])
    return r
def fbm(q,o=4,g=.5):
    r=0;a=1.;t=0
    for k in range(o): r=r+a*vn(q*2**k+k*7.3); t+=a; a*=g
    return r/t
st=lambda x,a,b:np.clip((x-a)/(b-a),0,1); sm=lambda x,a,b:(lambda t:t*t*(3-2*t))(st(x,a,b)); rid=lambda q,o:1-np.abs(2*fbm(q,o)-1)
hard=np.isin(S2,(2,3,8,10,11)); cloth=S2==0; web=S2==1; soft=np.isin(S2,(0,1,6,7)); lea=S2==4; knit=S2==7; tag=S2==6
A=.30+.70*ao[...,0]; grime=fbm(P*14+5,4); fine=fbm(P*60+5,2); grain=fbm(P*170+9,2)
# ---- our own camouflage: broad shapes that lie across the body, broken by small dark ones and pale flecks
def level(f,m,cut,share):                # move the field so that `share` of the cloth lies above `cut`, and stretch it round that level
    q=np.quantile(f[m][::7],1-share); s=np.std(f[m][::7]); return np.clip(cut+(f-q)/s*.16,0,1)
w=np.stack([fbm(P*7+3,2),fbm(P*7+17,2),fbm(P*7+31,2)],-1)-.5
f1=fbm(P*np.array([4.6,9.5,4.6])+w*1.5+40,3,.45)+.05*(fbm(P*np.array([30,44,30])+w*3+9,2)-.5)
w2=np.stack([fbm(P*11+53,2),fbm(P*11+67,2),fbm(P*11+81,2)],-1)-.5
f2=fbm(P*np.array([10.5,17.,10.5])+w2*2.1+90,3,.5)
cm=cloth&ok; F1=level(f1,cm,.5,.40); q=np.quantile(f2[cm][::7],[.13,.80]); F2=np.interp(f2,[q[0]-3*(q[1]-q[0]),q[0],q[1],q[1]+3*(q[1]-q[0])],[-.67,.30,.62,1.59]).clip(0,1)
# ---- relief the bake does not have: creases, seams with their puckers, the bound edge of straps and patches
n=nrm_[...,:2]*2-1
def curv(s):
    s=s*N/1024; a=mblur(n[...,0],s,ok); b=mblur(n[...,1],s,ok); m=blur(ok.astype(np.float32),1.5)>.92
    return (np.gradient(a,axis=1)-np.gradient(b,axis=0))*m*N/1024
edge=np.clip(curv(.8)*2.2+curv(2.2)*2.,-1,1)
folds=.6*rid(P*np.array([17,24,17])+w*2.2+3,2)**3+.4*rid(P*np.array([34,46,34])+w*3+31,2)**3
seam=soft&big; d=edge_d; pucker=rid(P*np.array([95,95,95])+7,1)
band=sm(d,4.5,1.5)*seam                                             # the folded edge of a sewn seam
stitch=np.exp(-((d-3.2)/1.1)**2)*seam; rim=sm(d,5.5,2.5)*(soft&~big|tag)
hgt=(folds*.0058+fine*.0022+grain*.0009)*np.where(cloth,1.,np.where(np.isin(S2,(1,7,4,6)),.45,0))        # metres
hgt+=np.where(soft|lea,band*.0010-stitch*.00055+pucker*.0008*np.exp(-d/9.)*seam*(d>4)+rim*.0006,0)
px=MM/1000; inn=blur(ok.astype(np.float32),1.2)>.93; bump=np.stack([-np.gradient(hgt,axis=1),np.gradient(hgt,axis=0)],-1)/px*inn[...,None]
# ---- tone
D=det[...,0]*2; D=np.where(hard,D*.5+.5,D); D=np.where(soft,1+.20*(fine-.5)+.34*(grain-.5)+.30*(folds-.2),D); D=np.where(lea,1+(D-1)*.5,D)
D*=1+np.where(hard,.12,.55)*np.clip(edge,-.6,.7)                       # cloth fades where it stands out and stays dark in its creases
D*=np.where(soft|lea,1-.24*stitch+.08*band-.10*rim*(~tag),1)
J=json.load(open(O+'raw.json'))['bind']; jp=lambda b:np.array([J[b][3],J[b][7],J[b][11]])
rub=sum(np.exp(-(np.linalg.norm(P-jp(b)-off,axis=-1)/r)**2) for b,off,r in (('shinL',(0,0,-.05),.085),('shinR',(0,0,-.05),.085),('farmL',(0,0,0),.07),('farmR',(0,0,0),.07)))
D*=1+np.where(cloth,.34*rub*sm(fine+.5*grain,.55,.85),0)              # knees and elbows are rubbed pale
D*=(.88+.24*grime)*(1-.50*(1-A)**1.3)
low=np.clip((.40-P[...,1])/.40,0,1)**1.2                                # dust comes from the ground
D*=1+np.where(cloth,.30,np.where(lea,.55,0))*low*sm(grime,.3,.7)
# ---- hard things: chipped along their edges and scratched; dirt lies in the corners
scr=sm(rid(P*np.array([9,210,9])+w*1.2+61,1),.965,1.)+sm(rid(P*np.array([190,14,60])+w*1.5+23,1),.972,1.)
chip=np.clip(.5+1.5*(np.clip(edge,0,1)*(.45+1.1*fine)-.30)+.42*scr*sm(grime,.45,.7),0,1)
dirt=np.clip(.30+.9*(grime-.5)+.75*(1-ao[...,0])**1.1+.5*low*sm(fine,.3,.7),0,1)
scuff=np.clip(.5+1.4*(np.clip(edge,0,1)*(.5+fine)-.33)+.9*(sm(fbm(P*38+71,3),.60,.72)-.5)*sm(.22-P[...,1],-.04,.10),0,1)       # toe caps and heels
pat1=np.where(cloth,F1,np.where(web|knit|tag,.5+.9*(fbm(P*np.array([6,11,6])+w+21,2)-.5),np.where(lea,np.clip(.25+.8*low*sm(grime,.3,.75)+.5*(1-ao[...,0]),0,1),dirt)))
pat2=np.where(cloth,F2,np.where(hard,chip,np.where(lea,scuff,.45)))
pat1=np.where(S2==5,.2,pat1); pat2=np.where(S2==5,0.,pat2)
a=np.stack([np.clip(D*.5,0,1),np.clip(pat2,0,1),np.clip(A,0,1)],-1); gn=np.where(S2==0,1.7,np.where(soft|lea,1.4,1.15))[...,None]; nn=(nrm_*2-1)*np.concatenate([gn,gn,np.ones_like(gn)],-1); nn[...,:2]+=np.clip(bump,-.6,.6); nn/=np.linalg.norm(nn,axis=-1,keepdims=True)+1e-9; nn=nn*.5+.5
b=np.stack([np.clip(nn[...,0],0,1),np.clip(nn[...,1],0,1),np.clip(pat1,0,1)],-1)
a[S2==9]=(.5,.5,1); a[S2==5,0]=.5
def shrink(X,ok,k):
    if k<=1: return X,ok
    n=X.shape[0]; w=ok[...,None].astype(np.float32)+1e-4; q=lambda Z:Z.reshape(n//k,k,n//k,k,-1).mean((1,3)); return q(X*w)/q(w),ok.reshape(n//k,k,n//k,k).any((1,3))
k=N//SIZE; a,ok1=shrink(a,ok,k); b,_=shrink(b,ok,k)
def pad(X,ok): # 5 px of true edge colour, then a smooth average: small mips do not bleed and the picture packs tighter
    Y,o2=dilate(X,ok,5); o2=o2.astype(bool); m=o2.astype(np.float32); n=np.stack([blur(m,9)]*3,-1)+1e-4; Z=np.stack([blur(Y[...,i]*m,9) for i in range(3)],-1)/n
    return np.where(o2[...,None],Y,np.where(n>.002,Z,X*0+Y[o2].mean(0)))
a=pad(a,ok1); b=pad(b,ok1)
for n_,X in (('a',a),('b',b)): Image.fromarray((X*255+.5).astype(np.uint8)).save(O+n_+'.png')
print('size',SIZE,'cloth above .5:',round(float((F1[cm]>.5).mean()),3),'dark',round(float((F2[cm]>.62).mean()),3),'pale',round(float((F2[cm]<.30).mean()),3),'chipped',round(float((chip[hard&ok]>.5).mean()),3))
