# kit.py - the building kit of the range. Pure numpy: every part writes flat faces into planar charts, so the light map
# can be laid out, painted and read back without any unwrapping. Frame of the game: x east, y up, z south, metres.
import numpy as np, math, random
MATS=['paving','setts','plaster','rubble','ashlar','roof','atlas','leaves','planks']
TILE=dict(paving=2.1,setts=2.0,plaster=3.0,rubble=2.2,ashlar=2.4,roof=2.5,planks=1.6)      # metres one picture covers
A_={  # atlas rectangles in metres of the 4 x 4 m sheet: x0,y0,x1,y1 (y down)
 'door':(0.0,.02,2.01,2.98),'gate':(2.05,.0,3.25,2.4),'shut':(3.3,.0,3.92,1.48),'win':(2.05,2.45,3.15,3.95),'bars':(3.3,1.55,3.95,2.2),
 'man':(3.225,2.50,3.925,3.20),'canvas':(.05,3.07,.95,3.95),'iron':(1.08,3.08,1.44,3.44),'galv':(1.58,3.08,1.94,3.44),'white':(1.08,3.58,1.44,3.94),'lamp':(1.58,3.58,1.94,3.94),'grate':(3.2,3.25,3.95,3.6),'sign':(3.2,3.66,3.95,3.98)}
B_={'tree':(0,0,2,2),'crown':(.08,.03,1.88,1.38),'bark':(.845,1.60,.965,1.92),'ivy':(2,0,3,1),'bloom':(3,0,4,1),'rail':(2,1.045,4,1.5),'weed':(2,1.55,4,2)}
def auv(name,u,v):          # u,v 0..1 (v up) inside a named rectangle -> picture coordinates (v up)
    if name in B_: x0,y0,x1,y1=B_[name]; return (x0+(x1-x0)*u)/4,1-(y1-(y1-y0)*v)/2
    x0,y0,x1,y1=A_[name]; return (x0+(x1-x0)*u)/4,1-(y1-(y1-y0)*v)/4
class Chart:
    __slots__=('o','u','v','n','mat','f','box','dens','tag','two','r','rot','key')
class Kit:
    def __init__(s): s.charts=[]; s.rng=random.Random(7); s.dens=14; s.occl=[]
    def chart(s,o,u,v,mat,tag='',dens=None,two=False,n=None):
        c=Chart(); c.o=np.array(o,float); c.u=np.array(u,float); c.v=np.array(v,float); c.n=np.cross(c.u,c.v) if n is None else np.array(n,float); c.mat=mat; c.f=[]; c.dens=dens or s.dens; c.tag=tag; c.two=two; c.r=None; s.charts.append(c); return c
def V(*a): return np.array(a,float)
class Frame:
    """a wall seen from the yard: s to the right... along `su`, t up, d out of the wall towards the yard"""
    def __init__(F,K,o,su,n): F.K=K; F.o=V(*o); F.su=V(*su); F.n=V(*n); F.y=V(0,1,0); F.flip=np.dot(np.cross(F.su,F.y),F.n)<0
    def p(F,s,t,d=0): return F.o+F.su*s+F.y*t+F.n*d
    def sub(F,s,t,d): return Frame(F.K,F.p(s,t,d),F.su,F.n)
    # a face: plane axes chosen so that u x v = outward normal
    def plane(F,s,t,d,facing,mat,tag='',dens=None,two=False):
        ax={'f':(F.su,F.y,F.n),'b':(-F.su,F.y,-F.n),'r':(-F.n,F.y,F.su),'l':(F.n,F.y,-F.su),'t':(F.su,-F.n,F.y),'u':(F.su,F.n,-F.y)}[facing]
        u,v,n=ax
        if np.dot(np.cross(u,v),n)<0: u=-u
        return F.K.chart(F.p(s,t,d),u,v,mat,tag,dens,two)
def poly(c,pts,tint=(1,1,1),uv=None,off=(0,0),rot=False,norms=None):
    """pts: list of (a,b) in the chart's own axes (metres)"""
    if uv is None:
        k=TILE[c.mat]; uv=[((a+off[0])/k,(b+off[1])/k) for a,b in pts]
        if rot: uv=[(b,-a) for a,b in uv]
    c.f.append((pts,uv,tint,norms))
