import json,urllib.request,sys,os
O=sys.argv[1]
def get(u): return urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'Mozilla/5.0'}),timeout=40).read()
from PIL import Image,ImageDraw; import io
ims=[]
for q in ('fabric','leather','plastic'):
  d=json.loads(get('https://ambientcg.com/api/v2/full_json?type=Material&limit=%d&include=imageData,tagData&q=%s'%(60 if q=='fabric' else 12,q)))
  for a in d['foundAssets']:
    if q!='plastic' and q[:4] not in a['assetId'].lower(): continue
    u=a.get('previewImage',{}).get('256-JPG-FFFFFF') or list(a['previewImage'].values())[0]
    try: im=Image.open(io.BytesIO(get(u))).convert('RGB').resize((150,150))
    except Exception as e: print(a['assetId'],e); continue
    ImageDraw.Draw(im).text((4,4),a['assetId'],fill=(255,0,0)); ims.append(im)
S=Image.new('RGB',(1500,150*((len(ims)+9)//10)),'white')
for i,m in enumerate(ims): S.paste(m,(150*(i%10),150*(i//10)))
S.save(O); print(len(ims))
