# sky.py W spp: the far picture all round the yard (sky scan, hills, town, harbour), drawn once with Cycles from the middle of the yard
import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from common import *; from mathutils import Vector
W=int(sys.argv[1]); SPP=int(sys.argv[2]); T=D+'build/tex/'; B=D+'build/'; s=reset(); random.seed(11)
SUN=np.array([-.42,.743,.52]); SUN/=np.linalg.norm(SUN)
sky=np.load(B+'sky.npy').astype(np.float32); h,w=sky.shape[:2]
im=bpy.data.images.new('sky',w,h,float_buffer=True,alpha=False); im.colorspace_settings.name='Linear Rec.709'; im.pixels.foreach_set(np.concatenate([sky,np.ones((h,w,1),np.float32)],2)[::-1].ravel()); im.update()
wn=s.world; wn.use_nodes=True; nt=wn.node_tree; e=nt.nodes.new('ShaderNodeTexEnvironment'); e.image=im; nt.links.new(e.outputs[0],nt.nodes['Background'].inputs[0])
l=bpy.data.lights.new('sun','SUN'); l.angle=.01; l.color=(1,.91,.78); l.energy=3.6; lo=bpy.data.objects.new('sun',l); bpy.context.collection.objects.link(lo); lo.rotation_euler=Vector((SUN[0],-SUN[2],SUN[1])).to_track_quat('Z','Y').to_euler()
HAZE=(.34,.44,.60)
def haze(m,k=520):
    nt=m.node_tree; n=nt.nodes; o=next(x for x in n if x.type=='OUTPUT_MATERIAL'); src=o.inputs[0].links[0].from_socket; cd=n.new('ShaderNodeCameraData'); a=n.new('ShaderNodeMath'); a.operation='DIVIDE'; a.inputs[1].default_value=-k; nt.links.new(cd.outputs['View Distance'],a.inputs[0]); b=n.new('ShaderNodeMath'); b.operation='EXPONENT'; nt.links.new(a.outputs[0],b.inputs[0])
    em=n.new('ShaderNodeEmission'); em.inputs[0].default_value=(*HAZE,1); mx=n.new('ShaderNodeMixShader'); nt.links.new(b.outputs[0],mx.inputs[0]); nt.links.new(em.outputs[0],mx.inputs[1]); nt.links.new(src,mx.inputs[2]); nt.links.new(mx.outputs[0],o.inputs[0]); return m
walls=[haze(mat_box('w%d'%i,T+'plaster.png',7.3,c,rough=.95)) for i,c in enumerate([(1.0,.80,.52),(1.02,.96,.84),(.92,.60,.42),(.98,.70,.36),(.80,.79,.74),(1.0,.88,.70)])]; roofm=haze(mat_plain('rf',(.34,.15,.08),1,noise=.4,scale=2)); dark=haze(mat_plain('dk',(.05,.055,.06),.4)); shm=haze(mat_plain('shm',(.12,.18,.18),.8))
def mat_uv(name,tex,tint=(1,1,1),alpha=False):
    m=bpy.data.materials.new(name); m.use_nodes=True; nt=m.node_tree; n=nt.nodes; b=n['Principled BSDF']; t=n.new('ShaderNodeTexImage'); t.image=bpy.data.images.load(tex); mx=n.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.blend_type='MULTIPLY'; mx.inputs[0].default_value=1; mx.inputs[7].default_value=(*tint,1)
    nt.links.new(t.outputs[0],mx.inputs[6]); nt.links.new(mx.outputs[2],b.inputs['Base Color']); b.inputs['Roughness'].default_value=.95
    haze(m)
    if alpha:
        o=next(x for x in n if x.type=='OUTPUT_MATERIAL'); src=o.inputs[0].links[0].from_socket; tr=n.new('ShaderNodeBsdfTransparent'); q=n.new('ShaderNodeMixShader'); nt.links.new(t.outputs[1],q.inputs[0]); nt.links.new(tr.outputs[0],q.inputs[1]); nt.links.new(src,q.inputs[2]); nt.links.new(q.outputs[0],o.inputs[0])
    return m
tiles=[mat_uv('ti%d'%i,T+'roof.png',c) for i,c in enumerate(((1,1,1),(.82,.86,.9),(1.05,.92,.82)))]; tree=mat_uv('tree',T+'leaves.png',(.9,.95,.8),True); cyp=haze(mat_plain('cyp',(.028,.045,.018),1,noise=.8,scale=3))
def quads(name,v,f,uv,m):
    me=bpy.data.meshes.new(name); me.from_pydata(v,[],f); me.materials.append(m); u=me.uv_layers.new()
    for a,b in enumerate(uv): u.data[a].uv=b
    o=bpy.data.objects.new(name,me); bpy.context.collection.objects.link(o)