def rect(c,a0,b0,a1,b1,tint=(1,1,1),uv=None,off=(0,0),rot=False):
    if isinstance(uv,str): n=uv; uv=[auv(n,0,0),auv(n,1,0),auv(n,1,1),auv(n,0,1)]
    elif isinstance(uv,tuple) and isinstance(uv[0],str):                                            # ('gate',u0,v0,u1,v1)
        n,u0,v0,u1,v1=uv; uv=[auv(n,u0,v0),auv(n,u1,v0),auv(n,u1,v1),auv(n,u0,v1)]
    poly(c,[(a0,b0),(a1,b0),(a1,b1),(a0,b1)],tint,uv,off,rot)
def facing_rect(F,s0,t0,s1,t1,d,mat,tint=(1,1,1),facing='f',uv=None,tag='',dens=None,two=False,rot=False):
    c=F.plane(0,0,d,facing,mat,tag,dens,two); sg=1 if np.dot(c.u,F.su)>0 else -1
    a0,a1=sorted((s0*sg,s1*sg)); rect(c,a0,t0,a1,t1,tint,uv,rot=rot); return c
def box(F,s0,t0,d0,s1,t1,d1,mat,tint=(1,1,1),faces='flrtu',ch=0,uv=None,tag='',dens=None,rot=False):
    """axis box in a wall frame; ch = chamfer of the front edges (m)"""
    U=lambda: uv
    def side(face,o,sz,m=(0,0,0,0)):
        c=F.plane(*o,face,mat,tag,dens); ref={'f':F.su,'b':F.su,'r':F.n,'l':F.n,'t':F.su,'u':F.su}[face]; ref2={'t':F.n,'u':F.n}.get(face,F.y)
        a=np.dot(c.u,ref); b=np.dot(c.v,ref2); wo=c.o
        A=sorted((m[0]*a,(sz[0]-m[1])*a)); B=sorted((m[2]*b,(sz[1]-m[3])*b)); 
        k=TILE.get(mat); g=(np.dot(wo,c.u),np.dot(wo,c.v))
        rect(c,A[0],B[0],A[1],B[1],tint,U(),off=g,rot=rot)
    w,h,dp=s1-s0,t1-t0,d1-d0
    if 'f' in faces: side('f',(s0,t0,d1),(w,h),(ch,ch,ch if 'u' in faces else 0,ch if 't' in faces else 0))
    if 'b' in faces: side('b',(s0,t0,d0),(w,h))
    if 'l' in faces: side('l',(s0,t0,d0),(dp-ch,h))
    if 'r' in faces: side('r',(s1,t0,d0),(dp-ch,h))
    if 't' in faces: side('t',(s0,t1,d0),(w,dp-ch))
    if 'u' in faces: side('u',(s0,t0,d0),(w,dp-ch))
    if ch:
        def bev(p0,e,q,L):       # p0 corner, e long axis, q across
            u=e; v=q/np.linalg.norm(q); n=np.cross(u,v); c=F.K.chart(p0,u,v,mat,tag,dens); rect(c,0,0,L,np.linalg.norm(q),tint,U(),off=(np.dot(p0,u),np.dot(p0,v)),rot=rot)
        sgn=-1 if F.flip else 1
        E=[('l',F.p(s0,t0,d1-ch),F.p(s0+ch,t0,d1),F.y,h),('r',F.p(s1-ch,t0,d1),F.p(s1,t0,d1-ch),F.y,h)]
        for f,a,b,e,L in E:
            if f in faces:
                if np.dot(np.cross(b-a,e),F.n)>0: bev2(F,a,b-a,e,L,mat,tint,tag,dens,uv)
                else: bev2(F,b,a-b,e,L,mat,tint,tag,dens,uv)
        for f,a,b in (('t',F.p(s0,t1-ch,d1),F.p(s0,t1,d1-ch)),('u',F.p(s0,t0,d1-ch),F.p(s0,t0+ch,d1))):
            if f in faces:
                e=F.su
                if np.dot(np.cross(b-a,e),F.n)>0: bev2(F,a,b-a,e,w,mat,tint,tag,dens,uv)
                else: bev2(F,a+e*w,b-a,-e,w,mat,tint,tag,dens,uv)
