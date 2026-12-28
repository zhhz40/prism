# modes.py <dir of modes.cjs>: cuts 800 x 500 out of each picture (cut.json: its top left corner) -> assets/stage/mode-<id>.webp, 400 x 250
import sys, json, os
from PIL import Image
d = sys.argv[1]; out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../assets/stage')
for m, (x, y) in json.load(open(os.path.join(d, 'cut.json'))).items():
    im = Image.open(os.path.join(d, 'mode-%s.png' % m)).convert('RGB').crop((x, y, x + 800, y + 500)).resize((400, 250), Image.LANCZOS)
    f = os.path.join(out, 'mode-%s.webp' % m); im.save(f, 'WEBP', quality=60, method=6); print(m, os.path.getsize(f))
