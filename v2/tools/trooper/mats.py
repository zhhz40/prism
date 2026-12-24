# What each slot is made of: a CC0 scan projected from six sides, its relief as bump, a tint. mode: beauty | detail | rough
import bpy,os,numpy as np
A=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../dl/acg/')
# slot: scan, repeats per metre, bump (m), roughness range, tint (linear) for beauty
S={0:('Fabric066',4.,.0002,(.80,.95),(.095,.088,.062)),1:('Fabric063',5.,.0003,(.72,.92),(.050,.047,.034)),2:('Plastic018B',2.2,.0002,(.42,.68),(.060,.060,.052)),
 3:('Plastic018B',3.5,.0002,(.38,.62),(.020,.020,.021)),4:('Leather032',4.,.0004,(.50,.75),(.032,.026,.020)),5:('Plastic018B',1.,.0,(.06,.10),(.010,.011,.013)),
 6:('Fabric063',6.,.0004,(.80,.92),(.62,.045,.030)),7:('Fabric066',7.,.0002,(.85,.95),(.020,.020,.021)),8:('Plastic018B',3.0,.00015,(.34,.58),(.024,.025,.027)),9:('Plastic018B',1.,.0,(.5,.5),(1.,.10,.06)),10:('Plastic018B',3.5,.0002,(.42,.64),(.020,.020,.021)),11:('Plastic018B',3.0,.0001,(.40,.55),(.30,.16,.05))}
def img(id,k):
    p=A+'%s/%s_1K-JPG_%s.jpg'%(id,id,k); n=os.path.basename(p); 
    if n in bpy.data.images: return bpy.data.images[n]
    im=bpy.data.images.load(p); im.name=n
    if k!='Color': im.colorspace_settings.name='Non-Color'
    return im
def mean(id):
    from PIL import Image; a=np.asarray(Image.open(A+'%s/%s_1K-JPG_Color.jpg'%(id,id)).convert('L').resize((64,64)),float)/255; return float(np.mean(((a+.055)/1.055)**2.4))
def rmm(id):
    from PIL import Image; a=np.asarray(Image.open(A+'%s/%s_1K-JPG_Roughness.jpg'%(id,id)).convert('L').resize((256,256)),float)/255; return float(np.percentile(a,3)),float(np.percentile(a,97))+.01
def build(mode,tints=None):
    out={}
    for k,(id,rep,bump,rr,tint) in S.items():
        m=bpy.data.materials.new('%s_%d'%(mode,k)); m.use_nodes=True; nt=m.node_tree; N=nt.nodes; L=nt.links; bs=N['Principled BSDF']; o=N['Material Output']
        tc=N.new('ShaderNodeTexCoord'); mp=N.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value=(rep,)*3; L.new(tc.outputs['Object'],mp.inputs['Vector'])
        def tex(kind): t=N.new('ShaderNodeTexImage'); t.image=img(id,kind); t.projection='BOX'; t.projection_blend=.25; L.new(mp.outputs[0],t.inputs[0]); return t
        c=tex('Color'); bw=N.new('ShaderNodeRGBToBW'); L.new(c.outputs[0],bw.inputs[0]); dv=N.new('ShaderNodeMath'); dv.operation='DIVIDE'; dv.inputs[1].default_value=mean(id); L.new(bw.outputs[0],dv.inputs[0]); at=N.new('ShaderNodeAttribute'); at.attribute_name='paint'; pm=N.new('ShaderNodeMath'); pm.operation='MULTIPLY'; L.new(dv.outputs[0],pm.inputs[0]); L.new(at.outputs['Fac'],pm.inputs[1]); dv=pm
        r=tex('Roughness'); a,b=rmm(id); mr=N.new('ShaderNodeMapRange'); [setattr(mr.inputs[i],'default_value',v) for i,v in ((1,a),(2,b),(3,rr[0]),(4,rr[1]))]; L.new(r.outputs[0],mr.inputs[0])
        if mode=='beauty':
            mx=N.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.blend_type='MULTIPLY'; mx.inputs[0].default_value=1; t=(tints or {}).get(k,tint); mx.inputs[6].default_value=(*t,1); L.new(dv.outputs[0],mx.inputs[7]); L.new(mx.outputs[2],bs.inputs['Base Color']); L.new(mr.outputs[0],bs.inputs['Roughness'])
            if k==8: bs.inputs['Metallic'].default_value=.6
            if k==9: bs.inputs['Emission Color'].default_value=(*t,1); bs.inputs['Emission Strength'].default_value=2
        if mode in ('beauty','normal') and bump>0:
            d=tex('Displacement'); bu=N.new('ShaderNodeBump'); bu.inputs['Distance'].default_value=bump; bu.inputs['Strength'].default_value=1; L.new(d.outputs[0],bu.inputs['Height']); L.new(bu.outputs[0],bs.inputs['Normal'])
        if mode=='trio': # detail, roughness and slot in one round
            e=N.new('ShaderNodeEmission'); h=N.new('ShaderNodeMath'); h.operation='MULTIPLY'; h.inputs[1].default_value=.5; L.new(dv.outputs[0],h.inputs[0]); cc=N.new('ShaderNodeCombineColor'); L.new(h.outputs[0],cc.inputs[0]); L.new(mr.outputs[0],cc.inputs[1]); cc.inputs[2].default_value=(k+1)/16; L.new(cc.outputs[0],e.inputs[0]); L.new(e.outputs[0],o.inputs[0])
        if mode in ('detail','rough'):
            e=N.new('ShaderNodeEmission'); src=dv.outputs[0]
            if mode=='detail': h=N.new('ShaderNodeMath'); h.operation='MULTIPLY'; h.inputs[1].default_value=.5; L.new(src,h.inputs[0]); src=h.outputs[0]
            else: src=mr.outputs[0]
            L.new(src,e.inputs[0]); L.new(e.outputs[0],o.inputs[0])
        out[k]=m
    return out
def assign(ms,objs=None):
    for o in objs or bpy.data.objects:
        if o.type=='MESH' and 'slot' in o: o.data.materials.clear(); o.data.materials.append(ms[o['slot']])
