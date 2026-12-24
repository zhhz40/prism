import numpy as np
def gb(a,s):
    r=int(s*3); k=np.exp(-.5*(np.arange(-r,r+1)/s)**2); k=(k/k.sum()).astype(np.float32); n=a.shape[0]
    for ax in (0,1):
        F=np.fft.rfft(a,n+2*r,axis=ax); K=np.fft.rfft(k,n+2*r); sh=[1]*a.ndim; sh[ax]=-1
        a=np.fft.irfft(F*K.reshape(sh),n+2*r,axis=ax); a=np.take(a,np.arange(r,r+n),axis=ax)
    return a.astype(np.float32)
