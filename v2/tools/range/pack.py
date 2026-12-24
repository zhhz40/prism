# pack.py: bakes + layout + pictures -> game/assets/range-pack.js   (python, no Blender)
import sys,io,json,base64,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageFilter
from layout import fit,arrays
D=os.environ['PT_WORK'].rstrip('/')+'/'; OUT=os.environ.get('PT_OUT') or os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../assets/range-pack.js'); T=D+'build/tex/'; B=D+'build/'; rs=np.random.default_rng(9)
SUN=np.array([-.42,.743,.52]); SUN/=np.linalg.norm(SUN); SK=3.6/np.pi; IM=1.0        # IM: brightest sky + bounce light the picture holds
K,pos=fit(2048); arr=arrays(K,2048)
sun=np.load(B+'sun.npy').astype(np.float32); ind=np.load(B+'ind.npy').astype(np.float32); S=sun.shape[0]; H=ind.shape[0]; print('sun',S,'ind',H,'ind 99%',np.percentile(ind,99),flush=True)
HN=1024
# --- faces only a texel or two wide (chamfers, thin rings): the bake covers them in part, so take the best texel across
def mend(a,q,lim):
    for c in K.charts:
        x,y,w,h,lo,hi=c.r; x0,y0=int(x*q),int(y*q); w1,h1=max(1,int(np.ceil(w*q))),max(1,int(np.ceil(h*q)))
        if min(w1,h1)>lim: continue
        g=a[y0:y0+h1,x0:x0+w1]; ax=0 if h1<=w1 else 1; m=np.repeat(g.max(ax,keepdims=True),g.shape[ax],ax)
        if max(w1,h1)<=lim: m[...]=g.reshape(-1,g.shape[-1]).max(0)
        a[y0:y0+h1,x0:x0+w1]=m
WHOLE=bool(np.load(B+'cov.npy').all())                                               # light.py lights every texel a face touches; bake.py leaves thin faces half empty
if not WHOLE: mend(ind,ind.shape[0]/2048,3); mend(sun,sun.shape[0]/2048,4)
def spot(c,q): x,y,w,h,lo,hi=c.r; return slice(int(y*q),int(y*q)+max(1,int(np.ceil(h*q)))),slice(int(x*q),int(x*q)+max(1,int(np.ceil(w*q))))
# the light reaches a little over the edge of its chart, or the filter mixes black in as a dark seam
def spill(a,which,far=4):
    q=a.shape[0]/2048; full=np.zeros(a.shape[:2],bool); src=full.copy()
    for c in K.charts: full[spot(c,q)]=True
    for c in which: src[spot(c,q)]=True
    for _ in range(far):
        n=np.zeros(a.shape[:2],np.float32); t=np.zeros_like(a)
        for dy in (-1,0,1):
            for dx in (-1,0,1):
                m=np.roll(src,(dy,dx),(0,1)); n+=m; t+=np.roll(a,(dy,dx),(0,1))*m[...,None]
        new=(n>0)&~src&~full; a[new]=t[new]/n[new][:,None]; src|=new