def mesh(name,v,f,m): me=bpy.data.meshes.new(name); me.from_pydata(v,[],f); me.materials.append(m); o=bpy.data.objects.new(name,me); bpy.context.collection.objects.link(o); return o
G=lambda x,y,z:(x,-z,y)
def house(x,z,y0,bw,bd,bh,a,m,rf=1.6):
    ca,sa=math.cos(a),math.sin(a); P=lambda u,y,v:G(x+u*ca-v*sa,y0+y,z+u*sa+v*ca); w,d=bw/2,bd/2
    mesh('h',[P(-w,-8,-d),P(w,-8,-d),P(w,-8,d),P(-w,-8,d),P(-w,bh,-d),P(w,bh,-d),P(w,bh,d),P(-w,bh,d),P(-w,bh+rf,0),P(w,bh+rf,0)],[(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,8,7),(5,6,9)],m)
    e=.4; L_=(bw+2*e)/2.4; H_=math.hypot(d+e,rf+.2)/2.4; sq=random.random(); quads('r',[P(-w-e,bh-.1,-d-e),P(w+e,bh-.1,-d-e),P(w+e,bh+rf+.1,0),P(-w-e,bh+rf+.1,0),P(-w-e,bh-.1,d+e),P(w+e,bh-.1,d+e)],[(0,1,2,3),(5,4,3,2)],[(sq,0),(sq+L_,0),(sq+L_,H_),(sq,H_)]*2,random.choice(tiles))
    for _ in range(random.randint(1,3)):                                         # chimneys
        cu=random.uniform(-w*.8,w*.8); cv=random.uniform(-d*.5,d*.5); q=random.uniform(.28,.42); c0,c1=bh+.2,bh+rf+random.uniform(.5,1.1); mesh('c',[P(cu+a_*q,y_,cv+b_*q) for y_ in (c0,c1) for a_,b_ in ((-1,-1),(1,-1),(1,1),(-1,1))],[(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)],m)
        mesh('c',[P(cu+a_*(q+.1),y_,cv+b_*(q+.1)) for y_ in (c1,c1+.12) for a_,b_ in ((-1,-1),(1,-1),(1,1),(-1,1))],[(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)],stone)
    v=[];f=[]; vs=[];fs=[]
    for side in (-1,1):
        n=max(2,int(bw/2.6))
        for r in range(int(bh/2.9)):
            for i in range(n):
                u=-w+(i+.5)*bw/n; y=bh-2.2-r*2.9; q=len(v); D_=side*(d+.03); v+= [P(u-.45,y,D_),P(u+.45,y,D_),P(u+.45,y+1.4,D_),P(u-.45,y+1.4,D_)]; f.append((q,q+1,q+2,q+3))
                q=len(vs); D_=side*(d+.05)
                for k in (-1,1): q=len(vs); c=u+k*.72; vs+=[P(c-.25,y,D_),P(c+.25,y,D_),P(c+.25,y+1.4,D_),P(c-.25,y+1.4,D_)]; fs.append((q,q+1,q+2,q+3))
    mesh('win',v,f,dark); mesh('sh',vs,fs,shm)
stone=haze(mat_plain('st',(.42,.36,.27),1,noise=.3,scale=2))
def ground_y(x,z):                                                             # land rises to the north, west and south; the sea is east
    if x>40: return -4
    r=math.hypot(x,z); return max(0,(r-60)*.075)*(1 if x<20 else (40-x)/20)
random.seed(4); placed=[]
for i in range(900):
    a=random.uniform(math.radians(35),math.radians(325)); r=random.uniform(52,210)**1.0; x,z=math.cos(a)*r,math.sin(a)*r        # a=0 is east
    if abs(x)<46 and abs(z)<44: continue
    if any((x-p)**2+(z-q)**2<(9+r*.012)**2 for p,q in placed): continue
    placed.append((x,z)); house(x,z,ground_y(x,z),random.uniform(8,15),random.uniform(7,10),random.uniform(5.5,9.5)+(2 if r>90 else 0),random.choice([0,0,1.57,.2,-.25])+random.uniform(-.06,.06),random.choice(walls))
