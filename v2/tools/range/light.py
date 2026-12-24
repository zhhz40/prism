# light.py [samples] : the light of the yard as bake.py makes it (build/sun.npy, build/ind.npy), without Blender. light.c does the
# tracing on one core in a few minutes; bake.py (Cycles) stays the reference. Measured against it on the same yard: sun 0.3 % darker
# (correlation .993), sky + bounce light 3 % brighter (correlation .950, at 8 samples).
import sys,os,subprocess,struct,time; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
import numpy as np
from PIL import Image
from layout import fit
from kit import *
D=os.environ['PT_WORK'].rstrip('/')+'/'; B=D+'build/'; T_=B+'tex/'; SPP=int(sys.argv[1]) if len(sys.argv)>1 else 64; TW=512
SUN=np.array([-.42,.743,.52]); SUN/=np.linalg.norm(SUN); SK=3.6/np.pi; COL=np.array([1.0,.91,.78]); lin=lambda a:np.where(a<=.04045,a/12.92,((a+.055)/1.055)**2.4)
K,pos=fit(2048); S=2048; mats=sorted({c.mat for c in K.charts}); rows=[]
for c in K.charts:
    x,y,w,h,lo,hi=c.r; sx=(w-1)/max(hi[0]-lo[0],1e-6); sy=(h-1)/max(hi[1]-lo[1],1e-6)
    for pts,uv,tint,_ in c.f:
        P=[c.o+c.u*a+c.v*b for a,b in pts]; L=[((x+.5+(a-lo[0])*sx)/S,(y+.5+(b-lo[1])*sy)/S) for a,b in pts]
        for k in range(1,len(pts)-1): rows.append(np.concatenate([P[0],P[k],P[k+1],uv[0],uv[k],uv[k+1],L[0],L[k],L[k+1],c.n,tint,[mats.index(c.mat)]]))
R=np.array(rows,np.float64); sky=np.load(B+'sky.npy').reshape(128,8,256,8,3).mean((1,3)).astype(np.float32); tex=[]
for m in mats:
    im=Image.open(T_+m+'.png'); im=im.convert('RGBA'); a=np.asarray(im.resize((TW,TW),Image.BOX)).astype(np.float32)/255; a=a.copy(); a[...,:3]=lin(a[...,:3]); tex.append(a[::-1])                    # row 0 = v 0
cut=np.zeros(32,np.int32); cut[mats.index('leaves')]=1; q=B+'light.in'
with open(q,'wb') as f:
    f.write(struct.pack('4i',len(R),len(mats),TW,0)); f.write(cut.tobytes()); f.write(SUN.astype(np.float32).tobytes()); f.write((COL*SK).astype(np.float32).tobytes()); f.write(sky.tobytes())
    rec=np.zeros(len(R),dtype=[('f','<f4',27),('m','<i4')]); rec['f']=R[:,:27]; rec['m']=R[:,27].astype(np.int32); f.write(rec.tobytes()); f.write(np.array(tex,np.float32).tobytes())
exe=B+'light'; subprocess.run(['cc','-O3','-march=native','-ffast-math','-o',exe,HERE+'/light.c','-lm'],check=True); print(len(R),'triangles',flush=True)
for what,size,n in (('sun',2048,max(8,SPP//4)),('ind',1024,SPP)):
    t=time.time(); subprocess.run(['nice','-n','19',exe,q,B+'light.out',str(size),str(n),what],check=True); a=np.fromfile(B+'light.out',np.float32).reshape(size,size,4); np.save(B+what+'.npy',a[...,:3].astype(np.float16)); print(what,size,n,'samples',round(time.time()-t,1),'s',flush=True)
np.save(B+'cov.npy',np.ones((1024,1024),bool)); os.remove(q); os.remove(B+'light.out')
