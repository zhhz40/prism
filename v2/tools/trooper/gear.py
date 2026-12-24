# Builds every detailed ("high") part of the operator around the posed body and saves out/high.blend.
# Each object carries: slot (what it is made of), tris (its share of the light mesh), skin (how it follows the bones).
import sys,os; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
from bl import *; from patch import *; from rig import IX,nrm
import bmesh
from mathutils.bvhtree import BVHTree; from mathutils.kdtree import KDTree
OUT=HERE+'/../out/'; s=reset(); d=np.load(OUT+'body.npz'); V=d['V']; W=d['W']; BIND=d['bind']; J=lambda b:BIND[IX[b]][:3,3]
def mark(cx,cy,r=.0165):  # our own sign: a prism with the light going through it
    def f(u,v):
        x,y=u-cx,v-cy; tri=lambda k:np.minimum(np.minimum(y+k*.5,k*.5*1.0-(y*.5+x*.866)+k*0),k*.5-(y*.5-x*.866)); ring=step(tri(r),.0015)*(1-step(tri(r*.62),.0015)); ray_=step(.0016-np.abs(y-x*.25*np.sign(x)),.001)*step(np.abs(x)-r*.95,.001)*step(r*1.9-np.abs(x),.001)
        return 1-.86*np.maximum(ring,ray_)
    return f
CLOTH,GEAR,SHELL,POLY,LEATHER,LENS,TEAM,KNIT,METAL=range(9)
SET='base'
def reg(o,slot,tris,skin,**k):
    o['set']=SET; o['slot']=slot; o['tris']=tris; o['skin']=skin
    for a,b in k.items(): o[a]=b
    return o
def P(p,slot,tris,skin,paint=None,**k):
    o=mesh(p[0],p[1],p[2]); a=o.data.attributes.new('paint','FLOAT','POINT'); a.data.foreach_set('value',paint(*p[3]) if paint else np.ones(len(p[1])));  return reg(o,slot,tris,skin,**k)
def bvh(V,F): return BVHTree.FromPolygons([Vector(p) for p in V],[list(map(int,f)) for f in F])
arm=W[:,[IX[b+S] for b in ('uarm','farm','ftw','hand') for S in 'LR']].sum(1)
legs=np.load(OUT+'legs.npz'); top=np.load(OUT+'top.npz')
bF=d['body']; torso=bvh(V,[f for f in bF if arm[f].mean()<.45]); T_=d['tights']; torsoT=bvh(V,[f for f in T_ if arm[f].mean()<.3])
trous=bvh(legs['V'],legs['F']); _c=legs['V'][legs['F']].mean(1); leg={'L':bvh(legs['V'],legs['F'][_c[:,0]<0]),'R':bvh(legs['V'],legs['F'][_c[:,0]>0])}
def ray(b,o,dr,far=.8): # outermost hit coming from outside
    dr=np.asarray(dr,float); h=b.ray_cast(Vector(np.asarray(o)+dr*far),Vector(-dr),far); return None if h[0] is None else far-h[3]
def radial(bs,O,a,f,v0,v1,nu=73,nv=40,sg=2.0,pick=None):
    a=nrm(a); f=nrm(np.asarray(f,float)-np.dot(f,a)*a); r=np.cross(f,a); O=np.asarray(O,float); R=np.full((nu,nv),np.nan)   # f x a: right hand side for f=-z,a=+y is +x
    for j,v in enumerate(np.linspace(v0,v1,nv)):
        for i,u in enumerate(np.linspace(0,2*np.pi,nu)):
            dr=-np.sin(u)*r+np.cos(u)*f; q=[ray(b,O+a*v,dr,.42) for b in bs]; q=[x for x in q if x is not None]; R[i,j]=max(q) if q else np.nan
    m=np.nanmedian(R); R=np.where(np.isnan(R),m,R); R[-1]=R[0]; R=gblur(R,sg,True); R[-1]=R[0]; g=interp(R,0,2*np.pi,v0,v1,True)
    def base(u,v,off=0.): u=np.asarray(u,float); return O+np.asarray(v)[...,None]*a+(-np.sin(u)[...,None]*r+np.cos(u)[...,None]*f)*(g(u,v)+off)[...,None]
    base.R=g; return base
