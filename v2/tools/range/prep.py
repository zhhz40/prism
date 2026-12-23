# prep.py: scanned CC0 surfaces -> the tiling pictures of the range (colour graded, one brightness, AO multiplied in).
import os
from PIL import Image, ImageFilter
import numpy as np
D=os.path.dirname(os.path.abspath(__file__))+'/../'; T=D+'dl/tex/'; O=D+'build/tex/'
def load(i,m,s=1024): return np.asarray(Image.open(T+f'{i}/{m}.jpg').convert('RGB').resize((s,s),Image.LANCZOS)).astype(np.float32)/255
lum=lambda a:(a@np.array([.2126,.7152,.0722],np.float32))[...,None]
def grade(a,mean,sat,contrast=1.,ao=None,k=.8,tint=(1,1,1)):
    if ao is not None: a=a*(1-k+k*ao)
    l=lum(a); a=l+(a-l)*sat; m=a.mean((0,1),keepdims=True); a=(a-m)*contrast+m
    a=a*np.array(tint,np.float32); a=a*(mean/lum(a).mean()); return np.clip(a,0,1)
def save(n,a,s=None):
    im=Image.fromarray((np.clip(a,0,1)*255+.5).astype(np.uint8)); im=im.resize((s,s),Image.LANCZOS) if s else im; im.save(O+n+'.png')
def nrm(n,i,s,k=1.):
    a=load(i,'nor_gl',s)*2-1; a[...,:2]*=k; a/=np.linalg.norm(a,axis=2,keepdims=True); save(n,a*.5+.5)
def flat(a,r=.12):                                      # take slow light and dark out of a tile so the repeat does not show
    im=Image.fromarray((np.tile(a,(3,3,1))*255).astype(np.uint8)).resize((384,384)).filter(ImageFilter.GaussianBlur(384/3*r))
    b=np.asarray(im.crop((128,128,256,256)).resize(a.shape[1::-1],Image.BICUBIC)).astype(np.float32)/255
    return np.clip(a*(b.mean((0,1))/np.maximum(b,.02)),0,1)
a=flat(load('rock_tile_floor','Diffuse')); g=a[...,1]-(a[...,0]+a[...,2])/2; w=np.clip(g*9,0,1)[...,None]
a=a*(1-w)+lum(a)*np.array([1.06,1.,.88])*w              # less moss: a dry, sunny place
# the scan has strong light speckle; soften it so it does not shimmer from afar
b=np.asarray(Image.fromarray((a*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.6))).astype(np.float32)/255
save('paving',grade(a*.45+b*.55,.54,.9,.9,load('rock_tile_floor','AO'),.75,(1.05,1.,.92))); nrm('paving_n','rock_tile_floor',1024,1.1)
save('setts',grade(flat(load('cobblestone_floor_08','Diffuse')),.42,.55,1.05,load('cobblestone_floor_08','AO'),1.,(1.05,1.,.90)),1024); nrm('setts_n','cobblestone_floor_08',1024)
p=load('painted_plaster_wall','Diffuse'); p=grade(p,.74,.35,1.5,load('painted_plaster_wall','AO'),.6)
p2=flat(load('damaged_plaster','Diffuse',1024)); save('plaster',p); nrm('plaster_n','painted_plaster_wall',512,1.6)
save('rubble',grade(load('old_stone_wall','Diffuse'),.40,.85,1.05,load('old_stone_wall','AO'),1.,(1.05,1.,.92)),1024); nrm('rubble_n','old_stone_wall',512)
as_=flat(load('seaworn_sandstone_brick','Diffuse')); jm=np.clip((lum(as_)-.36)*9,0,1); as_=as_*jm+(as_*.35+np.array([.47,.44,.38],np.float32)*.65)*(1-jm); save('ashlar',grade(as_,.60,.7,1.25,load('seaworn_sandstone_brick','AO'),.55),1024); nrm('ashlar_n','seaworn_sandstone_brick',512,1.2)
r=load('clay_roof_tiles_02','Diffuse'); save('roof',grade(r,.40,.55,.9,load('clay_roof_tiles_02','AO'),.9,(1.02,1.,.95)),512)
save('planks',grade(load('weathered_planks','Diffuse'),.33,.7,1.1,load('weathered_planks','AO'),.9),1024); nrm('planks_n','weathered_planks',512)
