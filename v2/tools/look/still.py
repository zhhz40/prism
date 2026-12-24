# still.py yard.png table.png out.webp [W]: the yard out of focus behind the sharp table (see table.py)
import sys, numpy as np
from PIL import Image, ImageFilter, ImageEnhance
yard,table,out=sys.argv[1:4]; W=int(sys.argv[4]) if len(sys.argv)>4 else 1408; H=round(W/2.2)
y=Image.open(yard).convert('RGB').resize((W,H),Image.LANCZOS); t=Image.open(table).convert('RGBA').resize((W,H),Image.LANCZOS)
a=np.asarray(y).astype(np.float32)/255; lin=a**2.2
def lens(img,r):   # a round opening, not a smear: bright spots stay round
    n=int(r)*2+1; yy,xx=np.mgrid[-int(r):int(r)+1,-int(r):int(r)+1]; k=((xx**2+yy**2)<=r*r).astype(np.float32); k/=k.sum()
    p=int(r); q=np.pad(img,((p,p),(p,p),(0,0)),mode='edge'); f=np.zeros_like(img)
    for i in range(3):
        K=np.zeros(q.shape[:2],np.float32); K[:n,:n]=k; K=np.roll(K,(-p,-p),(0,1)); f[...,i]=np.fft.irfft2(np.fft.rfft2(q[...,i])*np.fft.rfft2(K),q.shape[:2])[p:-p,p:-p]
    return np.clip(f,0,None)
b=lens(lin**1.25,W/1408*5.5)**(1/1.25)
g=b.mean(2,keepdims=True); b=g+(b-g)*.92; b*=np.array([1.03,1.0,.95],np.float32)*.9
o=np.clip(b,0,1)**(1/2.2); T=np.asarray(t).astype(np.float32)/255; al=T[...,3:]; o=T[...,:3]*al+o*(1-al)
im=Image.fromarray((np.clip(o,0,1)*255).astype(np.uint8)); im.save(out,'WEBP',quality=80,method=6) if out.endswith('webp') else im.save(out)
