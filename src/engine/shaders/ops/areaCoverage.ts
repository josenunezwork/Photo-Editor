// How much of an adjustment's own area lies on the pixel. `uAreaMap` goes from the unit square over the effect's pixels
// (top-left origin) to the area texture's pixels, whose first row is the area's top row.
export const areaCoverageGLSL = [
  'uniform sampler2D uArea;',
  'uniform vec2 uAreaSize;',
  'uniform mat3 uAreaMap;',
  'float areaCoverage() {',
  '  vec3 h = uAreaMap * vec3(vUv.x, 1.0 - vUv.y, 1.0);',
  '  if (h.z <= 1e-6) return 0.0;',
  '  vec2 px = h.xy / h.z;',
  '  if (px.x < 0.0 || px.y < 0.0 || px.x >= uAreaSize.x || px.y >= uAreaSize.y) return 0.0;',
  '  return texture(uArea, px / uAreaSize).r;',
  '}',
].join('\n');
