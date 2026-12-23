# bake.py S spp : sun light and sky + bounce light of the whole yard, baked with Cycles into build/sun.npy and build/ind.npy
import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from common import *; import time
from layout import fit,arrays
a_=[x for x in sys.argv[1:]]; S=int(a_[0]); SPP=int(a_[1]); what=a_[2] if len(a_)>2 else 'both'; T=D+'build/tex/'; B=D+'build/'; t0=time.time()
SUN=np.array([-.42,.743,.52]); SUN/=np.linalg.norm(SUN)                       # towards the sun, game frame
s=reset(); K,pos=fit(2048); arr=arrays(K,2048)
objs=[]
for m,o in arr.items():
    me=bpy.data.meshes.new(m); P=o['p']; me.from_pydata([(p[0],-p[2],p[1]) for p in P],[],o['poly']); li=np.array([l.vertex_index for l in me.loops])
    for n,k in (('uv','uv'),('lm','lm')): u=me.uv_layers.new(name=n); u.data.foreach_set('uv',o[k][li].astype(np.float32).ravel())
    ca=me.color_attributes.new('tint','FLOAT_COLOR','POINT'); ca.data.foreach_set('color',np.concatenate([o['t'],np.ones((len(P),1))],1).astype(np.float32).ravel())
    M=bpy.data.materials.new(m); M.use_nodes=True; nt=M.node_tree; N=nt.nodes; L=nt.links; b=N['Principled BSDF']; b.inputs['Roughness'].default_value=1; b.inputs['Specular IOR Level'].default_value=0
    t=N.new('ShaderNodeTexImage'); t.image=img(T+m+'.png'); um=N.new('ShaderNodeUVMap'); um.uv_map='uv'; L.new(um.outputs[0],t.inputs[0]); at=N.new('ShaderNodeVertexColor'); at.layer_name='tint'
    mx=N.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.blend_type='MULTIPLY'; mx.inputs[0].default_value=1; L.new(t.outputs[0],mx.inputs[6]); L.new(at.outputs[0],mx.inputs[7]); L.new(mx.outputs[2],b.inputs['Base Color'])
    if m=='leaves': L.new(t.outputs[1],b.inputs['Alpha'])
    bk=N.new('ShaderNodeTexImage'); bk.name='BAKE'; ul=N.new('ShaderNodeUVMap'); ul.uv_map='lm'; L.new(ul.outputs[0],bk.inputs[0]); N.active=bk; bk.select=True
    me.materials.append(M); ob=bpy.data.objects.new(m,me); bpy.context.collection.objects.link(ob); objs.append(ob)
def plane(name,z,ext,col,hole=False):
    me=bpy.data.meshes.new(name); me.from_pydata([(-ext,-ext,z),(ext,-ext,z),(ext,ext,z),(-ext,ext,z)],[],[(0,1,2,3)]); o=bpy.data.objects.new(name,me); me.materials.append(mat_plain(name,col,1)); bpy.context.collection.objects.link(o)
