# aim.py day.png dusk.png out.webp: the crosshair page's two halves, both our own yard as the game draws it: noon as it is, and
# the same place graded down to the light of a street lamp. The middle of each half is the chest of the figure (0.5, 0.52).
import sys, numpy as np
from PIL import Image
day,dusk,out=sys.argv[1:4]; W,H=360,414
def cut(f,x,y,h):
    w=h*W/H; return np.asarray(Image.open(f).convert('RGB').crop((round(x-w/2),round(y-h*.52),round(x+w/2),round(y+h*.48))).resize((W,H),Image.LANCZOS)).astype(np.float32)/255
a=cut(day,768,462,470); b=cut(dusk,716,452,430)**2.2
yy,xx=np.mgrid[0:H,0:W]; lamp=np.exp(-(((xx-W*.86)/(W*.5))**2+((yy-H*.3)/(H*.42))**2))[...,None]
g=b.mean(2,keepdims=True); b=g+(b-g)*.55; b=b*np.array([.075,.095,.13],np.float32)+b*lamp*np.array([.5,.31,.15],np.float32)
sky=np.clip((b[...,2:]-.03)*4,0,1); b=np.clip(b,0,1)**(1/2.2)
Image.fromarray((np.concatenate([a,b],1)*255).clip(0,255).astype(np.uint8)).save(out,'WEBP',quality=74,method=6)
