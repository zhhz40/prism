# Smoke, fire and bullet marks for the game: a small real fluid simulation (own work, numpy), no outside material.
# sheet 1024 x 1024: 12 frames of one blast (256 px, 4 x 3), then 2 rows of 128 px: 8 wall marks, 4 chips, dust, blast bed.
# R light from above, G light from the right minus from the left (0.5 = none), B heat, A density.
import sys; pass  # needs scipy
import json, numpy as np, time, io, base64
from scipy import ndimage as nd, fft as sf
from PIL import Image
D=__import__('os').environ['PT_WORK'].rstrip('/')+'/'; N=int(sys.argv[1]) if len(sys.argv)>1 else 96; W=2
t0=time.time(); rng=np.random.default_rng(5)
def noise3(n,cells,seed,o=3):
    r=np.random.default_rng(seed); s=np.zeros((n,)*3,np.float32); a=1
    for k in range(o):
        g=r.standard_normal((cells*2**k,)*3).astype(np.float32); s+=a*nd.zoom(g,n/g.shape[0],order=1,mode='grid-wrap',grid_mode=True)[:n,:n,:n]; a*=.55
    return s/s.std()
H=int(N*1.0); X=np.stack(np.meshgrid(*[np.arange(N,dtype=np.float32)]*3,indexing='ij'))       # axes: x right, y up, z depth
c=np.array([N/2,N*.30,N/2],np.float32)[:,None,None,None]; d=(X-c)/N; r=np.sqrt((d**2).sum(0)); n1=noise3(N,8,1,3); n2=noise3(N,12,2,2); n1-=n1[ (r<.2)].mean(); DET=noise3(N,14,3,3); Q=X.copy()
ball=np.clip((.125+.035*n1-r)/.03,0,1); dens=ball*(1+.25*n2); heat=ball*(1.0+.25*n2)
vel=d/(r+.02)*np.exp(-(r/.17)**2)*(5.0+2.3*n1+1.2*n2)*N/96; vel[1]+=ball*1.2
for i in range(3): vel[i]+=ball*noise3(N,8,10+i)*1.6*N/96
k=[2*np.pi*sf.fftfreq(N),2*np.pi*sf.fftfreq(N),2*np.pi*sf.rfftfreq(N)]; K=np.stack(np.meshgrid(*k,indexing='ij')).astype(np.float32); K2=(K**2).sum(0); K2[0,0,0]=1
def project(v):
    f=[sf.rfftn(v[i],workers=W) for i in range(3)]; q=sum(K[i]*f[i] for i in range(3))/K2
    return np.stack([sf.irfftn(f[i]-K[i]*q,s=(N,)*3,workers=W) for i in range(3)]).astype(np.float32)
def adv(f,P): return nd.map_coordinates(f,P,order=1,mode='constant',cval=0)
def conf(v,eps):
    g=lambda f,a:np.gradient(f,axis=a); w=np.stack([g(v[2],1)-g(v[1],2),g(v[0],2)-g(v[2],0),g(v[1],0)-g(v[0],1)]); m=np.sqrt((w**2).sum(0)); G=np.stack([g(m,0),g(m,1),g(m,2)]); G/=np.sqrt((G**2).sum(0))+1e-5; return eps*np.cross(G,w,axis=0)
REUSE='marks' in sys.argv
STEPS=0 if REUSE else 78; at=[1,3,5,8,12,17,23,31,40,51,63,77]; fr=[]
def shade(dens,heat,peak):
    q_=Q%(N-1); e_=nd.map_coordinates(DET,q_,order=1); s=dens*np.clip(.62+.60*e_,.03,3); thick=np.percentile(s.sum(2)[s.sum(2)>.02*s.sum(2).max()],93); s=s*(peak/thick); heat=heat*np.clip(.75+.55*e_,0,3); cu=lambda a,ax,rev:(np.cumsum(a[::-1] if False else np.flip(a,ax),ax) if rev else np.cumsum(a,ax))
    up=np.flip(np.cumsum(np.flip(s,1),1),1); rt=np.flip(np.cumsum(np.flip(s,0),0),0); lf=np.cumsum(s,0); fz=np.cumsum(s,2)
    T=np.exp(-fz); a=1-np.exp(-s); w=T*a; A=w.sum(2); ms=lambda o:.72*np.exp(-o*.55)+.28*np.exp(-o*.10); blur=nd.gaussian_filter(np.exp(-nd.gaussian_filter(s,2)*N*.16),1.5)
    f=lambda L:(w*L).sum(2)/np.maximum(A,1e-4); top=f(ms(up)*.78+.22*blur); dif=f(ms(rt)-ms(lf)); ht=np.clip(heat,0,2); H_=(np.exp(-fz*.8)*np.clip(ht-.10,0,2)**1.5*(7.0/N)*3).sum(2); return A,top,dif,H_
