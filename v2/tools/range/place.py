# place.py - the place: "Salt Quay", a walled yard at an old harbour. Our own drawing. All of it stands on the exact collision
# rectangle of src/core/arena.js (inside faces x = -32 / 32, z = -22 / 22, wall 4 m, floor y = 0); what comes into the yard is
# above 2.2 m, flat on the floor, or thinner than the 0.38 m a player keeps from the wall. Nothing stands in the yard: there is
# nothing to hide behind and nothing drawn that is not solid (test/unit/yard.test.mjs reads the finished pack and checks it).
from kit import *
W,H_,X0,Z0=64,44,-32,-22
def build():
    K=Kit(); R=K.rng; O=(1,1,1)
    N=Frame(K,(-32,0,-22),(1,0,0),(0,0,1)); E=Frame(K,(32,0,-22),(0,0,1),(-1,0,0)); S=Frame(K,(32,0,22),(-1,0,0),(0,0,-1)); Wt=Frame(K,(-32,0,22),(0,0,-1),(1,0,0))
    ochre=(.86,.62,.36); cream=(1.0,.92,.78); rose=(.80,.50,.36); sand=(.92,.80,.62); grey=(.70,.72,.70); stone=(1,.95,.86); teal=(.42,.62,.60); blue=(.42,.52,.62); red=(.62,.26,.20); wht=(1,.98,.94)
    # ---------------------------------------------------------------- floor
    c=K.chart((-32,0,22),(1,0,0),(0,0,-1),'paving','floor',19)
    def g(x0,z0,x1,z1,mat,rot=False,off=(0,0)):                     # pieces of the floor share one chart per surface
        k=charts[mat]; rect(k,x0+32,22-z1,x1+32,22-z0,O,off=(off[0]-32,off[1]-22),rot=rot)
    charts={'paving':c,'setts':K.chart((-32,0,22),(1,0,0),(0,0,-1),'setts','floor',19)}; charts['setts'].key=charts['paving'].key='floor'
    zs=[-22,-20.6,4.6,8.4,20.6,22]; g(-32,-22,32,-20.6,'setts'); g(-32,20.6,32,22,'setts'); g(-32,4.6,32,8.4,'setts'); 
    for z0,z1 in ((-20.6,4.6),(8.4,20.6)):
        g(-32,z0,-30.6,z1,'setts'); g(30.6,z0,32,z1,'setts'); xs=[-30.6,-12.6,-10.2,10.2,12.6,30.6]
        for i in range(5): g(xs[i],z0,xs[i+1],z1,'setts' if i%2 else 'paving',rot=(i==2))
    F0=Frame(K,(0,0,0),(1,0,0),(0,0,1))
    def flat(x0,z0,x1,z1,y,mat,uv=None,tint=O,rot=False):
        k=K.chart((x0,y,z1),(1,0,0),(0,0,-1),mat,'flat',12); rect(k,0,0,x1-x0,z1-z0,tint,uv,off=(x0,-z1),rot=rot)
    for z in (5.75,7.2):                                              # crane rails let into the setts, worn bright on top
        flat(-32,z-.03,32,z+.03,.012,'atlas',('galv',.1,.1,.9,.9),(.62,.58,.54)); flat(-32,z+.03,32,z+.07,.003,'atlas',('iron',.1,.1,.9,.9),(1.0,.95,.88)); flat(-32,z-.045,32,z-.03,.004,'atlas',('iron',.1,.1,.9,.9),(1.4,1.2,1.0))
    for x,z in ((-20,-20.0),(-8,-20.0),(6,-20.0),(20,-20.0),(-24,20.0),(-6,20.0),(10,20.0),(24,20.0)): flat(x,z-.18,x+.75,z+.18,.006,'atlas','grate')
    for x,z in ((-15,-6),(15.5,11.5),(3.5,2.2)):
        k=K.chart((x-.36,.007,z+.36),(1,0,0),(0,0,-1),'atlas','flat',14); P=[(.36+.35*math.cos(a),.36+.35*math.sin(a)) for a in np.linspace(0,2*math.pi,25)[:-1]]; poly(k,P,O,[auv('man',.5+(a-.36)/.7,.5+(b-.36)/.7) for a,b in P])
    # ---------------------------------------------------------------- helpers for facades
    def coping(F,s0,s1,t,mat='ashlar',over=.10,th=.16,back=.5):
        box(F,s0,t,-back-over,s1,t+th,over,mat,stone,'flrtbu',.025)
    def tiles_cap(F,s0,s1,t,back=.5):                                  # a wall top of roof tiles, falling to the yard
        roof(F,s0,s1,t,.22,t+.28,-back*.5,eave=True); facing_rect(F,s0,t-.02,s1,t+.28,-back,'plaster',sand,'b')
    def roof(F,s0,s1,t0,d0,t1,d1,eave=True,tint=(1,1,1),dens=8):
        A=F.p(s0,t0,d0); v=F.p(s0,t1,d1)-A; L=np.linalg.norm(v); v/=L; u=F.su.copy(); o=A
        if np.dot(np.cross(u,v),F.y)<0: u=-u; o=A+F.su*(s1-s0)
        c=K.chart(o,u,v,'roof','roof',dens); rect(c,0,0,s1-s0,L,tint,off=(np.dot(o,u),0)); so=facing_rect(F,s0,d0-.62,s1,d0-.01,0,'planks',(1.25,1.1,.95),'u'); so.o=so.o+F.y*(t0-.022)
        if eave:
            n=int((s1-s0)/.26); w=(s1-s0)/n; r=.085
            for i in range(n):                                         # round ends of the tiles against the sky
                m=A+F.su*(w*(i+.5)); a=m-v*.05; b=m+v*.30; up=np.cross(u,v); pr=None; g=.75+.4*R.random(); s2=u
                for q in range(3):
                    w0,w1=math.pi*q/3,math.pi*(q+1)/3; n0=s2*math.cos(w0)+up*math.sin(w0); n1=s2*math.cos(w1)+up*math.sin(w1); P=a+n0*r; Q=a+n1*r; e=Q-P; l=np.linalg.norm(e); e/=l
                    k=K.chart(P,e,v,'roof','eave',5); 
                    if np.dot(np.cross(e,v),n0+n1)<0: k=K.chart(Q,-e,v,'roof','eave',5)
                    uu=.02+.09*(i%9); poly(k,[(0,0),(l,0),(l,.35),(0,.35)],(g,g*.97,g*.92),[(uu,.1),(uu+.03,.1),(uu+.03,.24),(uu,.24)])
            box(F,s0,t0-.13,d0-.14,s1,t0-.015,d0-.10,'planks',(1.3,1.2,1.1),'fu',rot=True)
            m=int((s1-s0)/.8); dep=d0-.12
            for i in range(m+1): s=s0+.1+(s1-s0-.2)*i/m; box(F,s-.045,t0-.16,.02,s+.045,t0-.03,dep,'planks',(1.2,1.1,1.0),'flru',rot=False,dens=8)
    def shutters(F,s0,t0,s1,t1,tint,ang=(8,8),d=0):
        w=(s1-s0)/2
        for side,a in zip((-1,1),ang):
            a=math.radians(a); hs=s0-.02 if side<0 else s1+.02; e=F.su*(side*math.cos(a))+F.n*math.sin(a); nn=np.cross(e,F.y); nn=nn if np.dot(nn,F.n)>0 else -nn
            o=F.p(hs,t0,d+.055); sub=Frame(K,o if side>0 else o+e*w,e if side>0 else -e,nn); box(sub,0,0,-.035,w,t1-t0,0,'atlas',tint,'flrtu',0,'shut',dens=12)
    def window(F,s,t,w,h,tint=wht,sh=None,ang=(8,8),frame=stone,d=0,kind='win'):
        q=(s,t,s+w,t+h,0); reveal(F,q,.16,'plaster',frame); filler(F,q,.13,kind,1,tint,dens=14); surround(F,q,.12,.03,'ashlar',frame,sill=.07)
        if sh: shutters(F,s,t,s+w,t+h,sh,ang)
        return q
    def balcony(F,s0,s1,t,d=.95):
        profile(F,s0,s1,[(d-.10,t-.20),(d-.03,t-.12),(d,t-.10),(d,t),(0,t)],'ashlar',stone); c=facing_rect(F,s0,0,s1,d-.10,0,'ashlar',stone,'u'); c.o=c.o+F.y*(t-.20)
        for s in (s0+.25,(s0+s1)/2-.07,s1-.39): profile(F,s,s+.14,[(0,t-.75),(.10,t-.70),(.16,t-.52),(.30,t-.42),(.55,t-.34),(.66,t-.20)],'ashlar',stone)
        def rail(P,Q):
            L=np.linalg.norm(Q-P); n=max(1,round(L/2.1)); 
            for i in range(n):
                a=P+(Q-P)*i/n; b=P+(Q-P)*(i+1)/n; card(K,(a+b)/2+F.y*.47,b-a,F.y,L/n,.94,'rail',dens=8,tag='rail')
        rail(F.p(s0+.05,t,d-.06),F.p(s1-.05,t,d-.06)); rail(F.p(s0+.05,t,.0),F.p(s0+.05,t,d-.06)); rail(F.p(s1-.05,t,d-.06),F.p(s1-.05,t,.0))
        tube(K,[F.p(s0+.05,t+.95,0),F.p(s0+.05,t+.95,d-.06),F.p(s1-.05,t+.95,d-.06),F.p(s1-.05,t+.95,0)],.020,n=5)
    def awning(F,s0,s1,t,drop,out,c1,c2,n=None):
        n=n or max(4,int((s1-s0)/.36)); D=[0,.35,.7,1]; hgt=lambda q:t-drop*q-.10*math.sin(q*math.pi)
        for a,b in zip(D,D[1:]):
            A=F.p(s0,hgt(b),.05+out*b); v=F.p(s0,hgt(a),.05+out*a)-A; L=np.linalg.norm(v); v/=L; u=F.su.copy(); o=A
            if np.dot(np.cross(u,v),F.y)<0: u=-u; o=A+F.su*(s1-s0)
            for m in (0,1):
                k=K.chart(o if m==0 else o+u*(s1-s0),u if m==0 else -u,v,'atlas','cloth' if m==0 else 'cloth_u',14)
                for i in range(n):
                    j=i if m==0 else n-1-i; w=(s1-s0)/n; rect(k,i*w,0,(i+1)*w,L,c1 if j%2 else c2,('canvas',(i%4)*.25,.1,(i%4)*.25+.25,.9))
        for m in ('f','b'):                                            # valance with a wavy edge
            c=F.plane(0,0,.05+out,m,'atlas','cloth',14); sg=1 if np.dot(c.u,F.su)>0 else -1; w=(s1-s0)/n
            for i in range(n):
                P=[(s0+i*w,hgt(1)),(s0+i*w,hgt(1)-.18),(s0+(i+.25)*w,hgt(1)-.235),(s0+(i+.5)*w,hgt(1)-.25),(s0+(i+.75)*w,hgt(1)-.235),(s0+(i+1)*w,hgt(1)-.18),(s0+(i+1)*w,hgt(1))]
                q=[(x*sg,y) for x,y in P]; uv=[auv('canvas',.05+.2*(x-s0-i*w)/w,.3+(y-hgt(1))) for x,y in P]; ar=sum(q[a][0]*q[(a+1)%7][1]-q[(a+1)%7][0]*q[a][1] for a in range(7))
                poly(c,q if ar>0 else q[::-1],c1 if i%2 else c2,uv if ar>0 else uv[::-1])
        for s in (s0+.04,s1-.04): tube(K,[F.p(s,t-.02,.0),F.p(s,hgt(1),.05+out)],.014); tube(K,[F.p(s,t-drop-.45,.0),F.p(s,hgt(1)-.02,.03+out)],.012)
        tube(K,[F.p(s0,hgt(1),.05+out),F.p(s1,hgt(1),.05+out)],.018); K.occl.append((F.p(s0,t-drop*.5,.05),F.p(s1,t-drop*.5,.05+out)))
    def lantern(F,s,t):
        box(F,s-.05,t-.02,0,s+.05,t+.30,.02,'atlas',O,'flrtu',0,('iron',.1,.1,.4,.9)); tube(K,[F.p(s,t+.22,.02),F.p(s,t+.34,.16),F.p(s,t+.30,.34),F.p(s,t+.20,.36)],.013,n=5)
        G=F.sub(s,t-.16,.36)
        box(G,-.075,0,-.075,.075,.26,.075,'atlas',(.8,.78,.7),'flrb',0,'lamp'); 
        for a in (-.075,.075):
            for b in (-.075,.075): box(G,a-.008,-.01,b-.008,a+.008,.27,b+.008,'atlas',O,'flrb',0,('iron',.1,.1,.2,.9))
        box(G,-.095,.26,-.095,.095,.285,.095,'atlas',O,'flrtub',0,('iron',.1,.1,.9,.3)); box(G,-.055,.285,-.055,.055,.34,.055,'atlas',O,'flrtb',.02,('iron',.1,.1,.9,.3)); box(G,-.085,-.03,-.085,.085,-.005,.085,'atlas',O,'flrtub',0,('iron',.1,.1,.9,.3))
    def pipe(F,s,t0,t1,elbow=True):
        P=[F.p(s,t0+.12,.20),F.p(s,t0+.22,.09),F.p(s,t1-.35,.09)]+([F.p(s,t1-.12,.30),F.p(s,t1,.42)] if elbow else [F.p(s,t1,.09)]); tube(K,P,.05,uv='galv',tint=(.80,.76,.70),n=6,dens=9)
        for t in np.arange(t0+.9,t1-.5,1.9): box(F,s-.075,t,0,s+.075,t+.05,.15,'atlas',(.8,.75,.7),'flrtu',0,('galv',.1,.1,.6,.4))
    def gutter(F,s0,s1,t,d): profile(F,s0,s1,[(d-.07,t-.06),(d,t-.10),(d+.07,t-.06),(d+.085,t+.02)],'atlas',(.80,.76,.70),True,('galv',.1,.1,.9,.9))
    def quoins(F,s,t0,t1,w=.42,tint=stone,both=True,d=0):
        t=t0; i=0
        while t<t1-.1:
            h=min(.36,t1-t); ww=w if i%2 else w*.66; a,b=(s,s+ww) if both>0 else (s-ww,s); g=.88+.16*R.random(); box(F,a,t+.012,d,b,t+h-.012,d+.035,'ashlar',tuple(q*g for q in tint),'flrtu',.014,dens=10); t+=h; i+=1
    def plinth(F,s0,s1,h,mat='rubble',d=.07,gaps=(),tint=stone):
        x=s0
        for a,b in sorted(gaps)+[(s1,s1)]:
            if a-x>.05: box(F,x,0,0,a,h,d,mat,tint,'flr'+'t',.03)
            x=b
    def door(F,s,w,h,rise,name='gate',leaves=2,tint=O,frame=stone,depth=.2,fw=.24,mat='ashlar'):
        q=(s,0,s+w,h,rise); reveal(F,q,depth,mat,frame,sill=False); filler(F,q,depth-.02,name,leaves,tint,dens=16); surround(F,q,fw,.07,mat,frame); return q
    def ivy(F,s0,s1,t0,t1,n,bloom=.5,size=(.9,1.5),hang=False,d=.10):
        if not hang:
            for i in range(n):
                s=R.uniform(s0,s1); t=R.uniform(t0,t1); z=R.uniform(*size); a=R.uniform(-.4,.4); r=F.su*math.cos(a)+F.y*math.sin(a); card(K,F.p(s,t,d+.16*R.random()),r,F.y+F.n*R.uniform(0,.3),z,z,'bloom' if R.random()<bloom else 'ivy',(R.uniform(.8,1.1),)*3,bend=R.uniform(.15,.45),dens=6)
            return
        # grown over the top of the wall: one long mass, thick in the middle and thin at its ends, the strands falling where they like
        step=(s1-s0)/n; run=R.random()<bloom
        for i in range(n):
            q=(i+.5)/n; fat=math.sin(math.pi*min(1,max(0,q)))**.5; s=s0+(i+.5+R.uniform(-.35,.35))*step; z=R.uniform(.95,1.5)*(.55+.55*fat); w=z*R.uniform(.9,1.25)
            if R.random()<.35: run=R.random()<bloom
            top=t1+.10*fat+R.uniform(-.10,.10); a=R.uniform(-.16,.16); r=F.su*math.cos(a)+F.y*math.sin(a)
            card(K,F.p(s,top-z*.5,d+.05+.20*R.random()),r*(1 if R.random()<.5 else -1),F.y+F.n*R.uniform(-.05,.22),w,z,'bloom' if run else 'ivy',(R.uniform(.78,1.12),)*3,bend=R.uniform(.1,.4),dens=6)
            if i%2==0: card(K,F.p(s+R.uniform(-.2,.2),top-.02,-.12),F.su,F.y*.5-F.n*.7,w*1.05,.62,'crown',(R.uniform(.8,1.1),)*3,bend=.25,dens=6)
    def pot(F,s,d=.19,h=.36,r=.17,plant='ivy',tint=(.80,.44,.28)):
        P=[(r*.68,0),(r*.92,h*.75),(r,h*.78),(r*1.04,h),(r*.9,h)]; n=10
        for a,b in zip(P,P[1:]):
            for k in range(n):
                w0,w1=2*math.pi*k/n,2*math.pi*(k+1)/n; q=[F.p(s+x*math.cos(w),y,d+x*math.sin(w)) for (x,y),w in ((a,w0),(a,w1),(b,w1),(b,w0))]; m=F.p(s,0,d)
                u=q[1]-q[0]; L=np.linalg.norm(u); u/=L; v=(q[3]+q[2]-q[0]-q[1])/2; hh=np.linalg.norm(v); v/=hh; nn=np.cross(u,v); o=q[0]; out=(q[0]+q[1])/2-m; fl=np.dot(nn,out+V(0,(b[1]==a[1])*9,0))<0
                if fl: u=-u; o=q[1]
                c=K.chart(o,u,v,'atlas','pot',10); L2=np.linalg.norm(q[2]-q[3]); e=(L-L2)/2
                rn=[F.su*math.cos(w)+F.n*math.sin(w) for w in ((w1,w0) if fl else (w0,w1))]; poly(c,[(0,0),(L,0),(L-e,hh),(e,hh)],tint,[auv('canvas',.1,.1),auv('canvas',.3,.1),auv('canvas',.3,.4),auv('canvas',.1,.4)],norms=[rn[0],rn[1],rn[1],rn[0]])
        for k in range(4): a=(-.22,.22,1.2,1.94)[k]+R.uniform(-.08,.08); q=k>1; card(K,F.p(s,h+.19,d-(0 if q else .02)),F.su*math.cos(a)+F.n*math.sin(a),F.y,.34 if q else .66,.46 if q else .52,'crown' if plant=='ivy' or k%2 else plant,bend=.0 if q else .15,dens=6)
    def weeds(F,s0,s1,n):
        for i in range(n):
            s=R.uniform(s0,s1); w=R.uniform(.5,1.1); u0=R.random()*.6; h=R.uniform(.12,.26); r=F.su*(1 if R.random()<.5 else -1); C=F.p(s,h/2-.01,R.uniform(.06,.14)); c=K.chart(C-r*w/2-F.y*h/2,r,F.y+F.n*.25,'leaves','leaf',6,True); poly(c,[(0,0),(w,0),(w,h),(0,h)],(.95,.95,.9),[auv('weed',u0,0),auv('weed',u0+.35*w,0),auv('weed',u0+.35*w,1),auv('weed',u0,1)])
    def block(F,s0,s1,d1,d0,h,tint,roofh=1.3,wins=0,mat='plaster',ridge=True):   # a house behind the yard: front, sides, roof
        holes=[]
        if wins:
            st=(s1-s0)/wins
            for r,t in enumerate(np.arange(h-2.1,3.2,-2.9)):
                for i in range(wins): holes.append((s0+st*(i+.5)-.5,t,s0+st*(i+.5)+.5,t+1.5,0))
        G=F.sub(0,0,d1); wall(G,s0,s1,0,h,holes,mat,tint,dens=7)
        for q in holes: reveal(G,q,.12,'plaster',tint); filler(G,q,.1,'win',1,wht,dens=8)
        for q in holes:
            if R.random()<.7: shutters(G,q[0],q[1],q[2],q[3],R.choice([teal,blue,(.55,.42,.30)]),(R.uniform(4,40),R.uniform(4,40)))
        for f,s in (('l',s0),('r',s1)):
            c=F.plane(s,0,0,f,mat,'wall',5); sg=1 if np.dot(c.u,F.n)>0 else -1; a0,a1=sorted((d0*sg,d1*sg)); rect(c,a0,0,a1,h,tint); m=(a0+a1)/2; 
            if roofh and ridge: poly(c,[(a0,h),(a1,h),(m,h+roofh)],tint)
        if roofh: 
            m=(d0+d1)/2 if ridge else d0; roof(F,s0-.2,s1+.2,h-.02,d1+.45,h+roofh,m,eave=False); 
            if ridge: roof(Frame(K,F.p(s1,0,d0),-F.su,-F.n),-.2,s1-s0+.2,h-.02,.45,h+roofh,-(d1-d0)/2,eave=False)
        K.occl.append((F.p(s0,0,d0),F.p(s1,h+roofh*.6,d1)))
    def gable(F,s,f,h,rise,run,mat,tint):                               # the whole end wall of a house with a pitched roof, its ridge `run` behind the front
        c=F.plane(s,0,0,f,mat,'wall',8); sg=1 if np.dot(c.u,F.n)>0 else -1; a0,a1=sorted((0,-2*run*sg)); rect(c,a0,0,a1,h,tint); poly(c,[(a0,h),(a1,h),((a0+a1)/2,h+rise)],tint)
    def back(F,s0,s1,h,rise,run,over=.3):                               # the far side of that roof
        roof(Frame(K,F.p(s1,0,-2*run),-F.su,-F.n),-over,s1-s0+over,h+.02,.4,h+rise,-run,eave=False)
    def bench(F,s,w=1.7):
        for a in (s+.12,s+w-.2): box(F,a,0,.03,a+.08,.42,.34,'planks',(1.3,1.2,1.1),'flrt',.008); box(F,a,.42,.03,a+.08,.88,.08,'planks',(1.3,1.2,1.1),'flrt',.008)
        for d in (.06,.16,.26): box(F,s,.42,d,s+w,.455,d+.085,'planks',(1.9,1.7,1.45),'flrtu',.006,rot=True)
        for y in (.58,.74): box(F,s,y,.08,s+w,y+.11,.11,'planks',(1.9,1.7,1.45),'flrtu',.006,rot=True)
    def meter(F,s,t,w=.42,h=.56): box(F,s,t,0,s+w,t+h,.17,'atlas',(.85,.86,.80),'flrtu',.012,('white',.1,.1,.9,.9)); box(F,s+w-.07,t+h*.45,.17,s+w-.04,t+h*.6,.19,'atlas',O,'flrtu',0,('iron',.2,.2,.4,.6)); tube(K,[F.p(s+w/2,t+h,.06),F.p(s+w/2,3.75,.06)],.014,n=4,dens=5)
    def oars(F,s):
        for i in range(3):
            a=F.p(s+i*.13,.02,.30-i*.03); b=F.p(s+.25+i*.10,2.5,.05); tube(K,[a,a+(b-a)*.98],.021,'planks',(1.9,1.6,1.2),5,'iron'); c=F.sub(s+.245+i*.10,2.05,.10-i*.0); box(c,-.06,-.02,-.012,.06,.52,.012,'planks',(1.7,1.7,1.6),'flrtb',.004)
    # ---------------------------------------------------------------- north: salt store, house, garden wall (all in the sun)
    H1=7.4; hs=[]
    for s in (3.2,10.2,17.2): hs.append(door(N,s,2.7,3.5,.75,'gate',2,O))
    hs.append(door(N,22.9,1.75,2.95,.55,'door',1,(1.15,1.1,1.05),fw=.2)); up=[]
    for s in (1.2,4.1,8.2,11.1,15.2,18.1,22.0,24.4): up.append(window(N,s,4.7,.8,.8,(.75,.72,.66),frame=sand,kind='bars'))
    wall(N,0,26,0,H1,hs+up,'plaster',ochre); plinth(N,0,26,.95,gaps=[(h[0]-.24,h[2]+.24) for h in hs[:3]]+[(22.7,24.85)])
    profile(N,0,26,[(0,4.0),(.05,4.05),(.05,4.16),(0,4.2)],'ashlar',stone,caps=False); profile(N,0,26,[(0,6.45),(.06,6.5),(.09,6.62),(.16,6.7),(.16,6.8),(0,6.8)],'ashlar',stone)
    roof(N,-.3,26.0,H1+.02,.62,H1+2.4,-5); back(N,0,26,H1,2.4,5); gutter(N,-.3,26,H1-.02,.70); pipe(N,8.9,0,H1-.1); pipe(N,21.6,0,H1-.1)
    gable(N,-.0,'l',H1,2.38,5,'plaster',ochre); gable(N,26.0,'r',H1,2.38,5,'plaster',ochre); bench(N,19.95,1.5); meter(N,7.4,1.3); oars(N,21.0)
    for s in (2.6,14.9,): lantern(N,s,3.0)
    lantern(N,22.35,2.55); K.occl.append((N.p(0,0,-5),N.p(26,H1+1,0)))
    facing_rect(N,16.0,3.68,16.0+.001,3.69,.0,'ashlar'); box(N,20.35,2.5,0,21.25,2.88,.02,'atlas',O,'flrtu',0,'sign')
    H2=9.2; g0=[door(N,27.6,1.5,2.6,0,'gate',1,(1.2,.9,.72),wht,fw=.16),(31.0,.75,33.6,2.75,0),(36.6,0,39.4,2.8,0)]
    for q in g0[1:]: reveal(N,q,.2,'plaster',wht,sill=q[1]>0); surround(N,q,.14,.05,'ashlar',wht,sill=.09 if q[1]>0 else None)
    filler(N,g0[1],.17,'win',2,(.55,.62,.60)); filler(N,g0[2],.17,'win',3,(.42,.50,.48)); w2=[]
    for r,t in enumerate((3.75,6.55)):
        for i,s in enumerate((27.7,31.1,34.8,38.4)):
            if r==0 and i in (1,2): q=(s-.05,3.55,s+1.15,5.9,0); reveal(N,q,.16,'plaster',wht); filler(N,q,.13,'win',1,wht); surround(N,q,.12,.03,'ashlar',wht); shutters(N,q[0],q[1],q[2],q[3],teal,((14,62) if i==1 else (6,20))); w2.append(q)
            else: w2.append(window(N,s,t,1.05,1.55,wht,teal if i!=3 or r else None,(R.uniform(4,24),R.uniform(4,40)),wht))
    wall(N,26,42,0,H2,g0+w2,'plaster',cream); balcony(N,30.5,36.5,3.5); plinth(N,26,42,.6,'ashlar',.05,[(27.4,29.3),(36.4,39.6)],wht)
    quoins(N,26,.0,H2-.5); quoins(N,42,.0,H2-.5,both=0); profile(N,26,42,[(0,8.5),(.05,8.55),(.09,8.7),(.20,8.8),(.22,8.95),(0,8.95)],'ashlar',wht)
    roof(N,25.7,42.3,H2+.02,.66,H2+2.0,-5); back(N,26,42,H2,2.0,5); gutter(N,25.7,42.3,H2-.02,.74); pipe(N,41.2,0,H2-.1); K.occl.append((N.p(26,0,-5),N.p(42,H2+1,0)))
    for s0,s1,f in ((25.98,26,'l'),(42,42.02,'r')): facing_rect(N,0,0,0,0,0,'plaster')
    for s,f in ((26,'l'),(42,'r')):
        gable(N,s,f,H2,2.0,5,'plaster',cream)
    awning(N,30.4,34.2,3.05,.55,1.35,(.86,.74,.52),(.50,.30,.22)); awning(N,35.9,40.1,3.1,.55,1.35,(.88,.84,.74),(.36,.46,.46))
    lantern(N,29.75,2.75); box(N,31.0,.55,.0,33.6,.80,.32,'planks',(1.6,1.4,1.2),'flrtu',.01,rot=True); 
    for s in (31.3,31.75,32.2,32.65,33.1): card(K,N.p(s,1.0,.18),N.su,N.y+N.n*.3,.62,.62,'bloom' if s>32 else 'ivy',bend=.3)
    # garden wall
    gd=[door(N,49.6,1.5,2.65,.4,'gate',1,(1.0,.80,.70),stone,fw=.22)]
    wall(N,42,64,0,3.86,gd,'plaster',sand); coping(N,42,64,3.86); plinth(N,42,64,.7,'rubble',.06,[(49.35,51.35)])
    for s in (45.4,54.6,59.6): box(N,s,0,0,s+.62,3.86,.16,'ashlar',stone,'flrt',.03)
    ivy(N,53.5,62.5,2.3,4.4,26,.62,hang=True); ivy(N,42.4,46.5,3.0,4.4,9,.15,hang=True); lantern(N,51.9,2.45)
    for x,d,z in ((46.5,-3.6,7.6),(56.5,-4.2,8.6),(62.0,-3.0,6.6)):
        for a in (0,1.25): card(K,N.p(x,z/2-.2,d),N.su*math.cos(a)+N.n*math.sin(a),N.y,z,z,'tree',dens=5)
    block(N,44,56,-9,-16,8.4,rose,1.6,5); block(N,57,66,-7,-14,6.4,cream,1.3,4)
    bench(N,52.4); bench(N,57.2,1.5); meter(N,48.4,1.25); oars(N,44.2)
    # ---------------------------------------------------------------- east: sea wall with the harbour gate
    q=(20.0,0,24.0,4.9,1.6); reveal(E,q,.24,'ashlar',stone,sill=False); filler(E,q,.22,'gate',2,(1.1,1.0,.95),dens=16); surround(E,q,.36,.10,'ashlar',stone,14)
    wall(E,0,17.5,0,4.0,(),'plaster',cream); wall(E,26.5,44,0,4.0,(),'plaster',cream); wall(E,17.5,26.5,0,6.9,[q],'ashlar',stone,d=.0)
    for a,b in ((0,17.5),(26.5,44)): tiles_cap(E,a,b,4.0); plinth(E,a,b,.8,'rubble',.06)
    for s in (17.5,25.75): box(E,s,0,0,s+.75,6.2,.20,'ashlar',(.96,.90,.80),'flrt',.03)
    profile(E,17.3,26.7,[(0,6.1),(.10,6.16),(.12,6.34),(.26,6.46),(.28,6.62),(0,6.7)],'ashlar',stone); coping(E,17.3,26.7,6.9)
    for f,s in (('l',17.5),('r',26.5)): facing_rect(E,0,0,0,0,0,'ashlar'); c=E.plane(s,0,0,f,'ashlar','wall',8); sg=1 if np.dot(c.u,E.n)>0 else -1; a0,a1=sorted((0,-.5*sg)); rect(c,a0,3.9,a1,6.9,stone)
    for s in (4.2,8.8,13.2,30.6,35.2,39.8): box(E,s,0,0,s+.7,3.9,.18,'plaster',cream,'flr',.02); box(E,s-.05,3.55,0,s+.75,3.72,.24,'ashlar',stone,'flrtu',.02)
    bench(E,5.6); bench(E,31.6,1.8); oars(E,28.0)
    lantern(E,18.9,3.2); lantern(E,25.1,3.2); box(E,21.2,5.35,0,22.8,6.0,.05,'ashlar',(.8,.76,.70),'flrtu',.02)
    ivy(E,.2,5.6,2.4,4.3,14,.5,hang=True); K.occl.append((E.p(17.5,0,-.6),E.p(26.5,7,0)))
    block(E,30,40,-6,-13,7.2,sand,1.4,4); block(E,2,12,-10,-17,6.8,grey,1.3,4)
    # ---------------------------------------------------------------- south: in the shade, bounce light only
    d1=[door(S,4.2,1.7,2.7,.0,'gate',1,(.9,1.0,1.05),wht,fw=.16),(8.8,.9,10.6,2.7,0),door(S,14.6,2.7,3.3,.7,'gate',2,(1.1,.85,.7))]
    reveal(S,d1[1],.18,'plaster',wht); filler(S,d1[1],.15,'win',2,wht); surround(S,d1[1],.13,.04,'ashlar',wht,sill=.08); u1=[window(S,s,4.7,1.05,1.6,wht,blue,(R.uniform(5,30),R.uniform(5,30)),wht) for s in (2.2,6.4,10.6,14.8,19.0)]
    wall(S,0,22.5,0,8.2,d1+u1,'plaster',rose); plinth(S,0,22.5,.8,gaps=[(4.0,6.1),(14.3,17.6)]); quoins(S,22.5,0,7.8,both=0); profile(S,0,22.5,[(0,7.7),(.07,7.78),(.16,7.9),(.16,8.0),(0,8.0)],'ashlar',stone)
    roof(S,-.3,22.8,8.22,.62,10.2,-5); back(S,0,22.5,8.2,2.0,5); gutter(S,-.3,22.7,8.18,.70); pipe(S,12.7,0,8.1); awning(S,8.2,11.2,3.1,.5,1.2,(.80,.72,.56),(.42,.50,.42)); K.occl.append((S.p(0,0,-5),S.p(22.5,8.2,0))); lantern(S,7.2,2.7); lantern(S,18.4,3.0)
    gable(S,22.5,'r',8.2,1.98,5,'plaster',rose); bench(S,12.95,1.4); meter(S,18.9,1.3); bench(S,33,1.8)
    wall(S,22.5,42,0,3.86,(),'rubble',(1.05,1.0,.92)); coping(S,22.5,42,3.86); 
    for s in (26.8,31.8,36.8): box(S,s,0,0,s+.7,3.86,.18,'ashlar',stone,'flrt',.03)
    ivy(S,28,35,2.6,4.3,14,.1,hang=True); K.occl.append((S.p(22.5,0,-.5),S.p(42,4,0)))
    block(S,24,33,-12,-19,8.6,cream,1.5,4); block(S,34,44,-9,-16,7.0,ochre,1.4,4)
    ar=[(44.0+i*4.35,0,46.9+i*4.35,3.7,1.45) for i in range(4)]; u3=[window(S,s,5.0,1.0,1.45,wht,(.62,.46,.34),(R.uniform(5,30),R.uniform(5,30)),wht) for s in (45,49.35,53.7,58.05)]
    for i,h in enumerate(ar): reveal(S,h,.20,'plaster',wht,sill=False); surround(S,h,.22,.06,'ashlar',stone); filler(S,h,.18,'gate' if i in (0,2) else 'win',2 if i in (0,2) else 3,(.8,.95,.95) if i in (0,2) else (.6,.62,.58))
    wall(S,42,64,0,7.8,ar+u3,'plaster',sand); quoins(S,42,0,7.4); profile(S,42,64,[(0,4.25),(.06,4.3),(.06,4.45),(0,4.5)],'ashlar',stone); profile(S,42,64,[(0,7.3),(.07,7.38),(.16,7.5),(.16,7.6),(0,7.6)],'ashlar',stone)
    roof(S,41.7,64.3,7.82,.62,9.8,-5); back(S,42,64,7.8,2.0,5); gutter(S,41.8,64.3,7.78,.70); pipe(S,47.5,0,7.7); K.occl.append((S.p(42,0,-5),S.p(64,8.8,0)))
    gable(S,42,'l',7.8,1.98,5,'plaster',sand); gable(S,64,'r',7.8,1.98,5,'plaster',sand)
    # ---------------------------------------------------------------- west: wall and the harbour master's tower
    T0,T1,TH=29.5,37.5,13.5; q=[door(Wt,32.4,2.2,3.4,1.1,'door',1,(1.1,1.05,1.0),fw=.28)]; tw=[]
    for t in (5.4,): tw.append(window(Wt,32.95,t,1.1,1.9,wht,teal,(12,30),stone))
    lo=[(30.9,9.6,32.5,12.0,.8),(34.5,9.6,36.1,12.0,.8)]
    for h in lo: reveal(Wt,h,.3,'plaster',cream); filler(Wt,h,.27,'shut',2,teal); surround(Wt,h,.18,.05,'ashlar',stone,sill=.1)
    wall(Wt,T0,T1,0,TH,q+tw+lo,'plaster',cream); quoins(Wt,T0,0,TH-.6,.55); quoins(Wt,T1,0,TH-.6,.55,both=0); plinth(Wt,T0,T1,1.1,'ashlar',.08,[(32.1,34.9)])
    for t in (4.4,8.6): profile(Wt,T0-.05,T1+.05,[(0,t),(.10,t+.06),(.12,t+.2),(0,t+.26)],'ashlar',stone)
    profile(Wt,T0-.25,T1+.25,[(0,TH-.6),(.10,TH-.5),(.2,TH-.3),(.35,TH-.2),(.35,TH),(0,TH)],'ashlar',stone); lantern(Wt,31.6,2.9); lantern(Wt,35.3,2.9)
    for f,s in (('l',T0),('r',T1)):
        c=Wt.plane(s,0,0,f,'plaster','wall',9); sg=1 if np.dot(c.u,Wt.n)>0 else -1; a0,a1=sorted((0,-8*sg)); rect(c,a0,0,a1,TH,cream)
    ap=Wt.p((T0+T1)/2,TH+3.0,-4)
    for a,b in (((T0-.35,.35),(T1+.35,.35)),((T1+.35,.35),(T1+.35,-8.35)),((T0-.35,-8.35),(T0-.35,.35))):
        A=Wt.p(a[0],TH,a[1]); B=Wt.p(b[0],TH,b[1]); m=(A+B)/2; u=(B-A)/np.linalg.norm(B-A); v=ap-m; L=np.linalg.norm(v); v/=L; w=np.linalg.norm(B-A)
        if np.dot(np.cross(u,v),V(0,1,0))<0: u=-u; A=B
        k=K.chart(A,u,v,'roof','roof',8); poly(k,[(0,0),(w,0),(w/2,L)])
    tube(K,[ap-V(0,.1,0),ap+V(0,1.6,0)],.04); K.occl.append((Wt.p(T0,0,-8),Wt.p(T1,TH+1,0)))
    wall(Wt,0,T0,0,3.86,(),'plaster',sand); wall(Wt,T1,44,0,3.86,(),'plaster',sand); coping(Wt,0,T0,3.86); coping(Wt,T1,44,3.86); plinth(Wt,0,T0,.7,'rubble',.06); plinth(Wt,T1,44,.7,'rubble',.06)
    for s in (4.6,10.2,15.8,21.4,27.0): box(Wt,s,0,0,s+.62,3.86,.16,'ashlar',stone,'flrt',.03)
    bench(Wt,6.4); bench(Wt,17.9,1.6); oars(Wt,24.6)
    ivy(Wt,16.5,27,2.5,4.3,18,.3,hang=True); K.occl.append((Wt.p(0,0,-.5),Wt.p(29.5,4,0))); block(Wt,3,14,-7,-14,7.6,rose,1.4,4); block(Wt,17,26,-10,-17,6.6,cream,1.3,3)
    # ---------------------------------------------------------------- overhead, pots, weeds
    # a ring of slabs with setts laid in circles: the old turning place
    rc=K.chart((-5,.005,5),(1,0,0),(0,0,-1),'setts','floor',19); r2=K.chart((-5,.006,5),(1,0,0),(0,0,-1),'ashlar','floor',12); nseg=48
    for k in range(nseg):
        a0,a1=2*math.pi*k/nseg,2*math.pi*(k+1)/nseg
        for ra,rb,ch,um in ((0,1.2,rc,3),(1.2,2.4,rc,6),(2.4,3.7,rc,10),(3.7,4.25,r2,14)):
            q=[(5+r*math.cos(a),5+r*math.sin(a)) for r,a in ((ra,a0),(rb,a0),(rb,a1),(ra,a1))]; f=um/nseg; v0,v1=(ra/2,rb/2) if ch is rc else (.015,.24); uv=[(k*f,v0),(k*f,v1),((k+1)*f,v1),((k+1)*f,v0)]
            if ra==0: q,uv=q[1:3]+[q[0]],uv[1:3]+[uv[0]]
            poly(ch,q,(1,1,1) if ch is rc else (.72,.74,.74),uv)
    # a compass star let into the middle of the ring, flat as everything on this floor
    st=K.chart((-2.6,.009,2.6),(1,0,0),(0,0,-1),'ashlar','flat',12); pt=lambda r,a:(2.6+r*math.sin(a),2.6+r*math.cos(a))
    for k in range(8):
        a=k*math.pi/4+math.pi/8*0; L,b=(2.2,.50) if k%2==0 else (1.35,.62); e=math.pi/8
        for sd,t in ((-1,(1.10,1.02,.88)),(1,(.62,.34,.27))): q=[pt(0,0),pt(b,a+sd*e),pt(L,a)]; poly(st,q if sd>0 else [q[0],q[2],q[1]],t)
    for k in range(48):
        a0,a1=(math.pi*2*k/48,math.pi*2*(k+1)/48); poly(st,[pt(2.36,a0),pt(2.36,a1),pt(2.50,a1),pt(2.50,a0)],(.44,.42,.41))
    # ---------------------------------------------------------------- green, all of it flat against the walls or behind them
    def foot(F,s0,s1):                                                  # a strip of earth at the foot of the wall, planted: nothing comes out further than 0.36 m
        c=facing_rect(F,s0,0,s1,.33,0,'plaster',(.30,.21,.14),'t',tag='soil',dens=10); c.o=c.o+F.y*.010
        for i in range(int((s1-s0)*2.3)):
            s=s0+.35+(s1-s0-.7)*(i+R.random())/int((s1-s0)*2.3); a=R.uniform(-.14,.14); r=F.su*math.cos(a)+F.n*math.sin(a); r=r*(1 if R.random()<.5 else -1); k=R.random(); d=R.uniform(.10,.22)
            if k<.55: z=R.uniform(.6,.95); card(K,F.p(s,z*.30,d),r,F.y,z,z*.75,'crown',(R.uniform(.75,1.08),)*3,bend=.12,dens=6)
            elif k<.75: z=R.uniform(.5,.75); card(K,F.p(s,z*.36,d),r,-F.y,z,z*.8,'bloom',(R.uniform(.85,1.1),)*3,bend=.12,dens=6)
            else:
                u0=R.random()*.6; w_=R.uniform(.5,.8); h_=R.uniform(.35,.6); c=K.chart(F.p(s,0,d)-r*w_/2,r,F.y,'leaves','leaf',6,True); poly(c,[(0,0),(w_,0),(w_,h_),(0,h_)],(.8,.95,.8),[auv('weed',u0,0),auv('weed',u0+.22,0),auv('weed',u0+.22,1),auv('weed',u0,1)])
    def climber(F,s,h,w,bloom):                                         # trained up the wall from its foot: two stems and flat sprays, wider and thicker towards the top
        for sd in (-1,1): tube(K,[F.p(s+sd*.04,0,.09),F.p(s+sd*.10,h*.35,.07),F.p(s+sd*w*.45,h*.8,.07)],.022,'leaves',(1.1,1.05,1.0),4,'bark',dens=6)
        n=int(w*h*3.4)
        for i in range(n):
            t=(.14+.86*((i+R.random())/n)**.75)*h; q=s+R.gauss(0,.36)*w*(.35+.65*t/h); z=R.uniform(.65,1.05); a=R.uniform(-.5,.5); r=F.su*math.cos(a)+F.y*math.sin(a); f=R.random()<bloom
            card(K,F.p(q,t,.09+.12*R.random()),r,F.y*math.cos(a)-F.su*math.sin(a)+F.n*R.uniform(0,.12),z,z*(1.0 if f else .78),'bloom' if f else 'crown',(R.uniform(.78,1.1),)*3,bend=R.uniform(.05,.2),dens=6)
    def street(F,s,d,h,crown,n=58):                                     # a tree in the lane behind the wall: a crown over it and moving light under it
        C=F.p(s,0,d); top=C+V(0,h,0); tube(K,[C+V(0,2.6,0),C+V(.05,h*.72,.03),top],.17,'leaves',(1.15,1.1,1.05),7,'bark',dens=6)
        for k in range(5): a=k*1.257+R.uniform(-.3,.3); tube(K,[top-V(0,.5,0),top+V(math.cos(a)*crown*.5,crown*(.25+.2*R.random()),math.sin(a)*crown*.5)],.06,'leaves',(1.1,1.05,1.0),4,'bark',dens=5)
        for k in range(n):
            a=k*2.4; el=math.asin(-.55+1.5*(k+.5)/n); q=crown*(.62+.16*R.random() if k%3 else .30+.2*R.random()); c_=top+V(0,crown*.30,0)+V(math.cos(a)*math.cos(el)*q,math.sin(el)*q*.88,math.sin(a)*math.cos(el)*q); b=a+R.uniform(1.1,2.0); z=crown*R.uniform(.46,.70); g=R.uniform(.80,1.12)
            card(K,c_,V(math.cos(b),R.uniform(-.25,.25),math.sin(b)),V(R.uniform(-.35,.35),1,R.uniform(-.35,.35)),z,z*.78,'crown',(g*.80,g*.98,g*.84),bend=R.uniform(.2,.5),dens=5)
    for F,a,b in ((N,53.9,57.0),(N,59.1,63.4),(Wt,8.7,13.0),(Wt,20.0,26.8),(Wt,38.3,43.5),(E,.4,5.2),(E,9.8,12.9),(E,34.3,39.5),(S,23.3,32.6),(S,35.2,41.4)): foot(F,a,b)
    climber(N,61.0,3.6,1.5,.40); climber(Wt,23.6,3.5,1.6,.10); climber(Wt,12.0,3.3,1.1,.45); climber(E,2.2,3.6,1.5,.40); climber(E,37.6,3.4,1.2,.05); climber(S,29.8,3.5,1.6,.08); climber(S,39.6,3.3,1.1,.0)
    street(S,25.2,-1.9,6.6,2.3); street(S,31.6,-2.2,7.4,2.6); street(S,38.2,-1.9,6.4,2.2); street(Wt,6.3,-2.0,6.8,2.4); street(Wt,25.4,-2.1,7.2,2.5)
    for i in range(420):                                            # petals and dry leaves under the wall plants
        j=R.random(); x,z=(R.uniform(20,31.7),-22+abs(R.gauss(0,1.1))+.05) if j<.45 else (32-abs(R.gauss(0,.9))-.05,R.uniform(-21.8,-15)) if j<.6 else (-32+abs(R.gauss(0,.8))+.05,R.uniform(-5,16)) if j<.8 else (R.uniform(-9.5,8.5),22-abs(R.gauss(0,1.6))-.05)
        a=R.random()*6.28; w=R.uniform(.03,.055); fl=R.random()<.6; e=V(math.cos(a),0,math.sin(a)); c=K.chart(V(x,.008+R.random()*.006,z),e,np.cross(V(0,1,0),e),'leaves','flat',4); U=(3.52,.55) if fl else (2.5,.55); poly(c,[(0,0),(w,0),(w,w),(0,w)],(1,1,1) if fl else (1.5,1.1,.7),[((U[0]+p)/4,1-(U[1]-q)/2) for p,q in ((0,0),(.05,0),(.05,.05),(0,.05))])
    wires=[(N.p(14.2,6.2,.1),S.p(49.4,6.6,.1),.9),(N.p(41.6,8.2,.1),S.p(22.0,6.4,.1),1.1),(E.p(26.3,6.0,.1),S.p(1.2,6.2,.1),.6)]
    for a,b,d in wires: tube(K,sag(a,b,d,14),.026,n=4,dens=3,tag='wire')
    for s0 in (27.0,): 
        P=[N.p(s,4.55 if False else 6.3,.03) for s in (26.4,30,34.5,39,41.7)]; tube(K,P,.018,n=4,dens=5)
    for F,s in ((N,30.2),(N,34.7),(N,40.6),(N,2.4),(N,26.7),(S,3.5),(S,7.6),(S,13.6),(E,16.9),(E,27.0),(Wt,31.0),(Wt,36.0)): pot(F,s,plant='bloom' if R.random()<.5 else 'ivy',h=R.uniform(.32,.42),tint=R.choice([(.80,.44,.28),(.72,.40,.27),(.62,.56,.48)]))
    for F,L,g in ((N,64,34),(E,44,24),(S,64,30),(Wt,44,24)): weeds(F,.5,L-.5,g)
    K.charts=[c for c in K.charts if c.f and any(abs(np.ptp([p[0] for p in f[0]]))*abs(np.ptp([p[1] for p in f[0]]))>1e-7 for f in c.f)]
    return K
if __name__=='__main__':
    K=build(); t={}; a=0
    for c in K.charts:
        for f in c.f: t[c.mat]=t.get(c.mat,0)+len(f[0])-2
    print(len(K.charts),'charts',sum(t.values()),'triangles',t)
