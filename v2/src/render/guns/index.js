// Prism Tag v2 - every blaster there is a model for. One table per family; the runtime (viewmodel.js) and the shop
// read only this file. A table entry is { build, hip, feel }:
//   build(kit)  models the blaster with gunkit.js and returns its definition:
//     arms, muzzle [x,y,z], sight [x,y,z] (the point that sits on the exact centre of the screen when aimed),
//     relief (m from the eye to the sight when aimed), gaugeCells, vent, mark { p, r? } (place of the upgrade plate),
//     bolt? { travel, auto: 0|1|2, delay?, rise?, slow? }, pump? { travel }, hands { R, hold, ...reloadHands() },
//     reload { pose, out, pull, charge: 'bolt'|'pump'|'slap'|'slide', grab }, hip, feel
//   may also give (SPEC 14.10): drawStyle, inspectStyle, muzzleStyle; moving [{ group, at, axis, open, when }] (a group
//     named 'cover' with when 'reload' is a top cover: the support hand opens and shuts it); swing (the blade: { quick,
//     back, heavy }, each { at, rows }, see SWING in gunmotion.js); eject [x,y,z] where spent cells leave (else vent);
//     edge [root, tip] what the light trail of a swing follows; grip [x,y,z] what the blaster turns about;
//     hands.hold null: one hand, the other stays out of the picture.
//   hip   { p: [right, up, forward(-)] m, r: [pitch, yaw, roll] degrees }  where it is held
//   feel  { back, rise, climb?, roll, yaw, w, z, heat, light }             how it kicks (see FEEL in classic.js)
// Kit groups the runtime moves by name: body, bolt, pump, cell, cover, handR, handL, mk2, mk3 and those of `moving`, 20 in
// all at most (more stay with the body). The runtime adds 'flash' (cards by muzzleStyle; buildFlash only says how large)
// and 'aim' (the mark of a dot, ring or iron sight, on `sight`; kit.fx('reticle') draws nothing itself). Everything is
// fused into at most four meshes, so a group is nothing but a number on a vertex: groups cost no draw calls.
import { CLASSIC } from './classic.js';
import { SIDEARMS } from './sidearms.js';
import { AUTOS } from './autos.js';
import { HEAVIES } from './heavies.js';

const ALL = { ...CLASSIC, ...SIDEARMS, ...AUTOS, ...HEAVIES };
export const BUILDERS = {}, HIP = {}, FEEL = {};
for (const id of Object.keys(ALL)) { BUILDERS[id] = ALL[id].build; HIP[id] = ALL[id].hip; FEEL[id] = ALL[id].feel; }
