# A quick look at raw.bin with the two pictures, no Blender and no browser: peek.py <folder> <out.png> yaw set1,set2 [zoom cx cy]
import sys,json,numpy as np; from PIL import Image
O=sys.argv[1]; J=json.load(open(O+'/raw.json')); buf=open(O+'/raw.bin','rb').read(); C={k:np.frombuffer(buf,t,n,o) for k,(o,n,t) in J['cols'].items()}
P=C['p'].reshape(-1,3).astype(float); uv=C['uv'].reshape(-1,2); T=C['t'].reshape(-1,2); s=C['s']; f=C['f'].reshape(-1,4); keep=[J['sets'].index(x) for x in sys.argv[4].split(',')]; f=f[np.isin(f[:,3],keep)][:,:3]
def un(a,k): a=a/k; z=1-np.abs(a).sum(1); t=np.maximum(-z,0); n=np.c_[a+np.where(a>=0,-t[:,None],t[:,None]),z]; return n/np.linalg.norm(n,axis=1,keepdims=True)
N=un(C['n'].reshape(-1,2),63); T=un(T,31); sg=np.where(s&128,1.,-1.); slot=s&127
A=np.asarray(Image.open(O+'/a.webp').convert('RGB')).astype(np.float32)/255; B=np.asarray(Image.open(O+'/b.webp').convert('RGB')).astype(np.float32)/255
a=np.radians(float(sys.argv[3])); R=np.array([[np.cos(a),0,np.sin(a)],[0,1,0],[-np.sin(a),0,np.cos(a)]]); Z,cx,cy=[float(x) for x in (sys.argv[5:8] or (480,0,.92))]; W,H=700,960
q=P@R.T; n=N@R.T; t=T@R.T; X=(q[:,0]-cx)*Z+W/2; Y=H/2-(q[:,1]-cy)*Z; D=np.full((H,W),-9.); img=np.zeros((H,W,3),np.float32)+.35
tint=np.array([[.30,.31,.27],[.20,.20,.17],[.16,.17,.15],[.03]*3,[.10,.08,.06],[.02]*3,[.5,.08,.06],[.18,.17,.15],[.045]*3,[.1]*3,[.06]*3,[.1]*3,[.2]*3,[.2]*3]); tb=tint.copy(); tb[0]=[.15,.16,.13]; tb[1]=[.12,.12,.1]; L=np.array([-.4,.7,.6]); L/=np.linalg.norm(L)
for i in f:
    x,y=X[i],Y[i]; ar=(x[1]-x[0])*(y[2]-y[0])-(x[2]-x[0])*(y[1]-y[0])
    if abs(ar)<1e-9: continue
    x0,x1,y0,y1=max(0,int(x.min())),min(W-1,int(x.max())+1),max(0,int(y.min())),min(H-1,int(y.max())+1)
    if x0>x1 or y0>y1: continue
    gx,gy=np.meshgrid(np.arange(x0,x1+1)+.5,np.arange(y0,y1+1)+.5); w1=((gx-x[0])*(y[2]-y[0])-(x[2]-x[0])*(gy-y[0]))/ar; w2=((x[1]-x[0])*(gy-y[0])-(gx-x[0])*(y[1]-y[0]))/ar; w0=1-w1-w2; m=(w0>=-1e-4)&(w1>=-1e-4)&(w2>=-1e-4)
    if not m.any(): continue
    w=np.stack([w0[m],w1[m],w2[m]],1); z=w@q[i,2]; yy,xx=np.nonzero(m); yy+=y0; xx+=x0; ok=z>D[yy,xx]
    if not ok.any(): continue
    w,yy,xx=w[ok],yy[ok],xx[ok]; D[yy,xx]=z[ok]; c=w@uv[i]; px=np.clip((c[:,0]*1024).astype(int),0,1023); py=np.clip(((1-c[:,1])*1024).astype(int),0,1023); aa,bb=A[py,px],B[py,px]
    nn=w@n[i]; tt=w@t[i]; nn/=np.linalg.norm(nn,axis=1,keepdims=True); r=bb[:,:2]*2-1; bt=np.cross(nn,tt)*sg[i[0]]; e=tt*r[:,:1]+bt*r[:,1:]+nn*np.sqrt(np.maximum(.04,1-(r**2).sum(1)))[:,None]; e/=np.linalg.norm(e,axis=1,keepdims=True)
    k=slot[i[0]]; col=(tint[k]*(1-bb[:,2:])+tb[k]*bb[:,2:])*aa[:,:1]*2; h=L+np.array([0,0,1]); h/=np.linalg.norm(h); ro=np.maximum(aa[:,1]**2,.03); nh=np.clip(e@h,0,1); d=nh**2*(ro**2-1)+1
    img[yy,xx]=col*(1.7*np.clip(e@L,0,1)[:,None]+(.45+.35*e[:,1:2])*aa[:,2:])+.05*np.minimum(6,ro**2/(d*d*4*np.maximum(ro,.12)))[:,None]*np.clip(e@L,0,1)[:,None]*1.7
Image.fromarray((np.clip(img*1.25,0,1)**(1/2.2)*255).astype(np.uint8)).save(sys.argv[2])
