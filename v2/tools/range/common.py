import bpy,os,math,random
import numpy as np
D=__import__('os').environ['PT_WORK'].rstrip('/')+'/'
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True); s=bpy.context.scene
    s.render.engine='CYCLES'; s.render.threads_mode='FIXED'; s.render.threads=2; s.cycles.device='CPU'
    s.world=bpy.data.worlds.new('w'); s.view_settings.view_transform='Standard'; return s
def img(path,raw=False):
    i=bpy.data.images.load(path,check_existing=True)
    if raw: i.colorspace_settings.name='Non-Color'
    return i
def mat_box(name,tex,scale,tint=(1,1,1),wear=None,rough=.7,axis=None,metal=0,ntex=None):
    """scanned surface laid on by object position (box projection); wear=(colour,amount): paint worn through to the scan"""
    m=bpy.data.materials.new(name); m.use_nodes=True; nt=m.node_tree; n=nt.nodes; l=nt.links; b=n['Principled BSDF']
    tc=n.new('ShaderNodeTexCoord'); mp=n.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value=(1/scale,)*3
    if axis: mp.inputs['Rotation'].default_value=axis
    l.new(tc.outputs['Object'],mp.inputs[0]); t=n.new('ShaderNodeTexImage'); t.image=img(tex); t.projection='BOX'; t.projection_blend=.2; l.new(mp.outputs[0],t.inputs[0])
    mul=n.new('ShaderNodeMix'); mul.data_type='RGBA'; mul.blend_type='MULTIPLY'; mul.inputs[0].default_value=1; l.new(t.outputs[0],mul.inputs[6]); mul.inputs[7].default_value=(*tint,1)
    out=mul.outputs[2]
    if wear:
        no=n.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value=wear[2] if len(wear)>2 else 7; no.inputs['Detail'].default_value=9; no.inputs['Roughness'].default_value=.72; l.new(tc.outputs['Object'],no.inputs['Vector'])
        bw=n.new('ShaderNodeRGBToBW'); l.new(t.outputs[0],bw.inputs[0])
        ad=n.new('ShaderNodeMath'); ad.operation='MULTIPLY_ADD'; ad.inputs[1].default_value=-1.2; l.new(bw.outputs[0],ad.inputs[0]); l.new(no.outputs[0],ad.inputs[2])
        cr=n.new('ShaderNodeValToRGB'); cr.color_ramp.elements[0].position=wear[1]-.03; cr.color_ramp.elements[1].position=wear[1]+.03; l.new(ad.outputs[0],cr.inputs[0])
        pc=n.new('ShaderNodeMix'); pc.data_type='RGBA'; pc.blend_type='MULTIPLY'; pc.inputs[0].default_value=.45; pc.inputs[6].default_value=(*wear[0],1)
        g=n.new('ShaderNodeBrightContrast'); g.inputs[1].default_value=.45; l.new(t.outputs[0],g.inputs[0]); l.new(g.outputs[0],pc.inputs[7])
        mx=n.new('ShaderNodeMix'); mx.data_type='RGBA'; l.new(cr.outputs[0],mx.inputs[0]); l.new(out,mx.inputs[6]); l.new(pc.outputs[2],mx.inputs[7]); out=mx.outputs[2]
    l.new(out,b.inputs['Base Color']); b.inputs['Roughness'].default_value=rough; b.inputs['Metallic'].default_value=metal
    bp=n.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.5; bp.inputs['Distance'].default_value=.01; l.new(t.outputs[0],bp.inputs['Height']); l.new(bp.outputs[0],b.inputs['Normal'])
    return m
def mat_plain(name,c,rough=.6,metal=0,noise=.25,scale=9):
    m=bpy.data.materials.new(name); m.use_nodes=True; nt=m.node_tree; n=nt.nodes; l=nt.links; b=n['Principled BSDF']
    tc=n.new('ShaderNodeTexCoord'); no=n.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value=scale; no.inputs['Detail'].default_value=8; no.inputs['Roughness'].default_value=.7; l.new(tc.outputs['Object'],no.inputs['Vector'])
    mx=n.new('ShaderNodeMix'); mx.data_type='RGBA'; l.new(no.outputs[0],mx.inputs[0]); mx.inputs[6].default_value=(*[v*(1-noise) for v in c],1); mx.inputs[7].default_value=(*[min(1,v*(1+noise)) for v in c],1)
    l.new(mx.outputs[2],b.inputs['Base Color']); b.inputs['Roughness'].default_value=rough; b.inputs['Metallic'].default_value=metal; return m