print(len(placed),'houses')
# green between the houses: olives (the scan's picture on cards) and cypresses
trees=0
for i in range(1500):
    a=random.uniform(math.radians(32),math.radians(328)); r=random.uniform(47,170); x,z=math.cos(a)*r,math.sin(a)*r
    if (abs(x)<43 and abs(z)<33) or any((x-p)**2+(z-q)**2<(6.2 if r>60 else 5.5)**2 for p,q in placed): continue
    if trees>150: break
    trees+=1; placed.append((x,z)); y=ground_y(x,z)-1; b_=a+math.pi/2; dx,dz=math.cos(b_),math.sin(b_)
    if random.random()<.36:
        h_=random.uniform(9,14); vs=[]; fs=[]; n=22; R_=h_*.085
        for k in range(26):
            t=k/25; rr=R_*(math.sin(min(1,t*3.2)*1.57))*(1-t)**.62
            for q in range(n): j_=rr*(1+random.uniform(-.28,.28)); an=q/n*6.283; vs.append(G(x+math.cos(an)*j_,y+t*h_+random.uniform(-.2,.2),z+math.sin(an)*j_))
        for k in range(25):
            for q in range(n): fs.append((k*n+q,k*n+(q+1)%n,(k+1)*n+(q+1)%n,(k+1)*n+q))
        mesh('cy',vs,fs,cyp)
    else:
        h_=random.uniform(7,11); sg=random.choice((-1,1)); w_=h_/2; quads('tr',[G(x-dx*w_*sg,y-h_*.1,z-dz*w_*sg),G(x+dx*w_*sg,y-h_*.1,z+dz*w_*sg),G(x+dx*w_*sg,y+h_*.9,z+dz*w_*sg),G(x-dx*w_*sg,y+h_*.9,z-dz*w_*sg)],[(0,1,2,3)],[(.0,.0),(.498,.0),(.498,1),(.0,1)],tree)
print(trees,'trees')
# campanile and dome of the town, own design
def cyl(x,y0,z,r,h,m,r2=None,n=24): bpy.ops.mesh.primitive_cone_add(vertices=n,radius1=r,radius2=r if r2 is None else r2,depth=h,location=(x,-z,y0+h/2)); o=bpy.context.object; o.data.materials.append(m); return o
house(-60,-95,4,6,6,24,.1,walls[1],3); house(-72,-98,4,22,12,11,.1,walls[1],4)
bpy.ops.mesh.primitive_uv_sphere_add(radius=6,location=(30,150,20)); bpy.context.object.data.materials.append(roofm); cyl(30,-4+4,-150,6,18,walls[0]); 
# sea, breakwater, lighthouse
sea=bpy.data.materials.new('sea'); sea.use_nodes=True; b=sea.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(.015,.05,.065,1); b.inputs['Roughness'].default_value=.12; n_=sea.node_tree.nodes; tc=n_.new('ShaderNodeTexCoord'); wv=n_.new('ShaderNodeTexNoise'); wv.inputs['Scale'].default_value=.35; wv.inputs['Detail'].default_value=8; sea.node_tree.links.new(tc.outputs['Object'],wv.inputs[0]); bp=n_.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.6; bp.inputs['Distance'].default_value=.6; sea.node_tree.links.new(wv.outputs[0],bp.inputs['Height']); sea.node_tree.links.new(bp.outputs[0],b.inputs['Normal']); haze(sea,1500)
mesh('sea',[G(36,-4,4000),G(9000,-4,4000),G(9000,-4,-4000),G(36,-4,-4000)],[(0,1,2,3)],sea); dirt=haze(mat_plain('dirt',(.30,.25,.17),1,noise=.4,scale=.05)); mesh('land',[G(-3000,-.6,3000),G(37,-.6,3000),G(37,-.6,-3000),G(-3000,-.6,-3000)],[(0,1,2,3)],dirt)
rock=haze(mat_plain('rock',(.30,.27,.22),1,noise=.5,scale=.4)); mesh('bw',[G(60,-5,-140),G(260,-5,-100),G(260,-5,-92),G(60,-5,-130),G(62,-1,-138),G(258,-1,-99),G(258,-1,-95),G(62,-1,-132)],[(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)],rock)
cyl(250,-2,-97,3.2,22,walls[1],2.2); cyl(250,20,-97,3.0,.8,walls[1]); cyl(250,20.8,-97,1.5,3,dark); cyl(250,23.8,-97,1.9,2,roofm,.1)
# hills
N_=260; X=np.linspace(-1,1,N_); vs=[];fs=[]; rng=np.random.default_rng(3); ph=rng.uniform(0,6.28,(40,2)); dr=rng.uniform(0,6.28,40)
def hh(x,z):
    v=0
    for k in range(40): f=.0011*1.13**k; v+=math.sin(x*f*math.cos(dr[k])+z*f*math.sin(dr[k])+ph[k,0])*62/1.13**(k*1.02)
    r=math.hypot(x,z); g=min(1,max(0,(r-260)/700)); az=math.atan2(z,x); e=min(1,max(0,(abs(az)-.75)/.5)); return (v*.38+95)*g*e*1.0-3
A=np.linspace(.6,2*math.pi-.6,520); RR=np.geomspace(250,2600,60)
for r in RR:
    for a in A: x,z=r*math.cos(a),r*math.sin(a); a2=math.atan2(z,x); vs.append(G(x,hh(x,z),z))