# ------------------------------------------------------------------ clothes
def cloth(name,z,cut,tris):
    near=KDTree(len(V)); [near.insert(q,i) for i,q in enumerate(V)]; near.balance(); aw=arm[[near.find(q)[1] for q in z['V']]]; keep_=lambda f:cut(z['V'][f].mean(0)) or aw[f].mean()>.25
    keep=[f for f in z['F'] if keep_(f)]; ids=np.unique(keep); mp=-np.ones(len(z['V']),int); mp[ids]=np.arange(len(ids))
    o=mesh(name,z['V'][ids],mp[np.array(keep)]); m=o.modifiers.new('s','SUBSURF'); m.levels=m.render_levels=1; reg(o,CLOTH,tris,'body')
    # the light twin starts from the even quads the cloth was cut from, laid on the folds
    A=z['V'].copy(); E=np.concatenate([z['F'][:,[i,(i+1)%4]] for i in range(4)]); 
    for _ in range(4):
        S=np.zeros_like(A); n=np.zeros(len(A)); np.add.at(S,E[:,0],A[E[:,1]]); np.add.at(n,E[:,0],1); np.add.at(S,E[:,1],A[E[:,0]]); np.add.at(n,E[:,1],1); A=.4*A+.6*S/n[:,None]
    B=z['V']+(z['V']-A)*0; B=A; k2=[f for f in z['C'] if keep_(f)]; ids=np.unique(k2); mp=-np.ones(len(z['V']),int); mp[ids]=np.arange(len(ids)); l=mesh(name+'_lo',B[ids],mp[np.array(k2)]); reg(l,CLOTH,0,'body',lowof=name); l.hide_render=True; return o
def undervest(c): x,y,z=c; return 1.17<y<1.43 and ((z<-.11 and abs(x)<.105) or (z>.03 and abs(x)<.11))
cloth('jacket',top,lambda c:c[1]>.995 and not undervest(c),1950)
cloth('trousers',legs,lambda c:True,1650)
# ------------------------------------------------------------------ plate carrier
smp=[(x,y,ray(torsoT,(x,y,-.03),(0,0,-1)),ray(torsoT,(x,y,-.03),(0,0,1))) for x in np.linspace(-.11,.11,9) for y in np.linspace(1.17,1.45,9)]
smp=np.array([q for q in smp if q[2] and q[3]]); A=np.c_[np.ones(len(smp)),smp[:,1],smp[:,1]**2,smp[:,0]**2]
cf=np.linalg.lstsq(A,smp[:,2],rcond=None)[0]; cb=np.linalg.lstsq(A,smp[:,3],rcond=None)[0]; print('plate fit',cf,cb)
def fz(x,y,c): return c[0]+c[1]*y+c[2]*y*y+max(c[3],-3.2)*x*x
front=lambda off:(lambda u,v:np.stack([-u,v,-.03-fz(u,v,cf)-.012-off],-1)); back=lambda off:(lambda u,v:np.stack([u,v,-.03+fz(u,v,cb)+.014+off],-1))
def carrier(u,v): w=.142-.03*np.clip((v-1.36)/.1,0,1); b=rbox(u,v,0,1.300,.29,.34,.03); return smin(smin(b,w-np.abs(u),.02),np.hypot(u,(v-1.50)*1.15)-.088,.015)
def rows(u,v,s,y0,n,x0=-9,x1=9,pitch=.050,wd=.025,tack=.038): # webbing rows with bar tacks
    H=np.zeros_like(u)
    for i in range(n):
        q=np.minimum(wd/2-np.abs(v-y0-i*pitch),np.minimum(u-x0,x1-u)); q=np.minimum(q,s-.012); H=np.maximum(H,.0030*step(q,.0025)*(1-.55*groove(np.mod(u+tack/2,tack)-tack/2,.0028)))
    return H