thin=lambda q,lim:[c for c in K.charts if min(np.ceil(c.r[2]*q),np.ceil(c.r[3]*q))<=lim]
spill(ind,K.charts if WHOLE else thin(ind.shape[0]/2048,3)); spill(sun,K.charts if WHOLE else thin(sun.shape[0]/2048,4))
def up(a,n): return np.stack([np.asarray(Image.fromarray(a[...,k]).resize((n,n),Image.BILINEAR)) for k in range(a.shape[2])],2) if a.shape[0]!=n else a
ind=up(ind,HN); q=HN/2048
# --- where every texel of the small light map is in the yard
P=np.zeros((HN,HN,3),np.float32); NN=np.zeros((HN,HN,3),np.float32); M=np.zeros((HN,HN),np.uint8); names=sorted({c.mat for c in K.charts}); tag=np.zeros((HN,HN),np.uint8); tags=sorted({c.tag for c in K.charts})
for c in K.charts:
    x,y,w,h,lo,hi=c.r; x0,y0=int(x*q),int(y*q); w1,h1=max(1,int(np.ceil(w*q))),max(1,int(np.ceil(h*q))); a=np.linspace(lo[0],hi[0],w1); b=np.linspace(lo[1],hi[1],h1)
    sl=(slice(y0,y0+h1),slice(x0,x0+w1)); P[sl]=(c.o+c.u*a[None,:,None]+c.v*b[:,None,None]); NN[sl]=c.n; M[sl]=names.index(c.mat)+1; tag[sl]=tags.index(c.tag)
    if w1>4 and h1>4 and H<=HN:                                                     # soft light: smooth the noise inside one plane only
        g=ind[sl]; p=np.pad(g,((2,2),(2,2),(0,0)),'edge'); k=np.array([1,4,6,4,1],np.float32)/16; p=sum(k[i]*p[i:i+h1] for i in range(5)); ind[sl]=sum(k[i]*p[:,i:i+w1] for i in range(5))
G=rs.random((64,64,64)).astype(np.float32)
def vn(p):
    i=np.floor(p).astype(int); f=p-i; f=f*f*(3-2*f); i&=63; j=(i+1)&63; r=0
    for a in (0,1):
        for b in (0,1):
            for c in (0,1): r=r+G[(j if a else i)[...,0],(j if b else i)[...,1],(j if c else i)[...,2]]*(f[...,0] if a else 1-f[...,0])*(f[...,1] if b else 1-f[...,1])*(f[...,2] if c else 1-f[...,2])
    return r
def fbm(p,o=4,g=.5):
    r=0;s=0;a=1
    for k in range(o): r=r+a*vn(p*2**k+k*7.3); s+=a; a*=g
    return r/s
ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
x,y,z=P[...,0],P[...,1],P[...,2]; mul=np.ones((HN,HN,3),np.float32); alpha=np.zeros((HN,HN),np.float32); is_=lambda *n:np.isin(M,[names.index(k)+1 for k in n]); wallish=np.abs(NN[...,1])<.3
big=fbm(P*.16,4); mid=fbm(P*.7+3,4); fine=fbm(P*2.6+9,3); along=np.where(np.abs(NN[...,2:3])>.5,P*[1,0,0],P*[0,0,1])[...,[0,2]].sum(-1); strk=fbm(np.stack([along*3.1,y*.22,z*.02+x*.02],-1),4)
f=is_('paving','setts')|(tag==tags.index('floor'))|(tag==tags.index('flat')); edge=np.minimum(np.minimum(32-np.abs(x),22-np.abs(z)),9)
dust=ss(.50,.74,.75*np.exp(-edge/1.5)+.62*fbm(P*[.45,1,.45]+5,4)*.9+.10*big)*.9+ss(.55,.72,fbm(P*[.11,1,.11]+2,4))*.55
rail=np.abs(z-6.5)<1.5; dust=np.where(rail,dust*.5,dust); alpha=np.where(f,np.clip(dust,0,.95),alpha)
gr=.80+.42*ss(.3,.7,big)-.16*ss(.52,.75,mid)-.10*ss(.56,.7,fine); 
for cx,cz,r in ((-23,-20.2,2.6),(-10.3,-20.3,2.4),(9.4,-20.1,2.8),(19.4,20.3,2.4),(-15.6,20.2,2.4),(4,-3,3.2),(-9,9,2.8),(17,3,2.2)):     # old wet patches and oil under the pipes and on the way
    dd=np.hypot(x-cx,(z-cz)*1.1)+(mid-.5)*3.2; gr=gr*(1-.38*(1-ss(r*.35,r,dd)))
