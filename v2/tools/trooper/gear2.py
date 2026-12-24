# ------------------------------------------------------------------ hands
def sub(faces,off,name,vox=0,smooth=0,fill=False,floor=None):
    ids=np.unique(np.concatenate([list(f) for f in faces])); mp={int(a):i for i,a in enumerate(ids)}; o=mesh(name,V[ids],[[mp[int(i)] for i in f] for f in faces])
    bm=bmesh.new(); bm.from_mesh(o.data)
    if fill: bmesh.ops.holes_fill(bm,edges=[e for e in bm.edges if e.is_boundary],sides=0)
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.normal_update()
    c=[(v,v.normal.copy()) for v in bm.verts]
    for v,n in c: v.co+=n*off
    bm.to_mesh(o.data); bm.free()
    if vox: 
        m=o.modifiers.new('r','REMESH'); m.mode='VOXEL'; m.voxel_size=vox
        if smooth: m=o.modifiers.new('s','SMOOTH'); m.iterations=smooth; m.factor=.5
        bake(o)
    o.data.shade_smooth(); return o
def bake(o):
    dg=bpy.context.evaluated_depsgraph_get(); m=bpy.data.meshes.new_from_object(o.evaluated_get(dg)); o.modifiers.clear(); o.data=m
def setv(o,Pn): o.data.vertices.foreach_set('co',g2b(Pn).ravel()); o.data.update()
hw_=lambda S:W[:,IX['hand'+S]]
bF_=d['body']
for S,sg in (('L',-1),('R',1)):
    HM=BIND[IX['hand'+S]]; loc=(V-HM[:3,3])@HM[:3,:3]
    faces=[f for f in bF_ if (W[f][:,[IX['hand'+S],IX['ftw'+S]]].sum(1).mean()>.55) and loc[f][:,1].mean()<.030]
    o=sub(faces,.0028,'glove'+S,.0030,5,True); reg(o,LEATHER,380,'handL' if S=='L' else 'handR')
    H=lambda p,HM=HM:HM[:3,3]+HM[:3,:3]@np.array(p,float); X,Y,Z=HM[:3,0],HM[:3,1],HM[:3,2]
    boxy('knuck'+S,H((0,-.082,.017)),X,Y,Z,.037,.013,.006,.005,POLY,12,'hand'+S)
    boxy('backp'+S,H((0,-.040,.0215)),X,Y,Z,.024,.022,.004,.004,LEATHER,12,'hand'+S)
    a=J('hand'+S); b=J('farm'+S); fb=bvh(V,faces); jj=bvh(top['V'],top['F']); cu=radial([fb],a,b-a,Z,-.02,.05,nu=41,nv=12,sg=1.8)
    P(patch('cuff'+S,(0,2*np.pi,-.005,.045),.0024,lambda u,v:.019-np.abs(v-.018),lambda u,v,cu=cu:cu(u,v,.0035),lambda u,v,s:.006*bev(s,.004)+.003*step(.020-np.abs(np.mod(u,2*np.pi)*.035-.05),.002)*step(s-.004),scale=(.035,1)),LEATHER,40,'hand'+S)