def bev2(F,p,q,e,L,mat,tint,tag,dens,uv):
    l=np.linalg.norm(q); u=q/l; c=F.K.chart(p,u,e,mat,tag,dens); rect(c,0,0,l,L,tint,uv,off=(np.dot(p,u),np.dot(p,e)))
def arc(h,seg=10):
    """points of the head of an opening (s,t) from left spring to right spring"""
    s0,t0,s1,t1,r=h; 
    if r<=0: return [(s0,t1),(s1,t1)]
    w=(s1-s0)/2; R=(w*w+r*r)/(2*r); cy=t1-R; cx=(s0+s1)/2; a=math.asin(min(1,w/R)); a=a if r<=w else math.pi-a
    return [(cx+R*math.sin(-a+2*a*i/seg),cy+R*math.cos(-a+2*a*i/seg)) for i in range(seg+1)]
def wall(F,s0,s1,t0,t1,holes=(),mat='plaster',tint=(1,1,1),d=0,tag='wall',dens=None,seg=10):
    """holes: (s0,t0,s1,t1,rise)  rise>0: arched head whose top is t1"""
    c=F.plane(0,0,d,'f',mat,tag,dens); sg=1 if np.dot(c.u,F.su)>0 else -1
    def add(pts):
        q=[(a*sg,b) for a,b in pts]; ar=sum(q[i][0]*q[(i+1)%len(q)][1]-q[(i+1)%len(q)][0]*q[i][1] for i in range(len(q)))
        if abs(ar)<1e-7: return
        poly(c,q if ar>0 else q[::-1],tint)
    S=sorted({s0,s1,*[x for h in holes for x in (h[0],h[2])]}); T=sorted({t0,t1,*[x for h in holes for x in (h[1],h[3])]})
    for i in range(len(S)-1):
        j=0
        while j<len(T)-1:
            m=((S[i]+S[i+1])/2,(T[j]+T[j+1])/2)
            if any(h[0]<m[0]<h[2] and h[1]<m[1]<h[3] for h in holes): j+=1; continue
            k=j+1
            while k<len(T)-1 and not any(h[0]<m[0]<h[2] and h[1]<(T[k]+T[k+1])/2<h[3] for h in holes): k+=1
            add([(S[i],T[j]),(S[i+1],T[j]),(S[i+1],T[k]),(S[i],T[k])]); j=k
    for h in holes:
        if h[4]>0:
            a=arc(h,seg)
            for p,q in zip(a,a[1:]): add([p,q,(q[0],h[3]),(p[0],h[3])])
    return c
def reveal(F,h,depth,mat='plaster',tint=(1,1,1),d=0,sill=True,seg=10,tag='reveal'):
    s0,t0,s1,t1,r=h; a=arc(h,seg); pts=[(s0,t0)]+a+[(s1,t0)]
    segs=list(zip(pts,pts[1:]))+([((s1,t0),(s0,t0))] if sill else [])
    for p,q in segs:
        P=F.p(*p,d-depth); Q=F.p(*q,d-depth); L=np.linalg.norm(Q-P)
        if L<1e-6: continue
        u=(Q-P)/L; v=F.n; mid=F.p((s0+s1)/2,(t0+t1)/2,d-depth)
        if np.dot(np.cross(u,v),mid-P)<0: u=-u; P=Q
        c=F.K.chart(P,u,v,mat,tag); rect(c,0,0,L,depth,tint,off=(np.dot(P,u),np.dot(P,v)))
