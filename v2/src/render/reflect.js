// What a scene all round looks like in a mirror, sharp to dull: the reflection map three.js materials read.
/* global THREE */

/** Filter `scene` (a sphere with a picture, cards of light) into a reflection map. sigma: how much it is softened first.
 *  three.js puts its helper shapes on the chip once per frame number and throws them away after each map. Our frame number
 *  only moves when Engine draws, so the second map of one frame used to come out blank: after a lost 3D view the weapon stayed
 *  black. Every map therefore gets a frame number of its own. */
export function reflect(renderer, scene, sigma, near, far) {
  const auto = renderer.autoClear, tone = renderer.toneMapping, was = renderer.getRenderTarget();
  renderer.info.render.frame++; renderer.autoClear = true; renderer.toneMapping = THREE.NoToneMapping;
  const pm = new THREE.PMREMGenerator(renderer);
  try { return pm.fromScene(scene, sigma, near, far); } finally { pm.dispose(); renderer.autoClear = auto; renderer.toneMapping = tone; renderer.setRenderTarget(was); }
}