# ------------------------------------------------------------------ boots
for S,sg in (('L',-1),('R',1)):
    w=W[:,[IX['foot'+S],IX['toe'+S],IX['shin'+S]]].sum(1); faces=[f for f in bF_ if w[f].mean()>.6 and V[f][:,1].mean()<.285]
    o=sub(faces,.0085,'boot'+S,.0036,14,True); reg(o,LEATHER,290,'near')
    Q=verts(o); FM=BIND[IX['foot'+S]]; L=(Q-FM[:3,3])@FM[:3,:3]    # foot space: -z = toes
    # rounder toe box, flat bottom, toe cap and heel counter as an extra layer, padded collar
    toe=np.clip((-L[:,2]-.12)/.08,0,1); L[:,1]+=toe*.010*(L[:,1]>-.055); top_=Q[:,1]
    n=np.empty(len(Q)*3); o.data.vertices.foreach_get('normal',n); n=b2g(n.reshape(-1,3))@FM[:3,:3]
    lay=.0022*step(-L[:,2]-.118+.25*np.abs(L[:,0]),.004)*step(-.030-L[:,1]+.0,.004)+.0022*step(L[:,2]-.030-.4*np.maximum(0,L[:,1]+.02),.004)*step(.02-L[:,1],.004)
    lay+=.0040*bev(.022-np.abs(top_-.250),.02)*(top_>.2)+.0020*step(np.abs(L[:,0])-.020-.06*np.clip(L[:,1]+.03,0,.2),.003)*step(L[:,1]+.028,.006)*step(-L[:,2]+.02,.01)
    L+=n*lay[:,None]; Q=L@FM[:3,:3].T+FM[:3,3]; Q[:,1]=np.maximum(Q[:,1],.018); setv(o,Q)
    low=Q[Q[:,1]<.040]; c=low.mean(0); ang=np.arctan2(low[:,2]-c[2],low[:,0]-c[0]); r=np.hypot(low[:,0]-c[0],low[:,2]-c[2]); bins=np.linspace(-np.pi,np.pi,73); ro=np.array([r[(np.abs(np.angle(np.exp(1j*(ang-b))))<.09)].max() for b in bins]); ro=np.convolve(np.pad(ro[:-1],6,mode='wrap'),np.ones(5)/5,'same')[6:-6]; ro=np.append(ro,ro[0])
    rf=lambda a,ro=ro:np.interp(np.angle(np.exp(1j*a)),bins,ro)-.0005
    side=lambda u,v,c=c,rf=rf:np.stack([c[0]+np.cos(u)*(rf(u)),v,c[2]-np.sin(u)*(rf(-u))],-1)
    side=lambda u,v,c=c,rf=rf:np.stack([c[0]+np.cos(-u)*(rf(-u)-.10*np.clip(.012-v,0,1)),v,c[2]+np.sin(-u)*(rf(-u)-.10*np.clip(.012-v,0,1))],-1)
    def lug(u,v,s): return .0035*step(.012-v+.004*np.sign(np.sin(u*17)),.003)*step(np.sin(u*17+.6*np.sign(np.cos(u))),.5)-.0020*groove(v-.024,.0025)+.002*step(v-.027,.002)
    P(patch('sole'+S,(0,2*np.pi,0,.036),.0024,lambda u,v:np.minimum(v+.02,.036-v+.0001),side,lug,scale=(.10,1),drop=.030),LEATHER,60,'near',floor=1)
    def tread(u,v,s,c=c): 
        a=np.sin((u-c[0])*95+(v-c[2])*0)*1.; b=np.sin((v-c[2])*150+np.abs(u-c[0])*60); return .0+.004*step(b+.45,.5)*step(s-.004,.003)
    P(patch('under'+S,(c[0]-.09,c[0]+.09,c[2]-.18,c[2]+.18),.0026,lambda u,v,c=c,rf=rf:rf(np.arctan2(v-c[2],u-c[0]))-.0012-np.hypot(u-c[0],v-c[2]),lambda u,v:np.stack([u,0*u+.004,v],-1),tread),LEATHER,30,'near',floor=1)
    bb=bvh(verts(o),[list(p.vertices) for p in o.data.polygons]); FO=FM[:3,3]; Rf=FM[:3,:3]
    for i in range(9):
        q=[]; 
        if i<5: # shaft
            y=.150+.021*(i); O=np.array([FO[0],y,FO[2]+.004]); dd=lambda k:Rf@np.array([np.sin(k),0,-np.cos(k)])
        else: # instep
            t=(i-5)/3; O=FO+Rf@np.array([0,-.045,-.02-.055*t]); dd=lambda k:Rf@np.array([np.sin(k),np.cos(k)*.95,-np.cos(k)*.45])
        for k in np.linspace(-.52,.52,9):
            dr=nrm(dd(k)); h=ray(bb,O,dr,.3)
            if h: q.append(O+dr*(h+.0022)+np.array([0,.006*(1 if i%2 else -1)*(k),0]))
        if len(q)>4: tube('lace%d%s'%(i,S),q,.0026,LEATHER,0,'near',8,False)['into']='boot'+S
# ------------------------------------------------------------------ head
hf=[f for f in bF_ if W[f][:,[IX['head'],IX['neck']]].sum(1).mean()>.5 and V[f][:,1].mean()>1.50]
o=sub(hf,.0035,'knit',.0055,30,True); reg(o,KNIT,170,'body')
hb_=bvh(V,[f for f in bF_ if W[f][:,IX['head']].mean()>.6 and np.abs(V[f][:,0]).mean()<.085])
def sph(C,mode,R,ext,sg,n=61):
    g=np.linspace(-ext,ext,n); T=np.zeros((n,n))
    def dr(u,v): 
        rho=np.hypot(u,v)+1e-9; ph=rho/R; a,b,c_=np.sin(ph)*u/rho,np.sin(ph)*v/rho,np.cos(ph)
        return np.stack([a,c_,-b],-1) if mode=='up' else np.stack([-a,b,-c_],-1)
    for i,u in enumerate(g):
        for j,v in enumerate(g): T[i,j]=ray(hb_,C,dr(np.array(u),np.array(v)),.3) or np.nan
    T=np.where(np.isnan(T),np.nanmedian(T),T); T=gblur(T,sg); f=interp(T,-ext,ext,-ext,ext); return lambda u,v,off=0.:np.asarray(C)+dr(u,v)*(f(u,v)+off)[...,None]