def filler(F,h,depth,name,leaves=1,tint=(1,1,1),d=0,seg=10,tag='fill',dens=None):
    """the door or window in an opening: a flat panel with the modelled picture, cut to the arch"""
    s0,t0,s1,t1,r=h; c=F.plane(0,0,d-depth,'f','atlas',tag,dens); sg=1 if np.dot(c.u,F.su)>0 else -1
    w=(s1-s0)/leaves
    for k in range(leaves):
        a0,a1=s0+k*w,s0+(k+1)*w; P=[(a0,t0),(a1,t0)]
        top=[p for p in arc(h,seg*2 if r>0 else 1)]
        def head(x):
            for p,q in zip(top,top[1:]):
                if p[0]-1e-6<=x<=q[0]+1e-6 and q[0]>p[0]: return p[1]+(q[1]-p[1])*(x-p[0])/(q[0]-p[0])
            return top[0][1]
        P.append((a1,head(a1))); P+= [p for p in top[::-1] if a0+1e-4<p[0]<a1-1e-4]; P.append((a0,head(a0)))
        mir=k%2==1
        uv=[auv(name,((a1-x) if mir else (x-a0))/w,(y-t0)/(t1-t0)) for x,y in P]
        if sg<0: uv=[auv(name,1-(((a1-x) if mir else (x-a0))/w),(y-t0)/(t1-t0)) for x,y in P]
        Q=[(x*sg,y) for x,y in P]
        if sg<0: Q=Q[::-1]; uv=uv[::-1]
        poly(c,Q,tint,uv)
def surround(F,h,w=.18,proud=.05,mat='ashlar',tint=(1,1,1),seg=10,sill=None,d=0,key=True):
    s0,t0,s1,t1,r=h
    if r<=0:
        box(F,s0-w,t0,d,s0,t1,d+proud,mat,tint,'flr',.012); box(F,s1,t0,d,s1+w,t1,d+proud,mat,tint,'flr',.012); box(F,s0-w-.03,t1,d,s1+w+.03,t1+w*1.1,d+proud+.02,mat,tint,'flrtu',.012)
    else:
        a=arc(h,seg); sp=a[0][1]; box(F,s0-w,t0,d,s0,sp,d+proud,mat,tint,'flrt',.012); box(F,s1,t0,d,s1+w,sp,d+proud,mat,tint,'flrt',.012)
        cx=(s0+s1)/2; ww=(s1-s0)/2; R=(ww*ww+r*r)/(2*r); cy=t1-R; o=[(cx+(x-cx)*(R+w)/R,cy+(y-cy)*(R+w)/R) for x,y in a]
        c=F.plane(0,0,d+proud,'f',mat,'trim'); sg=1 if np.dot(c.u,F.su)>0 else -1
        for i in range(len(a)-1):
            q=[a[i],a[i+1],o[i+1],o[i]]; q=[(x*sg,y) for x,y in q]; ar=sum(q[k][0]*q[(k+1)%4][1]-q[(k+1)%4][0]*q[k][1] for k in range(4)); 
            g=1-.10*F.K.rng.random(); L=w/TILE[mat]; uv=[(i*.41+.02,.06),(i*.41+.30,.06),(i*.41+.30,.06+L*.9),(i*.41+.02,.06+L*.9)]
            poly(c,q if ar>0 else q[::-1],tuple(t*g for t in tint),uv if ar>0 else uv[::-1])
        for P,Q,inv in [(o[i],o[i+1],False) for i in range(len(o)-1)]+[(a[i],a[i+1],True) for i in range(len(a)-1)]:
            A=F.p(*P,d); B=F.p(*Q,d); L=np.linalg.norm(B-A); u=(B-A)/L; out=(A+B)/2-F.p(cx,cy,d); out=-out if inv else out
            if np.dot(np.cross(u,F.n),out)<0: u=-u; A=B
            k=F.K.chart(A,u,F.n,mat,'trim'); rect(k,0,0,L,proud,tint,off=(np.dot(A,u),0))
    if sill: box(F,s0-w-.05,t0-sill,d,s1+w+.05,t0,d+proud+.09,mat,tint,'flrtu',.02)
