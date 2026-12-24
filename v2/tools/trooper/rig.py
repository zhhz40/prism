# The one skeleton: joint frames, the bind (rifle ready) pose, two-bone IK. Same conventions as src/render/trooper.js:
# game space = feet at y 0, facing -z, right hand = +x; every limb bone runs down its own -y.
import numpy as np
BONES=['hips','spine','chest','neck','head','clavL','uarmL','farmL','ftwL','handL','clavR','uarmR','farmR','ftwR','handR','gun','thighL','shinL','footL','toeL','thighR','shinR','footR','toeR']
IX={b:i for i,b in enumerate(BONES)}
PARENT=['','hips','spine','chest','neck','chest','clavL','uarmL','farmL','farmL','chest','clavR','uarmR','farmR','farmR','chest','hips','thighL','shinL','footL','hips','thighR','shinR','footR']
def nrm(v): v=np.asarray(v,float); return v/np.linalg.norm(v)
def eul(x,y,z,order='YXZ'):
    cx,sx,cy,sy,cz,sz=np.cos(x),np.sin(x),np.cos(y),np.sin(y),np.cos(z),np.sin(z)
    X=np.array([[1,0,0],[0,cx,-sx],[0,sx,cx]]);Y=np.array([[cy,0,sy],[0,1,0],[-sy,0,cy]]);Z=np.array([[cz,-sz,0],[sz,cz,0],[0,0,1]])
    M={'X':X,'Y':Y,'Z':Z}; return M[order[0]]@M[order[1]]@M[order[2]]
def ik2(o,t,p,l1,l2,flip):
    o,t,p=map(lambda a:np.asarray(a,float),(o,t,p)); d=t-o; L=np.linalg.norm(d); d=d/L
    dc=np.clip(L,abs(l1-l2)+.03,(l1+l2)*.998); e=nrm(p-p.dot(d)*d)
    ca=np.clip((l1*l1+dc*dc-l2*l2)/(2*l1*dc),-1,1); sa=np.sqrt(1-ca*ca); f=1 if flip else -1
    vy=-(d*ca+e*sa); vz=(e*ca-d*sa)*f; vx=np.cross(vy,vz); A=np.stack([vx,vy,vz],1)
    flex=np.pi-np.arccos(np.clip((l1*l1+l2*l2-dc*dc)/(2*l1*l2),-1,1)); c,s=np.cos(flex*f),np.sin(flex*f)
    B=A@np.array([[1,0,0],[0,c,-s],[0,s,c]]); mid=o+A@np.array([0,-l1,0]); return A,B,mid,mid+B@np.array([0,-l2,0])
def frame_y(y,z): # -y along the limb given; z hint
    vy=nrm(y); vz=np.asarray(z,float); vz=nrm(vz-vz.dot(vy)*vy); return np.stack([np.cross(vy,vz),vy,vz],1)
def M4(R,p): M=np.eye(4); M[:3,:3]=R; M[:3,3]=p; return M