SET='std'
C=np.array([0,1.722,-.062]); R=.115; hel=sph(C,'up',R,.27,5.0)
def pol(u,v): return np.degrees(np.hypot(u,v)/R),np.degrees(np.abs(np.arctan2(u,v)))
def hsdf(u,v):
    ph,al=pol(u,v); m=np.interp(al,[0,35,60,85,105,135,180],[80,79,74,74,86,107,110]); return (m-ph)*np.pi/180*R
def hh(u,v,s):
    ph,al=pol(u,v); q=.007*bev(s,.006)+.0022*step(.009-s,.002)
    q+=.0050*step(rbox(u,v,0,.132,.050,.040,.006),.002)-.0035*step(disc(u,v,0,.134,.009),.002)                       # mount plate at the front
    rail=np.minimum((7-np.abs(ph-62))*np.pi/180*R,(np.minimum(al-52,118-al))*np.pi/180*R); q+=.0085*step(rail,.003)-.0035*step(rail-.006,.002)*step(np.sin(al*.45),.6)
    q+=.0022*step(np.minimum(.036-np.abs(u),np.minimum(v+.10,.070-v))+.02*np.abs(np.clip(v,-.1,0)),.004)                 # crown panel
    for a,b in ((.055,-.03),(-.055,-.03),(.050,.075),(-.050,.075)): q-=.0025*step(disc(u,v,a,b,.0065),.0015)                 # vents
    return q-.0012*groove(s-.013,.002)
P(patch('helmet',(-.24,.24,-.24,.24),.0026,hsdf,lambda u,v:hel(u,v,.021),hh,drop=.012),SHELL,900,'head')
for S,sg in (('L',-1),('R',1)):
    P(patch('patch_h'+S,(sg*.075-.04,sg*.075+.04,-.05,.06),.0018,lambda u,v,sg=sg:rbox(u,v,sg*.076,.006,.024,.038,.003),lambda u,v:hel(u,v,.0305),lambda u,v,s:.0020*bev(s,.0015)-.0008*groove(s-.004,.0015),drop=.004),TEAM,8,'head')
    e=np.array([sg*.078,1.700,-.052]); t=tube('ear'+S,[e+[sg*x,0,0] for x in (0,.008,.012,.028,.034,.036)],[.037,.040,.040,.037,.031,.024],POLY,40,'head',28); 
Cf=np.array([0,1.700,-.075]); Rf_=.10; fac=sph(Cf,'fwd',Rf_,.16,4.5); fac2=sph(Cf,'fwd',Rf_,.16,3.2)
nose=lambda u,v:np.hypot(u*1.05,v+.043)-.021
gs=lambda u,v:smin(rbox(u,v,0,.012,.168,.082,.032),nose(u,v),.01); ls=lambda u,v:smin(rbox(u,v,0,.013,.146,.060,.027),nose(u,v)-.010,.01)
P(patch('goggles',(-.10,.10,-.05,.07),.0019,gs,lambda u,v:fac(u,v,.008),lambda u,v,s:.025*bev(s,.008)-.014*step(ls(u,v)+.001,.0025)-.0018*groove(s-.007,.0018)*step(np.sin(u*300),1.),drop=.012),POLY,300,'head')
P(patch('lens',(-.08,.08,-.03,.05),.0022,lambda u,v:ls(u,v)+.0015,lambda u,v:fac(u,v,.0215),lambda u,v,s:.005*np.clip(s/.024,0,1)**.5,drop=-.0002),LENS,90,'head')
ms=lambda u,v:smin(smin(rbox(u,v,0,-.066,.158,.130,.050),-v-.004+.10*np.abs(u),.008),nose(u,v)*-1+.05,.01)
def mh_(u,v,s):
    a=np.abs(u); q=.014*bev(s,.007)+.016*np.exp(-(a/.030)**2-((v+.066)/.034)**2)+.004*step(.036-np.hypot(a,(v+.072)),.003)
    for i in range(3): q-=.0045*step(seg(a,v,(.044+.004*i,-.052-.013*i),(.058+.002*i,-.046-.013*i),.0026),.0015)
    for i in range(3): q-=.0040*step(seg(a,v,(0,-.060-.009*i),(.014,-.060-.009*i),.0021),.0012)
    return q-.0015*groove(s-.006,.0018)-.0015*groove(a-.038-.0*v,.002)*step(s-.007)
