import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

import type { FboPool } from './gl/fboPool';
import type { Framebuffer } from './gl/framebuffer';
import { Program } from './gl/program';
import type { FullscreenQuad } from './gl/quad';
import { wholePhoto, type StylePart } from './layerPhotoPart';
import { layerRimGLSL, layerRimUniforms, type PhotoWindow } from './layerRim';
import { fullscreenVertexShader, premultipliedMixGLSL } from './shaders/common';
import { onPart, partPicture } from './stylePartOnPhoto';

const rimMixFragmentShader = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uInside;
uniform sampler2D uOutside;
out vec4 outColor;
${premultipliedMixGLSL}
${layerRimGLSL}
void main() {
  // By pixel: the two pictures and the target may hold only a part of the photo that vUv counts over.
  ivec2 here = ivec2(gl_FragCoord.xy);
  outColor = mix_straight_alpha(texelFetch(uOutside, here, 0), texelFetch(uInside, here, 0), layer_rim(vUv));
}
`;

/** For the programs that lay a style over its layer: a style's coverage counts the rim in, and one side has it whole. */
export const styleRimGLSL = `
${layerRimGLSL}
// 1: the picture inside the rim, 2: the picture outside it, 0: neither.
uniform int uRimSide;
uniform int uStyleBeyondRim;
float style_at_rim(float coverage, vec2 uv) {
  if (uRimSide == 0) return coverage;
  float rim = layer_rim(uv);
  if (rim <= 0.0 || rim >= 1.0) return coverage;
  if (coverage <= 0.0 || (uRimSide == 1) == (uStyleBeyondRim == 1)) return 0.0;
  // Coverage is kept in 8 bits: without half a level more, a full one would come back a shade short.
  return min((coverage + 0.5 / 255.0) / (uRimSide == 1 ? rim : 1.0 - rim), 1.0);
}
`;

type Uniforms = Pick<Program, 'setUniform'>;
type Styled = Pick<Layer, 'styles'>['styles'][number];
const int = (value: number) => ({ kind: 'int', value }) as const;
type Side = 'inside' | 'outside';

/** Drawn under its layer; the others lie over it. */
export function isStyleBelowLayer(style: Styled): boolean {
  return style.type === 'drop-shadow' || style.type === 'outer-glow';
}

/** Whether a style shows outside its layer's rim too. */
export function isStyleBeyondRim(style: Styled): boolean {
  return isStyleBelowLayer(style) || style.type === 'stroke' && style.params.placement !== 'inside';
}

/** An opaque stroke around the layer, over everything else, takes what the layer leaves of each rim pixel. */
export function closingStroke(layer: Pick<Layer, 'styles'>): Styled | null {
  const last = layer.styles.filter((style) => style.enabled && !isStyleBelowLayer(style)).at(-1);
  return last?.type === 'stroke' && (last.params.placement ?? 'outside') === 'outside' && Number(last.params.opacity ?? 1) >= 1 ? last : null;
}

/**
 * Draws the rims of turned, skewed and warped layers. One layer over a photo fades by itself. In a picture made of
 * several draws, such as a card with an overlay or a photo clipped to it, each would let the one beneath show through at
 * the rim. Such a picture is drawn once with the rim's pixels filled and once as it is without the layer, and the two are
 * mixed by how much of each pixel the layer covers.
 */
export class RimPainter {
  /** Draw as before 2026-12-24, in whole pixels. */
  stepped = false;
  private side = null as { readonly layerId: string; readonly at: Side; readonly closedBy?: Styled } | null;
  /** The clipping base whose rim the finished run takes over, see {@link paintRun}. */
  private run = null as { readonly baseId: string | null; layer: Layer | null; finished: boolean } | null;
  private mixProgram = null as Program | null;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly pool: FboPool, private readonly quad: FullscreenQuad, private readonly window: () => PhotoWindow | null) {}

  private uniforms(layer: Layer, document: Document) {
    return this.stepped ? null : layerRimUniforms(layer, document, this.window());
  }

  private send(program: Uniforms, layer: Layer, document: Document): boolean {
    const rim = this.uniforms(layer, document);
    if (!rim) return false;
    program.setUniform('uRimLines', rim.lines);
    program.setUniform('uRimShared', rim.shared);
    program.setUniform('uRimSize', [document.width, document.height]);
    return true;
  }

  /** For the blend program: 0 whole pixels, 1 the layer fades, 2 it fills the pixels its rim crosses. */
  setLayer(program: Uniforms, layer: Layer, document: Document, layerIsDocument: boolean): void {
    let shape: Layer | null = layer;
    let rim = 1;
    if (layerIsDocument) shape = this.run?.finished ? this.run.layer : null;
    else if (this.run?.baseId === layer.id) { this.run.layer = layer; rim = 2; }
    else if (this.side?.layerId === layer.id) rim = 2;
    program.setUniform('uRim', int(shape && this.send(program, shape, document) ? rim : 0));
  }

  setStyle(program: Uniforms, layer: Layer, document: Document, style: Styled): void {
    const { side } = this;
    // A centred stroke covers the whole rim pixel by itself, from both sides together.
    const whole = side?.layerId === layer.id && side.closedBy !== style && !isStyleBelowLayer(style)
      && !(style.type === 'stroke' && style.params.placement === 'center') && this.send(program, layer, document);
    program.setUniform('uRimSide', int(!whole ? 0 : side!.at === 'inside' ? 1 : 2));
    program.setUniform('uStyleBeyondRim', int(isStyleBeyondRim(style) ? 1 : 0));
  }

  /** A style is measured on the layer as it fades, whichever side is being drawn. */
  fading<T>(draw: () => T): T {
    const { side, run } = this;
    this.side = this.run = null;
    try { return draw(); } finally { this.side = side; this.run = run; }
  }

  sideOf(layerId: string): Side | null {
    return this.side?.layerId === layerId ? this.side.at : null;
  }

  private during<T>(side: NonNullable<RimPainter['side']>, draw: () => T): T {
    const { side: before, run } = this;
    this.side = side;
    this.run = null;
    try { return draw(); } finally { this.side = before; this.run = run; }
  }

  /** Whether the layer ends in a smooth rim at all. */
  hasRim(layer: Layer, document: Document): boolean {
    return this.uniforms(layer, document) !== null;
  }

  private hasStyledRim(layer: Layer, document: Document): boolean {
    return !this.sideOf(layer.id) && !layer.styles.every((style) => !style.enabled || isStyleBelowLayer(style)) && this.uniforms(layer, document) !== null;
  }

  /** Whether `paintStyled` mixes a picture inside the rim with one outside it. */
  hasTwoSides(layer: Layer, document: Document): boolean {
    return this.hasStyledRim(layer, document) && !closingStroke(layer);
  }

  /** `paint` draws a layer with its styles over `base`. All the pictures are as large as `part`. */
  paintStyled(base: Framebuffer, target: Framebuffer, layer: Layer, document: Document, paint: (into: Framebuffer) => boolean, part: StylePart): boolean {
    if (!this.hasStyledRim(layer, document)) return paint(target);
    const closedBy = closingStroke(layer);
    if (closedBy) return this.during({ layerId: layer.id, at: 'inside', closedBy }, () => paint(target));
    return this.paintBothSides(base, target, layer, document, paint, part);
  }

  /**
   * `paint` draws over `base` the whole picture `layer` is the shape of, and answers false when it wrote nothing: a pooled
   * buffer then still holds an earlier picture. Without a style beyond the rim, the picture outside it is `base` itself.
   */
  paintBothSides(base: Framebuffer, target: Framebuffer, layer: Layer, document: Document, paint: (into: Framebuffer) => boolean, part = wholePhoto(document)): boolean {
    if (!this.uniforms(layer, document)) return paint(target);
    const inside = partPicture(this.pool, part);
    let outside = null as Framebuffer | null;
    try {
      if (!this.during({ layerId: layer.id, at: 'inside' }, () => paint(inside))) return false;
      let without = base;
      if (layer.styles.some((style) => style.enabled && isStyleBeyondRim(style))) {
        const drawn = outside = partPicture(this.pool, part);
        if (this.during({ layerId: layer.id, at: 'outside' }, () => paint(drawn))) without = drawn;
      }
      const program = this.mixProgram ??= new Program(this.gl, fullscreenVertexShader, rimMixFragmentShader);
      onPart(this.gl, target, part).bind();
      program.use();
      inside.texture.bind(0);
      without.texture.bind(1);
      program.setUniform('uInside', { kind: 'sampler2D', value: 0 });
      program.setUniform('uOutside', { kind: 'sampler2D', value: 1 });
      this.send(program, layer, document);
      this.quad.drawFullscreen(program);
      return true;
    } finally {
      for (const used of [inside, outside]) if (used) this.pool.release(used);
    }
  }

  /**
   * A clipping run whose base has no styles needs one drawing: `drawBase` fills the rim's pixels, the clipped layers
   * cover them whole, and `finish` fades the run once. Without a `baseId` every layer in the run draws its own rim.
   */
  startRun<T>(baseId: string | null, drawBase: () => T): { readonly drawn: T; finish(draw: () => boolean): boolean } {
    const before = this.run;
    const run = { baseId, layer: null as Layer | null, finished: false };
    const during = <R>(draw: () => R): R => { this.run = run; try { return draw(); } finally { this.run = before; } };
    const drawn = during(drawBase);
    return { drawn, finish: (draw) => { run.finished = true; return during(draw); } };
  }

  dispose(): void {
    this.mixProgram?.destroy();
    this.mixProgram = null;
  }
}