def profile(F,s0,s1,pts,mat,tint=(1,1,1),caps=True,uv=None,tag='trim',dens=None,uvs=None):
    """a moulding: pts (d,t) from bottom to top along the outside"""
    for p,q in zip(pts,pts[1:]):
        A=F.p(s0,p[1],p[0]); q3=F.p(s0,q[1],q[0])-A; L=np.linalg.norm(q3); 
        if L<1e-6: continue
        v=q3/L; u=F.su.copy(); o=A
        # outward = right of the walk from bottom to top
        nd=(q[1]-p[1],-(q[0]-p[0])); out=F.n*nd[0]+F.y*nd[1]
        if np.dot(np.cross(u,v),out)<0: u=-u; o=A+F.su*(s1-s0)
        c=F.K.chart(o,u,v,mat,tag,dens); rect(c,0,0,s1-s0,L,tint,uv,off=(np.dot(o,u),np.dot(o,v)))
    if caps:
        for s,f in ((s0,'l'),(s1,'r')):
            c=F.plane(s,0,0,f,mat,tag,dens); sg=1 if np.dot(c.u,F.n)>0 else -1; P=[(0,pts[0][1])]+list(pts)+[(0,pts[-1][1])]; P=[p for i,p in enumerate(P) if i==0 or p!=P[i-1]]
            q=[(a*sg,b) for a,b in P]; ar=sum(q[i][0]*q[(i+1)%len(q)][1]-q[(i+1)%len(q)][0]*q[i][1] for i in range(len(q)))
            if uv is None: poly(c,q if ar>0 else q[::-1],tint)
            else: poly(c,q if ar>0 else q[::-1],tint,[auv(uv[0] if isinstance(uv,tuple) else uv,.5,.5)]*len(q))
def tube(K,pts,r,mat='atlas',tint=(1,1,1),n=5,uv='iron',tag='tube',dens=6,closed_ends=False):
    pts=[np.array(p,float) for p in pts]; u0,v0=auv(uv,.1,.1); u1,v1=auv(uv,.9,.9); prev=None
    for i in range(len(pts)-1):
        a,b=pts[i],pts[i+1]; L=np.linalg.norm(b-a); e=(b-a)/L; x=np.cross(e,V(0,1,0) if abs(e[1])<.9 else V(1,0,0)); x/=np.linalg.norm(x); y=np.cross(x,e)
        for k in range(n):
            w0,w1=2*math.pi*k/n,2*math.pi*(k+1)/n; n0=x*math.cos(w0)+y*math.sin(w0); n1=x*math.cos(w1)+y*math.sin(w1); P=a+n0*r; Q=a+n1*r; W=np.linalg.norm(Q-P); q=(Q-P)/W; u,o,nn=q,P,(n0,n1)
            flip=np.dot(np.cross(q,e),n0+n1)<0
            if flip: u=-q; o=Q; nn=(n1,n0)
            c=K.chart(o,u,e,mat,tag,dens); poly(c,[(0,0),(W,0),(W,L),(0,L)],tint,[(u0,v0),(u1,v0),(u1,v1),(u0,v1)],norms=[nn[0],nn[1],nn[1],nn[0]])
def sag(a,b,drop,n=10):
    a,b=np.array(a,float),np.array(b,float); return [a+(b-a)*t-V(0,1,0)*drop*4*t*(1-t) for t in np.linspace(0,1,n+1)]
def card(K,centre,right,up,w,h,name,tint=(1,1,1),bend=0,tag='leaf',dens=5):
    """a leaf card, seen from both sides; bend folds it along the middle"""
    r=np.array(right,float); r/=np.linalg.norm(r); u=np.array(up,float); u-=r*np.dot(u,r); u/=np.linalg.norm(u); n=np.cross(r,u); C=np.array(centre,float)
    parts=[(0,1,r,C-r*w/2)] if not bend else None
    if bend:
        rl=r*math.cos(bend)+n*math.sin(bend); rr=r*math.cos(bend)-n*math.sin(bend); parts=[(0,.5,rl,C-rl*w/2),(.5,1,rr,C)]
    for a,b,rv,o in parts:
        ww=w*(b-a); c=K.chart(o-u*h/2,rv,u,'leaves',tag,dens,True); poly(c,[(0,0),(ww,0),(ww,h),(0,h)],tint,[auv(name,a,0),auv(name,b,0),auv(name,b,1),auv(name,a,1)])
