# pack.py <folder photo.py and grain.py wrote into> : its four pictures and numbers -> assets/range-pack.js (PT_OUT overrides)
# The asphalt is measured as it is packed (streak.py); the numbers go into the pack (m.grain), where test/unit/yard.test.mjs reads them.
import sys, os, json, base64
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from PIL import Image
from streak import pack_facts
D = sys.argv[1].rstrip('/') + '/'; OUT = os.environ.get('PT_OUT') or os.path.join(HERE, '../../assets/range-pack.js')
m = json.load(open(D + 'meta.json')); m['grain'] = pack_facts(Image.open(D + 'tile.webp'), Image.open(D + 'micro.webp'), m['tile'])
pics = {n: base64.b64encode(open(D + n + '.webp', 'rb').read()).decode() for n in ('pano', 'macro', 'tile', 'micro')}
js = 'window.PT_RANGE=' + json.dumps({'v': 2, 'm': m, 'i': pics}, separators=(',', ':')) + ';\n'
open(OUT, 'w').write(js); print(OUT, round(len(js) / 1024), 'KB', {n: round(len(v) * 3 / 4 / 1024) for n, v in pics.items()}, m['grain'])
