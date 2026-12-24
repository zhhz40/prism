import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from common import *
from mathutils import Matrix,Euler
s=reset(); random.seed(5); T=D+'build/tex/'; O=D+'build/'; W=1024 if len(sys.argv)<2 else int(sys.argv[1])
# 4 x 2 units, looked at from above, y down. Tree 0..2 x 0..2; leaves 2..3 x 0..1; leaves with flowers 3..4 x 0..1; railing 2..4 x 1.05..1.5; weeds 2..4 x 1.55..2
iron=mat_plain('iron',(.05,.046,.042),.5,noise=.5,scale=20)
def place(objs,M):
    for o in objs:
        if o.parent is None: o.matrix_world=M@o.matrix_world
tree=imp(D+'dl/mdl/island_tree_01/island_tree_01.gltf')
place(tree,Matrix.Translation((1.0,-1.97,-1.5))@Matrix.Rotation(-math.pi/2,4,'X')@Matrix.Rotation(.7,4,'Z')@Matrix.Scale(1.94/5.03,4))
import bmesh
# leaves: a small own twig (stem and 9 folded leaves with the scan's leaf colours), scattered
def leafmat(n,c,c2):
    m=bpy.data.materials.new(n); m.use_nodes=True; nt=m.node_tree; N=nt.nodes; l=nt.links; b=N['Principled BSDF']; oi=N.new('ShaderNodeObjectInfo'); mx=N.new('ShaderNodeMix'); mx.data_type='RGBA'; l.new(oi.outputs['Random'],mx.inputs[0]); mx.inputs[6].default_value=(*c,1); mx.inputs[7].default_value=(*c2,1)
    no=N.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value=40; m2=N.new('ShaderNodeMix'); m2.data_type='RGBA'; m2.blend_type='MULTIPLY'; m2.inputs[0].default_value=.6; l.new(mx.outputs[2],m2.inputs[6]); g=N.new('ShaderNodeBrightContrast'); g.inputs[1].default_value=.3; l.new(no.outputs[0],g.inputs[0]); l.new(g.outputs[0],m2.inputs[7])
    l.new(m2.outputs[2],b.inputs['Base Color']); return m
lf=leafmat('leaf',(.075,.125,.022),(.16,.20,.05)); fl=leafmat('flow',(.50,.045,.17),(.62,.13,.24)); st=mat_plain('stem',(.12,.08,.045))
def leafmesh(mat,L,Wd,name):
    vs=[(0,0,0)]; fs=[]; n=5; bm=bmesh.new()
    rows=[]
    for i in range(n+1):
        t=i/n; w=Wd*math.sin(math.pi*min(1,t**.75))**.8*(1 if t<.98 else 0); z=-.25*L*t*t
        rows.append((bm.verts.new((-w,L*t,z+w*.35)),bm.verts.new((0,L*t,z)),bm.verts.new((w,L*t,z+w*.35))))
    for a,b in zip(rows,rows[1:]):
        for k in (0,1): bm.faces.new((a[k],a[k+1],b[k+1],b[k]))
    me=bpy.data.meshes.new(name); bm.to_mesh(me); me.materials.append(mat); 
    for p in me.polygons: p.use_smooth=True
    return me
LM=[leafmesh(lf,.075,.021,'l1'),leafmesh(lf,.055,.018,'l2')]; FM=[leafmesh(fl,.036,.016,'f1')]
def patch(cx,cy,n,flower):
    for i in range(n):
        a=random.random()*6.283; q=.47*random.random()**.62*(0.84+.09*math.sin(a*3+cx*2)+.07*math.sin(a*7+cy+cx)); x=cx+math.cos(a)*q; y=cy+math.sin(a)*q; z=.25*(1-(q/.5)**2)*random.random()+.02
        isf=random.random()<flower and math.sin(x*11)+math.cos(y*13+1)>-.35
        o=bpy.data.objects.new('l',random.choice(FM if isf else LM)); o.location=(x,y,z+(.06 if isf else 0)); o.rotation_euler=(random.uniform(-.8,.9),random.uniform(-.7,.7),random.uniform(-2.2,2.2)+math.pi); o.scale=(random.uniform(.7,1.25),)*3; bpy.context.collection.objects.link(o)