for st in range(STEPS):
    vel[1]+=(heat*.34-dens*.012)*N/96; vel+=conf(vel,.34); vel=project(vel); vel*=.982
    P=X-vel; dens=adv(dens,P); heat=adv(heat,P)*.955-.004; heat=np.clip(heat,0,None); vel=np.stack([adv(vel[i],P) for i in range(3)]); Q=np.stack([nd.map_coordinates(Q[i],P,order=1,mode='nearest') for i in range(3)])
    if st in at: fr.append(shade(dens,heat,[6,5.5,5,4.6,4.2,3.6,3.0,2.4,1.8,1.25,.8,.5][len(fr)])); print(st,f'{time.time()-t0:.0f}s',fr[-1][0].max().round(2),fr[-1][3].max().round(2),flush=True)
S=np.zeros((1024,1024,4),np.float32); S[...,1]=.5; SEQ=[]
for i,(A,t,df,h) in enumerate(fr):
    m=A>.01; xs=np.where(m.any(1))[0]; ys=np.where(m.any(0))[0]; cx=(A.sum(1)*np.arange(N)).sum()/A.sum(); cy=(A.sum(0)*np.arange(N)).sum()/A.sum(); R=max(cx-xs[0],xs[-1]-cx,cy-ys[0],ys[-1]-cy)+2; R=min(R,N*.62); SEQ.append([at[i]/77,R/N,cy/N])
    u=(np.arange(256)+.5)/128-1; gy,gx=np.meshgrid(-u*R+cy,u*R+cx,indexing='ij'); q=np.stack([gx,gy]); up=lambda f,o=3,cv=0.: nd.map_coordinates(f,q,order=o,mode='constant',cval=cv); rr=np.hypot(*np.meshgrid(u,u)); e=np.clip((1-rr)/.14,0,1); e=e*e*(3-2*e)
    a=np.clip(up(A),0,1)*e; y,x=divmod(i,4); C=S[y*256:y*256+256,x*256:x*256+256]; C[...,3]=a; C[...,0]=np.clip(up(t),0,1)*1.0; C[...,1]=np.clip(.5+.5*up(df)*1.6,0,1); C[...,2]=np.clip(1-np.exp(-up(h)*e),0,1)
if REUSE: S[:768]=np.load(D+'build/fxsheet.npy')[:768]/255.
# --------------------------------------------------------------- marks: holes in plaster and stone, seen straight on
def n2d(n,c,seed,o=4):
    r=np.random.default_rng(seed); s=np.zeros((n,n)); a=1
    for k_ in range(o): g=r.standard_normal((c*2**k_,)*2); s+=a*nd.zoom(g,n/g.shape[0],order=1,mode='grid-wrap',grid_mode=True)[:n,:n]; a*=.6
    return s/s.std()
u=(np.arange(512)+.5)/256-1; gx,gy=np.meshgrid(u,u); rr=np.hypot(gx,gy); th=np.arctan2(gy,gx)
def cell(i,row,rgba): C=np.stack([nd.zoom(c_,.25,order=1,grid_mode=True,mode='nearest') for c_ in rgba],-1); S[768+row*128:768+row*128+128,i*128:i*128+128]=C
for i in range(8):
    r_=np.random.default_rng(40+i); plaster=i<4; ph=r_.uniform(0,7,6); ang=sum(np.cos(k_*th+ph[k_-1])/k_**.7 for k_ in range(1,6)); R0=(.46 if plaster else .34)*(1+.17*ang)+.05*n2d(512,6,60+i); R1=(.15 if plaster else .12)*(1+.10*ang)+.02*n2d(512,10,80+i)
    chip=np.clip((R0-rr)/.018,0,1); hole=np.clip((R1-rr)/.05,0,1); rough=n2d(512,14,90+i); inner=np.clip((rr-R1)/(np.maximum(R0-R1,.02)),0,1)
    v=(.92 if plaster else .74)*(.58+.42*inner**.6)*(1+.07*rough); rim=np.exp(-((rr-R0)/.022)**2); v=v*(1-hole)+.02*hole; v*=1-.35*np.clip((rr-R0+.05)/.05,0,1)*chip                                # a thin shaded step at the broken edge
    soot=np.exp(-(rr/.30)**2)*.5*(rr>R1); halo=np.exp(-(rr/.52)**2)*np.clip(1-rr,0,1)*(.30+.10*n2d(512,9,70+i)); cr=np.zeros_like(rr)
    for k_ in range(3 if plaster else 2):
        a_=r_.uniform(0,6.28); L=r_.uniform(.62,.95); t_=gx*np.cos(a_)+gy*np.sin(a_); s_=-gx*np.sin(a_)+gy*np.cos(a_)+.05*np.sin(t_*9+k_)+.02*np.sin(t_*23); cr=np.maximum(cr,np.clip(1-np.abs(s_)/(.012*(1.2-t_/L)+1e-3),0,1)*(t_>0)*(t_<L))
    a=np.maximum(chip*.93,np.maximum(halo*.55,cr*.55)*(1-chip)); a=np.maximum(a,hole); val=np.where(chip>.5,v*(1-.45*soot),.10); a*=np.clip((1-rr)/.1,0,1); cell(i,0,(np.clip(val,0,1),np.full_like(rr,.5),0*rr,np.clip(a,0,1)))
