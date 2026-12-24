import sys,os; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
from bl import *; import mats
bpy.ops.wm.open_mainfile(filepath=HERE+'/../out/low0.blend'); T=HERE+'/../out/'
for o in list(bpy.data.objects):
    if not o.name.startswith('low_'): bpy.data.objects.remove(o)
TA={0:(.110,.098,.066),1:(.050,.047,.034),2:(.060,.060,.050),3:(.020,.020,.021),4:(.040,.031,.023),5:(.012,.013,.015),6:(.62,.045,.030),7:(.022,.022,.022),8:(.024,.025,.027),9:(1,.1,.06)}
TB=dict(TA); TB[0]=(.050,.048,.036); TB[1]=(.038,.036,.027)
ia=bpy.data.images.load(T+'a.png'); ib=bpy.data.images.load(T+'b.png'); ia.colorspace_settings.name=ib.colorspace_settings.name='Non-Color'
for o in bpy.data.objects:
    k=o['slot']; m=bpy.data.materials.get('L%d'%k)
    if not m:
        m=bpy.data.materials.new('L%d'%k); m.use_nodes=True; nt=m.node_tree; N=nt.nodes; L=nt.links; bs=N['Principled BSDF']
        A=N.new('ShaderNodeTexImage'); A.image=ia; B=N.new('ShaderNodeTexImage'); B.image=ib; sa=N.new('ShaderNodeSeparateColor'); sb=N.new('ShaderNodeSeparateColor'); L.new(A.outputs[0],sa.inputs[0]); L.new(B.outputs[0],sb.inputs[0])
        mx=N.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.inputs[6].default_value=(*TA[k],1); mx.inputs[7].default_value=(*TB[k],1); L.new(sb.outputs[2],mx.inputs[0])
        g=N.new('ShaderNodeVectorMath'); g.operation='SCALE'; md=N.new('ShaderNodeMath'); md.operation='MULTIPLY'; md.inputs[1].default_value=2; L.new(sa.outputs[0],md.inputs[0]); L.new(mx.outputs[2],g.inputs[0]); L.new(md.outputs[0],g.inputs['Scale']); L.new(g.outputs[0],bs.inputs['Base Color']); L.new(sa.outputs[1],bs.inputs['Roughness'])
        c=N.new('ShaderNodeCombineColor'); L.new(sb.outputs[0],c.inputs[0]); L.new(sb.outputs[1],c.inputs[1])
        # z from x and y
        e=N.new('ShaderNodeVectorMath'); e.operation='MULTIPLY_ADD'; e.inputs[1].default_value=(2,2,0); e.inputs[2].default_value=(-1,-1,0); L.new(c.outputs[0],e.inputs[0]); d=N.new('ShaderNodeVectorMath'); d.operation='DOT_PRODUCT'; L.new(e.outputs[0],d.inputs[0]); L.new(e.outputs[0],d.inputs[1])
        s1=N.new('ShaderNodeMath'); s1.operation='SUBTRACT'; s1.inputs[0].default_value=1; L.new(d.outputs['Value'],s1.inputs[1]); s1.use_clamp=True; s2=N.new('ShaderNodeMath'); s2.operation='SQRT'; L.new(s1.outputs[0],s2.inputs[0]); s3=N.new('ShaderNodeMath'); s3.operation='MULTIPLY_ADD'; s3.inputs[1].default_value=.5; s3.inputs[2].default_value=.5; L.new(s2.outputs[0],s3.inputs[0]); c2=N.new('ShaderNodeCombineColor'); L.new(sb.outputs[0],c2.inputs[0]); L.new(sb.outputs[1],c2.inputs[1]); L.new(s3.outputs[0],c2.inputs[2]); c=c2
        nm=N.new('ShaderNodeNormalMap'); L.new(c.outputs[0],nm.inputs[1]); L.new(nm.outputs[0],bs.inputs['Normal'])
        if k==8: bs.inputs['Metallic'].default_value=.6
    o.data.materials.clear(); o.data.materials.append(m)
studio(260,70,260,.30)
V={'full':[(18,1.25,(0,0,.95),4.3),(-75,1.25,(0,0,.95),4.3),(200,1.25,(0,0,.95),4.3)],'up':[(25,1.6,(0,.12,1.4),2.0),(-40,1.6,(0,.12,1.4),2.0),(160,1.6,(0,0,1.4),2.0)]}
for w in sys.argv[1:] or ('full','up'):
    for i,(a,h,at,dd) in enumerate(V[w]): shot(T+'l%s%d.png'%(w,i),a,h,dd,at,samples=16,res=(420,640) if w=='full' else (480,480))
    sheet([T+'l%s%d.png'%(w,i) for i in range(3)],HERE+'/../pics/low_%s.png'%w)
