import sys
from PIL import Image, ImageFilter, ImageEnhance
im=Image.open(sys.argv[1]).convert('RGB'); im.save(sys.argv[2],'WEBP',quality=int(sys.argv[3]),method=6)
import os; print(im.size,os.path.getsize(sys.argv[2]))
