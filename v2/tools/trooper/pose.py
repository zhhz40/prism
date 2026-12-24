# Poses the MakeHuman body into the bind pose (rifle at the shoulder, chest square, feet a little apart) and
# writes out/body.npz: posed verts/faces of the body and of the smooth 'tights' proxy, game-bone weights, bind frames.
import sys,os; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
import numpy as np, mh
from rig import *
SOLE=.028
V,F,G,J,W,sk=mh.load(1.795); V[:,1]+=SOLE; J={k:v+[0,SOLE,0] for k,v in J.items()}
jh=lambda b:J[sk['bones'][b]['head']]; jt=lambda b:J[sk['bones'][b]['tail']]
# ---- rest frames of the game bones on the MakeHuman rest pose
rest={}
rest['hips']=M4(np.eye(3),[0,jh('upperleg01.L')[1]+.02,0.0]); rest['spine']=M4(np.eye(3),jh('spine04')); rest['chest']=M4(np.eye(3),jh('spine02')); rest['neck']=M4(np.eye(3),jh('neck01')); rest['head']=M4(np.eye(3),jh('head'))
for s,S in ((-1,'L'),(1,'R')):
    sh,el,wr=jh('upperarm01.'+S),jh('lowerarm01.'+S),jh('wrist.'+S); kn=jh('finger3-1.'+S)
    rest['clav'+S]=M4(np.eye(3),jh('clavicle.'+S))
    # elbow bulges backwards: bone +z = towards the pole (elbow) for arms
    mid=sh+(wr-sh)*np.dot(el-sh,wr-sh)/np.dot(wr-sh,wr-sh); pole=nrm(el-mid)
    rest['uarm'+S]=M4(frame_y(sh-el,pole),sh); rest['farm'+S]=M4(frame_y(el-wr,pole),el)
    # hand: -y towards the knuckles, z = out of the back of the hand
    a,b=jh('finger2-1.'+S),jh('finger5-1.'+S); n=np.cross(a-wr,b-wr)*(1 if s<0 else -1); n=nrm(n)
    if n[1]>0: n=-n   # palm looks down/inwards at rest
    rest['hand'+S]=M4(frame_y(wr-kn,-n),wr); rest['ftw'+S]=M4(rest['farm'+S][:3,:3],(el+wr)/2)
    hp,k,an=jh('upperleg01.'+S),jh('lowerleg01.'+S),jh('foot.'+S); tb=(jh('toe1-1.'+S)+jh('toe3-1.'+S))/2
    kz=nrm(np.cross(np.cross([0,0,1.],hp-an),hp-an)); kz=kz if kz[2]>0 else -kz
    rest['thigh'+S]=M4(frame_y(hp-k,[0,0,1]),hp); rest['shin'+S]=M4(frame_y(k-an,[0,0,1]),k)
    d=tb-an; d[1]=0; rest['foot'+S]=M4(np.stack([np.cross([0,1,0],-nrm(d)),[0,1,0],-nrm(d)],1),an); rest['toe'+S]=M4(rest['foot'+S][:3,:3],[tb[0],.03+SOLE,tb[2]])
L=lambda a,b:np.linalg.norm(rest[a][:3,3]-rest[b][:3,3])
len_=dict(uarm=L('uarmL','farmL'),farm=L('farmL','handL'),thigh=L('thighL','shinL'),shin=L('shinL','footL'))
# ---- bind pose
bind={k:rest[k].copy() for k in ('hips','spine','chest','neck','head')}
bind['head'][:3,:3]=eul(-.05,0,0); 
GY,GP=.33,0.0; Rg=eul(GP,GY,-.05); Pg=np.array([.062,1.462,-.355]); bind['gun']=M4(Rg,Pg)
def gun(p): return Pg+Rg@np.array(p,float)
clav={'L':eul(0,-.30,-.02),'R':eul(0,.10,-.06)}
HAND={ # wrist point, finger direction, palm normal (gun space)
 'R':dict(w=(.030,-.052,.142),f=(-.10,-.36,-.93),n=(-.97,-.05,.2)),
 'L':dict(w=(-.052,-.078,-.105),f=(.42,.30,-.86),n=(.62,.74,.24))}
