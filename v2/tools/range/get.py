# get.py tex id[:maps] ... | mdl id ... | hdri id[:res]
import sys,json,subprocess,os,concurrent.futures as cf
R=os.path.dirname(os.path.abspath(__file__))+'/../dl/'
def j(u): return json.loads(subprocess.run(['curl','-s','-m','60',u],capture_output=True).stdout)
def dl(u,f):
    os.makedirs(os.path.dirname(f),exist_ok=True)
    if not os.path.exists(f) or os.path.getsize(f)==0: subprocess.run(['curl','-s','-m','280','-o',f,u])
jobs=[]
kind=sys.argv[1]
for a in sys.argv[2:]:
    i,_,opt=a.partition(':'); d=j('https://api.polyhaven.com/files/'+i)
    if kind=='tex':
        for m in (opt or 'Diffuse,nor_gl,AO,Rough,Displacement').split(','):
            if m in d: jobs.append((d[m]['1k']['jpg']['url'],R+f'tex/{i}/{m}.jpg'))
            else: print(i,'no',m,list(d))
    elif kind=='hdri':
        r=opt or '2k'; jobs.append((d['hdri'][r]['hdr']['url'],R+f'hdri/{i}_{r}.hdr'))
    else:
        g=d['gltf'].get('1k') or list(d['gltf'].values())[0]; g=g['gltf']; b=R+f'mdl/{i}/'
        jobs.append((g['url'],b+i+'.gltf'))
        for p,q in g['include'].items(): jobs.append((q['url'],b+p))
with cf.ThreadPoolExecutor(8) as p: list(p.map(lambda x:dl(*x),jobs))
print(len(jobs),'files')
