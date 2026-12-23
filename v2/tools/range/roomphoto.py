import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from common import *
from PIL import Image
a=load_px(D+'dl/hdri/small_empty_house_4k.hdr',raw=False)[...,:3]; h,w=a.shape[:2]; yaw,pitch,vf=[math.radians(float(x)) for x in sys.argv[1:4]]; W,H=1688,780
y,x=np.mgrid[0:H,0:W]; ty=(1-(y+.5)/H*2)*math.tan(vf/2); tx=((x+.5)/W*2-1)*math.tan(vf/2)*W/H; dy=ty*math.cos(pitch)+math.sin(pitch); dz=math.cos(pitch)-ty*math.sin(pitch); th=np.arctan2(tx,dz)+yaw; ph=np.arctan2(dy,np.hypot(tx,dz)); u=((th/(2*math.pi)+.5)%1)*w-.5; v=(.5-ph/math.pi)*h-.5
u0=np.floor(u).astype(int); v0=np.clip(np.floor(v).astype(int),0,h-2); fu=(u-u0)[...,None]; fv=(v-v0)[...,None]; g=lambda i,j:np.minimum(a[j%h,i%w],6); c=(g(u0,v0)*(1-fu)+g(u0+1,v0)*fu)*(1-fv)+(g(u0,v0+1)*(1-fu)+g(u0+1,v0+1)*fu)*fv
c/=np.median(c@np.array([.2,.7,.1])); m=c.mean((0,1)); c=c*(m.mean()/m)**.6*.42; c=c*(1+c/6)/(1+c*.8); c=np.clip(c,0,1)**(1/2.2)
rng=np.random.default_rng(1); c+=rng.normal(0,.012,c.shape); Image.fromarray((np.clip(c,0,1)*255).astype(np.uint8)).save(D+'game/.tmp/roomfloor.jpg',quality=90)
