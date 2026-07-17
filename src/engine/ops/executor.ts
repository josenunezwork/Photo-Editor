import { clamp01 } from '@/lib/mathUtils';
import type { AdjustmentNode, AdjustmentParamValue, CurveControlPoint, CurveMap, LevelsMap } from '@/model/AdjustmentNode';

import type { GLTextureFormats } from '../gl/context';
import { FboPool } from '../gl/fboPool';
import { Framebuffer } from '../gl/framebuffer';
import { Program } from '../gl/program';
import { FullscreenQuad } from '../gl/quad';
import { Texture } from '../gl/texture';
import { fullscreenVertexShader } from '../shaders/common';
import { gaussianPyramidPlan } from './gaussianPyramid';
import { defaultCurveMap, defaultLevelsMap, effectsHash, isCurveMap, isLevelsMap, stableParamHash } from './registry';
import { boxBlurFragmentShader, clarityFragmentShader, gaussianFragmentShader, highPassFragmentShader, motionBlurFragmentShader, radialBlurFragmentShader, tiltShiftCompositeFragmentShader, unsharpFragmentShader } from '../shaders/ops/blur';
import { blackWhiteFragmentShader, channelMixerFragmentShader, colorBalanceFragmentShader, colorFillFragmentShader, colorTemperatureFragmentShader, gradientMapFragmentShader, hueSaturationFragmentShader, photoFilterFragmentShader, selectiveColorFragmentShader, sepiaFragmentShader, splitToningFragmentShader, tritoneFragmentShader, vibranceFragmentShader } from '../shaders/ops/color';
import { copyFragmentShader, downsampleFragmentShader, effectFadeFragmentShader, glowCompositeFragmentShader, selectionClipFragmentShader, upsampleFragmentShader } from '../shaders/ops/composite';
import { chromaticAberrationFragmentShader, kaleidoscopeFragmentShader, lensDistortionFragmentShader, pinchFragmentShader, polarFragmentShader, rippleFragmentShader, twirlFragmentShader, wavesFragmentShader } from '../shaders/ops/distort';
import { cloudsFragmentShader, filmGrainFragmentShader, spreadFragmentShader } from '../shaders/ops/noise';
import { oilPaintFragmentShader, pixelizeFragmentShader } from '../shaders/ops/pixel';
import { brightPassFragmentShader, comicFragmentShader, ditherFragmentShader, edgeDetectFragmentShader, embossFragmentShader, glitchFragmentShader, halftoneFragmentShader, lensFlareFragmentShader, lightLeakFragmentShader, scanlinesFragmentShader, sketchFragmentShader, solarizeFragmentShader, vignetteFragmentShader } from '../shaders/ops/stylize';
import { curvesFragmentShader, levelsFragmentShader, pointFragmentShader } from '../shaders/ops/tone';

interface CachedLayerEffects {
  key: string;
  framebuffer: Framebuffer;
}

interface LutCacheEntry {
  key: string;
  texture: Texture;
}

export interface EffectResult {
  texture: Texture;
  framebuffer: Framebuffer | null;
}

export interface SelectionClip {
  texture: Texture;
  documentSize: readonly [number, number];
  layerOffset: readonly [number, number];
  layerSize: readonly [number, number];
  layerRotation: number;
  layerIsDocument: boolean;
  cacheKey: string;
}

export class OpExecutor {
  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  private readonly pool: FboPool;
  private readonly quad: FullscreenQuad;
  private readonly programs = new Map<string, Program>();
  private readonly layerCache = new Map<string, CachedLayerEffects>();
  private readonly lutCache = new Map<string, LutCacheEntry>();

  constructor(gl: WebGL2RenderingContext, formats: GLTextureFormats, pool: FboPool, quad: FullscreenQuad) {
    this.gl = gl;
    this.formats = formats;
    this.pool = pool;
    this.quad = quad;
  }

  applyLayerEffects(layerId: string, source: Texture, effects: AdjustmentNode[], sourceRevision: number, selectionClip: SelectionClip | null = null): Texture {
    const enabled = effects.filter((effect) => effect.enabled);

    if (enabled.length === 0) {
      this.invalidateLayer(layerId);
      return source;
    }

    const selectionKey = selectionClip ? ':selection:' + selectionClip.cacheKey : ':selection:none';
    const key = String(sourceRevision) + ':' + String(source.width) + 'x' + String(source.height) + ':' + effectsHash(enabled) + selectionKey;
    const cached = this.layerCache.get(layerId);

    if (cached && cached.key === key) {
      return cached.framebuffer.texture;
    }

    const result = this.applyEffects(source, enabled, source.width, source.height, selectionClip);
    const framebuffer = cached?.framebuffer ?? this.createFramebuffer(source.width, source.height);

    if (framebuffer.texture.width !== source.width || framebuffer.texture.height !== source.height) {
      framebuffer.setSize(source.width, source.height);
    }

    this.copyInto(result.texture, framebuffer);
    this.release(result);
    this.layerCache.set(layerId, { key, framebuffer });

    return framebuffer.texture;
  }

  applyEffects(source: Texture, effects: AdjustmentNode[], width: number, height: number, selectionClip: SelectionClip | null = null): EffectResult {
    let current = source;
    let owned: Framebuffer | null = null;

    for (const effect of effects) {
      if (!effect.enabled) {
        continue;
      }

      const opacity = Math.min(1, Math.max(0, effect.opacity ?? 1));
      let adjusted = this.applyNode(effect, current, width, height);

      if (opacity < 1) {
        const faded = this.mixTextures(current, adjusted.texture, width, height, opacity);
        this.pool.release(adjusted);
        adjusted = faded;
      }

      const next = selectionClip
        ? this.applySelectionClip(current, adjusted.texture, width, height, selectionClip)
        : adjusted;

      if (selectionClip) {
        this.pool.release(adjusted);
      }

      if (owned) {
        this.pool.release(owned);
      }

      owned = next;
      current = next.texture;
    }

    return { texture: current, framebuffer: owned };
  }

  release(result: EffectResult): void {
    if (result.framebuffer) {
      this.pool.release(result.framebuffer);
    }
  }

