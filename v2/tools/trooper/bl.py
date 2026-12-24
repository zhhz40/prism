import bpy, numpy as np, math
from mathutils import Vector, Matrix
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True); s=bpy.context.scene
    s.render.engine='CYCLES'; s.cycles.device='CPU'; s.render.threads_mode='FIXED'; s.render.threads=2
    return s
def g2b(P): P=np.asarray(P,float); return np.stack([P[...,0],-P[...,2],P[...,1]],-1)
def b2g(P): P=np.asarray(P,float); return np.stack([P[...,0],P[...,2],-P[...,1]],-1)
def mesh(name,V,F,mat=None,smooth=True):
    m=bpy.data.meshes.new(name); m.from_pydata(g2b(V).tolist(),[],[list(map(int,f)) for f in F]); m.update()
    o=bpy.data.objects.new(name,m); bpy.context.scene.collection.objects.link(o)
    if smooth: m.shade_smooth()
    if mat: m.materials.append(mat)
    return o
def verts(o,ev=False):
    if ev: o=o.evaluated_get(bpy.context.evaluated_depsgraph_get())
    m=o.data; a=np.empty(len(m.vertices)*3); m.vertices.foreach_get('co',a); return b2g(a.reshape(-1,3)@np.array(o.matrix_world)[:3,:3].T+np.array(o.matrix_world)[:3,3])
def mat(name,col,rough=.8,metal=0.):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*col,1); b.inputs['Roughness'].default_value=rough; b.inputs['Metallic'].default_value=metal; return m
def look(o,at): d=Vector(at)-o.location; o.rotation_euler=d.to_track_quat('-Z','Y').to_euler()
def studio(key=350,fill=90,rimp=300,amb=.35):
    w=bpy.data.worlds.new('w'); bpy.context.scene.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.75,.8,.9,1); w.node_tree.nodes['Background'].inputs[1].default_value=amb
    for n,loc,e,sz in (('k',(-2.2,3.2,3.4),key,1.2),('f',(3,2.5,1.6),fill,2.5),('r',(1.5,-3,3),rimp,1)):
        l=bpy.data.lights.new(n,'AREA'); l.energy=e; l.size=sz; o=bpy.data.objects.new(n,l); o.location=loc; look(o,(0,0,1.1)); bpy.context.scene.collection.objects.link(o)
def shot(path,ang=0,h=1.15,d=4.2,at=(0,0,.95),lens=70,res=(420,640),samples=24,denoise=True):
    s=bpy.context.scene; c=bpy.data.cameras.new('c'); c.lens=lens; o=bpy.data.objects.new('c',c); s.collection.objects.link(o)
    a=math.radians(ang); o.location=(math.sin(a)*d+at[0],math.cos(a)*d+at[1],h); look(o,at); s.camera=o
    s.render.resolution_x,s.render.resolution_y=res; s.cycles.samples=samples; s.cycles.use_denoising=denoise; s.view_settings.view_transform='AgX'; s.render.filepath=path; bpy.ops.render.render(write_still=True); bpy.data.objects.remove(o)
def sheet(paths,out,cols=None):
    from PIL import Image
    ims=[Image.open(p).convert('RGB') for p in paths]; cols=cols or len(ims); w=max(i.width for i in ims); h=max(i.height for i in ims)
    S=Image.new('RGB',(w*cols,h*((len(ims)+cols-1)//cols)))
    for k,i in enumerate(ims): S.paste(i,(w*(k%cols),h*(k//cols)))
    S.save(out)
