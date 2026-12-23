import sys; sys.path.insert(0,__import__('os').path.dirname(__import__('os').path.abspath(__file__)))
from common import *; import io,base64
from PIL import Image
for n in ('lebombo','small_empty_house','lythwood_lounge'):
    a=load_px(D+f'dl/hdri/{n}_1k.hdr',raw=False)[...,:3]; h,w=a.shape[:2]; th=(np.arange(h)+.5)/h*math.pi; W=np.sin(th)[:,None,None]*np.ones((1,w,1)); m=(a*W).sum((0,1))/W.sum((0,1)); l=m@np.array([.2126,.7152,.0722]); print(n,m/l,a.max()/l)
    a=a/(m*.6+l*.4)                                      # most of the colour cast out: the camera picture brings its own
    a=a.reshape(128,h//128,256,w//256,3).mean((1,3)); m=(a.mean(2)*np.sin((np.arange(128)+.5)/128*math.pi)[:,None]).sum()/(np.sin((np.arange(128)+.5)/128*math.pi).sum()*256); a=a/m
    v=np.sqrt(a/(1+a)); im=Image.fromarray((np.clip(v,0,1)*255+.5).astype(np.uint8)); b=io.BytesIO(); im.save(b,'WEBP',quality=78,method=6); print(len(b.getvalue()),a.max()); im.save(D+f'build/env_{n}.png'); open(D+f'build/env_{n}.b64','w').write(base64.b64encode(b.getvalue()).decode())
