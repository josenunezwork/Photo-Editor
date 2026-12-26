import { paintedInsideGLSL } from '@/engine/shaders/blend';
import { colorManagementGLSL } from '@/engine/shaders/common';

import { Program } from './program';
import type { FullscreenQuad } from './quad';
import type { Texture } from './texture';
import { GRADIENT_FILL_MAX_STOPS } from './gradientFillShape';

export { GRADIENT_FILL_MAX_STOPS, GRADIENT_FILL_SHAPE } from './gradientFillShape';

/**
 * One Gradient tool fill, in the drawable's source pixels (row 0 at the top).
 * `src/tools/paint/gradientRamp.ts` builds it and holds the CPU mirror of the
 * shader below; change the two together.
 */
export interface GradientFillSpec {
  readonly shape: number;
  readonly startX: number;
  readonly startY: number;
  /** The drag vector divided by its squared length, so `dot(pixel - start, axis)` is the linear ratio. */
  readonly axisX: number;
  readonly axisY: number;
  /** Drag length, floored as the CPU fill floors it. */
  readonly length: number;
  /** Drag direction in radians, for the conical sweep. */
  readonly angle: number;
  readonly reverse: boolean;
  readonly linearBlend: boolean;
  readonly dither: boolean;
  /** The mask filled is inverted: store the complement, so the ramp shows as drawn. */
  readonly maskInverted?: boolean;
  readonly stopCount: number;
  /** `GRADIENT_FILL_MAX_STOPS` rgba tuples: sRGB-encoded colour, straight alpha. */
  readonly stopColors: Float32Array;
  /** `GRADIENT_FILL_MAX_STOPS` ascending offsets in 0..1. */
  readonly stopOffsets: Float32Array;
}

/** Source texel (x, y) reads selection texel (x + shiftX, y + shiftY). */
export interface GradientFillSelection {
  readonly texture: Texture;
  readonly shiftX: number;
  readonly shiftY: number;
}

/**
 * The ramp is evaluated per fragment in float, so the layer receives the
 * colour itself rather than a linear-light 8-bit copy of it (which bands in
 * the shadows). The compose rules are `paintImageFragmentShader`'s, except that
 * a layer mask takes the luma of the sRGB-encoded colour. Dither is
 * half an 8-bit step of the sRGB-encoded value, from an integer hash so every
 * GPU and the CPU mirror agree. The selection lines exist only in the clipped
 * variant: an unset sampler reads unit 0, which holds the destination.
 */