m_=len(A)
for i in range(len(RR)-1):
    for j in range(m_-1): q=i*m_+j; fs.append((q,q+m_,q+m_+1,q+1))
hill=mat_plain('hill',(.115,.125,.055),1,noise=.9,scale=.018); haze(hill,1300); mesh('hills',vs,fs,hill)
# ship, old hand crane, masts
def imp_at(f,x,y,z,ry,k=1):
    from mathutils import Matrix
    for o in imp(f):
        if o.parent is None: o.matrix_world=Matrix.Translation((x,-z,y))@Matrix.Rotation(ry,4,'Z')@Matrix.Scale(k,4)@o.matrix_world
    for m in bpy.data.materials:
        if m.name.startswith('dutch') and 'hz' not in m: haze(m); m['hz']=1
imp_at(D+'dl/mdl/dutch_ship_medium/dutch_ship_medium.gltf',66,-4.2,-14,1.9,1.15); imp_at(D+'dl/mdl/dutch_ship_medium/dutch_ship_medium.gltf',120,-4.2,34,.7,1.2)
iron=haze(mat_plain('ir',(.10,.085,.07),.7)); wood=haze(mat_plain('wd',(.20,.14,.09),.8))
def beam(a,b,r,m=iron):
    a,b=Vector(G(*a)),Vector(G(*b)); d=b-a; bpy.ops.mesh.primitive_cylinder_add(vertices=8,radius=r,depth=d.length,location=(a+b)/2); o=bpy.context.object; o.rotation_euler=d.to_track_quat('Z','Y').to_euler(); o.data.materials.append(m)
def crane(x,z,h,a,L):
    c,s_=math.cos(a),math.sin(a); t=1.5
    for i,(u,v) in enumerate(((-t,-t),(t,-t),(t,t),(-t,t))): beam((x+u,-1,z+v),(x+u*.55,h,z+v*.55),.14)
    for k in range(6):
        y0,y1=h*k/6,h*(k+1)/6; q0,q1=t*(1-.45*k/6),t*(1-.45*(k+1)/6)
        for (u,v),(p,q) in zip(((-1,-1),(1,-1),(1,1),(-1,1)),((1,-1),(1,1),(-1,1),(-1,-1))): beam((x+u*q0,y0,z+v*q0),(x+p*q1,y1,z+q*q1),.06); beam((x+u*q1,y1,z+v*q1),(x+p*q1,y1,z+q*q1),.06)
    tip=(x+c*L,h+L*.62,z+s_*L)
    for o_ in (-.5,.5): beam((x-s_*o_,h,z+c*o_),tip,.13); beam((x-c*3-s_*o_,h+.6,z-s_*3+c*o_),(x-s_*o_,h+3.2,z+c*o_),.09); beam((x-s_*o_,h+3.2,z+c*o_),tip,.04)
    cube(x-1.6-c*2,-(z+1.4)-(-s_*2)*-1,h-.2,x+1.4-c*1.0,-(z-1.4),h+2.4,wood,0); beam(tip,(tip[0],h*.45,tip[2]),.035)
crane(49,20,10,-.5,10); crane(56,-32,11,.6,11)
for x,z,q in ((44,6,8),(47,12,10),(52,-3,9),(50,-21,8.5),(58,27,11)): beam((x,-3,z),(x,q,z),.09,wood); beam((x,q*.72,z-1.6),(x,q*.72,z+1.6),.05,wood); beam((x,q,z),(x,-1,z+4),.018); beam((x,q,z),(x,-1,z-4),.018)
c=bpy.data.cameras.new('p'); c.type='PANO'; c.panorama_type='EQUIRECTANGULAR'; c.latitude_min=math.radians(-3.75); c.latitude_max=math.radians(90); c.clip_end=20000; o=bpy.data.objects.new('p',c); o.location=(0,0,2.4); o.rotation_euler=(math.pi/2,0,-math.pi/2); bpy.context.collection.objects.link(o); s.camera=o     # centre of the picture = east
r=s.render; r.resolution_x=W; r.resolution_y=round(W*93.75/360); r.film_transparent=False; s.cycles.samples=SPP; s.cycles.use_denoising=True; s.cycles.max_bounces=3; r.image_settings.file_format='OPEN_EXR'; r.image_settings.color_depth='16'; r.filepath=B+'far.exr'; bpy.ops.render.render(write_still=True)
a=load_px(B+'far.exr',raw=False)[...,:3]; np.save(B+'far.npy',a.astype(np.float16)); print(a.mean((0,1)),a.max(),np.percentile(a,99))
from PIL import Image; Image.fromarray((np.clip(a/2.2,0,1)**(1/2.2)*255).astype(np.uint8)).save(B+'far.jpg',quality=90)
