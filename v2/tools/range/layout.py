# layout.py - light map layout of all charts (one plane each) and their arrays
import numpy as np, math
from place import build
from kit import *
def layout(S=2048,scale=1.0,pad=2):
    K=build(); items={}
    for i,c in enumerate(K.charts):
        P=np.array([p for f in c.f for p in f[0]]); lo,hi=P.min(0),P.max(0); k=c.key if getattr(c,'key',None) else i; c.key=k
        if k in items: items[k]=(np.minimum(items[k][0],lo),np.maximum(items[k][1],hi),max(items[k][2],c.dens))
        else: items[k]=(lo,hi,c.dens)
    R=[]
    for k,(lo,hi,d) in items.items():
        w=max(2,math.ceil((hi[0]-lo[0])*d*scale)+1); h=max(2,math.ceil((hi[1]-lo[1])*d*scale)+1); w+=w%2; h+=h%2; R.append([k,w,h,lo,hi])
    R.sort(key=lambda r:(-r[2],-r[1])); shelves=[]; y=0; pos={}
    for k,w,h,lo,hi in R:                                                     # shelves, best fit
        W2,H2=w+pad,h+pad; best=None
        for s in shelves:
            if s[1]>=H2 and s[2]+W2<=S and (best is None or s[1]<best[1]) and (H2>s[1]*.6 or s[1]<14): best=s
        if best is None:
            if y+H2>S: 
                for s in shelves:
                    if s[1]>=H2 and s[2]+W2<=S and (best is None or s[1]<best[1]): best=s
                if best is None: return None
            else: best=[y,H2,0]; shelves.append(best); y+=H2
        pos[k]=(best[2],best[0],w,h,lo,hi); best[2]+=W2
    for c in K.charts: c.r=pos[c.key]
    return K,pos,y
def fit(S=2048):
    lo,hi=.3,2.0; best=None
    for _ in range(9):
        m=(lo+hi)/2; r=layout(S,m)
        if r: best=(m,r); lo=m
        else: hi=m
    print('light map scale',round(best[0],3),'used rows',best[1][2],flush=True); return best[1][0],best[1][1]
def arrays(K,S=2048):
    """per material: verts (n,3), normals, uv, lm uv, tint, tris; also the polygon list for Blender"""
    out={}
    for c in K.charts:
        o=out.setdefault(c.mat,dict(p=[],n=[],uv=[],lm=[],t=[],i=[],poly=[])); x,y,w,h,lo,hi=c.r; sx=(w-1)/max(hi[0]-lo[0],1e-6); sy=(h-1)/max(hi[1]-lo[1],1e-6)
        for pts,uv,tint,norms in c.f:
            b=len(o['p'])
            for j,(a,q) in enumerate(pts):
                o['p'].append(c.o+c.u*a+c.v*q); o['n'].append(c.n if norms is None else norms[j]); o['uv'].append(uv[j]); o['lm'].append(((x+.5+(a-lo[0])*sx)/S,(y+.5+(q-lo[1])*sy)/S)); o['t'].append(tint)
            n=len(pts); o['poly'].append(list(range(b,b+n)))
            # ear clipping is not needed: fans, except hollow shapes, which the parts avoid
            for k in range(1,n-1): o['i'].append((b,b+k,b+k+1))
    for m,o in out.items():
        for k in ('p','n','uv','lm','t'): o[k]=np.array(o[k],np.float64)
        o['i']=np.array(o['i'],np.int64); print(m,len(o['p']),'verts',len(o['i']),'tris',flush=True)
    return out