export const gradientFillFragmentShader = (clipped: boolean): string => [
  '#version 300 es',
  'precision highp float;',
  'precision highp int;',
  'precision highp sampler2D;',
  'uniform sampler2D uSource;',
  ...(clipped ? ['uniform sampler2D uSelection;', 'uniform int uSelectionShiftX;', 'uniform int uSelectionShiftY;'] : []),
  'uniform int uShape;',
  'uniform vec2 uStart;',
  'uniform vec2 uAxis;',
  'uniform float uLength;',
  'uniform float uAngle;',
  'uniform int uReverse;',
  'uniform int uLinearBlend;',
  'uniform int uDither;',
  'uniform int uStopCount;',
  `uniform vec4 uStopColors[${GRADIENT_FILL_MAX_STOPS.toString()}];`,
  `uniform float uStopOffsets[${GRADIENT_FILL_MAX_STOPS.toString()}];`,
  'uniform float uOpacity;',
  'uniform int uMode;',
  paintedInsideGLSL,
  'out vec4 outColor;',
  colorManagementGLSL,
  'vec4 srcOver(vec4 dst, vec4 src, float alpha) {',
  '  float srcA = clamp(src.a * alpha, 0.0, 1.0);',
  '  float outA = srcA + dst.a * (1.0 - srcA);',
  '  vec3 premul = src.rgb * srcA + dst.rgb * dst.a * (1.0 - srcA);',
  '  vec3 rgb = outA > 1e-6 ? premul / outA : vec3(0.0);',
  '  return vec4(rgb, outA);',
  '}',
  'vec4 rampColor(float t) {',
  '  vec4 first = uStopColors[0];',
  '  vec4 last = uStopColors[uStopCount - 1];',
  '  if (t <= uStopOffsets[0]) return vec4(srgb_to_linear(first.rgb), first.a);',
  '  if (t >= uStopOffsets[uStopCount - 1]) return vec4(srgb_to_linear(last.rgb), last.a);',
  `  for (int i = 1; i < ${GRADIENT_FILL_MAX_STOPS.toString()}; i++) {`,
  '    if (i >= uStopCount) break;',
  '    if (t > uStopOffsets[i]) continue;',
  '    vec4 a = uStopColors[i - 1];',
  '    vec4 b = uStopColors[i];',
  '    float k = (t - uStopOffsets[i - 1]) / max(0.000001, uStopOffsets[i] - uStopOffsets[i - 1]);',
  '    vec3 rgb = uLinearBlend == 1',
  '      ? mix(srgb_to_linear(a.rgb), srgb_to_linear(b.rgb), k)',
  '      : srgb_to_linear(mix(a.rgb, b.rgb, k));',
  '    return vec4(rgb, mix(a.a, b.a, k));',
  '  }',
  '  return vec4(srgb_to_linear(last.rgb), last.a);',
  '}',
  'float ditherNoise(ivec2 p) {',
  '  uint h = (uint(p.x) * 0x9E3779B1u) ^ (uint(p.y) * 0x85EBCA77u);',
  '  h ^= h >> 15u;',
  '  h *= 0x2C1B3C6Du;',
  '  h ^= h >> 12u;',
  '  h *= 0x297A2D39u;',
  '  h ^= h >> 15u;',
  '  return float(h >> 8u) / 16777216.0 - 0.5;',
  '}',
  'void main() {',
  '  ivec2 fragPx = ivec2(gl_FragCoord.xy);',
  '  int targetHeight = textureSize(uSource, 0).y;',
  '  vec4 dst = texelFetch(uSource, fragPx, 0);',
  '  ivec2 px = ivec2(fragPx.x, targetHeight - 1 - fragPx.y);',
  '  float sel = 1.0;',
  ...(clipped ? [
    '  ivec2 selTexel = px + ivec2(uSelectionShiftX, uSelectionShiftY);',
    '  ivec2 selSize = textureSize(uSelection, 0);',
    '  sel = 0.0;',
    '  if (selTexel.x >= 0 && selTexel.y >= 0 && selTexel.x < selSize.x && selTexel.y < selSize.y) {',
    // ResourceManager uploads selection rows in document order, so row 0 is the top row.
    '    sel = clamp(texelFetch(uSelection, selTexel, 0).r, 0.0, 1.0);',
    '  }',
    '  if (sel <= 0.0) { outColor = dst; return; }',
  ] : []),
  '  vec2 r = vec2(px) + 0.5 - uStart;',
  '  float ratio;',
  '  if (uShape == 2) {',
  '    ratio = length(r) / uLength;',
  '  } else if (uShape == 3) {',
  // atan(0, 0) is undefined in GLSL; Math.atan2(0, 0) is 0.
  '    float angle = (r.x == 0.0 && r.y == 0.0 ? 0.0 : atan(r.y, r.x)) - uAngle;',
  '    if (angle < 0.0) angle += 6.283185307179586;',
  '    ratio = angle / 6.283185307179586;',
  '  } else {',
  '    ratio = dot(r, uAxis);',
  '    if (uShape == 1) ratio = abs(ratio);',
  '  }',
  '  if (uReverse == 1) ratio = 1.0 - ratio;',
  '  vec4 paint = rampColor(clamp(ratio, 0.0, 1.0));',
  '  if (uDither == 1) {',
  '    vec3 encoded = linear_to_srgb(clamp(paint.rgb, 0.0, 1.0)) + ditherNoise(px) / 255.0;',
  '    paint.rgb = srgb_to_linear(clamp(encoded, 0.0, 1.0));',
  '  }',
  '  paint.a = clamp(paint.a, 0.0, 1.0) * sel;',
  '  float opacity = clamp(uOpacity, 0.0, 1.0);',
  '  if (paint.a * opacity <= 0.0) { outColor = dst; return; }',
  '  if (uMode >= 2) {',
  // Mask coverage is the luma of the sRGB-encoded colour, as a brush or fill writes it,
  // so a perceptual white-to-black ramp is a straight line in coverage.
  '    float coverage = dot(linear_to_srgb(clamp(paint.rgb, 0.0, 1.0)), vec3(0.2126, 0.7152, 0.0722));',
  '    if (uMode == 3) coverage = 1.0 - coverage;',
  '    float value = mix(dst.r, coverage, paint.a * opacity);',
  '    outColor = vec4(vec3(value), 1.0);',
  '  } else if (uKeepAlpha == 1) {',
  '    outColor = paintedInside(dst, paint, opacity);',
  '  } else {',
  '    outColor = srcOver(dst, paint, opacity);',
  '  }',
  '}',
].join('\n');