for zz in (5.75,7.2): gr=gr*(1-.30*np.exp(-((z-zz)/.16)**2))
gr=gr*(1-.12*np.exp(-((z+4.2+np.sin(x*.12)*1.4)/.35)**2)-.12*np.exp(-((z+2.4+np.sin(x*.12)*1.4)/.35)**2)); mul=np.where(f[...,None],np.clip(gr,.35,1.25)[...,None]*np.array([1.03,1,.95]),mul)
w=wallish&is_('plaster'); edge_top=ss(.55,.0,np.abs(y-3.86))*.0; dmg=ss(.575,.66,.62*fbm(P*[.55,.62,.55]+11,5,.56)+.22*np.exp(-np.maximum(y-.7,0)/.9)+.16*ss(.45,.8,big)+edge_top); alpha=np.where(w,dmg,alpha)
g=1-.42*ss(.50,.78,strk)*(.45+.55*ss(.35,.7,mid))-.10*ss(.5,.7,fine); g=g*(1-.34*np.exp(-np.maximum(y-.75,0)/.55)*(.5+fine)); col=np.array([1,.97,.90])*.0+1; fade=.88+.26*ss(.3,.72,big)
mul=np.where(w[...,None],(g*fade)[...,None]*(1-(1-g)[...,None]*np.array([.0,.10,.22])),mul)
w=wallish&is_('ashlar','rubble'); g=1-.40*ss(.5,.8,strk)-.14*ss(.5,.7,mid); g=g*(1-.30*np.exp(-np.maximum(y,0)/.35)); mul=np.where(w[...,None],g[...,None]*(1-(1-g)[...,None]*np.array([0,.06,.16])),mul)
w=is_('roof'); g=.80+.42*big-.28*ss(.55,.7,mid); mul=np.where(w[...,None],g[...,None]*(1-ss(.5,.75,fine)[...,None]*np.array([.10,.03,.0])),mul)
mul=np.where((is_('atlas')&wallish)[...,None],(1-.25*ss(.5,.8,strk)*ss(0,1,3-y))[...,None],mul)
for c in K.charts:                                                                  # light comes through the cloth
    if c.tag=='cloth_u':
        X,Y,w_,h_,lo,hi=c.r; ind[int(Y*q):int((Y+h_)*q)+1,int(X*q):int((X+w_)*q)+1]+=.32*SK*max(0,-float(np.dot(c.n,SUN)))*np.array([1,.86,.66])
    if c.tag=='leaf':
        X,Y,w_,h_,lo,hi=c.r; ind[int(Y*q):int((Y+h_)*q)+1,int(X*q):int((X+w_)*q)+1]+=.10*SK*np.array([1,1.0,.55])
