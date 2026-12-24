# Occlusion from an earlier, rougher bake of the same mesh, looked up by place and surface: ao_move.py <from folder> <to folder>
import sys,numpy as np
from scipy.spatial import cKDTree
A,B=sys.argv[1:3]; L=lambda o,n:np.load(o+'/b_%s.npy'%n).astype(np.float32)
pa,sa,aa=L(A,'pos'),np.rint(L(A,'slot')[...,0]*16).astype(int)-1,L(A,'ao')[...,0]; pb,sb=L(B,'pos'),np.rint(L(B,'slot')[...,0]*16).astype(int)-1
print(pa.min(),pa.max(),pb.min(),pb.max(),(sa>=0).mean(),(sb>=0).mean())
out=np.ones(sb.shape,np.float32)*.9; st=2 if sb.shape[0]>1024 else 1; g=np.zeros(sb.shape,bool); g[::st,::st]=True; 
for s in range(16):
    m=sa==s; q=sb[::st,::st]==s
    if not m.any() or not q.any(): continue
    t=cKDTree(pa[m]); v=aa[m]; d,i=t.query(pb[::st,::st][q],k=min(24,int(m.sum())),workers=1); w=np.exp(-(d/.010)**2)+1e-6*np.exp(-d/.02)+1e-12
    r=out[::st,::st]; r[q]=(v[i]*w).sum(1)/w.sum(1); print(s,int(m.sum()),int(q.sum()),'mean dist',float(d[:,0].mean()),'ao',float(r[q].mean()),flush=True)
o=out[::st,::st]; np.save(B+'/b_ao.npy',np.repeat(o[...,None],4,-1))
