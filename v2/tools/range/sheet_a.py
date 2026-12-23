import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from common import *
s=reset(); T=D+'build/tex/'; W=1024 if len(sys.argv)<2 else int(sys.argv[1])
from mathutils import Matrix
# the sheet lies in x 0..4, y 0..-4 (top left = 0,0), looked at from above; u = x/4, v = -y/4
PL=T+'planks.png'
green=mat_box('green',PL,1.3,wear=((.13,.23,.21),.36,5)); white=mat_box('white',PL,1.0,wear=((.62,.60,.54),.33,6)); shut=mat_box('shut',PL,.8,axis=(0,0,math.pi/2),wear=((.60,.60,.57),.33,6))
wood=mat_box('wood',PL,1.6,tint=(1.5,1.35,1.2)); iron=mat_plain('iron',(.05,.046,.042),.5,noise=.6,scale=20); rust=mat_plain('rust',(.12,.075,.05),.8,noise=.7,scale=14); galv=mat_plain('galv',(.36,.36,.35),.5,noise=.35,scale=11)
glass=mat_plain('glass',(.030,.036,.040),.1,noise=.5,scale=2.5); dark=mat_plain('dark',(.02,.02,.02),.9); stone=mat_box('st',T+'plaster.png',1.2,tint=(.55,.5,.43)); canvas=mat_box('cv',T+'plaster.png',.7,tint=(.95,.93,.88)); 
def scr(x,y,z,r=.012,m=iron): bpy.ops.mesh.primitive_uv_sphere_add(radius=r,segments=12,ring_count=6,location=(x,y,z)); bpy.context.object.scale=(1,1,.6); bpy.context.object.data.materials.append(m); bpy.ops.object.shade_smooth()
cube(-1,-5,-.5,5,1,-.4,stone,0)
# 1 arched studded door (Poly Haven large_castle_door), front up
for o in imp(D+'dl/mdl/large_castle_door/large_castle_door.gltf'):
    if o.parent is None: o.matrix_world=Matrix.Translation((1.005,-2.96,-.12))@Matrix.Rotation(-math.pi/2,4,'X')@o.matrix_world
cube(0,-2.98,-.32,2.01,0,-.3,dark,0)
# 2 gate leaf 2.05..3.25 x 0..2.4 : boards, frame, straps
x=2.05
for i in range(8): cube(x+i*.15+.003,-2.4,0,x+(i+1)*.15-.003,0,.03+.004*random.random(),green,.006)
for y in (-.16,-1.2,-2.3): cube(x+.02,y-.075,.02,x+1.18,y+.075,.075,green,.008)
for y in (-.16,-2.3):
    cube(x,y-.025,.05,x+.95,y+.025,.09,iron,.004)
    for k in range(5): scr(x+.08+k*.2,y,.092)
cube(x+1.02,-1.42,.03,x+1.09,-1.22,.1,iron,.01); scr(x+1.055,-1.3,.12,.03)
cube(x,-2.42,-.05,x+1.2,0,-.02,dark,0)
# 3 louvred shutter leaf 3.3..3.95 x 0..1.5
x,y,w,h=3.3,0,.62,1.48
for a in ((x,y-h,x+.07,y),(x+w-.07,y-h,x+w,y),(x+.07,y-.08,x+w-.07,y),(x+.07,y-h,x+w-.07,y-h+.1),(x+.07,y-h/2-.04,x+w-.07,y-h/2+.04)): cube(a[0],a[1],0,a[2],a[3],.045,shut,.004)
n=30
for k in range(n):
    yy=y-.09-(k+.5)*(h-.2)/n
    if abs(yy+h/2)<.05: continue
    o=cube(x+.06,yy-.026,.012,x+w-.06,yy+.026,.02,shut,.002); o.rotation_euler=(0,0,0); 
    bpy.context.view_layer.objects.active=o; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.ops.object.origin_set(type='ORIGIN_GEOMETRY'); o.rotation_euler[0]=math.radians(32)
