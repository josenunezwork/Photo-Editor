/** The guided filter Clarity and Smooth Skin share, and Smooth Skin's own last pass. */
import type { Framebuffer } from '@/engine/gl/framebuffer';
import type { Program } from '@/engine/gl/program';
import type { Texture } from '@/engine/gl/texture';
import { edgeSafeGuideCoefficientsFragmentShader, edgeSafeGuidePackFragmentShader } from '@/engine/shaders/ops/edgeSafeDetail';
import { smoothSkinCoefficientsFragmentShader, smoothSkinFragmentShader, smoothSkinPackFragmentShader } from '@/engine/shaders/ops/smoothSkin';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

import { smoothSkinAmount, smoothSkinFineSigma, smoothSkinSpotSigma } from './smoothSkin';

/** What a pass needs from the executor, for one size of picture. */
export interface PassTools {
  /** A framebuffer drawn into; whoever gets it releases it. */
  readonly lease: (draw: (target: Framebuffer) => void) => Framebuffer;
  readonly release: (framebuffer: Framebuffer) => void;
  readonly program: (name: string, shader: string) => Program;
  readonly blur: (source: Texture, sigma: number) => Framebuffer;
  readonly draw: (program: Program) => void;
}

/** The two passes in which guided filters differ, each a program's cache key and fragment shader. */
interface GuidePasses { readonly pack: readonly [string, string]; readonly coefficients: readonly [string, string] }
export const CLARITY_GUIDE: GuidePasses = {
  pack: ['edge-safe-guide-pack', edgeSafeGuidePackFragmentShader],
  coefficients: ['edge-safe-guide-coefficients', edgeSafeGuideCoefficientsFragmentShader],
};
const SMOOTH_SKIN_GUIDE: GuidePasses = {
  pack: ['smooth-skin-pack', smoothSkinPackFragmentShader],
  coefficients: ['smooth-skin-coefficients', smoothSkinCoefficientsFragmentShader],
};

/** Guided filter of lightness (He, Sun and Tang 2010): blurred (L, L²) → per-window a, b → blurred a, b. */
export function guidedCoefficients(tools: PassTools, source: Texture, sigma: number, guide: GuidePasses): Framebuffer {
  let packed: Framebuffer | null = null;
  let moments: Framebuffer | null = null;
  let coefficients: Framebuffer | null = null;
  try {
    packed = tools.lease((target) => {
      const program = tools.program(...guide.pack);
      target.bind();
      program.use();
      source.bind(0);
      program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
      tools.draw(program);
    });
    moments = tools.blur(packed.texture, sigma);
    tools.release(packed); packed = null;
    const momentsTexture = moments.texture;
    coefficients = tools.lease((target) => {
      const program = tools.program(...guide.coefficients);
      target.bind();
      program.use();
      source.bind(0);
      momentsTexture.bind(1);
      program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
      program.setUniform('uMoments', { kind: 'sampler2D', value: 1 });
      tools.draw(program);
    });
    tools.release(moments); moments = null;
    return tools.blur(coefficients.texture, sigma);
  } finally {
    if (coefficients) tools.release(coefficients);
    if (moments) tools.release(moments);
    if (packed) tools.release(packed);
  }
}

export const smoothSkinCoefficients = (tools: PassTools, source: Texture, node: AdjustmentNode): Framebuffer =>
  guidedCoefficients(tools, source, smoothSkinSpotSigma(node), SMOOTH_SKIN_GUIDE);

/** Moves the source towards the guided base; the lightly blurred source says what is too fine to touch. */
export function smoothSkinPass(tools: PassTools, source: Texture, coefficients: Texture, node: AdjustmentNode): Framebuffer {
  const fine = tools.blur(source, smoothSkinFineSigma(node));
  try {
    return tools.lease((target) => {
      const program = tools.program('smooth-skin', smoothSkinFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      fine.texture.bind(1);
      coefficients.bind(2);
      program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
      program.setUniform('uFine', { kind: 'sampler2D', value: 1 });
      program.setUniform('uCoefficients', { kind: 'sampler2D', value: 2 });
      program.setUniform('uAmount', smoothSkinAmount(node));
      tools.draw(program);
    });
  } finally {
    tools.release(fine);
  }
}