pole={'L':(-.45,-.85,.15),'R':(.72,-.62,.28)}
for s,S in ((-1,'L'),(1,'R')):
    bind['clav'+S]=M4(clav[S],rest['clav'+S][:3,3]); T=bind['clav'+S]@np.linalg.inv(rest['clav'+S]); sh=(T@np.append(rest['uarm'+S][:3,3],1))[:3]
    h=HAND[S]; w=gun(h['w']); A,B,el,wr=ik2(sh,w,pole[S],len_['uarm'],len_['farm'],True); print(S,'reach',np.linalg.norm(w-sh),'of',len_['uarm']+len_['farm'],'miss',np.linalg.norm(w-wr))
    bind['uarm'+S]=M4(A,sh); bind['farm'+S]=M4(B,el); Rh=frame_y(-(Rg@np.array(h['f'])),-(Rg@np.array(h['n']))); bind['hand'+S]=M4(Rh,wr)
    # half of the hand's twist about the forearm
    q=B.T@Rh; tw=np.arctan2(q[0,2]-q[2,0],q[0,0]+q[2,2]); c,sn=np.cos(tw/2),np.sin(tw/2); print(S,'twist',np.degrees(tw)); bind['ftw'+S]=M4(B@np.array([[c,0,sn],[0,1,0],[-sn,0,c]]),(el+wr)/2)
    hp=rest['thigh'+S][:3,3]; an=np.array([s*.150,rest['foot'+S][1,3],hp[2]+.012]); drop=.0
    A,B,k,an2=ik2(hp,an,(s*.12,0,-1),len_['thigh'],len_['shin'],False); print('leg',np.linalg.norm(an-hp),len_['thigh']+len_['shin'])
    bind['thigh'+S]=M4(A,hp); bind['shin'+S]=M4(B,k); Rf=eul(0,-s*.14,0); bind['foot'+S]=M4(Rf,an2); t=np.linalg.inv(rest['foot'+S])@rest['toe'+S]; bind['toe'+S]=bind['foot'+S]@t
# ---- per MakeHuman bone transforms
def D(b): return bind[b]@np.linalg.inv(rest[b])
def mix(a,b,t):  # blend two rigid transforms of a limb about the same joint
    X=(1-t)*a+t*b; U,_,Vt=np.linalg.svd(X[:3,:3]); X[:3,:3]=U@Vt; return X
T={}; GB={}
def curl(S,chain,ang,parentT):
    P=parentT; 
    for (b,a,ax) in zip(chain,ang[0],ang[1]):
        o=jh(b+'.'+S); X=np.eye(4); c,s=np.cos(a),np.sin(a); k=nrm(ax); K=np.array([[0,-k[2],k[1]],[k[2],0,-k[0]],[-k[1],k[0],0]]); Rr=np.eye(3)+s*K+(1-c)*K@K
        X[:3,:3]=Rr; X[:3,3]=o-Rr@o; P=P@X; T[b+'.'+S]=P