/** Owns the two lazily linked gradient programs; nothing is compiled until the first fill. */
export class GradientFillPrograms {
  private plain: Program | null = null;
  private clipped: Program | null = null;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly vertexShader: string) {}

  /**
   * Draws `destination` with the gradient composed over it into the bound
   * framebuffer. The caller binds a framebuffer of the destination's size
   * that is not the destination itself. `keepAlpha`: the layer's transparent pixels are locked.
   */
  draw(
    quad: FullscreenQuad,
    destination: Texture,
    spec: GradientFillSpec,
    opacity: number,
    mask: boolean,
    selection: GradientFillSelection | null,
    keepAlpha: boolean,
  ): void {
    const program = selection
      ? (this.clipped ??= new Program(this.gl, this.vertexShader, gradientFillFragmentShader(true)))
      : (this.plain ??= new Program(this.gl, this.vertexShader, gradientFillFragmentShader(false)));
    program.use();
    destination.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    if (selection) {
      selection.texture.bind(1);
      program.setUniform('uSelection', { kind: 'sampler2D', value: 1 });
      program.setUniform('uSelectionShiftX', { kind: 'int', value: selection.shiftX });
      program.setUniform('uSelectionShiftY', { kind: 'int', value: selection.shiftY });
    }
    program.setUniform('uShape', { kind: 'int', value: spec.shape });
    program.setUniform('uStart', [spec.startX, spec.startY]);
    program.setUniform('uAxis', [spec.axisX, spec.axisY]);
    program.setUniform('uLength', spec.length);
    program.setUniform('uAngle', spec.angle);
    program.setUniform('uReverse', { kind: 'int', value: spec.reverse ? 1 : 0 });
    program.setUniform('uLinearBlend', { kind: 'int', value: spec.linearBlend ? 1 : 0 });
    program.setUniform('uDither', { kind: 'int', value: spec.dither ? 1 : 0 });
    program.setUniform('uStopCount', { kind: 'int', value: spec.stopCount });
    program.setUniform('uStopColors', { kind: 'vec4Array', value: spec.stopColors });
    program.setUniform('uStopOffsets', { kind: 'floatArray', value: spec.stopOffsets });
    program.setUniform('uOpacity', opacity);
    program.setUniform('uMode', { kind: 'int', value: mask ? spec.maskInverted ? 3 : 2 : 0 });
    program.setUniform('uKeepAlpha', { kind: 'int', value: keepAlpha ? 1 : 0 });
    quad.drawFullscreen(program);
  }

  destroy(): void {
    this.plain?.destroy();
    this.clipped?.destroy();
    this.plain = null;
    this.clipped = null;
  }
}
