# The last and slowest bake of low.py on its own, coarser (occlusion is soft): ao.py 1024 to=<folder with low0.blend>
import sys,os; HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
T=open(HERE+'/low.py').read(); a=T.index('objs=[o for o'); b=T.index('# ---- groups that do not touch')
head=T[:a].replace("OUT+'high.blend'","TO+'low0.blend'")
mid="""
objs=[o for o in bpy.data.objects if o.type=='MESH']; lows={o.name[4:]:o for o in objs if o.name.startswith('low_')}; hi=[o for o in objs if not o.name.startswith('low_') and 'set' in o]; print('high',len(hi),'low',len(lows),flush=True)
"""
tail=T[b:].replace("(('normal','NORMAL',4 if not QUICK else 1),('trio','EMIT',1),('pos','EMIT',1),('ao','AO',10 if not QUICK else 4))","(('ao','AO',4),)").replace("s.render.bake.margin=0 if ps in('pos','trio') else 10","s.render.bake.margin=6").replace("bpy.ops.object.bake(type=typ);","bpy.ops.object.bake(type=typ); print('group',len(g),round(time.time()-t0,1),flush=True);")
assert "(('ao','AO',4),)" in tail
exec(compile(head+mid+tail,'ao','exec'))
