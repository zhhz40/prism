# A small reader for the meshes in a .blend (no Blender): names, corner lists and the first uv layer.
import struct,sys,numpy as np
def load(path):
    raw=open(path,'rb').read()
    if raw[:4]==b'\x28\xb5\x2f\xfd':
        import zstandard; o=zstandard.ZstdDecompressor().decompressobj(); raw2=b''; r=raw; out=[]
        while r and r[:4]==b'\x28\xb5\x2f\xfd': o=zstandard.ZstdDecompressor().decompressobj(); out.append(o.decompress(r)); r=o.unused_data
        raw=b''.join(out)
    return raw

class Blend:
    def __init__(o,path):
        r=o.r=load(path); p=17; o.blocks=[]; o.at={}
        while True:
            c,sd,old,ln,nr=struct.unpack_from('<4siQqq',r,p); p+=32; o.blocks.append((c,sd,old,ln,nr,p)); o.at[old]=o.blocks[-1]
            if c==b'DNA1': o.dna(p)
            if c==b'ENDB': break
            p+=ln
    def dna(o,p):
        r=o.r; q=p+8; al=lambda q:p+((q-p)+3&~3)
        def names(q): 
            n=struct.unpack_from('<i',r,q)[0]; q+=4; L=[]
            for _ in range(n): e=r.index(b'\0',q); L.append(r[q:e].decode()); q=e+1
            return L,al(q)
        o.names,q=names(q); o.types,q=names(q+4); q+=4; o.tl=struct.unpack_from('<%dH'%len(o.types),r,q); q=al(q+2*len(o.types)); q+=4; n=struct.unpack_from('<i',r,q)[0]; q+=4; o.st=[]
        for _ in range(n):
            t,k=struct.unpack_from('<HH',r,q); q+=4; f=struct.unpack_from('<%dH'%(2*k),r,q); q+=4*k; o.st.append((t,f))
        o.by={o.types[t]:i for i,(t,f) in enumerate(o.st)}
    def fields(o,name):
        off=0; F={}
        for t,n in zip(*[iter(o.st[o.by[name]][1])]*2):
            nm=o.names[n]; k=1
            for a in nm.split('[')[1:]: k*=int(a[:-1])
            sz=8 if nm[0] in '*(' else o.tl[t]; F[nm.split('[')[0]]=(off,o.types[t],k); off+=sz*k
        return F
