/** The guided filter Clarity and Smooth Skin share, and Smooth Skin's own last pass. */
import type { Framebuffer } from '@/engine/gl/framebuffer';
import type { Program } from '@/engine/gl/program';
import type { Texture } from '@/engine/gl/texture';
import { edgeSafeGuideCoefficientsFragmentShader, edgeSafeGuidePackFragmentShader } from '@/engine/shaders/ops/edgeSafeDetail';
import {
  smoothSkinBloodFragmentShader, smoothSkinBloodJoinFragmentShader, smoothSkinBloodPackFragmentShader, smoothSkinCoefficientsFragmentShader, smoothSkinFragmentShader, smoothSkinPackFragmentShader, smoothSkinToneJoinFragmentShader, smoothSkinTonePackFragmentShader,
} from '@/engine/shaders/ops/smoothSkin';
import { homographyToColumnMajor, type Homography } from '@/lib/homography';
import { resolveAdjustmentArea } from '@/model/adjustmentAreaRecords';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

import { smoothSkinAmount, smoothSkinBlotches, smoothSkinFineSigma, smoothSkinSpotSigma, smoothSkinToneSigma, usesBloodIndex } from './smoothSkin';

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

/** Where an adjustment applies, as the graphics card holds it. */
export interface PassArea { readonly texture: Texture; readonly map: Homography }

/** The guided coefficients and, where the step has an area (the skin), the skin's own tone in their alpha. */
export function smoothSkinCoefficients(tools: PassTools, source: Texture, node: AdjustmentNode, area: PassArea | null): Framebuffer {
  const coefficients = guidedCoefficients(tools, source, smoothSkinSpotSigma(node), SMOOTH_SKIN_GUIDE);
  if (!area) return coefficients;
  const hasBlood = usesBloodIndex(node);
  let packed: Framebuffer | null = null;
  let tone: Framebuffer | null = null;
  let soft: Framebuffer | null = null;
  try {
    packed = tools.lease((target) => {
      const program = hasBlood ? tools.program('smooth-skin-blood-pack', smoothSkinBloodPackFragmentShader) : tools.program('smooth-skin-tone-pack', smoothSkinTonePackFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      area.texture.bind(1);
      program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
      program.setUniform('uArea', { kind: 'sampler2D', value: 1 });
      program.setUniform('uAreaSize', [area.texture.width, area.texture.height]);
      program.setUniform('uAreaMap', homographyToColumnMajor(area.map, new Float32Array(9)));
      tools.draw(program);
    });
    tone = tools.blur(packed.texture, smoothSkinToneSigma(node));
    tools.release(packed); packed = null;
    soft = tools.blur(source, smoothSkinSpotSigma(node));
    const toneTexture = tone.texture;
    const softTexture = soft.texture;
    return tools.lease((target) => {
      const program = hasBlood ? tools.program('smooth-skin-blood-join', smoothSkinBloodJoinFragmentShader) : tools.program('smooth-skin-tone-join', smoothSkinToneJoinFragmentShader);
      target.bind();
      program.use();
      coefficients.texture.bind(0);
      toneTexture.bind(1);
      softTexture.bind(2);
      program.setUniform('uCoefficients', { kind: 'sampler2D', value: 0 });
      program.setUniform('uTone', { kind: 'sampler2D', value: 1 });
      program.setUniform('uSoft', { kind: 'sampler2D', value: 2 });
      tools.draw(program);
    });
  } finally {
    if (soft) tools.release(soft);
    if (tone) tools.release(tone);
    if (packed) tools.release(packed);
    tools.release(coefficients);
  }
}

/** Moves the source towards the guided base; the lightly blurred source says what is too fine to touch. */
export function smoothSkinPass(tools: PassTools, source: Texture, coefficients: Texture, node: AdjustmentNode, hasTone: boolean): Framebuffer {
  const fine = tools.blur(source, smoothSkinFineSigma(node));
  try {
    return tools.lease((target) => {
      // Without an area there is no tone to measure an excess from, so the older rule serves a step for the whole photo.
      const isBlood = hasTone && usesBloodIndex(node);
      const program = isBlood ? tools.program('smooth-skin-blood', smoothSkinBloodFragmentShader) : tools.program('smooth-skin', smoothSkinFragmentShader);
      target.bind();
      program.use();
      source.bind(0);
      fine.texture.bind(1);
      coefficients.bind(2);
      program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
      program.setUniform('uFine', { kind: 'sampler2D', value: 1 });
      program.setUniform('uCoefficients', { kind: 'sampler2D', value: 2 });
      program.setUniform('uAmount', smoothSkinAmount(node));
      program.setUniform('uHasTone', hasTone ? 1 : 0);
      if (isBlood) {
        const blotches = smoothSkinBlotches(node);
        const record = node.area ? resolveAdjustmentArea(node.area) : null;
        const areaMap: Homography = node.area?.map ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
        program.setUniform('uAreaSize', record ? [record.width, record.height] : [1, 1]);
        program.setUniform('uAreaMap', homographyToColumnMajor(areaMap, new Float32Array(9)));
        program.setUniform('uBlotchCount', { kind: 'int', value: record ? blotches.count : 0 });
        program.setUniform('uBlotchRects', { kind: 'vec4Array', value: blotches.rects });
        program.setUniform('uBlotchBase', { kind: 'floatArray', value: blotches.base });
      }
      tools.draw(program);
    });
  } finally {
    tools.release(fine);
  }
}