cube(x,y-h,-.03,x+w,y,-.01,dark,0)
# 4 window 2.05..3.15 x -2.45..-3.95 : two leaves, 3 panes each
def window(x,y,w,h,rows,m):
    cube(x,y-h,0,x+w,y,.012,glass,0)
    for a in ((x,y-h,x+.05,y),(x+w-.05,y-h,x+w,y),(x,y-.05,x+w,y),(x,y-h,x+w,y-h+.06)): cube(*a[:2],0,*a[2:],.07,m,.005)
    cube(x+w/2-.05,y-h,0,x+w/2+.05,y,.06,m,.006); cube(x+w/2-.012,y-h,.05,x+w/2+.012,y,.075,m,.004)
    for sx in (0,1):
        a=x+.05+sx*(w/2); b=a+w/2-.1; cube(a,y-h+.05,0,a+.04,y-.05,.045,m,.004); cube(b-.04+.0,y-h+.05,0,b,y-.05,.045,m,.004)
    for r in range(1,rows): yy=y-.05-r*(h-.11)/rows; cube(x+.05,yy-.013,0,x+w-.05,yy+.013,.035,m,.004)
window(2.05,-2.45,1.1,1.5,3,white)
# 5 small barred window
x,y=3.3,-1.55; window(x,y,.65,.65,1,white)
for k in range(5): 
    bpy.ops.mesh.primitive_cylinder_add(radius=.011,depth=.66,location=(x+.08+k*.1225,y-.325,.1),rotation=(math.pi/2,0,0)); bpy.context.object.data.materials.append(rust); bpy.ops.object.shade_smooth()
for k in (.18,.47): cube(x,y-k-.012,.085,x+.65,y-k+.012,.1,rust,.002)
# 6 manhole, own pattern (rings and bars)
cx,cy=3.575,-2.85
bpy.ops.mesh.primitive_cylinder_add(vertices=64,radius=.34,depth=.05,location=(cx,cy,-.01)); bpy.context.object.data.materials.append(rust)
for r in (.33,.27,.14): bpy.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=.010,major_segments=64,minor_segments=8,location=(cx,cy,.016)); bpy.context.object.data.materials.append(rust)
for i in range(-4,5):
    for j in range(-4,5):
        if .03<math.hypot(i,j)*.058<.245: cube(cx+i*.058-.018,cy+j*.058-.018,.01,cx+i*.058+.018,cy+j*.058+.018,.024,rust,.004)
# 7 swatches: canvas, iron, galvanised, white paint, lantern glass
cube(-.02,-4.02,0,1.0,-3.02,.02,canvas,0)
for k in range(8): cube(0+k*.125,-4.02,.02,0+k*.125+.004,-3.02,.021,stone,0)
cube(1.02,-3.5,0,1.5,-3.0,.02,iron,0); cube(1.52,-3.5,0,2.0,-3.0,.02,galv,0); cube(1.02,-4.02,0,1.5,-3.52,.02,white,0); cube(1.52,-4.02,0,2.02,-3.52,.02,mat_plain('lamp',(.75,.66,.48),.4,noise=.12),0)
# 8 drain grate 3.2..3.95 x -3.25..-3.6
cube(3.2,-3.6,-.1,3.95,-3.25,-.05,dark,0)
for a in ((3.2,-3.6,3.95,-3.57),(3.2,-3.28,3.95,-3.25)): cube(*a[:2],-.05,*a[2:],.02,iron,.004)
for k in range(19): cube(3.2+k*.0405,-3.6,-.05,3.2+k*.0405+.02,-3.25,.02,rust,.003)
# 9 enamel plate with our own lettering
cube(3.2,-3.98,0,3.95,-3.66,.012,mat_plain('en',(.05,.12,.17),.3,noise=.12),.01)
c=bpy.data.curves.new('t','FONT'); c.body='SALT QUAY  4'; c.size=.115; c.align_x='CENTER'; c.align_y='CENTER'; o=bpy.data.objects.new('t',c); o.location=(3.575,-3.82,.0125); bpy.context.collection.objects.link(o); c.materials.append(mat_plain('wl',(.7,.68,.6),.4,noise=.1))
ortho(2,-2,4); O=D+'build/'
emit_mode('a'); render(O+'sa_a.png',W,W,16); emit_mode('n'); render(O+'sa_n.png',W,W,16,raw=True); emit_mode('o',.12); render(O+'sa_o.png',W,W,48,raw=True)
from PIL import Image
a,n,o=[np.asarray(Image.open(O+f'sa_{k}.png').convert('RGB')).astype(np.float32)/255 for k in 'ano']
a=a*(.12+.88*np.clip(o*1.05,0,1)**1.3); Image.fromarray((np.clip(a,0,1)*255).astype(np.uint8)).save(T+'atlas.png'); Image.fromarray((n*255).astype(np.uint8)).save(T+'atlas_n.png')