edge=lambda s,at=.011:-.0016*groove(s-at,.0022)+.0014*step(at-.002-s,.002)      # bound edge with its seam
hv=lambda t,r=.012:(lambda u,v,s:t*bev(s,r)+edge(s))
P(patch('vest_f',(-.15,.15,1.11,1.48),.0025,carrier,front(0),lambda u,v,s:hv(.021)(u,v,s)+rows(u,v,s,1.445,1)),GEAR,150,'torso')
P(patch('vest_b',(-.15,.15,1.11,1.48),.0025,carrier,back(0),lambda u,v,s:hv(.021)(u,v,s)+rows(u,v,s,1.155,6)),GEAR,120,'torso')
for i,x in enumerate((-.090,0,.090)):
    sd=lambda u,v,x=x:rbox(u,v,x,1.165+.004*(i==1),.083,.150,.010)
    def h(u,v,s,x=x): 
        q=.036*bev(s,.010)*(1-.10*np.clip((v-1.09)/.15,0,1))+edge(s,.006); st=.0125-np.abs(u-x); q+=.0028*step(st,.003)*step(1.225-v,.004); q-=.0022*groove(v-1.214,.0025)*step(s-.008,.002); q-=.0014*groove(v-1.132,.002)
        return q-.0035*step(v-1.231,.006)
    P(patch('mag%d'%i,(x-.045,x+.045,1.08,1.25),.0022,sd,front(.017),h),GEAR,40,'torso')
    P(patch('magtop%d'%i,(x-.036,x+.036,1.20,1.295),.002,lambda u,v,x=x:rbox(u,v,x+.002,1.244,.064,.062,.005),front(.020),lambda u,v,s,x=x:.026*bev(s,.004)-.0015*groove(np.mod(v,.012)-.006,.0018)*step(s-.006)*step(v-1.244)),POLY,14,'torso')
P(patch('admin',(-.10,.10,1.31,1.42),.0022,lambda u,v:rbox(u,v,-.012,1.358,.165,.076,.010),front(.018),lambda u,v,s:.016*bev(s,.008)+edge(s,.006)-.002*groove(v-1.386,.0025)*step(s-.006)),GEAR,34,'torso')
P(patch('patch_f',(-.09,.09,1.32,1.40),.002,lambda u,v:rbox(u,v,-.045,1.354,.062,.040,.004),front(.0350),lambda u,v,s:.0022*bev(s,.0015)-.0009*groove(s-.004,.0015)),TEAM,8,'torso',paint=mark(-.045,1.352,.012))
SET='std'
def packh(u,v,s): 
    q=.052*bev(s,.030)*(.82+.18*np.clip((1.40-v)/.2,0,1))+.004*np.sin(u*38)*np.sin(v*31+1)*step(s-.02,.02)
    q-=.0028*groove(s-.036,.003); q+=.002*step(s-.038,.004); return q+rows(u,v,s,1.215,3,-.085,.085)