P(patch('mask',(-.10,.10,-.145,.02),.0019,ms,lambda u,v:fac2(u,v,.007),mh_,drop=.012),SHELL,340,'head')
P(patch('lamp',(-.075,-.045,-.05,-.01),.0012,lambda u,v:rbox(u,v,-.059,-.030,.009,.004,.0018),lambda u,v:fac2(u,v,.0205),lambda u,v,s:.002*bev(s,.0015),drop=.003),9,2,'head')
# neck wrap: loose knit, folded round the throat, and the helmet straps
nb=bvh(verts(o_knit:=bpy.data.objects['knit']),[list(p.vertices) for p in o_knit.data.polygons]); jc=bvh(top['V'],top['F'])
nk=radial([nb,jc],(0,0,-.035),(0,1,0),(0,-.1,-1),1.485,1.625,nu=61,nv=26,sg=2.4); KN=.075
def wrap(u,v,s): return .013*bev(s,.012)+.0055*np.sin(v*165+2.2*np.sin(u*2+.6)+1.2*np.sin(u*3.7))*step(s-.006,.01)+.002*np.sin(v*390+3*np.sin(u*3))
SET='base'
P(patch('wrap',(0,2*np.pi,1.485,1.605),.0028,lambda u,v:np.minimum(v-(1.498+.018*np.cos(u)*-1),1.590+.012*np.cos(u+np.pi)-v),lambda u,v:nk(u,v,.011),wrap,scale=(KN,1)),KNIT,420,'near')
SET='std'
for S,sg in (('L',-1),('R',1)):
    P(patch('chin'+S,(-.17,.17,-.16,.06),.002,lambda u,v,sg=sg:np.minimum(np.minimum(seg(u,v,(-sg*.126,.050),(-sg*.060,-.135),.0065),v+.125),.05-v),lambda u,v:fac2(u,v,.0045),lambda u,v,s:.0030*bev(s,.002)),GEAR,16,'head')
SET='base'
# ------------------------------------------------------------------ the carbine (our own drawing), gun space -z = forward
GM=BIND[IX['gun']]; Gp=lambda p:np.asarray(p,float)@GM[:3,:3].T+GM[:3,3]
def low_of(o): o['cage']=1; return o
def prof(name,pts,hw,bv,slot,x=0.,chamf=None,seg=3):
    n=len(pts); a=[(x-hw,y,z) for z,y in pts]+[(x+hw,y,z) for z,y in pts]; o=mesh(name,Gp(a),[tuple(range(n)),tuple(range(n,2*n))[::-1]]+[(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)])
    bm=bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(o.data); bm.free()
    m=o.modifiers.new('b','BEVEL'); m.width=bv; m.segments=seg; m.limit_method='ANGLE'; m.angle_limit=.5; o.data.shade_smooth(); return low_of(reg(o,slot,4*n,'gun'))
def gtube(name,zs,rs,y,slot,n=24,x=0.,low=8): o=tube(name,Gp([(x,y,z) for z in zs]),rs,slot,low*4,'gun',n); return o
def cut(o,boxes):
    for i,(lo,hi) in enumerate(boxes):
        c=[(x,y,z) for x in (lo[0],hi[0]) for y in (lo[1],hi[1]) for z in (lo[2],hi[2])]; b=mesh(o.name+'_k%d'%i,Gp(c),[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],None,False)
        bm=bmesh.new(); bm.from_mesh(b.data); bmesh.ops.recalc_face_normals(bm,faces=bm.faces); bm.to_mesh(b.data); bm.free(); m=o.modifiers.new('k','BOOLEAN'); m.object=b; m.solver='EXACT'; b['cutter']=1; b['tris']=0; b['slot']=0; b['skin']='gun'; b.hide_render=True
    # cut first, round the edges after
    for m in [m for m in o.modifiers if m.type=='BEVEL']: o.modifiers.move(list(o.modifiers).index(m),len(o.modifiers)-1)
def extra(name,pts,hw,bv,slot,into,x=0.): o=prof(name,pts,hw,bv,slot,x,seg=2); o['into']=into; o['tris']=0; return o
