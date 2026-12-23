# Stand-in stage still: a bench in a hall (Poly Haven HDRI) with depth of field and the soft shadow of a weapon-sized block.
# bake.sh stage.py out.png W H samples
import bpy, sys, math, os
a=sys.argv[1:]; out,W,H,SP=a[0],int(a[1]),int(a[2]),int(a[3]); rot=float(a[4]) if len(a)>4 else 0
B='/tmp/claude-0/s/452565519893/scratchpad/real/screens/dl/'
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene
sc.render.engine='CYCLES'; sc.cycles.device='CPU'; sc.render.threads_mode='FIXED'; sc.render.threads=2
sc.cycles.samples=SP; sc.cycles.use_denoising=True; sc.cycles.max_bounces=5
sc.render.resolution_x=W; sc.render.resolution_y=H; sc.view_settings.view_transform='AgX'; sc.view_settings.look='AgX - Medium High Contrast'; sc.view_settings.exposure=-0.7
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; n=w.node_tree.nodes; l=w.node_tree.links
env=n.new('ShaderNodeTexEnvironment'); env.image=bpy.data.images.load(B+'hdri/empty_warehouse_01.hdr'); mp=n.new('ShaderNodeMapping'); tc=n.new('ShaderNodeTexCoord')
mp.inputs['Rotation'].default_value[2]=math.radians(rot); l.new(tc.outputs['Generated'],mp.inputs[0]); l.new(mp.outputs[0],env.inputs[0])
hsv=n.new('ShaderNodeHueSaturation'); hsv.inputs['Saturation'].default_value=0.62; l.new(env.outputs[0],hsv.inputs['Color']); l.new(hsv.outputs[0],n['Background'].inputs[0]); n['Background'].inputs[1].default_value=0.62
def tex(m,nodes,links,path,cs,scale):
    t=nodes.new('ShaderNodeTexImage'); t.image=bpy.data.images.load(path); t.image.colorspace_settings.name=cs; t.projection='BOX'; t.projection_blend=.2
    c=nodes.new('ShaderNodeTexCoord'); mm=nodes.new('ShaderNodeMapping'); mm.inputs['Scale'].default_value=(scale,)*3; links.new(c.outputs['Object'],mm.inputs[0]); links.new(mm.outputs[0],t.inputs[0]); return t
def mat(name,tid,scale,tint,rough=1.0,metal=0.0,bump=.4):
    m=bpy.data.materials.new(name); m.use_nodes=True; N=m.node_tree.nodes; L=m.node_tree.links; p=N['Principled BSDF']
    d=B+'tex/'+tid+'/'+tid+'_1K-JPG_'
    c=tex(m,N,L,d+'Color.jpg','sRGB',scale); mx=N.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.blend_type='MULTIPLY'; mx.inputs[0].default_value=1; mx.inputs[7].default_value=(*tint,1); L.new(c.outputs[0],mx.inputs[6]); L.new(mx.outputs[2],p.inputs['Base Color'])
    r=tex(m,N,L,d+'Roughness.jpg','Non-Color',scale); ma=N.new('ShaderNodeMath'); ma.operation='MULTIPLY'; ma.inputs[1].default_value=rough; L.new(r.outputs[0],ma.inputs[0]); L.new(ma.outputs[0],p.inputs['Roughness'])
    nm=tex(m,N,L,d+'NormalGL.jpg','Non-Color',scale); nn=N.new('ShaderNodeNormalMap'); nn.inputs[0].default_value=bump; L.new(nm.outputs[0],nn.inputs[1]); L.new(nn.outputs[0],p.inputs['Normal']); p.inputs['Metallic'].default_value=metal
    return m
def box(name,size,loc,m,bev=.004,rot=(0,0,0)):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc,rotation=rot); o=bpy.context.object; o.name=name; o.scale=size; bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    b=o.modifiers.new('b','BEVEL'); b.width=bev; b.segments=3; o.data.materials.append(m); return o
steel=mat('steel','Metal032',1.3,(.11,.117,.125),1.25,.35,.35)
# units: metres. Weapon about 0.9 long lies along x, in the plane y=0. Bench top z=0.
box('bench',(6,2.0,.06),(0,-.42,-.03),steel,.006)
box('lip',(6,.012,.075),(0,-1.42,-.035),steel,.003)
# the weapon stand-in: casts the shadow, is not seen
sh=bpy.data.materials.new('k'); sh.use_nodes=True; sh.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(.02,.02,.022,1)
for s,p in (((.56,.045,.085),(-.02,0,.125)),((.24,.022,.022),(-.42,0,.14)),((.24,.035,.10),(.38,0,.10))):
    o=box('g',s,p,sh,.006); o.visible_camera=False
def area(loc,rot,size,e,col,sy=None):
    L=bpy.data.lights.new('a','AREA'); L.energy=e; L.size=size; L.color=col
    if sy: L.shape='RECTANGLE'; L.size_y=sy
    o=bpy.data.objects.new('a',L); o.location=loc; o.rotation_euler=[math.radians(v) for v in rot]; sc.collection.objects.link(o)
area((.2,.12,1.25),(5,6,0),1.2,30,(1,.96,.9),.5)
area((-1.3,1.2,.9),(-60,-40,0),.6,10,(.82,.9,1))
cam=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',cam); sc.collection.objects.link(co); sc.camera=co
cam.lens=float(a[5]) if len(a)>5 else 34; co.location=(-.21,-1.62,.30); co.rotation_euler=(math.radians(86.0),0,0)
cam.dof.use_dof=True; cam.dof.focus_distance=1.6; cam.dof.aperture_fstop=.55
sc.render.image_settings.file_format='PNG'; sc.render.filepath=out; print('x'); bpy.ops.render.render(write_still=True)