P(patch('pack',(-.13,.13,1.15,1.47),.0025,lambda u,v:smin(rbox(u,v,0,1.305,.225,.275,.035),.105-.02*np.clip((v-1.35)/.1,0,1)-np.abs(u),.02),back(.016),packh),GEAR,150,'torso')
P(patch('patch_b',(-.09,.09,1.36,1.42),.002,lambda u,v:rbox(u,v,0,1.392,.105,.034,.004),back(.064),lambda u,v,s:.004*bev(s,.002)-.0009*groove(s-.004,.0015)),TEAM,8,'torso',paint=mark(0,1.390,.0125))
SET='base'
tor=radial([torsoT],(0,0,-.03),(0,1,0),(0,0,-1),.96,1.46,nv=45,sg=2.2)
KU=.155
for S,s0 in (('L',1),('R',-1)):
    c=s0*np.radians(91); P(patch('cummer'+S,(c-.85,c+.85,1.08,1.27),.0026,lambda u,v,c=c:rbox(u*KU,v,c*KU,1.175,.215,.160,.012),lambda u,v:tor(u,v,.013),lambda u,v,s:.010*bev(s,.005)+edge(s,.006)+rows(u*KU,v,s,1.120,4,pitch=.040),scale=(KU,1)),GEAR,56,'torso')
    # shoulder strap, over the trapezius from plate to plate
    sx=.098*(-s0); O=np.array([sx,1.40,-.025]); th=np.linspace(-.1,np.pi+.1,60); jac=bvh(top['V'],top['F'])
    rr=np.array([[ray(jac,O+[dx,0,0],(0,np.sin(a),-np.cos(a)),.4) or .1 for a in th] for dx in np.linspace(-.035,.035,9)]); rr=gblur(rr,2.2); g=interp(rr,-.035,.035,-.1,np.pi+.1)
    base=lambda u,v,O=O,g=g:O+np.stack([-u,np.sin(v)*(g(-u,v)+.005),-np.cos(v)*(g(-u,v)+.005)],-1)
    P(patch('strap'+S,(-.034,.034,.12,np.pi-.12),.0026,lambda u,v:np.minimum(.027+.006*np.sin(np.clip(v,0,np.pi))-np.abs(u),(np.minimum(v,np.pi-v)-.14)*.11),base,lambda u,v,s:.012*bev(s,.006)+edge(s,.006),scale=(1,.11)),GEAR,64,'chest')
# radio on the left side, its aerial up behind the shoulder
P(patch('radio',(.75,1.35,1.10,1.30),.002,lambda u,v:rbox(u*KU,v,1.05*KU,1.205,.058,.150,.006),lambda u,v:tor(u,v,.020),lambda u,v,s:.034*bev(s,.005)-.003*step(rbox(u*KU,v,1.05*KU,1.235,.036,.030,.004),.0015)-.002*groove(np.mod(v,.010)-.005,.0016)*step(rbox(u*KU,v,1.05*KU,1.175,.036,.040,.004)),scale=(KU,1)),POLY,34,'torso')
def tube(name,pts,rad,slot,tris,skin,n=14,cap=True):
    pts=np.array(pts,float); rad=np.broadcast_to(rad,len(pts)); Vv=[];Ff=[]; t=np.gradient(pts,axis=0); up=np.array([.3,.2,.9])
    for i,(p,r) in enumerate(zip(pts,rad)):
        tt=nrm(t[i]); a=nrm(np.cross(tt,up)); b=np.cross(tt,a); Vv+=[p+r*(np.cos(k)*a+np.sin(k)*b) for k in np.linspace(0,2*np.pi,n,endpoint=False)]
    for i in range(len(pts)-1): Ff+=[(i*n+k,i*n+(k+1)%n,(i+1)*n+(k+1)%n,(i+1)*n+k) for k in range(n)]
    if cap: Ff+=[tuple(range(n))[::-1],tuple(range((len(pts)-1)*n,len(pts)*n))]
    o=mesh(name,np.array(Vv),Ff); bm=bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(o.data); bm.free(); o.data.shade_smooth(); return reg(o,slot,tris,skin,tube=1)
