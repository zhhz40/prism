# ------------------------------------------------------------------ the five who lead: each has a helmet, shoulders, a back or a shield of its own.
# 'plA' and 'plB' are pieces that can be shot off (a bone of their own that follows the arm or the chest until then).
def B_(id): global SET; SET='b:'+id
def two(name,rng,res,sdf,base,h,slot,tris,skin,scale=(1,1),back=None,th=.006,**k): # a sheet with a face on both sides
    P(patch(name,rng,res,sdf,base,h,scale=scale),slot,tris,skin,**k)
    e=1e-3
    def rev(u,v): return base(-np.asarray(u),v)
    P(patch(name+'_in',(-rng[1],-rng[0],rng[2],rng[3]),res*1.6,lambda u,v:sdf(-u,v)-.0005,rev,lambda u,v,s:0*u+.0012-.0005,scale=scale,drop=.0),back or slot,max(10,tris//4),skin)
def cyl(O,d,f,R,r2=None): # sheet on a cylinder: u angle, v metres along d
    d=nrm(d); f=nrm(np.asarray(f,float)-np.dot(f,d)*d); r=np.cross(f,d); O=np.asarray(O,float); r2=r2 or R
    return lambda u,v:O+np.asarray(v)[...,None]*d+np.cos(u)[...,None]*f*R-np.sin(u)[...,None]*r*r2
def ell(C,ax): # forward sheet on an ellipsoid; u to the figure's left, v up, metres
    C=np.asarray(C,float); a,b,c=ax
    def f(u,v): x=np.asarray(u)/a; y=np.asarray(v)/b; return C+np.stack([-a*np.sin(x)*np.cos(y),b*np.sin(y),-c*np.cos(x)*np.cos(y)],-1)
    return f
def gprof(name,pts,hw,bv,slot,skin,x=0.,seg=3): # a plate standing in the middle plane: pts (z,y)
    n=len(pts); a=[(x-hw,y,z) for z,y in pts]+[(x+hw,y,z) for z,y in pts]; o=mesh(name,np.array(a,float),[tuple(range(n)),tuple(range(n,2*n))[::-1]]+[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)])
    bm=bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(o.data); bm.free()
    m=o.modifiers.new('b','BEVEL'); m.width=bv; m.segments=seg; m.limit_method='ANGLE'; m.angle_limit=.3; o.data.shade_smooth(); return low_of(reg(o,slot,4*n,skin))
def lim(tab,sc=1.): 
    a,m=zip(*tab)
    def f(u,v): ph,al=pol(u,v); return (np.interp(al,a,m)-ph)*np.pi/180*R
    return f
LAMP=9; ARM={S:(J('uarm'+S),J('farm'+S),J('hand'+S)) for S in 'LR'}; OUT_={'L':np.array([-1.,.18,-.20]),'R':np.array([1.,.18,.05])}
bolts=lambda u,v,pts,r=.006,t=.003:sum(t*step(disc(u,v,a,b,r),.0015) for a,b in pts)
# ---- Anvil: a slab. Bucket helmet with one slit, a shield on the left shoulder
B_('anvil')
P(patch('an_helm',(-.25,.25,-.25,.25),.0028,lim([(0,80),(30,83),(60,98),(90,112),(120,116),(180,118)]),lambda u,v:hel(u,v,.024),lambda u,v,s:.010*bev(s,.007)+.007*step(.020-np.abs(u),.004)*step(s-.012)+.005*step(.020-s,.003)+bolts(u,v,((.085,.03),(-.085,.03),(.085,-.05),(-.085,-.05)),.009,.004),drop=.014),SHELL,520,'head')
def wed(u,v): a=np.sqrt(u*u+.0008); return np.stack([-u,1.690+v,-(.206-.62*(a-.028)-1.1*np.clip(-(v+.040),0,1)**1.0*.35-.35*np.clip(v-.03,0,1))],-1)
P(patch('an_face',(-.10,.10,-.12,.08),.0020,lambda u,v:smin(smin(rbox(u,v,0,-.020,.172,.170,.018),.086-.42*np.clip(-(v+.03),0,1)-np.abs(u),.012),.07-v,.004),wed,lambda u,v,s:.012*bev(s,.005)+.004*np.exp(-(u/.007)**2)*step(.004-v)+.005*step(v-.042,.003)-.013*step(rbox(u,v,0,.022,.128,.013,.005),.002)-sum(.006*step(rbox(np.abs(u),v,x,-.047-.12*(x-.02),.006,.036,.003),.0015) for x in (.020,.034,.048))+bolts(np.abs(u),v,((.070,.050),(.070,-.010)),.005,.002),drop=.020),SHELL,150,'head')
P(patch('an_eye',(-.07,.07,.01,.035),.0020,lambda u,v:rbox(u,v,0,.022,.124,.010,.004),wed,lambda u,v,s:.003+0*s,drop=-.003),LENS,16,'head')
a,b,h_=ARM['L']; shA=cyl(a+np.array([-.012,.0,0]),b-a,OUT_['L'],.128,.150)
two('an_shield',(-1.30,1.30,-.15,.30),.0032,lambda u,v:smin(rbox(u*.14,v,0,.075,.350,.430,.040),.42-np.abs(u*.14)-.9*np.clip(-v-.02,0,1)*1.6,.02),shA,lambda u,v,s:.015*bev(s,.007)+.006*step(.022-s,.003)-.004*groove(v-.055,.004)*step(s-.024)-.004*groove(v-.175,.004)*step(s-.024)+bolts(np.abs(u*.14),v,((.120,-.080),(.120,.115),(.120,.235)),.008,.004),SHELL,240,'plA',scale=(.14,1),back=GEAR)
P(patch('an_mark',(-.5,.5,-.10,.27),.0026,lambda u,v:rbox(u*.14,v,-.052,.085,.040,.260,.004),shA,lambda u,v,s:.0165+.0014*bev(s,.0012),scale=(.14,1)),TEAM,20,'plA')
a,b,h_=ARM['R']; shB=cyl(a,b-a,OUT_['R'],.100,.112)
two('an_pauld',(-1.5,1.5,-.09,.16),.0028,lambda u,v:rbox(u*.105,v,0,.030,.255,.225,.040),shB,lambda u,v,s:.014*bev(s,.008)+.006*step(.022-v,.003)+.005*step(.018-s,.003),SHELL,120,'uarmR',scale=(.105,1),back=GEAR)
P(patch('an_chest',(-.16,.16,1.23,1.49),.0028,lambda u,v:smin(rbox(u,v,0,1.360,.290,.210,.030),.135-.5*np.clip(v-1.41,0,1)-np.abs(u),.02),front(.036),lambda u,v,s:.024*bev(s,.010)+.006*step(rbox(u,v,0,1.36,.19,.12,.02),.004)-.004*groove(v-1.30-.35*np.abs(u),.004)*step(s-.02)+bolts(np.abs(u),v,((.112,1.40),(.100,1.29)),.008,.004)),SHELL,130,'plB')
# ---- Mauler: a brawler. Brimmed helmet with a cage, padded rolls on the shoulders, forearm guards, shells across the chest
B_('mauler')
P(patch('ma_helm',(-.24,.24,-.24,.24),.0028,lim([(0,72),(35,74),(60,80),(100,86),(135,100),(180,106)]),lambda u,v:hel(u,v,.020),lambda u,v,s:.010*bev(s,.004)+.017*step(.013-s,.005)+.008*step(.008-np.abs(np.abs(u)-.034),.003)*step(s-.018)*step(v+.12)+.004*step(rbox(u,v,0,-.02,.03,.18,.01),.003),drop=.014),SHELL,520,'head')
P(patch('ma_eye',(-.09,.09,-.04,.06),.0024,lambda u,v:smin(rbox(u,v,0,.012,.150,.056,.026),nose(u,v)-.010,.01),lambda u,v:fac(u,v,.012),lambda u,v,s:.008*np.clip(s/.022,0,1)**.5),LENS,60,'head')
P(patch('ma_jaw',(-.09,.09,-.14,.0),.0024,lambda u,v:smin(rbox(u,v,0,-.072,.140,.105,.030),-v-.010,.006),lambda u,v:fac2(u,v,.008),lambda u,v,s:.010*bev(s,.008)+.003*np.sin(v*160)*step(s-.012,.01)),LEATHER,70,'head')
for i,x in enumerate((-.066,-.034,0,.034,.066)):
    y=np.linspace(0,1,7); zz=-(.178-4.6*x*x)-.040*np.sin(np.pi*(.18+.82*y))**.8; tube('ma_bar%d'%i,np.stack([x*(1-.22*y),1.752-.158*y+.9*x*x,zz],1),.0052,METAL,56,'head',10)
for i,(y0,r) in enumerate(((1.690,.0055),(1.622,.0050))):
    x=np.linspace(-.084+.012*i,.084-.012*i,9); tube('ma_hoop%d'%i,np.stack([x,0*x+y0,-(.219-.012*i-7.0*x*x)],1),r,METAL,64,'head',10)
for S in 'LR':
    a,b,h_=ARM[S]; O_=cyl(a,b-a,OUT_[S],.094,.100)
    P(patch('ma_roll'+S,(-1.95,1.95,-.09,.155),.0032,lambda u,v:rbox(u*.1,v,0,.030,.380,.225,.030),O_,lambda u,v,s:.010*bev(s,.010)+.021*np.abs(np.sin((v+.085)/.0750*np.pi))**.65*step(s-.004,.010),scale=(.1,1)),GEAR,190,'plA' if S=='L' else 'uarmR')
    P(patch('ma_tag'+S,(-.6,.6,-.02,.06),.0024,lambda u,v:rbox(u*.1,v,0,.027,.070,.040,.004),O_,lambda u,v,s:.0305+.0016*bev(s,.0012),scale=(.1,1)),TEAM,8,'plA' if S=='L' else 'uarmR')
    fa=cyl(b,h_-b,OUT_[S]+np.array([0,.5,-.2]),.062,.062)
    P(patch('ma_vamb'+S,(-2.2,2.2,.055,.235),.0026,lambda u,v:rbox(u*.062,v,0,.145,.262,.170,.022),fa,lambda u,v,s:.010*bev(s,.005)+.005*step(.016-np.abs(v-.095),.003)+.005*step(.016-np.abs(v-.190),.003)+.004*step(.014-np.abs(u*.062),.003)*step(s-.004),scale=(.062,1)),SHELL,110,'farm'+S)
bl_=front(.054); ba,bb_=np.array([.115,1.455]),np.array([-.125,1.135])
P(patch('ma_belt',(-.17,.17,1.08,1.49),.0028,lambda u,v:seg(u,v,ba,bb_,.027),bl_,lambda u,v,s:.007*bev(s,.004)+edge(s,.006)),LEATHER,50,'plB')
_d2=(bb_-ba)/np.linalg.norm(bb_-ba); _n2=np.array([-_d2[1],_d2[0]])
for k in range(9):
    c_=ba+_d2*(.030+.041*k); q0,q1=c_-_n2*.026,c_+_n2*.034; f3=lambda q:front(.071)(np.array([q[0]]),np.array([q[1]]))[0]; tube('ma_cart%d'%k,[f3(q0),f3(q0+(q1-q0)*.72),f3(q1)],[.0125,.0125,.0100],GACC,30,'plB',12)
# ---- Lancer: tall and narrow. A swept crest, one round eye, a torn cape, a lance over the right shoulder
B_('lancer')
P(patch('la_helm',(-.24,.24,-.24,.24),.0028,lim([(0,70),(35,70),(60,76),(100,84),(135,96),(180,104)]),lambda u,v:hel(u,v,.016),lambda u,v,s:.008*bev(s,.006)+.010*np.clip(1-np.abs(u)/.055,0,1)**1.5+.0035*step(np.abs(u)-.052-.10*np.clip(v,-1,.1),.003)*step(s-.008),drop=.012),SHELL,420,'head')
gprof('la_crest',[(-.178,1.786),(-.150,1.836),(-.085,1.874),(-.005,1.897),(.080,1.899),(.170,1.878),(.275,1.832),(.180,1.840),(.110,1.822),(.078,1.786),(.040,1.795),(-.060,1.812)],.0080,.006,SHELL,'head')
P(patch('la_wrap',(-.12,.12,-.155,.055),.0026,lambda u,v:smin(rbox(u,v,0,-.050,.205,.185,.040),.045-v,.01),lambda u,v:fac2(u,v,.008),lambda u,v,s:.009*bev(s,.010)+.0035*np.sin(v*120+3*np.sin(u*14+1))*step(s-.010,.012)),KNIT,150,'head')
P(patch('la_band',(-.12,.12,-.01,.04),.0024,lambda u,v:rbox(u,v,0,.014,.215,.032,.006),lambda u,v:fac(u,v,.020),lambda u,v,s:.004*bev(s,.003)),GEAR,30,'head')
ey=np.array([.026,1.714,-.150]); tube('la_eye',[ey,ey+[0,0,-.045],ey+[0,0,-.050],ey+[0,0,-.064],ey+[0,0,-.066]],[.029,.029,.0345,.0345,.0300],METAL,64,'head',28)
q=np.array([ey+[np.cos(k)*.0290,np.sin(k)*.0290,-.0668] for k in np.linspace(0,2*np.pi,12,endpoint=False)]); reg(mesh('la_lens',q,[tuple(range(12))[::-1]]),LENS,10,'head',cage=1)
def cap(u,v): t=np.clip((1.47-v)/.85,0,1); fo=np.sin(u*34+2.0*np.sin(v*7))*(.004+.020*t); return np.stack([u*(1+.42*t),v,.150+.075*np.sin(np.pi*np.clip(t*1.1,0,1)*.5)-1.15*u*u*(1-t*.75)+fo],-1)
two('la_cape',(-.235,.235,.58,1.50),.0050,lambda u,v:np.minimum(smin(.215-np.abs(u),1.485-1.1*u*u-v,.02),v-(.70+.10*np.abs(np.sin(u*15+.4))+.16*np.clip(u,0,1)+.03*np.sin(u*41))),cap,lambda u,v,s:.003*bev(s,.003)+.0016*groove(s-.012,.003),CLOTH,240,'cape')
P(patch('la_hem',(-.24,.24,1.36,1.50),.0030,lambda u,v:smin(.225-np.abs(u),.030-np.abs(v-(1.462-1.1*u*u)),.01),cap,lambda u,v,s:.018*bev(s,.012)+.003*np.sin(u*70)*step(s-.008,.01)),KNIT,70,'chest')
L0,L1=np.array([.045,.86,.262]),np.array([.205,2.02,.205]); ld=L1-L0
tube('la_lance',[L0,L0+ld*.06,L0+ld*.10,L0+ld*.62,L0+ld*.66,L0+ld*.86,L0+ld*.865,L0+ld*.90,L0+ld*1.0],[.010,.020,.0165,.0165,.0230,.0200,.0110,.0135,.0020],METAL,110,'plB',16)
tube('la_ring',[L0+ld*.70,L0+ld*.74],[.0245,.0245],TEAM,16,'plB',16); tube('la_ring2',[L0+ld*.78,L0+ld*.80],[.0225,.0225],TEAM,16,'plB',16)
for S in 'LR':
    a,b,h_=ARM[S]; O_=cyl(a,b-a,OUT_[S]+np.array([0,.25,0]),.092,.094)
    two('la_sh'+S,(-1.25,1.25,-.10,.19),.0028,lambda u,v:np.minimum(rbox(u*.093,v,0,.040,.200,.270,.030),.175-1.05*np.abs(u*.093)-v),O_,lambda u,v,s:.006*bev(s,.004)+.007*(np.mod((v+1.2*np.abs(u*.093)+.12)/.062,1))*step(s-.003,.004)+.004*np.exp(-(u*.093/.006)**2),SHELL,96,'plA' if S=='L' else 'uarmR',scale=(.093,1),back=GEAR)
# ---- Tempest: the storm. A round mirror helmet with a light under it, two charged cells on the back, hoops on the shoulders
B_('tempest')
P(patch('te_dome',(-.25,.25,-.25,.25),.0028,lim([(0,66),(30,68),(55,88),(75,108),(110,112),(180,112)]),lambda u,v:hel(u,v,.027),lambda u,v,s:.007*bev(s,.005)+.004*step(.010-s,.002)-.0025*groove(np.abs(u)-.050,.003)*step(s-.012),drop=.013),SHELL,460,'head')
vis=ell((0,1.704,-.066),(.112,.128,.128))
P(patch('te_visor',(-.135,.135,-.05,.075),.0026,lambda u,v:smin(rbox(u,v,0,.018,.250,.104,.044),.070-v,.01),vis,lambda u,v,s:.004*np.clip(s/.03,0,1)**.5,drop=.004),LENS,150,'head')
P(patch('te_light',(-.13,.13,-.06,-.02),.0020,lambda u,v:.0042-np.abs(v+.040-.10*u*u*4),vis,lambda u,v,s:.0045+.002*bev(s,.002)),LAMP,40,'head')
P(patch('te_jaw',(-.12,.12,-.14,-.03),.0024,lambda u,v:smin(rbox(u,v,0,-.090,.190,.090,.034),-v-.047+.4*u*u,.004),vis,lambda u,v,s:.010*bev(s,.006)-.005*step(rbox(np.abs(u),v,.052,-.096,.034,.026,.008),.003)+.004*step(rbox(np.abs(u),v,.052,-.096,.024,.006,.002),.002),drop=.006),SHELL,130,'head')
for S,sg in (('L',-1),('R',1)):
    x0=sg*.082; p_=lambda y,x0=x0:np.array([x0,y,.215]); A_='plB'
    tube('te_cell'+S,[p_(y) for y in (1.075,1.088,1.115,1.120,1.200,1.205,1.225,1.230,1.310,1.315,1.335,1.340,1.440,1.470,1.485)],[.030,.050,.054,.0475,.0475,.053,.053,.0475,.0475,.053,.053,.0475,.0475,.040,.022],SHELL,150,A_,20)
    for i,y in enumerate((1.160,1.270,1.390)): tube('te_glow%d%s'%(i,S),[p_(y-.022),p_(y+.022)],[.0484,.0484],LAMP,40,A_,20,False)
    tube('te_mast'+S,[p_(1.480),p_(1.53)+[sg*.012,0,.01],p_(1.76)+[sg*.050,0,.04],p_(1.90)+[sg*.095,0,.05]],[.012,.0085,.006,.0035],METAL,40,A_,10)
    a,b,h_=ARM[S]; dd=nrm(b-a); f=nrm(OUT_[S]-OUT_[S].dot(dd)*dd); r_=np.cross(f,dd)
    for i,(t,rr) in enumerate(((-.030,.100),(.045,.104),(.120,.092))):
        c_=a+dd*t; k=np.linspace(-1.75,1.75,15); tube('te_hoop%d%s'%(i,S),[c_+(np.cos(x)*f-np.sin(x)*r_)*rr for x in k],.0125 if i!=1 else .0100,SHELL if i!=1 else LAMP,96,'plA' if S=='L' else 'uarmR',10)
P(patch('te_bridge',(-.10,.10,1.12,1.42),.0030,lambda u,v:rbox(u,v,0,1.270,.120,.230,.020),back(.018),lambda u,v,s:.050*bev(s,.014)-.004*groove(np.mod(v,.030)-.015,.004)*step(s-.018)),POLY,60,'plB')
P(patch('te_ring',(-.06,.06,1.31,1.43),.0022,lambda u,v:disc(u,v,0,1.372,.046),front(.030),lambda u,v,s:.018*bev(s,.007)-.010*step(s-.014,.002)),METAL,70,'torso')
P(patch('te_core',(-.04,.04,1.33,1.41),.0022,lambda u,v:disc(u,v,0,1.372,.031),front(.030),lambda u,v,s:.010+.004*bev(s,.02)),LAMP,24,'torso')
# ---- Colossus: a walking bunker. A collar as high as its ears, a sunken dome with a port, plates over plates, two stacks
B_('colossus')
P(patch('co_dome',(-.25,.25,-.25,.25),.0030,lim([(0,72),(40,76),(60,96),(100,104),(180,106)]),lambda u,v:hel(u,v,.034),lambda u,v,s:.010*bev(s,.008)+.006*step(.012-np.abs(u),.003)+.006*step(.010-np.abs(np.hypot(u,v)-.105),.003)*step(s-.01)+bolts(np.abs(u),np.abs(v),((.045,.045),),.008,.004),drop=.014),SHELL,440,'head')
bul=ell((0,1.700,-.066),(.122,.135,.150))
P(patch('co_face',(-.14,.14,-.15,.09),.0024,lambda u,v:smin(rbox(u,v,0,-.030,.240,.225,.050),.080-v,.01),bul,lambda u,v,s:.012*bev(s,.008)-.012*step(rbox(u,v,0,.026,.118,.046,.014),.003)+.005*step(rbox(u,v,0,.026,.146,.074,.024),.003)*step(-rbox(u,v,0,.026,.118,.046,.014),.002)+bolts(np.abs(u),v,((.088,.060),(.088,-.014)),.006,.003)-.004*groove(v+.050,.003)*step(s-.012),drop=.016),SHELL,200,'head')
P(patch('co_port',(-.07,.07,-.01,.06),.0024,lambda u,v:rbox(u,v,0,.026,.112,.040,.012),bul,lambda u,v,s:.004+0*s,drop=0),LENS,24,'head')
for S,sg in (('L',-1),('R',1)):
    e=np.array([sg*.048,1.636,-.176]); dd=nrm(np.array([sg*.62,-.28,-.75])); tube('co_can'+S,[e,e+dd*.030,e+dd*.034,e+dd*.064,e+dd*.068],[.026,.026,.034,.034,.028],METAL,56,'head',22)
col=lambda u,v:np.stack([-np.sin(u)*(.186+.12*(v-1.47)),v,-.020-np.cos(u)*(.172+.14*(v-1.47))],-1)
two('co_collar',(-np.pi,np.pi,1.44,1.72),.0034,lambda u,v:np.minimum(v-1.455,1.668-.050*np.clip(np.cos(u)-.2,0,1)-v),col,lambda u,v,s:.024*bev(s,.012)+.007*np.abs(np.sin((v-1.455)/.066*np.pi))*step(s-.012,.01),GEAR,220,'chest',scale=(.18,1))
def brs(u,v): p=front(.050)(u,v); p[...,2]-=.040*np.sqrt(np.clip(1-(u/.185)**2,0,1))*np.clip((v-1.06)/.08,0,1); return p
P(patch('co_breast',(-.19,.19,1.255,1.50),.0030,lambda u,v:smin(rbox(u,v,0,1.372,.350,.225,.040),.170-.55*np.clip(v-1.42,0,1)-np.abs(u),.02),brs,lambda u,v,s:.022*bev(s,.012)+.006*step(rbox(u,v,0,1.385,.22,.10,.03),.004)+.005*step(.014-s,.003)+bolts(np.abs(u),v,((.140,1.41),(.140,1.32)),.010,.005),drop=.02),SHELL,170,'plB')
P(patch('co_badge',(-.04,.04,1.34,1.43),.0022,lambda u,v:rbox(u,v,0,1.385,.150,.020,.004),brs,lambda u,v,s:.0285+.002*bev(s,.0015)),TEAM,8,'plB')
for i,y in enumerate((1.225,1.160,1.095)): P(patch('co_lame%d'%i,(-.18,.18,y-.05,y+.05),.0030,lambda u,v,y=y:rbox(u,v,0,y,.310-.024*i,.078,.020),brs,lambda u,v,s,i=i:.010-.003*i+.014*bev(s,.008)+.004*step(.010-s,.002)),SHELL,54,'torso')
for S in 'LR':
    a,b,h_=ARM[S]; O_=cyl(a+OUT_[S]*.012,b-a,OUT_[S],.112,.128)
    def bou(u,v,O_=O_,a=a,b=b): p=O_(u,np.maximum(v,-.0)); t=np.clip(-v/.115,0,1); ax=a+nrm(b-a)*np.maximum(v,0)[...,None]; return ax+(p-ax)*np.sqrt(np.clip(1-t*t,0.02,1))[...,None]-nrm(b-a)*(.098*t)[...,None]
    two('co_sh'+S,(-1.75,1.75,-.10,.20),.0034,lambda u,v:rbox(u*.12,v,0,.050,.400,.290,.045),bou,lambda u,v,s:.016*bev(s,.010)+.006*step(v-.110,.003)*step(s-.004)+.006*step(.020-s,.003)+bolts(np.abs(u*.12),v,((.10,.05),),.010,.005),SHELL,200,'plA' if S=='L' else 'uarmR',scale=(.12,1),back=GEAR)
    P(patch('co_tag'+S,(-.7,.7,.0,.10),.0026,lambda u,v:rbox(u*.12,v,0,.062,.110,.026,.004),bou,lambda u,v,s:.0175+.0016*bev(s,.0012),scale=(.12,1)),TEAM,10,'plA' if S=='L' else 'uarmR')
    sg=-1 if S=='L' else 1; p_=lambda y,z=.235,sg=sg:np.array([sg*.088,y,z])
    tube('co_stack'+S,[p_(1.14),p_(1.16),p_(1.56),p_(1.565),p_(1.60),p_(1.605),p_(1.70)+[0,0,.02],p_(1.745)+[0,0,.055]],[.030,.040,.040,.047,.047,.034,.034,.036],METAL,110,'chest',18)
P(patch('co_pack',(-.17,.17,1.08,1.48),.0032,lambda u,v:rbox(u,v,0,1.285,.290,.350,.040),back(.016),lambda u,v,s:.075*bev(s,.030)-.008*step(rbox(u,v,0,1.36,.15,.09,.01),.004)*step(np.sin(v*330),.8)+.006*step(rbox(u,v,0,1.20,.20,.12,.02),.004)),SHELL,150,'chest')
# ---- plates two of them share
SET='hv'
for S,sg in (('L',-1),('R',1)):
    kn,hp,an=J('shin'+S),J('thigh'+S),J('foot'+S); th=radial([leg[S]],kn,hp-kn,(-.0+sg*.35,0,-1),.08,.38,nv=30,sg=2.6); RK=.09
    P(patch('hv_th'+S,(-1.2,1.2,.08,.36),.0026,lambda u,v:smin(rbox(u*RK,v,0,.215,.165,.215,.035),.085-.12*np.clip(.18-v,0,1)-np.abs(u*RK),.02),lambda u,v:th(u,v,.004),lambda u,v,s:.018*bev(s,.010)+.004*step(s-.022,.004)+edge(s,.006)-.003*groove(v-.215,.004)*step(s-.022),scale=(RK,1)),SHELL,80,'thigh'+S)
    sh=radial([leg[S]],kn,kn-an,(0,0,-1),-.34,-.02,nv=34,sg=2.6); RS=.07
    P(patch('hv_sn'+S,(-1.3,1.3,-.32,-.08),.0026,lambda u,v:smin(rbox(u*RS,v,0,-.200,.130,.215,.030),.062-.05*np.clip(-.2-v,0,1)-np.abs(u*RS),.02),lambda u,v:sh(u,v,.003),lambda u,v,s:.014*bev(s,.008)+.0045*step(.012-np.abs(u*RS),.004)*step(s-.012)+edge(s,.006),scale=(RS,1)),SHELL,70,'shin'+S)
P(patch('hv_flap',(-1.0,1.0,.80,1.02),.0026,lambda u,v:smin(rbox(u*KU,v,0,.905,.190,.190,.030),.090-.25*np.clip(.88-v,0,1)-np.abs(u*KU),.03),lambda u,v:bel(u,v,.012),lambda u,v,s:.016*bev(s,.008)+edge(s,.008)+rows(u*KU,v,s,.880,2,pitch=.045),scale=(KU,1)),GEAR,60,'hips')
SET='base'
