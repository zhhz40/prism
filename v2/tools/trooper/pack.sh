#!/bin/bash
# pack.sh <folder with b_*.npy, low0.blend and raw.*> <pack file> [quality a] [quality b]: the last steps, bakes -> assets/trooper-pack.js
# PYTHON: a Python with numpy, scipy, Pillow (export_raw.py also needs bpy); MESHOPT: a folder with node_modules/meshoptimizer
W=$(dirname "$(readlink -f "$0")"); PY=${PYTHON:-python3}
"$PY" -I "$W/compose.py" to="$1/" || exit 1
[ -f "$1/raw.json" ] || { "$PY" -I "$W/export_raw.py" to="$1/" && "$PY" -I "$W/collar.py" "$1"; } || exit 1
"$PY" -I -c "
import sys; from PIL import Image
for n,q in (('a',int(sys.argv[2])),('b',int(sys.argv[3]))): Image.open(sys.argv[1]+'/'+n+'.png').save(sys.argv[1]+'/'+n+'.webp',quality=q,method=6)" "$1" "${3:-74}" "${4:-78}" && node "$W/lod.mjs" "$1" "$2"