ap=tor(np.array([1.12]),np.array([1.28]),.040)[0]; tube('aerial',[ap,ap+[-.012,.10,.03],ap+[-.018,.20,.055],ap+[-.018,.33,.07]],[.0065,.006,.005,.0045],POLY,18,'chest',10)
# ------------------------------------------------------------------ belt line
bel=radial([torsoT,trous],(0,0,-.02),(0,1,0),(0,0,-1),.74,1.06,nv=33,sg=1.6)
P(patch('belt',(0,2*np.pi,.985,1.060),.0026,lambda u,v:.0225-np.abs(v-1.020),lambda u,v:bel(u,v,.010),lambda u,v,s:.007*bev(s,.003)+edge(s,.005)-.001*groove(np.mod(u*KU,.038)-.019,.0025)*step(s-.007),scale=(KU,1)),GEAR,120,'hips')
P(patch('buckle',(-.3,.3,.98,1.065),.0018,lambda u,v:rbox(u*KU,v,0,1.020,.062,.052,.008),lambda u,v:bel(u,v,.015),lambda u,v,s:.010*bev(s,.003)-.004*step(rbox(u*KU,v,0,1.020,.030,.026,.004),.002)-.003*groove(np.abs(u*KU)-.021,.002),scale=(KU,1)),METAL,20,'hips')
def pouch(name,u0,y,w,h,t,tr,slot=GEAR,flap=.38,bone='hips',off=.016,base=bel):
    P(patch(name,(u0-w/KU*.7,u0+w/KU*.7,y-h*.6,y+h*.6),.0024,lambda u,v:rbox(u*KU,v,u0*KU,y,w,h,.014),lambda u,v:base(u,v,off),lambda u,v,s:t*bev(s,min(.016,t*.7))+edge(s,.007)+.0035*step(v-(y+h/2-h*flap),.003)*step(s-.004,.003)+.0025*step(.011-np.abs(u*KU-u0*KU),.003)*step(y+h*.5-h*flap*1.35-v+.03,.004)*step(v-(y+h/2-h*flap-.03),.004),scale=(KU,1)),slot,tr,bone)
pouch('p_l1',1.05,.985,.074,.115,.030,38); pouch('p_l2',1.62,.975,.088,.135,.042,42); pouch('p_b',np.pi+.12,.985,.150,.110,.046,46); pouch('p_br',np.pi+1.15,.985,.078,.120,.036,38)
# ------------------------------------------------------------------ legs: cargo pockets, knee pads, holster
for S,sg in (('L',-1),('R',1)):
    kn,hp,an=J('shin'+S),J('thigh'+S),J('foot'+S)
    th=radial([leg[S]],kn,hp-kn,(0,0,-1),.02,.36,nv=30,sg=1.8); RK=.085; uo=-sg*np.radians(97)
    y0=.165 if S=='L' else .150
    P(patch('cargo'+S,(uo-1.25,uo+1.25,y0-.12,y0+.12),.0025,lambda u,v:rbox(u*RK,v,uo*RK,y0,.150,.180,.012),lambda u,v:th(u,v,-.001),lambda u,v,s:.016*bev(s,.012)+edge(s,.006)+.0045*step(v-(y0+.045),.003)*step(s-.002,.003)+.003*np.sin(u*9+v*40)*step(s-.02,.02)-.0018*groove(u*RK-uo*RK-.02,.004)*step(s-.012),scale=(RK,1)),CLOTH,60,'near')
    sh=radial([leg[S]],kn,kn-an,(0,0,-1),-.16,.12,nv=34,sg=2.2); RS=.075
    def pad(u,v,s):
        r=np.hypot(u*RS,(v-.0)*.9); q=.020*bev(s,.016); lip=np.minimum(s-.013,9); q-=.005*step(.013-s,.004); q+=.004*bev(np.maximum(0,.040-r),.03)
        return q-.0028*groove(v+.036,.004)*step(s-.012)-.0028*groove(v-.040,.004)*step(s-.012)
    P(patch('knee'+S,(-1.3,1.3,-.11,.10),.0024,lambda u,v:smin(rbox(u*RS,v,0,-.006,.128,.168,.040),.066-.018*np.clip((-v-.03)/.06,0,1)-np.abs(u*RS),.02),lambda u,v:sh(u,v,.004),pad,scale=(RS,1)),SHELL,130,'knee'+S)
    for q,yy in (('a',.052),('b',-.060)): P(patch('kstrap%s%s'%(q,S),(.85,2*np.pi-.85,yy-.02,yy+.02),.0026,lambda u,v,yy=yy:.0135-np.abs(v-yy),lambda u,v:sh(u,v,.001),lambda u,v,s:.0045*bev(s,.0025),scale=(RS,1)),GEAR,40,'knee'+S)
