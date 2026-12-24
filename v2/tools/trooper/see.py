# see.py out.png set[,set] view... : a quick look at the detailed parts. view = az:h:y:dist
import sys,os; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
from bl import *; import mats
bpy.ops.wm.open_mainfile(filepath=HERE+'/../out/high.blend'); want=sys.argv[2].split(','); T=HERE+'/../out/'
for o in bpy.data.objects:
    if o.type=='MESH' and (o.get('set') not in want or o.get('cutter') or 'lowof' in o): o.hide_render=True
mats.assign(mats.build('beauty')); studio(260,70,260,.45); L=[]
for i,v in enumerate(sys.argv[3:]):
    a,h,y,d_,*r=[float(x) for x in v.split(':')]; x,zz=(r+[0,0])[:2]; shot(T+'see_%s_%d.png'%(os.path.basename(sys.argv[1])[:-4],i),a,h,d_,(x,zz,y),samples=10,res=(460,640) if d_>3 else (560,460)); L.append(T+'see_%s_%d.png'%(os.path.basename(sys.argv[1])[:-4],i))
sheet(L,sys.argv[1],3)