ml=up(mul@np.array([.3,.6,.1],np.float32)[...,None],S)[...,0]; g=np.clip(sun[...,1]/(SK*.91),0,1.2)*ml
enc=lambda a:(np.clip(a,0,1)**.5*255+.5).astype(np.uint8)
sunI=Image.fromarray(enc(g*.85)[::-1]); indI=Image.fromarray(np.concatenate([enc(ind*mul/IM),(np.clip(alpha,0,1)*255).astype(np.uint8)[...,None]],2)[::-1],'RGBA')
sunI.save(B+'lm_sun.png'); indI.save(B+'lm_ind.png'); Image.fromarray((np.clip(ind*mul,0,1)**.5*255).astype(np.uint8)[::-1]).save(B+'lm_ind_rgb.png'); Image.fromarray((alpha*255).astype(np.uint8)[::-1]).save(B+'lm_alpha.png')
# --- pictures
IMG={}
def add(n,im,qy,size=None,**k):
    if size: im=im.resize(size,Image.LANCZOS)
    b=io.BytesIO(); im.save(b,'WEBP',quality=qy,method=6,**k); IMG[n]=b.getvalue(); print('%-10s %s %4d KB'%(n,im.size,len(b.getvalue())//1024))
o=lambda n:Image.open(T+n+'.png')
Q=dict(paving=(1024,52),paving_n=(768,66),setts=(768,50),setts_n=(512,66),plaster=(1024,50),plaster_n=(512,72),rubble=(768,48),ashlar=(768,52),ashlar_n=(384,50),roof=(512,45),planks=(512,45),atlas=(1024,62),atlas_n=(768,58))
for n,(s,qy) in Q.items(): add(n,o(n).convert('RGB'),qy,(s,s))
add('leaves',o('leaves'),55,alpha_quality=60); add('sun',sunI.convert('RGB') if S<=2048 else sunI,60); add('ind',indI,64,alpha_quality=55,exact=True)
if os.path.exists(B+'far.npy'):
    far=np.load(B+'far.npy').astype(np.float32); add('sky',Image.fromarray(enc(far/2.6)),80,(3072,800) if far.shape[1]>2000 else None)
# --- shape
BIN=[]; off=0; meta={'mesh':{},'img':{}}
def blob(a):
    global off
    b=a.tobytes(); b+=b'\0'*(-len(b)%4); r=off; BIN.append(b); off+=len(b); return r
PR=64.; UVK=512.
def palette(a,n=256):                                                                # rows of bytes -> at most 256 of them and an index
    u,inv=np.unique(a,axis=0,return_inverse=True); inv=inv.ravel()
    while len(u)>n:
        st=palette.k=getattr(palette,'k',1)*2; b=(a.astype(np.int16)//st)*st; u,inv=np.unique(b,axis=0,return_inverse=True); inv=inv.ravel()
    palette.k=1; return u,inv.astype(np.uint8)
for m,o_ in arr.items():
    p=np.clip(np.round(o_['p']/PR*32767),-32767,32767).astype(np.int16); n=np.round(o_['n']*127).astype(np.int8); uv=o_['uv'].copy(); uv-=np.floor(uv.mean(0)) if m not in('atlas','leaves') else 0; uk=UVK if m not in('atlas','leaves') else 16384.
    t_=np.round(np.clip(o_['t']/2,0,1)**.5*255).astype(np.uint8); tu,ti=palette(t_); nu,ni_=palette(n)
    a=dict(p=blob(p),n=blob(ni_),np=blob(nu.astype(np.int8)),tp=blob(tu.astype(np.uint8)),uv=blob(np.clip(np.round(uv*uk),-32767,32767).astype(np.int16)),lm=blob(np.round(o_['lm']*65535).astype(np.uint16)),t=blob(ti),i=blob(o_['i'].astype(np.uint16 if len(p)<65536 else np.uint32)),nv=len(p),ni=int(o_['i'].size),uk=uk); meta['mesh'][m]=a
occ=[]
for e in K.occl:
    if isinstance(e[0],str): occ.append([round(float(v),2) for q_ in e[1] for v in q_])
    else: a,b=np.minimum(*e),np.maximum(*e); occ.append([round(float(v),2) for v in (*a,*b)])
c=next(c for c in K.charts if c.key=='floor'); X,Y,w_,h_,lo,hi=c.r; k=S/2048; fl=np.clip(sun[int(Y*k):int((Y+h_)*k),int(X*k):int((X+w_)*k),1]/(SK*.91*SUN[1]),0,1); sh=np.asarray(Image.fromarray((fl[::-1]*255).astype(np.uint8)).resize((128,88),Image.BOX)); meta['shade']=blob(sh)      # row 0 = north
meta.update(pr=PR,sk=SK,im=IM,occ=occ,sun=[round(float(v),4) for v in SUN],tris=sum(v['ni'] for v in meta['mesh'].values())//3)
b64=lambda b:base64.b64encode(b).decode(); bn=b''.join(BIN); print('shape %d KB'%(len(bn)//1024),'pictures %d KB'%(sum(map(len,IMG.values()))//1024))
open(OUT,'w').write('window.PT_RANGE='+json.dumps({'v':1,'m':meta,'b':b64(bn),'i':{k:b64(v) for k,v in IMG.items()}},separators=(',',':'))+';\n'); print('pack %d KB'%(os.path.getsize(OUT)//1024),meta['tris'],'triangles')