th=radial([leg['R']],J('shinR'),J('thighR')-J('shinR'),(0,0,-1),.20,.46,nv=30,sg=2.2); RK=.095; uo=-np.radians(88)
P(patch('holster',(uo-1.0,uo+1.0,.22,.46),.0022,lambda u,v:smin(rbox(u*RK,v,uo*RK,.335,.082-.0*v,.190,.014),.041-.10*np.clip(.30-v,0,1)-np.abs(u*RK-uo*RK+.006),.01),lambda u,v:th(u,v,.008),lambda u,v,s:.036*bev(s,.008)-.003*step(rbox(u*RK,v,uo*RK,.31,.045,.085,.006),.002)+.0022*step(.012-np.abs(v-.385),.002),scale=(RK,1)),POLY,44,'thighR')
hb=th(np.array([uo]),np.array([.435]),.026)[0]; ax=nrm(J('thighR')-J('shinR'))
def boxy(name,C,X,Y,Z,hx,hy,hz,bv,slot,tris,skin,seg=3):
    X,Y,Z=map(nrm,(X,Y,Z)); vs=[C+a*hx*X+b*hy*Y+c*hz*Z for a in (-1,1) for b in (-1,1) for c in (-1,1)]; o=mesh(name,np.array(vs),[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)])
    bm=bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(o.data); bm.free(); m=o.modifiers.new('b','BEVEL'); m.width=bv; m.segments=seg; m.harden_normals=False; o.data.shade_smooth(); return reg(o,slot,tris,skin,cage=1)
boxy('pistol',hb+[0,.012,.012],(1,0,0),nrm(ax+np.array([0,0,.35])),(0,-.3,1),.0145,.048,.024,.006,POLY,12,'thighR')
P(patch('hstrap',(0,2*np.pi,.27,.31),.0028,lambda u,v:.017-np.abs(v-.29),lambda u,v:th(u,v,.001),lambda u,v,s:.0045*bev(s,.0025),scale=(RK,1)),GEAR,28,'thighR')
# ------------------------------------------------------------------ sleeve patches, cuffs
for S,sg in (('L',-1),('R',1)):
    a,b=J('uarm'+S),J('farm'+S); jac=bvh(top['V'],top['F']); f0=np.array([sg*1.,.15,-.25 if S=='L' else .1]); ut=radial([jac],a,b-a,f0,.05,.22,nv=20,sg=1.8); RU=.07
    P(patch('patch_'+S,(-.8,.8,.05,.17),.002,lambda u,v:rbox(u*RU,v,0,.108,.056,.066,.005),lambda u,v:ut(u,v,.0015),lambda u,v,s:.0026*bev(s,.0015)-.001*groove(s-.005,.0016),scale=(RU,1)),TEAM,8,'uarm'+S,paint=lambda u,v:mark(0,.106)(u*RU,v))
exec(open(HERE+'/gear2.py').read())
exec(open(HERE+'/guns.py').read()); SET='base'
exec(open(HERE+'/boss.py').read())
bpy.ops.wm.save_as_mainfile(filepath=OUT+'high.blend')
for o in bpy.data.objects:
    if 'paint' not in o.data.attributes: a=o.data.attributes.new('paint','FLOAT','POINT'); a.data.foreach_set('value',np.ones(len(o.data.vertices)))
bpy.ops.wm.save_as_mainfile(filepath=OUT+'high.blend')
n=sum(o['tris'] for o in bpy.data.objects); print('parts',len(bpy.data.objects),'planned tris',n)
