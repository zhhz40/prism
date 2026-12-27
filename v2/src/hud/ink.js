// Prism Tag v2 — colours for letters (SPEC 13.18, "Letters in the sun"). The colours of the sides, the bosses and the
// upgrades are made for lights and bodies; as thin letters over a sky or a white wall the darker ones do not reach
// 4.5 : 1 against their own dark edge. The same colour is lifted towards white just as far as it has to be.

export const INK_LEAST = 0.36;            // relative luminance (WCAG 2) a coloured letter has at least
const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
/** Relative luminance of 0xRRGGBB, 0..1. */
export const lumOf = (int) => 0.2126 * lin(int >> 16 & 255) + 0.7152 * lin(int >> 8 & 255) + 0.0722 * lin(int & 255);
/** 0xRRGGBB -> '#rrggbb', bright enough for a letter. */
export function inkOf(int) {
  let c = int >>> 0 & 0xffffff;
  for (let k = 0.02; lumOf(c) < INK_LEAST && k <= 1; k += 0.02) {
    const up = (v) => Math.round(v + (255 - v) * k);
    c = up(int >> 16 & 255) << 16 | up(int >> 8 & 255) << 8 | up(int & 255);
  }
  return '#' + ('00000' + c.toString(16)).slice(-6);
}
