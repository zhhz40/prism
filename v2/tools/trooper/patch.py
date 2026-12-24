# Panels as height fields over a curved base: one function gives the detailed sheet (for baking); its light twin comes from decimation.
import numpy as np
from bl import *
def rbox(u,v,cx,cy,w,h,r):
    qx=np.abs(u-cx)-w/2+r; qy=np.abs(v-cy)-h/2+r
    return r-np.hypot(np.maximum(qx,0),np.maximum(qy,0))-np.minimum(np.maximum(qx,qy),0)
def disc(u,v,cx,cy,r): return r-np.hypot(u-cx,v-cy)
def seg(u,v,a,b,r):
    a,b=np.array(a,float),np.array(b,float); d=b-a; t=np.clip(((u-a[0])*d[0]+(v-a[1])*d[1])/d.dot(d),0,1); return r-np.hypot(u-a[0]-t*d[0],v-a[1]-t*d[1])
def bev(s,r): x=np.clip(s/r,0,1); return np.sqrt(np.maximum(0,1-(1-x)**2))
def step(s,w=.0012): x=np.clip(s/w*.5+.5,0,1); return x*x*(3-2*x)
def groove(d,w=.0022): return np.exp(-(d/w)**2)
def smax(a,b,k): h=np.clip(.5+.5*(a-b)/k,0,1); return b+(a-b)*h+k*h*(1-h)
def smin(a,b,k): return -smax(-a,-b,k)
def gblur(A,sg,wrap=False):
    n=int(max(1,sg*3)); k=np.exp(-.5*(np.arange(-n,n+1)/sg)**2); k/=k.sum()
    for ax in (0,1):
        A=np.apply_along_axis(lambda r:np.convolve(np.pad(r,n,mode='wrap' if (wrap and ax==0) else 'edge'),k,'valid'),ax,A)
    return A
def interp(T,x0,x1,y0,y1,wrap=False):
    nx,ny=T.shape[:2]
    def f(u,v):
        a=(u-x0)/(x1-x0)*(nx-1); b=np.clip((v-y0)/(y1-y0)*(ny-1),0,ny-1.001); 
        if wrap: a=np.mod(a,nx-1)
        a=np.clip(a,0,nx-1.001); i=a.astype(int); j=b.astype(int); a=a-i; b=b-j
        if T.ndim==3: a=a[...,None]; b=b[...,None]
        return (T[i,j]*(1-a)+T[i+1,j]*a)*(1-b)+(T[i,j+1]*(1-a)+T[i+1,j+1]*a)*b
    return f
def patch(name,rng,res,sdf,base,h,scale=(1,1),drop=.003,mat=None):
    """rng=(u0,u1,v0,v1); scale = metres per unit of u and v; sdf in metres (>0 inside); base(u,v)->point; h(u,v,s)->metres along the normal"""
    u0,u1,v0,v1=rng; ru,rv=res/scale[0],res/scale[1]
    nu,nv=max(2,int((u1-u0)/ru)),max(2,int((v1-v0)/rv)); U,V=np.meshgrid(np.linspace(u0,u1,nu+1),np.linspace(v0,v1,nv+1),indexing='ij')
    S=sdf(U,V); gu,gv=np.gradient(S,(u1-u0)/nu,(v1-v0)/nv); g2=(gu/scale[0])**2+(gv/scale[1])**2+1e-9
    out=S<0; k=np.where(out,-S/g2,0); k=np.where(np.abs(k)>2.2*res/np.sqrt(g2),0,k)
    U2=U+k*gu/scale[0]**2; V2=V+k*gv/scale[1]**2; S2=sdf(U2,V2)
    H=h(U2,V2,np.maximum(S2,0)); H=np.where(out,-drop,H)
    e=.0008; P=base(U2,V2); du=(base(U2+e/scale[0],V2)-base(U2-e/scale[0],V2)); dv=(base(U2,V2+e/scale[1])-base(U2,V2-e/scale[1]))
    N=np.cross(du,dv); N/=np.linalg.norm(N,axis=-1,keepdims=True)+1e-12
    ins=S>0; c=ins[:-1,:-1]|ins[1:,:-1]|ins[:-1,1:]|ins[1:,1:]
    id=np.arange((nu+1)*(nv+1)).reshape(nu+1,nv+1); I,J=np.nonzero(c)
    F=np.stack([id[I,J],id[I+1,J],id[I+1,J+1],id[I,J+1]],1); used=np.unique(F); mp=-np.ones(id.size,int); mp[used]=np.arange(len(used))
    return name,(P+N*H[...,None]).reshape(-1,3)[used],mp[F],(U2.ravel()[used],V2.ravel()[used])
