# pack.py <folder photo.py wrote> : its four pictures and numbers -> assets/range-pack.js (PT_OUT overrides)
import sys, os, json, base64
D = sys.argv[1].rstrip('/') + '/'; OUT = os.environ.get('PT_OUT') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../assets/range-pack.js')
m = json.load(open(D + 'meta.json')); pics = {n: base64.b64encode(open(D + n + '.webp', 'rb').read()).decode() for n in ('pano', 'macro', 'tile', 'micro')}
js = 'window.PT_RANGE=' + json.dumps({'v': 2, 'm': m, 'i': pics}, separators=(',', ':')) + ';\n'
open(OUT, 'w').write(js); print(OUT, round(len(js) / 1024), 'KB', {n: round(len(v) * 3 / 4 / 1024) for n, v in pics.items()})