  invalidateLayer(layerId: string): void {
    const cached = this.layerCache.get(layerId);

    if (!cached) {
      return;
    }

    cached.framebuffer.destroy();
    this.layerCache.delete(layerId);
  }

  invalidateEffectCache(nodeId: string): void {
    const cached = this.lutCache.get(nodeId);

    if (!cached) {
      return;
    }

    cached.texture.destroy();
    this.lutCache.delete(nodeId);
  }

  invalidateEffectCaches(nodeIds: Iterable<string>): void {
    for (const nodeId of nodeIds) {
      this.invalidateEffectCache(nodeId);
    }
  }

  invalidateAll(): void {
    for (const cached of this.layerCache.values()) {
      cached.framebuffer.destroy();
    }

    this.layerCache.clear();
  }

  dispose(): void {
    this.invalidateAll();

    for (const entry of this.lutCache.values()) {
      entry.texture.destroy();
    }

    this.lutCache.clear();

    for (const program of this.programs.values()) {
      program.destroy();
    }

    this.programs.clear();
  }

  private applyNode(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    switch (node.type) {
      case 'brightness-contrast':
        return this.applyPoint(node, source, width, height, 0);
      case 'exposure':
        return this.applyPoint(node, source, width, height, 1);
      case 'threshold':
        return this.applyPoint(node, source, width, height, 2);
      case 'invert-perceptual':
        return this.applyPoint(node, source, width, height, 3);
      case 'invert-linear':
        return this.applyPoint(node, source, width, height, 4);
      case 'desaturate':
        return this.applyPoint(node, source, width, height, 5);
      case 'posterize':
        return this.applyPoint(node, source, width, height, 6);
      case 'noise-rgb':
        return this.applyPoint(node, source, width, height, 7);
      case 'noise-hsv':
        return this.applyPoint(node, source, width, height, 8);
      case 'spread':
        return this.applySpread(node, source, width, height);
      case 'levels':
        return this.applyLevels(node, source, width, height);
      case 'curves':
        return this.applyCurves(node, source, width, height);
      case 'hue-saturation':
        return this.applyHueSaturation(node, source, width, height);
      case 'color-balance':
        return this.applyColorBalance(node, source, width, height);
      case 'selective-color':
        return this.applySelectiveColor(node, source, width, height);
      case 'gaussian-blur':
        return this.applyGaussianBlur(source, width, height, numberParam(node, 'stdDevX', 1.5), numberParam(node, 'stdDevY', 1.5));
      case 'unsharp-mask':
        return this.applyUnsharp(source, width, height, numberParam(node, 'stdDev', 3), numberParam(node, 'scale', 0.5), numberParam(node, 'threshold', 0));
      case 'sharpen':
        return this.applyUnsharp(source, width, height, numberParam(node, 'stdDev', 0.75), numberParam(node, 'scale', 0.6), numberParam(node, 'threshold', 0));
      case 'pixelize':
        return this.applyPixelize(node, source, width, height);
      case 'vibrance':
        return this.applyVibrance(node, source, width, height);
      case 'color-temperature':
        return this.applyColorTemperature(node, source, width, height);
      case 'black-white':
        return this.applyBlackWhite(node, source, width, height);
      case 'channel-mixer':
        return this.applyChannelMixer(node, source, width, height);
      case 'solarize':
        return this.applySolarize(node, source, width, height);
      case 'box-blur':
        return this.applyBoxBlur(source, width, height, numberParam(node, 'radiusX', 4), numberParam(node, 'radiusY', 4));
      case 'motion-blur':
        return this.applyMotionBlur(source, width, height, numberParam(node, 'distance', 20), numberParam(node, 'angle', 0));
      case 'radial-blur':
        return this.applyRadialBlur(node, source, width, height);
      case 'vignette':
        return this.applyVignette(node, source, width, height);
      case 'emboss':
        return this.applyEmboss(node, source, width, height);
      case 'edge-detect':
        return this.applyEdgeDetect(node, source, width, height);
      case 'glow':
        return this.applyGlow(node, source, width, height);
      case 'halftone':
        return this.applyHalftone(node, source, width, height);
      case 'twirl':
        return this.applyDistort(node, source, width, height, 'twirl', twirlFragmentShader);
      case 'ripple':
        return this.applyDistort(node, source, width, height, 'ripple', rippleFragmentShader);
      case 'waves':
        return this.applyDistort(node, source, width, height, 'waves', wavesFragmentShader);
      case 'pinch':
        return this.applyDistort(node, source, width, height, 'pinch', pinchFragmentShader);
      case 'lens-distortion':
        return this.applyDistort(node, source, width, height, 'lens-distortion', lensDistortionFragmentShader);
      case 'polar-coords':
        return this.applyDistort(node, source, width, height, 'polar-coords', polarFragmentShader);
      case 'gradient-map':
        return this.applyGradientMap(node, source, width, height);
      case 'tritone':
        return this.applyTritone(node, source, width, height);
      case 'sepia':
        return this.applySepia(node, source, width, height);
      case 'photo-filter':
        return this.applyPhotoFilter(node, source, width, height);
      case 'color-fill':
        return this.applyColorFill(node, source, width, height);
      case 'clarity':
        return this.applyClarity(node, source, width, height);
      case 'split-toning':
        return this.applySplitToning(node, source, width, height);
      case 'chromatic-aberration':
        return this.applyChromaticAberration(node, source, width, height);
      case 'film-grain':
        return this.applyFilmGrain(node, source, width, height);
      case 'kaleidoscope':
        return this.applyKaleidoscope(node, source, width, height);
      case 'oil-paint':
        return this.applyOilPaint(node, source, width, height);
      case 'tilt-shift':
        return this.applyTiltShift(node, source, width, height);
      case 'scanlines':
        return this.applyScanlines(node, source, width, height);
      case 'high-pass':
        return this.applyHighPass(node, source, width, height);
      case 'comic':
        return this.applyComic(node, source, width, height);
      case 'sketch':
        return this.applySketch(node, source, width, height);
      case 'dither':
        return this.applyDither(node, source, width, height);
      case 'lens-flare':
        return this.applyLensFlare(node, source, width, height);
      case 'light-leak':
        return this.applyLightLeak(node, source, width, height);
      case 'clouds':
        return this.applyClouds(node, source, width, height);
      case 'glitch':
        return this.applyGlitch(node, source, width, height);
      default: {
        // Exhaustiveness guard: adding a new AdjustmentOpType without a case above makes
        // this assignment fail to compile — turning what used to be a silent identity
        // no-op (a half-wired op that "applies" but renders nothing) into a build error.
        // The copyToTemp fallback remains as a runtime safety net for forward-compat data.
        const unhandled: never = node.type;
        void unhandled;

        return this.copyToTemp(source, width, height);
      }
    }
  }