def cube(x0,y0,z0,x1,y1,z1,mat,bev=.004,seg=2):
    bpy.ops.mesh.primitive_cube_add(size=1,location=((x0+x1)/2,(y0+y1)/2,(z0+z1)/2)); o=bpy.context.object; o.scale=(abs(x1-x0),abs(y1-y0),abs(z1-z0)); bpy.ops.object.transform_apply(scale=True,location=True)
    o.data.materials.append(mat)
    if bev: q=o.modifiers.new('b','BEVEL'); q.width=bev; q.segments=seg; q.limit_method='ANGLE'
    return o
def emit_mode(mode,ao=.25):
    for m in bpy.data.materials:
        if not m.node_tree: continue
        nt=m.node_tree; n=nt.nodes; l=nt.links; out=next((x for x in n if x.type=='OUTPUT_MATERIAL' and x.is_active_output),None); b=next((x for x in n if x.type=='BSDF_PRINCIPLED'),None)
        if not out or not b: continue
        for x in [x for x in n if x.name.startswith('zz')]: n.remove(x)
        e=n.new('ShaderNodeEmission'); e.name='zz_e'; src=None
        if mode=='a':
            s=b.inputs['Base Color']
            if s.links: src=s.links[0].from_socket
            else: e.inputs[0].default_value=s.default_value
        elif mode=='o':
            a=n.new('ShaderNodeAmbientOcclusion'); a.name='zz_a'; a.inputs['Distance'].default_value=ao; a.samples=1; src=a.outputs['AO']
        elif mode=='n':
            s=b.inputs['Normal']
            if s.links: q=s.links[0].from_socket
            else: g=n.new('ShaderNodeNewGeometry'); g.name='zz_g'; q=g.outputs['Normal']
            v=n.new('ShaderNodeVectorMath'); v.name='zz_v'; v.operation='MULTIPLY_ADD'; v.inputs[1].default_value=(.5,)*3; v.inputs[2].default_value=(.5,)*3; l.new(q,v.inputs[0]); src=v.outputs[0]
        if src: l.new(src,e.inputs[0])
        a=b.inputs['Alpha']
        if a.links or a.default_value<1:
            t=n.new('ShaderNodeBsdfTransparent'); t.name='zz_t'; x=n.new('ShaderNodeMixShader'); x.name='zz_x'
            if a.links: l.new(a.links[0].from_socket,x.inputs[0])
            else: x.inputs[0].default_value=a.default_value
            l.new(t.outputs[0],x.inputs[1]); l.new(e.outputs[0],x.inputs[2]); l.new(x.outputs[0],out.inputs['Surface'])
        else: l.new(e.outputs[0],out.inputs['Surface'])
def render(path,w,h,spp,raw=False,exr=False,denoise=False):
    s=bpy.context.scene; r=s.render; r.resolution_x=w; r.resolution_y=h; r.resolution_percentage=100; s.cycles.samples=spp; s.cycles.use_denoising=denoise
    r.film_transparent=True; r.image_settings.file_format='OPEN_EXR' if exr else 'PNG'; r.image_settings.color_mode='RGBA'
    s.view_settings.view_transform='Raw' if raw else 'Standard'; r.filepath=path; bpy.ops.render.render(write_still=True)
def load_px(path,raw=True):
    i=bpy.data.images.load(path,check_existing=False); 
    if raw: i.colorspace_settings.name='Non-Color'
    w,h=i.size; a=np.empty(w*h*4,np.float32); i.pixels.foreach_get(a); bpy.data.images.remove(i); return a.reshape(h,w,4)[::-1]
def ortho(cx,cy,size,z=10):
    c=bpy.data.cameras.new('c'); c.type='ORTHO'; c.ortho_scale=size; o=bpy.data.objects.new('c',c); o.location=(cx,cy,z); bpy.context.collection.objects.link(o); bpy.context.scene.camera=o; c.clip_end=100; return o
def imp(path):
    b=set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=path); return [o for o in bpy.data.objects if o not in b]
