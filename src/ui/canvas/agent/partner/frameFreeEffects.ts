/**
 * Effects that look the same wherever the frame's edges are. On a layered photo a look is a layer the size of the frame,
 * so a crop lays every other effect (a vignette, grain, a pattern) out again, and the draft cannot show that.
 */
export const FRAME_FREE_EFFECTS: ReadonlySet<string> = new Set(['brightness-contrast', 'levels', 'curves', 'exposure', 'desaturate', 'hue-saturation',
  'color-balance', 'selective-color', 'vibrance', 'color-temperature', 'black-white', 'channel-mixer', 'gradient-map', '3d-lut', 'tritone', 'sepia',
  'photo-filter', 'color-fill', 'split-toning', 'gaussian-blur', 'unsharp-mask', 'sharpen', 'glow', 'high-pass', 'shadows-highlights', 'clarity']);
