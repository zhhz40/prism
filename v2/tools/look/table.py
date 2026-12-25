# The table in front of the menu's yard: weathered timber in the sun, on clear ground (the yard itself comes from the game).
# The home screen's still, step by step:
#   1. the yard:   cp assets/range-pack.js .tmp/ ; node tools/shot.cjs demo/range.demo.js --w 1760 --h 800 --steps menu --query "q=2&empty=1" --wait 1200
#   2. the table:  bake.sh tools/look/table.py /abs/table.png 1760 800 90 0
#   3. together:   python3 tools/look/still.py shots/range-menu.png /abs/table.png assets/stage/still.webp 1408 ; node tools/stagepack.cjs
# Table top: weathered_planks (polyhaven.com/a/weathered_planks), light: kloofendal_48d_partly_cloudy_puresky (polyhaven.com), both CC0.
import bpy, sys, math
a=sys.argv[1:]; out,W,H,SP=a[0],int(a[1]),int(a[2]),int(a[3])
import os
R=os.environ.get('PT_LOOK_DL','.tmp/look-dl')+'/'      # where the two downloads lie: tex/ and hdri/
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene
sc.render.engine='CYCLES'; sc.cycles.device='CPU'; sc.render.threads_mode='FIXED'; sc.render.threads=2
sc.cycles.samples=SP; sc.cycles.use_denoising=True; sc.cycles.max_bounces=5; sc.render.film_transparent=True
sc.render.resolution_x=W; sc.render.resolution_y=H; sc.view_settings.view_transform='AgX'; sc.view_settings.look='AgX - Medium High Contrast'; sc.view_settings.exposure=.55
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; n=w.node_tree.nodes; l=w.node_tree.links
env=n.new('ShaderNodeTexEnvironment'); env.image=bpy.data.images.load(R+'hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr'); l.new(env.outputs[0],n['Background'].inputs[0]); n['Background'].inputs[1].default_value=.28
def tex(N,L,path,cs,rot):
    t=N.new('ShaderNodeTexImage'); t.image=bpy.data.images.load(path); t.image.colorspace_settings.name=cs
    c=N.new('ShaderNodeTexCoord'); m=N.new('ShaderNodeMapping'); m.inputs['Scale'].default_value=(1.05,1.05,1); m.inputs['Rotation'].default_value[2]=rot; L.new(c.outputs['Object'],m.inputs[0]); L.new(m.outputs[0],t.inputs[0]); return t
def mat(rot):
    m=bpy.data.materials.new('wood'); m.use_nodes=True; N=m.node_tree.nodes; L=m.node_tree.links; p=N['Principled BSDF']; d=R+'tex/weathered_planks/'
    c=tex(N,L,d+'Diffuse.jpg','sRGB',rot); g=N.new('ShaderNodeHueSaturation'); g.inputs['Saturation'].default_value=.78; g.inputs['Value'].default_value=1.0; L.new(c.outputs[0],g.inputs['Color']); L.new(g.outputs[0],p.inputs['Base Color'])
    r=tex(N,L,d+'Rough.jpg','Non-Color',rot); L.new(r.outputs[0],p.inputs['Roughness'])
    t=tex(N,L,d+'nor_gl.jpg','Non-Color',rot); q=N.new('ShaderNodeNormalMap'); q.inputs[0].default_value=1.1; L.new(t.outputs[0],q.inputs[1]); L.new(q.outputs[0],p.inputs['Normal']); return m
def box(size,loc,m,bev=.006):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc); o=bpy.context.object; o.scale=size; bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    b=o.modifiers.new('b','BEVEL'); b.width=bev; b.segments=3; o.data.materials.append(m); return o
wood=mat(0 if len(a)<5 else math.radians(float(a[4])))
box((7,1.05,.05),(0,.06,-.025),wood,.007)
L=bpy.data.lights.new('sun','SUN'); L.energy=5.2; L.angle=math.radians(.7); L.color=(1,.91,.76); o=bpy.data.objects.new('sun',L); o.rotation_euler=(math.radians(46),math.radians(-24),0); sc.collection.objects.link(o)
cam=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',cam); sc.collection.objects.link(co); sc.camera=co
cam.lens=36; co.location=(0,-1.62,.40); co.rotation_euler=(math.radians(83.3),0,0)
cam.dof.use_dof=True; cam.dof.focus_distance=1.64; cam.dof.aperture_fstop=.8
sc.render.image_settings.file_format='PNG'; sc.render.image_settings.color_mode='RGBA'; sc.render.filepath=out; bpy.ops.render.render(write_still=True)
