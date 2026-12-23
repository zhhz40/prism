#!/bin/sh
# Pictures of the packed blasters in the real engine over the room photo.  tools/realgun.sh ar-pulse,ads-pulse [query] [more shot.cjs options]
cd "$(dirname "$0")/.." && mkdir -p .tmp && cp ${PACKS:-assets/guns}/gun-*.js .tmp/ && s=$1 && q=${2:-q=2} && shift && { [ $# -gt 0 ] && shift; exec node tools/shot.cjs demo/realgun.demo.js --steps "$s" --query "world=ar&bg=room&$q" "$@"; }