  private applyPoint(node: AdjustmentNode, source: Texture, width: number, height: number, op: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('point', pointFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uOp', { kind: 'int', value: op });
    program.setUniform('uBrightness', numberParam(node, 'brightness', 0));
    program.setUniform('uContrast', numberParam(node, 'contrast', 0));
    program.setUniform('uBlackLevel', numberParam(node, 'blackLevel', 0));
    program.setUniform('uExposure', numberParam(node, 'exposure', 0));
    program.setUniform('uLow', numberParam(node, 'low', 0.5));
    program.setUniform('uHigh', numberParam(node, 'high', 1));
    program.setUniform('uLevels', numberParam(node, 'levels', 8));
    program.setUniform('uMode', { kind: 'int', value: desaturateMode(node.params.mode) });
    program.setUniform('uSeed', numberParam(node, 'seed', 0));
    program.setUniform('uHueDistance', numberParam(node, 'hueDistance', 3));
    program.setUniform('uSaturationDistance', numberParam(node, 'saturationDistance', 0.04));
    program.setUniform('uValueDistance', numberParam(node, 'valueDistance', 0.04));
    program.setUniform('uHoldness', numberParam(node, 'holdness', 2));
    program.setUniform('uAmounts', [
      numberParam(node, 'red', 0.2),
      numberParam(node, 'green', 0.2),
      numberParam(node, 'blue', 0.2),
      numberParam(node, 'alpha', 0),
    ]);
    program.setUniform('uFlags', [
      booleanParam(node, 'gaussian', true) ? 1 : 0,
      booleanParam(node, 'independent', true) ? 1 : 0,
      booleanParam(node, 'correlated', false) ? 1 : 0,
      booleanParam(node, 'linear', true) ? 1 : 0,
    ]);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyLevels(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const levels = levelsParam(node.params.levels);
    const values = new Float32Array(25);
    const clampIn = new Float32Array(5);
    const clampOut = new Float32Array(5);
    const channels = ['value', 'red', 'green', 'blue', 'alpha'] as const;

    channels.forEach((channel, index) => {
      const level = levels[channel];
      const offset = index * 5;
      values[offset] = level.lowInput;
      values[offset + 1] = level.highInput;
      values[offset + 2] = 1 / Math.max(level.gamma, 1e-6);
      values[offset + 3] = level.lowOutput;
      values[offset + 4] = level.highOutput;
      clampIn[index] = level.clampInput ? 1 : 0;
      clampOut[index] = level.clampOutput ? 1 : 0;
    });

    target.bind();
    const program = this.program('levels', levelsFragmentShader);
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uPerceptual', { kind: 'int', value: stringParam(node, 'space', 'perceptual') === 'linear' ? 0 : 1 });
    program.setUniform('uLevels', { kind: 'floatArray', value: values });
    program.setUniform('uClampIn', { kind: 'floatArray', value: clampIn });
    program.setUniform('uClampOut', { kind: 'floatArray', value: clampOut });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyCurves(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const lut = this.curveLut(node);
    target.bind();
    const program = this.program('curves', curvesFragmentShader);
    program.use();
    source.bind(0);
    lut.bind(1);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uCurveLut', { kind: 'sampler2D', value: 1 });
    program.setUniform('uPerceptual', { kind: 'int', value: stringParam(node, 'space', 'perceptual') === 'linear' ? 0 : 1 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyHueSaturation(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    target.bind();
    const program = this.program('hue-saturation', hueSaturationFragmentShader);
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uHue', { kind: 'floatArray', value: floatArrayParam(node, 'hue', 7) });
    program.setUniform('uSaturation', { kind: 'floatArray', value: floatArrayParam(node, 'saturation', 7) });
    program.setUniform('uLightness', { kind: 'floatArray', value: floatArrayParam(node, 'lightness', 7) });
    program.setUniform('uOverlap', numberParam(node, 'overlap', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyColorBalance(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    target.bind();
    const program = this.program('color-balance', colorBalanceFragmentShader);
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uCyanRed', tuple3Param(node, 'cyanRed'));
    program.setUniform('uMagentaGreen', tuple3Param(node, 'magentaGreen'));
    program.setUniform('uYellowBlue', tuple3Param(node, 'yellowBlue'));
    program.setUniform('uPreserveLuminosity', { kind: 'int', value: booleanParam(node, 'preserveLuminosity', true) ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySelectiveColor(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    target.bind();
    const program = this.program('selective-color', selectiveColorFragmentShader);
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uCyan', { kind: 'floatArray', value: floatArrayParam(node, 'cyan', 9) });
    program.setUniform('uMagenta', { kind: 'floatArray', value: floatArrayParam(node, 'magenta', 9) });
    program.setUniform('uYellow', { kind: 'floatArray', value: floatArrayParam(node, 'yellow', 9) });
    program.setUniform('uBlack', { kind: 'floatArray', value: floatArrayParam(node, 'black', 9) });
    program.setUniform('uRelative', { kind: 'int', value: stringParam(node, 'mode', 'relative') === 'absolute' ? 0 : 1 });
    this.quad.drawFullscreen(program);
    return target;
  }

  blurTexture(source: Texture, width: number, height: number, sigma: number): Framebuffer {
    return this.applyGaussianBlur(source, width, height, sigma, sigma);
  }

  private applyGaussianBlur(source: Texture, width: number, height: number, sigmaX: number, sigmaY: number): Framebuffer {
    const xSigma = Math.max(0, sigmaX);
    const ySigma = Math.max(0, sigmaY);

    if (xSigma <= 1e-6 && ySigma <= 1e-6) {
      return this.copyToTemp(source, width, height);
    }

    // For sigma above the FIR kernel cap, blur via an image pyramid; otherwise run the direct
    // separable path unchanged (levels === 0 keeps sigma <= 40 bit-stable).
    const plan = gaussianPyramidPlan(xSigma, ySigma, width, height);

    if (plan.levels === 0) {
      return this.applyGaussianBlurDirect(source, width, height, xSigma, ySigma, true, true);
    }

    return this.applyGaussianBlurPyramid(source, plan);
  }

  // Separable FIR Gaussian (two 1D passes). `premultiplyInput` / `unpremultiplyOutput` bracket the
  // whole two-pass run so alpha is premultiplied once on entry and un-premultiplied once on exit;
  // the pyramid path threads them through (false/false) to stay premultiplied across levels.
  private applyGaussianBlurDirect(
    source: Texture,
    width: number,
    height: number,
    sigmaX: number,
    sigmaY: number,
    premultiplyInput: boolean,
    unpremultiplyOutput: boolean,
  ): Framebuffer {
    const xSigma = Math.max(0, sigmaX);
    const ySigma = Math.max(0, sigmaY);

    let current: Texture = source;
    let owned: Framebuffer | null = null;

    if (xSigma > 1e-6) {
      const lastPass = ySigma <= 1e-6;
      owned = this.applyGaussianPass(current, width, height, xSigma, [1, 0], premultiplyInput, lastPass && unpremultiplyOutput);
      current = owned.texture;
    }

    if (ySigma > 1e-6) {
      const firstPass = owned === null;
      const pass = this.applyGaussianPass(current, width, height, ySigma, [0, 1], firstPass && premultiplyInput, unpremultiplyOutput);

      if (owned) {
        this.pool.release(owned);
      }

      owned = pass;
    }

    return owned ?? this.copyToTemp(source, width, height);
  }

  // Large-sigma path: downsample by powers of two (per axis) until the residual sigma fits the FIR
  // cap, blur there, then bilinear-upsample back. Stays in premultiplied space across every level
  // (premultiply on the first downsample, un-premultiply on the final upsample) so transparent
  // pixels never bleed dark fringes — matching the direct path's alpha handling.
  private applyGaussianBlurPyramid(source: Texture, plan: ReturnType<typeof gaussianPyramidPlan>): Framebuffer {
    const { levels, dims, residualSigmaX, residualSigmaY } = plan;

    let current: Texture = source;
    const downs: Framebuffer[] = [];

    for (let level = 0; level < levels; level += 1) {
      const src = dims[level];
      const dst = dims[level + 1];
      const fb = this.applyDownsample(current, src.width, src.height, dst.width, dst.height, level === 0);
      downs.push(fb);
      current = fb.texture;
    }

    const small = dims[levels];
    const blurred = this.applyGaussianBlurDirect(current, small.width, small.height, residualSigmaX, residualSigmaY, false, false);

    for (const fb of downs) {
      this.pool.release(fb);
    }

    let up = blurred;

    for (let level = levels - 1; level >= 0; level -= 1) {
      const src = dims[level + 1];
      const dst = dims[level];
      const fb = this.applyUpsample(up.texture, src.width, src.height, dst.width, dst.height, level === 0);
      this.pool.release(up);
      up = fb;
    }

    return up;
  }

  private applyDownsample(
    source: Texture,
    srcWidth: number,
    srcHeight: number,
    dstWidth: number,
    dstHeight: number,
    premultiply: boolean,
  ): Framebuffer {
    const target = this.pool.acquire(dstWidth, dstHeight);
    const program = this.program('gaussian-downsample', downsampleFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uHalfTexel', [dstWidth < srcWidth ? 0.5 / srcWidth : 0, dstHeight < srcHeight ? 0.5 / srcHeight : 0]);
    program.setUniform('uPremultiply', { kind: 'int', value: premultiply ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyUpsample(
    source: Texture,
    srcWidth: number,
    srcHeight: number,
    dstWidth: number,
    dstHeight: number,
    unpremultiply: boolean,
  ): Framebuffer {
    const target = this.pool.acquire(dstWidth, dstHeight);
    const program = this.program('gaussian-upsample', upsampleFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uSrcSize', [srcWidth, srcHeight]);
    program.setUniform('uUnpremultiply', { kind: 'int', value: unpremultiply ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyGaussianPass(
    source: Texture,
    width: number,
    height: number,
    sigma: number,
    dir: readonly [number, number],
    premultiplyInput: boolean,
    unpremultiplyOutput: boolean,
  ): Framebuffer {
    const half = gaussianHalf(sigma);
    const target = this.pool.acquire(width, height);
    const program = this.program('gaussian-' + half.toString(), gaussianFragmentShader(half));
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uDir', dir);
    program.setUniform('uSigma', sigma);
    program.setUniform('uPremultiplyInput', { kind: 'int', value: premultiplyInput ? 1 : 0 });
    program.setUniform('uUnpremultiplyOutput', { kind: 'int', value: unpremultiplyOutput ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyUnsharp(source: Texture, width: number, height: number, stdDev: number, scale: number, threshold: number): Framebuffer {
    const blurred = this.applyGaussianBlur(source, width, height, stdDev, stdDev);
    const target = this.pool.acquire(width, height);
    const program = this.program('unsharp', unsharpFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    blurred.texture.bind(1);
    program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
    program.setUniform('uScale', scale);
    program.setUniform('uThreshold', threshold);
    this.quad.drawFullscreen(program);
    this.pool.release(blurred);
    return target;
  }

  private applyPixelize(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const sizeX = Math.max(1, Math.min(96, Math.round(numberParam(node, 'sizeX', 16))));
    const sizeY = Math.max(1, Math.min(96, Math.round(numberParam(node, 'sizeY', 16))));
    const target = this.pool.acquire(width, height);
    const program = this.program('pixelize-' + sizeX.toString() + 'x' + sizeY.toString(), pixelizeFragmentShader(sizeX, sizeY));
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uOffset', [numberParam(node, 'offsetX', 0), numberParam(node, 'offsetY', 0)]);
    program.setUniform('uRatio', [
      Math.max(0.01, Math.min(1, numberParam(node, 'ratioX', 1))),
      Math.max(0.01, Math.min(1, numberParam(node, 'ratioY', 1))),
    ]);
    this.quad.drawFullscreen(program);
    return target;
  }

  private copyToTemp(source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    this.copyInto(source, target);
    return target;
  }

  private copyInto(source: Texture, target: Framebuffer): void {
    const program = this.program('copy', copyFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    this.quad.drawFullscreen(program);
  }

  private applyVibrance(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('vibrance', vibranceFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uVibrance', numberParam(node, 'vibrance', 0));
    program.setUniform('uSaturation', numberParam(node, 'saturation', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyColorTemperature(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('color-temperature', colorTemperatureFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTemperature', numberParam(node, 'temperature', 0));
    program.setUniform('uTint', numberParam(node, 'tint', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyBlackWhite(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('black-white', blackWhiteFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uWeights', {
      kind: 'floatArray',
      value: new Float32Array([
        numberParam(node, 'red', 0.4),
        numberParam(node, 'yellow', 0.6),
        numberParam(node, 'green', 0.4),
        numberParam(node, 'cyan', 0.6),
        numberParam(node, 'blue', 0.2),
        numberParam(node, 'magenta', 0.8),
      ]),
    });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyChannelMixer(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('channel-mixer', channelMixerFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uRowR', [numberParam(node, 'rr', 1), numberParam(node, 'rg', 0), numberParam(node, 'rb', 0)]);
    program.setUniform('uRowG', [numberParam(node, 'gr', 0), numberParam(node, 'gg', 1), numberParam(node, 'gb', 0)]);
    program.setUniform('uRowB', [numberParam(node, 'br', 0), numberParam(node, 'bg', 0), numberParam(node, 'bb', 1)]);
    program.setUniform('uMono', { kind: 'int', value: booleanParam(node, 'monochrome', false) ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySolarize(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('solarize', solarizeFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uThreshold', numberParam(node, 'threshold', 0.5));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyBoxBlur(source: Texture, width: number, height: number, radiusX: number, radiusY: number): Framebuffer {
    const rx = Math.max(0, Math.min(50, Math.round(radiusX)));
    const ry = Math.max(0, Math.min(50, Math.round(radiusY)));

    if (rx <= 0 && ry <= 0) {
      return this.copyToTemp(source, width, height);
    }

    let current: Texture = source;
    let owned: Framebuffer | null = null;

    if (rx > 0) {
      owned = this.applyBoxPass(current, width, height, rx, [1, 0], true, ry <= 0);
      current = owned.texture;
    }

    if (ry > 0) {
      const pass = this.applyBoxPass(current, width, height, ry, [0, 1], owned === null, true);

      if (owned) {
        this.pool.release(owned);
      }

      owned = pass;
    }

    return owned ?? this.copyToTemp(source, width, height);
  }

  private applyBoxPass(
    source: Texture,
    width: number,
    height: number,
    radius: number,
    dir: readonly [number, number],
    premultiplyInput: boolean,
    unpremultiplyOutput: boolean,
  ): Framebuffer {
    const r = Math.max(1, Math.round(radius));
    const target = this.pool.acquire(width, height);
    const program = this.program('box-' + r.toString(), boxBlurFragmentShader(r));
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uDir', dir);
    program.setUniform('uPremultiplyInput', { kind: 'int', value: premultiplyInput ? 1 : 0 });
    program.setUniform('uUnpremultiplyOutput', { kind: 'int', value: unpremultiplyOutput ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyMotionBlur(source: Texture, width: number, height: number, distance: number, angle: number): Framebuffer {
    const dist = Math.max(0, distance);

    if (dist < 0.5) {
      return this.copyToTemp(source, width, height);
    }

    const taps = Math.max(2, Math.min(128, Math.round(dist) + 1));
    const target = this.pool.acquire(width, height);
    const program = this.program('motion-' + taps.toString(), motionBlurFragmentShader(taps));
    const rad = (angle * Math.PI) / 180;
    const stepPx = dist / (taps - 1);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uDelta', [(Math.cos(rad) * stepPx) / width, (Math.sin(rad) * stepPx) / height]);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyRadialBlur(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const amount = Math.max(0, Math.min(100, numberParam(node, 'amount', 20)));
    if (amount < 0.5) {
      return this.copyToTemp(source, width, height);
    }
    const isZoom = stringParam(node, 'mode', 'spin') === 'zoom';
    // Map the 0..100 slider to a per-tap span: spin sweeps up to ~34° total arc,
    // zoom up to ±30% scale across the tap range.
    const scaled = (amount / 100) * 0.6;
    const target = this.pool.acquire(width, height);
    const program = this.program('radial-blur', radialBlurFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uCenter', [numberParam(node, 'centerX', 0.5), numberParam(node, 'centerY', 0.5)]);
    program.setUniform('uAmount', scaled);
    program.setUniform('uMode', { kind: 'int', value: isZoom ? 1 : 0 });
    program.setUniform('uAspect', width / height);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyVignette(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('vignette', vignetteFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uAmount', numberParam(node, 'amount', -0.5));
    program.setUniform('uMidpoint', numberParam(node, 'midpoint', 0.5));
    program.setUniform('uRoundness', numberParam(node, 'roundness', 0.5));
    program.setUniform('uFeather', numberParam(node, 'feather', 0.4));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyEmboss(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('emboss', embossFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAzimuth', numberParam(node, 'azimuth', 135));
    program.setUniform('uElevation', numberParam(node, 'elevation', 45));
    program.setUniform('uDepth', numberParam(node, 'depth', 2));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyEdgeDetect(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('edge-detect', edgeDetectFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAmount', numberParam(node, 'amount', 1.5));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyHalftone(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('halftone', halftoneFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uDotSize', Math.max(2, numberParam(node, 'dotSize', 8)));
    program.setUniform('uAngle', numberParam(node, 'angle', 45));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyGlow(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const radius = numberParam(node, 'radius', 8);
    const strength = numberParam(node, 'strength', 0.7);
    const threshold = numberParam(node, 'threshold', 0.4);

    const bright = this.pool.acquire(width, height);
    const brightProgram = this.program('bright-pass', brightPassFragmentShader);
    bright.bind();
    brightProgram.use();
    source.bind(0);
    brightProgram.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    brightProgram.setUniform('uThreshold', threshold);
    this.quad.drawFullscreen(brightProgram);

    const blurred = this.applyGaussianBlur(bright.texture, width, height, radius, radius);
    this.pool.release(bright);

    const target = this.pool.acquire(width, height);
    const compositeProgram = this.program('glow-composite', glowCompositeFragmentShader);
    target.bind();
    compositeProgram.use();
    source.bind(0);
    blurred.texture.bind(1);
    compositeProgram.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    compositeProgram.setUniform('uGlow', { kind: 'sampler2D', value: 1 });
    compositeProgram.setUniform('uStrength', strength);
    this.quad.drawFullscreen(compositeProgram);
    this.pool.release(blurred);
    return target;
  }

  private applyDistort(
    node: AdjustmentNode,
    source: Texture,
    width: number,
    height: number,
    key: string,
    shader: string,
  ): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program(key, shader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAngle', numberParam(node, 'angle', 180));
    program.setUniform('uRadius', numberParam(node, 'radius', 0.6));
    program.setUniform('uAmplitude', numberParam(node, 'amplitude', 10));
    program.setUniform('uWavelength', Math.max(1, numberParam(node, 'wavelength', 40)));
    program.setUniform('uOrient', { kind: 'int', value: orientationCode(stringParam(node, 'orientation', 'horizontal')) });
    program.setUniform('uPhase', numberParam(node, 'phase', 0));
    program.setUniform('uCenter', [numberParam(node, 'centerX', 0.5), numberParam(node, 'centerY', 0.5)]);
    program.setUniform('uAmount', numberParam(node, 'amount', 0.5));
    program.setUniform('uMain', numberParam(node, 'main', 0));
    program.setUniform('uEdge', numberParam(node, 'edge', 0));
    program.setUniform('uZoom', numberParam(node, 'zoom', 0));
    program.setUniform('uMode', { kind: 'int', value: stringParam(node, 'mode', 'rect-to-polar') === 'polar-to-rect' ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySpread(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('spread', spreadFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAmountX', Math.max(0, numberParam(node, 'amountX', 5)));
    program.setUniform('uAmountY', Math.max(0, numberParam(node, 'amountY', 5)));
    program.setUniform('uSeed', numberParam(node, 'seed', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyGradientMap(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('gradient-map', gradientMapFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uShadow', colorParam(node, 'shadow', '#1b1b3a'));
    program.setUniform('uHighlight', colorParam(node, 'highlight', '#f3d9a4'));
    program.setUniform('uMix', numberParam(node, 'mix', 1));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyTritone(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('tritone', tritoneFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uShadow', colorParam(node, 'shadow', '#241a33'));
    program.setUniform('uMidtone', colorParam(node, 'midtone', '#9c5f86'));
    program.setUniform('uHighlight', colorParam(node, 'highlight', '#f4dbaa'));
    program.setUniform('uAmount', numberParam(node, 'amount', 1));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySepia(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('sepia', sepiaFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uAmount', numberParam(node, 'amount', 1));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyPhotoFilter(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('photo-filter', photoFilterFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uColor', colorParam(node, 'color', '#ec8a00'));
    program.setUniform('uDensity', numberParam(node, 'density', 0.25));
    program.setUniform('uPreserve', { kind: 'int', value: booleanParam(node, 'preserveLuminosity', true) ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyColorFill(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('color-fill', colorFillFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uColor', colorParam(node, 'color', '#3b82f6'));
    program.setUniform('uOpacity', numberParam(node, 'opacity', 0.5));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyClarity(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const amount = numberParam(node, 'amount', 0.3);
    const radius = Math.max(1, numberParam(node, 'radius', 40));
    const blurred = this.applyGaussianBlur(source, width, height, radius, radius);
    const target = this.pool.acquire(width, height);
    const program = this.program('clarity', clarityFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    blurred.texture.bind(1);
    program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
    program.setUniform('uAmount', amount);
    this.quad.drawFullscreen(program);
    this.pool.release(blurred);
    return target;
  }

  private applySplitToning(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('split-toning', splitToningFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uShadow', colorParam(node, 'shadowColor', '#1f3a5f'));
    program.setUniform('uHighlight', colorParam(node, 'highlightColor', '#f0c060'));
    program.setUniform('uBalance', numberParam(node, 'balance', 0));
    program.setUniform('uAmount', numberParam(node, 'amount', 0.4));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyChromaticAberration(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('chromatic-aberration', chromaticAberrationFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uAmount', numberParam(node, 'amount', 6));
    program.setUniform('uMode', { kind: 'int', value: stringParam(node, 'mode', 'radial') === 'linear' ? 1 : 0 });
    program.setUniform('uAngle', numberParam(node, 'angle', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyFilmGrain(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('film-grain', filmGrainFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uIntensity', numberParam(node, 'intensity', 0.15));
    program.setUniform('uSize', Math.max(0.5, numberParam(node, 'size', 1)));
    program.setUniform('uSeed', numberParam(node, 'seed', 0));
    program.setUniform('uMono', { kind: 'int', value: booleanParam(node, 'monochrome', true) ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyKaleidoscope(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('kaleidoscope', kaleidoscopeFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uSegments', Math.max(3, numberParam(node, 'segments', 6)));
    program.setUniform('uAngle', numberParam(node, 'angle', 0));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyOilPaint(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const radius = Math.max(1, Math.min(6, Math.round(numberParam(node, 'radius', 4))));
    const target = this.pool.acquire(width, height);
    const program = this.program('oil-paint-' + radius.toString(), oilPaintFragmentShader(radius));
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyTiltShift(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const blur = Math.max(0, numberParam(node, 'blur', 14));

    if (blur < 0.5) {
      return this.copyToTemp(source, width, height);
    }

    const blurred = this.applyGaussianBlur(source, width, height, blur, blur);
    const target = this.pool.acquire(width, height);
    const program = this.program('tilt-shift', tiltShiftCompositeFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    blurred.texture.bind(1);
    program.setUniform('uOriginal', { kind: 'sampler2D', value: 0 });
    program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
    program.setUniform('uCenter', numberParam(node, 'center', 0.5));
    program.setUniform('uWidth', numberParam(node, 'width', 0.22));
    program.setUniform('uOrient', { kind: 'int', value: stringParam(node, 'orientation', 'horizontal') === 'vertical' ? 1 : 0 });
    this.quad.drawFullscreen(program);
    this.pool.release(blurred);
    return target;
  }

  private applyScanlines(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('scanlines', scanlinesFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uIntensity', numberParam(node, 'intensity', 0.4));
    program.setUniform('uLineSize', Math.max(1, numberParam(node, 'lineSize', 2)));
    program.setUniform('uRgbOffset', numberParam(node, 'rgbOffset', 1.5));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyHighPass(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const radius = Math.max(0.5, numberParam(node, 'radius', 10));
    const blurred = this.applyGaussianBlur(source, width, height, radius, radius);
    const target = this.pool.acquire(width, height);
    const program = this.program('high-pass', highPassFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    blurred.texture.bind(1);
    program.setUniform('uBase', { kind: 'sampler2D', value: 0 });
    program.setUniform('uBlurred', { kind: 'sampler2D', value: 1 });
    this.quad.drawFullscreen(program);
    this.pool.release(blurred);
    return target;
  }

  private applyComic(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('comic', comicFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uLevels', Math.max(2, numberParam(node, 'levels', 4)));
    program.setUniform('uEdge', Math.max(0, numberParam(node, 'edge', 2)));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySketch(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('sketch', sketchFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uTexel', [1 / width, 1 / height]);
    program.setUniform('uStrength', Math.max(0.01, numberParam(node, 'strength', 2)));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyDither(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('dither', ditherFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uLevels', Math.max(2, numberParam(node, 'levels', 3)));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyGlitch(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('glitch', glitchFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uAmount', Math.min(1, Math.max(0, numberParam(node, 'amount', 0.5))));
    program.setUniform('uBlock', Math.max(2, numberParam(node, 'blockSize', 24)));
    program.setUniform('uShift', Math.max(0, numberParam(node, 'rgbShift', 8)));
    program.setUniform('uSeed', numberParam(node, 'seed', 0) % 1000);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyClouds(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('clouds', cloudsFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uScale', Math.max(0.1, numberParam(node, 'scale', 8)));
    program.setUniform('uDetail', Math.max(1, numberParam(node, 'detail', 6)));
    program.setUniform('uAmount', Math.min(1, Math.max(0, numberParam(node, 'amount', 1))));
    program.setUniform('uSeed', numberParam(node, 'seed', 0) % 1000);
    program.setUniform('uColor1', colorParam(node, 'color1', '#10131c'));
    program.setUniform('uColor2', colorParam(node, 'color2', '#e8eefc'));
    this.quad.drawFullscreen(program);
    return target;
  }

  private mixTextures(input: Texture, adjusted: Texture, width: number, height: number, mix: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('effect-fade', effectFadeFragmentShader);
    target.bind();
    program.use();
    input.bind(0);
    adjusted.bind(1);
    program.setUniform('uInput', { kind: 'sampler2D', value: 0 });
    program.setUniform('uAdjusted', { kind: 'sampler2D', value: 1 });
    program.setUniform('uMix', mix);
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyLensFlare(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('lens-flare', lensFlareFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uResolution', [width, height]);
    program.setUniform('uPos', [
      Math.min(1, Math.max(0, numberParam(node, 'posX', 0.7))),
      Math.min(1, Math.max(0, numberParam(node, 'posY', 0.3))),
    ]);
    program.setUniform('uIntensity', Math.max(0, numberParam(node, 'intensity', 1)));
    program.setUniform('uSize', Math.max(0.05, numberParam(node, 'size', 1)));
    program.setUniform('uColor', colorParam(node, 'color', '#fff0cc'));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applyLightLeak(node: AdjustmentNode, source: Texture, width: number, height: number): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('light-leak', lightLeakFragmentShader);
    target.bind();
    program.use();
    source.bind(0);
    program.setUniform('uSource', { kind: 'sampler2D', value: 0 });
    program.setUniform('uAngle', numberParam(node, 'angle', 45));
    program.setUniform('uIntensity', Math.max(0, numberParam(node, 'intensity', 1)));
    program.setUniform('uCoverage', Math.min(1, Math.max(0.05, numberParam(node, 'coverage', 0.5))));
    program.setUniform('uColor', colorParam(node, 'color', '#ff7a3c'));
    this.quad.drawFullscreen(program);
    return target;
  }

  private applySelectionClip(original: Texture, adjusted: Texture, width: number, height: number, selectionClip: SelectionClip): Framebuffer {
    const target = this.pool.acquire(width, height);
    const program = this.program('selection-clip', selectionClipFragmentShader);
    target.bind();
    program.use();
    original.bind(0);
    adjusted.bind(1);
    selectionClip.texture.bind(2);
    program.setUniform('uOriginal', { kind: 'sampler2D', value: 0 });
    program.setUniform('uAdjusted', { kind: 'sampler2D', value: 1 });
    program.setUniform('uSelection', { kind: 'sampler2D', value: 2 });
    program.setUniform('uSourceSize', [width, height]);
    program.setUniform('uDocumentSize', selectionClip.documentSize);
    program.setUniform('uLayerOffset', selectionClip.layerOffset);
    program.setUniform('uLayerSize', selectionClip.layerSize);
    program.setUniform('uLayerRotation', selectionClip.layerRotation);
    program.setUniform('uLayerIsDocument', { kind: 'int', value: selectionClip.layerIsDocument ? 1 : 0 });
    this.quad.drawFullscreen(program);
    return target;
  }

  private curveLut(node: AdjustmentNode): Texture {
    const curves = curveParam(node.params.curves);
    const key = stableParamHash(curves);
    const cached = this.lutCache.get(node.id);

    if (cached && cached.key === key) {
      return cached.texture;
    }

    const data = buildCurveLut(curves);
    const texture = cached?.texture ?? new Texture(this.gl, {
      width: 256,
      height: 2,
      internalFormat: this.gl.RGBA32F,
      format: this.gl.RGBA,
      type: this.gl.FLOAT,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    texture.uploadPixels(data, this.gl.RGBA, this.gl.FLOAT);
    this.lutCache.set(node.id, { key, texture });

    return texture;
  }

  private createFramebuffer(width: number, height: number): Framebuffer {
    return Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  private program(key: string, fragmentShader: string): Program {
    const cached = this.programs.get(key);

    if (cached) {
      return cached;
    }

    const program = new Program(this.gl, fullscreenVertexShader, fragmentShader);
    this.programs.set(key, program);
    return program;
  }
}

function colorParam(node: AdjustmentNode, name: string, fallback: string): [number, number, number] {
  const raw = node.params[name];
  const hex = typeof raw === 'string' ? raw : fallback;
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());

  if (!match) {
    return [0, 0, 0];
  }

  const value = parseInt(match[1], 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function orientationCode(value: string): number {
  if (value === 'vertical') {
    return 1;
  }

  if (value === 'both') {
    return 2;
  }

  return 0;
}

function numberParam(node: AdjustmentNode, name: string, fallback: number): number {
  const value = node.params[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringParam(node: AdjustmentNode, name: string, fallback: string): string {
  const value = node.params[name];
  return typeof value === 'string' ? value : fallback;
}

function booleanParam(node: AdjustmentNode, name: string, fallback: boolean): boolean {
  const value = node.params[name];
  return typeof value === 'boolean' ? value : fallback;
}

function floatArrayParam(node: AdjustmentNode, name: string, length: number): Float32Array {
  const value = node.params[name];
  const result = new Float32Array(length);

  if (Array.isArray(value)) {
    for (let index = 0; index < length; index += 1) {
      const item = value[index];
      result[index] = typeof item === 'number' && Number.isFinite(item) ? item : 0;
    }
  }

  return result;
}

function tuple3Param(node: AdjustmentNode, name: string): readonly [number, number, number] {
  const value = node.params[name];

  if (!Array.isArray(value)) {
    return [0, 0, 0];
  }

  return [
    typeof value[0] === 'number' ? value[0] : 0,
    typeof value[1] === 'number' ? value[1] : 0,
    typeof value[2] === 'number' ? value[2] : 0,
  ];
}

function desaturateMode(value: AdjustmentParamValue | undefined): number {
  if (value === 'luma') return 1;
  if (value === 'lightness') return 2;
  if (value === 'average') return 3;
  if (value === 'value') return 4;
  return 0;
}

function levelsParam(value: AdjustmentParamValue | undefined): LevelsMap {
  return isLevelsMap(value) ? value : defaultLevelsMap();
}

function curveParam(value: AdjustmentParamValue | undefined): CurveMap {
  return isCurveMap(value) ? value : defaultCurveMap();
}

function gaussianHalf(sigma: number): number {
  if (sigma <= 1e-6) {
    return 0;
  }

  let clen = Math.ceil(sigma * 6.5);
  clen += (clen + 1) % 2;
  return Math.min(160, Math.max(1, Math.floor((clen - 1) / 2)));
}

function buildCurveLut(curves: CurveMap): Float32Array {
  const data = new Float32Array(256 * 2 * 4);
  const value = bakeCurve(curves.value);
  const red = bakeCurve(curves.red);
  const green = bakeCurve(curves.green);
  const blue = bakeCurve(curves.blue);
  const alpha = bakeCurve(curves.alpha);

  for (let index = 0; index < 256; index += 1) {
    const row0 = index * 4;
    const row1 = 256 * 4 + index * 4;
    data[row0] = value[index] ?? index / 255;
    data[row0 + 1] = red[index] ?? index / 255;
    data[row0 + 2] = green[index] ?? index / 255;
    data[row0 + 3] = blue[index] ?? index / 255;
    data[row1] = alpha[index] ?? index / 255;
    data[row1 + 1] = 0;
    data[row1 + 2] = 0;
    data[row1 + 3] = 1;
  }

  return data;
}

function bakeCurve(points: CurveControlPoint[]): Float32Array {
  const sorted = normalizedPoints(points);
  const lut = new Float32Array(256);

  for (let index = 0; index < 256; index += 1) {
    const x = index / 255;
    let segment = 0;

    while (segment < sorted.length - 2 && x > sorted[segment + 1]!.x) {
      segment += 1;
    }

    const p0 = sorted[segment]!;
    const p3 = sorted[Math.min(segment + 1, sorted.length - 1)]!;
    const dx = Math.max(p3.x - p0.x, 1e-6);
    const t = Math.min(1, Math.max(0, (x - p0.x) / dx));
    const prev = sorted[Math.max(0, segment - 1)]!;
    const next = sorted[Math.min(sorted.length - 1, segment + 2)]!;
    const slope0 = slope(prev, p3);
    const slope3 = slope(p0, next);
    const x1 = p0.x + dx / 3;
    const x2 = p0.x + (2 * dx) / 3;
    const y1 = p0.y + slope0 * (x1 - p0.x);
    const y2 = p3.y - slope3 * (p3.x - x2);
    lut[index] = clamp01(cubic(p0.y, y1, y2, p3.y, t));
  }

  return lut;
}

function normalizedPoints(points: CurveControlPoint[]): CurveControlPoint[] {
  const valid = points
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map((point) => ({ x: clamp01(point.x), y: clamp01(point.y) }))
    .sort((a, b) => a.x - b.x);
  const deduped: CurveControlPoint[] = [];

  for (const point of valid) {
    const last = deduped[deduped.length - 1];

    if (last && Math.abs(last.x - point.x) < 1e-6) {
      deduped[deduped.length - 1] = point;
    } else {
      deduped.push(point);
    }
  }

  if (deduped.length === 0 || deduped[0]!.x > 0) {
    deduped.unshift({ x: 0, y: deduped[0]?.y ?? 0 });
  }

  if (deduped[deduped.length - 1]!.x < 1) {
    deduped.push({ x: 1, y: deduped[deduped.length - 1]?.y ?? 1 });
  }

  return deduped.length >= 2 ? deduped : [{ x: 0, y: 0 }, { x: 1, y: 1 }];
}

function slope(a: CurveControlPoint, b: CurveControlPoint): number {
  return (b.y - a.y) / Math.max(b.x - a.x, 1e-6);
}

function cubic(y0: number, y1: number, y2: number, y3: number, t: number): number {
  const omt = 1 - t;
  return y0 * omt * omt * omt + 3 * y1 * omt * omt * t + 3 * y2 * omt * t * t + y3 * t * t * t;
}