def vine(cx,cy,flower,seed):                                                     # a climber hanging over a wall: a thick ragged band and strands of different length, clear gaps between them
    r=random.Random(seed); at=[]
    for i in range(1500):
        x=r.uniform(-.47,.47); lim=.27+.09*math.sin(x*9+seed)+.05*math.sin(x*23+seed*2); y=.47-.05*r.random()-(lim*r.random()**1.25)+.02*math.sin(x*14); at.append((x,y,.16*r.random()))
    for k in range(13):
        x=-.43+.86*(k+r.uniform(-.25,.25))/12; L=r.uniform(.34,.93); ph=r.random()*6; y=.42; pts=[]
        while y>.44-L: pts.append((x+.028*math.sin(y*9+ph)+.012*math.sin(y*27+ph),y)); y-=.0085
        for (a,b),(c,d) in zip(pts[::5],pts[5::5]): cube(cx+min(a,c)-.0025,cy+d,.03,cx+max(a,c)+.0025,cy+b,.035,st,0)
        for j,(a,b) in enumerate(pts):
            k_=1-.55*(.42-b)/L
            for q in range(2): at.append((a+r.uniform(-.045,.045)*k_,b+r.uniform(-.01,.01),.03+.10*r.random()))
    spots=[r.choice(at) for _ in range(34)] if flower else []
    for x,y,z in at:
        o=bpy.data.objects.new('l',r.choice(LM)); o.location=(cx+max(-.485,min(.485,x)),cy+max(-.485,min(.475,y)),z); o.rotation_euler=(r.uniform(-.8,.9),r.uniform(-.7,.7),r.uniform(-1.1,1.1)+math.pi); o.scale=(r.uniform(.55,1.1),)*3; bpy.context.collection.objects.link(o)
    for x,y,z in spots:
        R_=r.uniform(.03,.075)
        for _ in range(int(9+R_*420)):
            a=r.random()*6.283; q=R_*r.random()**.6; o=bpy.data.objects.new('f',FM[0]); o.location=(cx+max(-.485,min(.485,x+q*math.cos(a))),cy+max(-.485,min(.475,y+q*math.sin(a)*1.3)),.17+.05*r.random()); o.rotation_euler=(r.uniform(-.9,.9),r.uniform(-.9,.9),r.random()*6.283); o.scale=(r.uniform(.6,1.05),)*3; bpy.context.collection.objects.link(o)
vine(2.5,-.5,False,3); vine(3.5,-.5,True,8)
# weeds: blades and small leaves from the bottom edge
gm=leafmat('grass',(.17,.18,.05),(.30,.26,.11)); GM=leafmesh(gm,.26,.006,'g')
for i in range(420):
    t=random.random(); x=2.02+1.96*t; k=.35+.65*abs(math.sin(t*9.4))**.7
    o=bpy.data.objects.new('g',GM if random.random()<.8 else LM[0]); o.location=(x,-1.995+random.random()*.02,random.uniform(0,.1)); o.rotation_euler=(random.uniform(-.2,.5),random.uniform(-.4,.4),random.uniform(-.75,.75)); o.scale=(1.2,random.uniform(.5,1.55)*k,1); bpy.context.collection.objects.link(o)
# railing panel, own pattern: posts, bars, a ring row
def bar(x0,y0,x1,y1,r): cube(x0-r,y0-r,-r,x1+r,y1+r,r,iron,.003)
bar(2,-1.06,4,-1.06,.014); bar(2,-1.17,4,-1.17,.008); bar(2,-1.49,4,-1.49,.010)
for k in range(17): bar(2.0+k*.125+(.004 if k==0 else 0),-1.49,2.0+k*.125,-1.06 if k%4==0 else -1.17,.0075 if k%4 else .012)
for k in range(16):
    bpy.ops.mesh.primitive_torus_add(major_radius=.046,minor_radius=.007,location=(2.0625+k*.125,-1.115,0)); bpy.context.object.data.materials.append(iron)
ortho(2,-1,4)
emit_mode('a'); render(O+'sb_a.png',W,W//2,48); emit_mode('o',.10); render(O+'sb_o.png',W,W//2,48,raw=True)
from PIL import Image,ImageFilter
a=np.asarray(Image.open(O+'sb_a.png')).astype(np.float32)/255
from PIL import Image,ImageFilter
o=np.asarray(Image.open(O+'sb_o.png').convert('RGB')).astype(np.float32)/255
rgb=a[...,:3]*(.25+.75*np.clip(o[...,:1]*1.1,0,1)); al=a[...,3:]
# colour bleeds out under the clear parts so the edges do not go dark
c=(rgb*al*255).astype(np.uint8); fill=rgb.copy(); wsum=al.copy(); 
for r in (2,4,8,16,32):
    b=np.asarray(Image.fromarray(c).filter(ImageFilter.GaussianBlur(r))).astype(np.float32)/255; w=np.asarray(Image.fromarray((al[...,0]*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32)[...,None]/255
    g=wsum<.4; fill=np.where(g&(w>.02),b/np.maximum(w,.02),fill); wsum=np.where(g,w*8,wsum)
Image.fromarray((np.clip(np.concatenate([fill,al],2),0,1)*255).astype(np.uint8),'RGBA').save(T+'leaves.png')