CURL={'R':{2:(.30,.55,.35),3:(1.05,1.25,.7),4:(1.15,1.3,.7),5:(1.2,1.3,.7)},'L':{2:(.55,.75,.45),3:(.65,.85,.5),4:(.7,.9,.55),5:(.75,.95,.6)}}
for S in 'LR':
    hD=D('hand'+S); wr=rest['hand'+S][:3,3]; n=-rest['hand'+S][:3,2]
    T['wrist.'+S]=hD
    for i in range(1,5): T['metacarpal%d.%s'%(i,S)]=hD
    for fi in range(2,6):
        d=nrm(jt('finger%d-3.%s'%(fi,S))-jh('finger%d-1.%s'%(fi,S))); ax=np.cross(d,n)
        curl(S,['finger%d-%d'%(fi,k) for k in (1,2,3)],(CURL[S][fi],[ax]*3),hD)
    d=nrm(jt('finger1-3.'+S)-jh('finger1-1.'+S)); across=nrm(jh('finger5-1.'+S)-jh('finger2-1.'+S)); 
    ax=nrm(np.cross(d,n*.9+across*.45)); curl(S,['finger1-1','finger1-2','finger1-3'],((.30,.35,.45) if S=='R' else (.05,.15,.25),[ax]*3),hD)
    T['clavicle.'+S]=D('clav'+S); T['shoulder01.'+S]=mix(D('clav'+S),D('uarm'+S),.3); T['upperarm01.'+S]=mix(D('clav'+S),D('uarm'+S),.86); T['upperarm02.'+S]=D('uarm'+S)
    T['upperarm01.'+S][:3,3]=bind['uarm'+S][:3,3]-T['upperarm01.'+S][:3,:3]@rest['uarm'+S][:3,3]; T['shoulder01.'+S][:3,3]=bind['uarm'+S][:3,3]-T['shoulder01.'+S][:3,:3]@rest['uarm'+S][:3,3]
    T['lowerarm01.'+S]=D('farm'+S); T['lowerarm02.'+S]=D('ftw'+S)
    T['upperleg01.'+S]=mix(np.eye(4),D('thigh'+S),.9); T['upperleg02.'+S]=D('thigh'+S); T['lowerleg01.'+S]=T['lowerleg02.'+S]=D('shin'+S); T['foot.'+S]=D('foot'+S); T['pelvis.'+S]=np.eye(4)
    GB.update({'wrist.'+S:'hand'+S,'clavicle.'+S:'clav'+S,'shoulder01.'+S:'clav'+S,'upperarm01.'+S:'uarm'+S,'upperarm02.'+S:'uarm'+S,'lowerarm01.'+S:'farm'+S,'lowerarm02.'+S:'ftw'+S,'upperleg01.'+S:'thigh'+S,'upperleg02.'+S:'thigh'+S,'lowerleg01.'+S:'shin'+S,'lowerleg02.'+S:'shin'+S,'foot.'+S:'foot'+S,'pelvis.'+S:'hips'})
GB.update({'root':'hips','spine05':'hips','spine04':'spine','spine03':'spine','spine02':'chest','spine01':'chest','neck01':'neck','neck02':'neck','neck03':'neck','head':'head'})
def up(b,table):
    while b not in table: b=sk['bones'][b]['parent']; 
    return table[b]
for b in ('root','spine05','spine04','spine03','spine02','spine01','neck01'): T[b]=np.eye(4)
T['neck02']=mix(np.eye(4),D('head'),.5); T['neck03']=T['head']=D('head')
def gb(b):
    if b.startswith('toe'): return 'toe'+b[-1]
    if b.startswith('finger') or b.startswith('metacarpal'): return 'hand'+b[-1]
    return up(b,GB)
N=len(V); wt=np.zeros((N,len(BONES))); P=np.zeros((N,3)); tot=np.zeros(N); H=np.c_[V,np.ones(N)]
for b,l in W.items():
    if not l: continue
    idx=np.array([int(a[0]) for a in l]); w=np.array([a[1] for a in l]); 
    M=up(b,T) if not b.startswith('toe') else T['foot.'+b[-1]]
    P[idx]+=w[:,None]*(H[idx]@M.T)[:,:3]; tot[idx]+=w; wt[idx,IX[gb(b)]]+=w
ok=tot>1e-6; P[ok]/=tot[ok][:,None]; wt[ok]/=tot[ok][:,None]; P[~ok]=V[~ok]
sel=lambda g:np.array([f for f,q in zip(F,G) if q==g])
np.savez(HERE+'/../out/body.npz',V=P,rest=V,body=sel('body'),tights=sel('helper-tights'),W=wt,bind=np.stack([bind[b] for b in BONES]),BONES=BONES)
import json; json.dump({'bones':BONES,'parent':PARENT,'len':len_,'bind':{b:bind[b].round(6).tolist() for b in BONES}},open(HERE+'/../out/bind.json','w'))
for b in BONES: print(b,bind[b][:3,3].round(3))