for i in range(4):                                                                             # chips of stone, faceted
    r_=np.random.default_rng(7+i); m=r_.integers(5,8); an=np.sort(r_.uniform(0,6.28,m)); re=r_.uniform(.45,.9,m); ins=np.min([re[j]-(gx*np.cos(an[j])+gy*np.sin(an[j])) for j in range(m)],0); f=np.where(gx*np.cos(an[0])+gy*np.sin(an[0])>.1,.95,np.where(gx*np.cos(an[2])+gy*np.sin(an[2])>.05,.62,.78)); a=np.clip(ins/.05,0,1)*(rr<.98); cell(i,1,(f*(1+.06*n2d(512,12,i)),np.full_like(rr,.5),0*rr,a))
cl=n2d(512,4,33,5); a=np.clip(1.15-rr*1.25+cl*.16,0,1)**1.4*np.clip((1-rr)/.25,0,1); cell(4,1,(np.clip(.72+.10*cl-.12*gy,0,1),np.clip(.5+gx*.35,0,1),0*rr,np.clip(a*.8,0,1)))      # a soft puff of dust
a=np.clip(1-rr,0,1)**1.6; cell(5,1,(0*rr+.9,0*rr+.5,0*rr,a))
an=n2d(512,4,77,5); lon=np.stack([(th/(2*np.pi)+.5)*511,np.clip(rr,0,1)*60]); st_=nd.map_coordinates(n2d(512,16,78,3),lon,order=1,mode='wrap'); st_=nd.gaussian_filter(st_,2); e_=np.clip(1.02-rr*(1.12-.16*st_)+.05*an,0,1)
a=np.clip(e_**1.5*.95,0,1)*np.clip((1-rr)/.2,0,1); cell(6,1,(np.clip(.16+.10*an*(rr>.25)+.25*rr,0,1),0*rr+.5,0*rr,a))                                                    # soot thrown outward by a blast
B=S.copy(); al=B[...,3:4]; B[...,:3]=np.where(al>.004,B[...,:3],[.7,.5,0]); im=(np.clip(B,0,1)*255+.5).astype(np.uint8); np.save(D+'build/fxsheet.npy',im)
out=[]
for n_,p,q_ in (('c',im[...,:3],74),('a',im[...,3],72)):
    b=io.BytesIO(); Image.fromarray(p).save(b,'WEBP',quality=q_,method=6); out.append(b.getvalue()); print(n_,len(out[-1]))
old=D+'game/src/render/fxsheet.js'; R_=SEQ[-1][1] if SEQ else 1; TAB=json.loads(open(old).read().split('SHEET_SEQ = ')[1].strip().rstrip(';')) if REUSE else [[round(float(v_),3) for v_ in (a_,b_/R_,(c_-SEQ[0][2])/R_*.5)] for a_,b_,c_ in SEQ]; open(D+'game/src/render/fxsheet.js','w').write("// Smoke and fire of one blast (12 frames of our own fluid simulation), eight marks a shot leaves, stone chips, dust: made by\n// tools/range/fxsheet.py, no outside material. COLOR: R light from above, G from the right minus from the left, B heat. ALPHA: density.\n"+''.join(f"export const SHEET_{k_} = 'data:image/webp;base64,{base64.b64encode(o_).decode()}';\n" for k_,o_ in zip(('COLOR','ALPHA'),out))+'/** Per frame: when in the blast life (0..1), size against the last frame, rise in sizes of the last frame. */\nexport const SHEET_SEQ = '+repr(TAB)+';\n')
f=im/255.; bg=np.array([.45,.5,.55]); L=f[...,0:1]*np.array([.75,.74,.74])+(f[...,1:2]-.5)*np.array([.7,.62,.5]); fire=np.clip(f[...,2:3]*np.array([3.2,1.5,.45])-[0,.1,.05],0,1); col=np.clip(L*.8*(1-f[...,2:3])+fire,0,1); Image.fromarray((np.clip(bg*(1-f[...,3:])+col*f[...,3:],0,1)*255).astype(np.uint8)).save(D+'build/v.jpg',quality=92); print(time.time()-t0)
