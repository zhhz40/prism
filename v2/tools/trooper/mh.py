# MakeHuman base mesh (CC0): young, fit man; returns verts in game space (metres), faces, joints, weights by bone name.
import numpy as np, json, os
R=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../dl/mh/repo/makehuman/data/')
def load(height=1.80, sets=(('universal-male-young-averagemuscle-averageweight',.45),('universal-male-young-maxmuscle-averageweight',.55),('caucasian-male-young',1))):
    V=[];F=[];G=[];g=''
    for l in open(R+'3dobjs/base.obj'):
        if l.startswith('v '): V.append([float(x) for x in l.split()[1:4]])
        elif l.startswith('g '): g=l.split()[1]
        elif l.startswith('f '): F.append([int(x.split('/')[0])-1 for x in l.split()[1:]]); G.append(g)
    V=np.array(V)
    for n,w in sets:
        for l in open(R+'targets/macrodetails/'+n+'.target'):
            if l[0]=='#' or not l.strip(): continue
            a=l.split(); V[int(a[0])]+=w*np.array([float(x) for x in a[1:4]])
    body=[f for f,q in zip(F,G) if q=='body']; ids=sorted({i for f in body for i in f})
    lo,hi=V[ids][:,1].min(),V[ids][:,1].max(); s=height/(hi-lo)
    V=(V-[0,lo,0])*s; V[:,0]*=-1; V[:,2]*=-1
    sk=json.load(open(R+'rigs/default.mhskel')); J={k:V[v].mean(0) for k,v in sk['joints'].items()}
    W=json.load(open(R+'rigs/default_weights.mhw'))['weights']
    return V,F,G,J,W,sk
