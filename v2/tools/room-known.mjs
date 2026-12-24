// The drawn room of src/room/known.js as raw RGBA, for tools/room-known.py: node tools/room-known.mjs out.rgba 322 182
import { writeFileSync } from 'node:fs';
import { picture } from '../src/room/known.js';
writeFileSync(process.argv[2], picture(+process.argv[3], +process.argv[4]));