plane('out',-.02,200,(.28,.24,.18))
hd=load_px(D+'dl/hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr',raw=False)[...,:3]       # row 0 = up
h,w=hd.shape[:2]; lum=hd@np.array([.2126,.7152,.0722]); y,x=np.unravel_index(np.argmax(lum),lum.shape); el=90-(y+.5)/h*180; print('sun in the sky picture: elevation',round(el,1),'at',x)
az=math.atan2(-SUN[2],SUN[0]); want=(-az/(2*math.pi)+.5)%1*w; hd=np.roll(hd,int(round(want-x)),1); th=(np.arange(h)+.5)/h*math.pi; dw=np.sin(th)[:,None]*(math.pi/h)*(2*math.pi/w)
cap=np.percentile(lum[:h//2],99.0); sky=hd*np.minimum(1,cap/np.maximum(np.roll(lum,int(round(want-x)),1),1e-6))[...,None]
up=np.maximum(np.cos(th),0)[:,None]; Esky=(sky*(up*dw)[...,None])[:h//2].sum((0,1)); Lm=float(Esky@np.array([.2126,.7152,.0722])); print('sky light',Esky,'cap',cap)
np.save(B+'sky.npy',(sky/Lm).astype(np.float32)); 
im=bpy.data.images.new('sky',w,h,float_buffer=True,alpha=False); im.colorspace_settings.name='Linear Rec.709'; im.pixels.foreach_set(np.concatenate([sky/Lm,np.ones((h,w,1))],2)[::-1].astype(np.float32).ravel()); im.update()
wn=s.world; wn.use_nodes=True; nt=wn.node_tree; e=nt.nodes.new('ShaderNodeTexEnvironment'); e.image=im; bg=nt.nodes['Background']; nt.links.new(e.outputs[0],bg.inputs[0])
SK=3.6                                                                        # sun light on a face square to it, sky light on the open floor = 1
l=bpy.data.lights.new('sun','SUN'); l.angle=math.radians(.6); l.color=(1.0,.91,.78); l.energy=SK*1.0; lo=bpy.data.objects.new('sun',l); bpy.context.collection.objects.link(lo)
from mathutils import Vector
lo.rotation_euler=Vector((SUN[0],-SUN[2],SUN[1])).to_track_quat('Z','Y').to_euler()
s.cycles.max_bounces=5; s.cycles.diffuse_bounces=4; s.cycles.transparent_max_bounces=8; s.cycles.sample_clamp_indirect=6; s.render.bake.margin=3; s.render.bake.margin_type='EXTEND'; s.cycles.use_adaptive_sampling=False
def bake(size,spp,filt,sun,world):
    l.energy=SK if sun else 0; bg.inputs[1].default_value=1 if world else 0; s.cycles.samples=spp; s.cycles.max_bounces=0 if filt=={'DIRECT'} else 5
    I=bpy.data.images.new('b',size,size,float_buffer=True,alpha=True); I.colorspace_settings.name='Non-Color'
    for o in objs: o.data.materials[0].node_tree.nodes['BAKE'].image=I
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True); o.data.uv_layers.active=o.data.uv_layers['lm']
    bpy.context.view_layer.objects.active=objs[0]; t=time.time(); bpy.ops.object.bake(type='DIFFUSE',pass_filter=filt,use_clear=True,margin=3,uv_layer='lm'); 
    a=np.empty(size*size*4,np.float32); I.pixels.foreach_get(a); bpy.data.images.remove(I); print('bake',size,spp,filt,round(time.time()-t,1),'s',flush=True); return a.reshape(size,size,4)      # row 0 = v 0
if what in('both','sun'): np.save(B+'sun.npy',bake(S,max(8,SPP//6),{'DIRECT'},True,False)[...,:3].astype(np.float16))
if what in('both','ind'):
    a=bake(S//2,SPP,{'DIRECT','INDIRECT'},False,True); b=bake(S//2,SPP,{'INDIRECT'},True,False); np.save(B+'ind.npy',(a[...,:3]+b[...,:3]).astype(np.float16)); np.save(B+'cov.npy',a[...,3]>0)
print('all',round(time.time()-t0,1),'s')
if what=='view':
    l.energy=SK; bg.inputs[1].default_value=1; s.cycles.max_bounces=5
    cams=dict(ne=((14,1.62,-4),(31,2.6,-24)),nw=((-6,1.62,2),(-31,3.0,-20)),n=((0,1.62,4),(2,3.2,-22)),e=((8,1.62,0),(32,2.5,1)),s=((4,1.62,-6),(-14,2.6,22)),w=((2,1.62,6),(-32,3.5,-8)),high=((-26,11,18),(6,0,-6)),floor=((10,1.62,-10),(16,0,-16)))
    for n in a_[3].split(','):
        p,q=cams[n]; c=bpy.data.cameras.new(n); c.sensor_fit='VERTICAL'; c.angle_y=math.radians(62); o=bpy.data.objects.new(n,c); bpy.context.collection.objects.link(o); o.location=(p[0],-p[2],p[1]); d=Vector((q[0]-p[0],-(q[2]-p[2]),q[1]-p[1])); o.rotation_euler=d.to_track_quat('-Z','Y').to_euler(); s.camera=o
        s.view_settings.view_transform='AgX'; s.view_settings.look='AgX - Medium High Contrast'; s.view_settings.exposure=-.55; r=s.render; r.resolution_x=S; r.resolution_y=S*390//844; r.film_transparent=False; s.cycles.samples=SPP; s.cycles.use_denoising=True; r.image_settings.file_format='JPEG'; r.filepath=B+'view_'+n+'.jpg'; bpy.ops.render.render(write_still=True)
