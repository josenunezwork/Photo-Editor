import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import * as blur from '@/engine/shaders/ops/blur';
import * as color from '@/engine/shaders/ops/color';
import * as composite from '@/engine/shaders/ops/composite';
import * as distort from '@/engine/shaders/ops/distort';
import * as noise from '@/engine/shaders/ops/noise';
import * as pixel from '@/engine/shaders/ops/pixel';
import * as stylize from '@/engine/shaders/ops/stylize';
import * as tone from '@/engine/shaders/ops/tone';
import { numberParam } from './curveMath';
import { gaussianPyramidPlan } from './gaussianPyramid';
import { shadowsHighlightsGrid, shadowsHighlightsRadius } from './shadowsHighlights';
import { readStudioLightField } from './studioLightField';
import { maskedBlurInputFragmentShader, maskedBlurResolveFragmentShader } from '@/engine/shaders/ops/maskedGaussianBlur';
import { maskedColorFillFragmentShader } from '@/engine/shaders/ops/maskedColorFill';
import {
  edgeSafeDetailFragmentShader, edgeSafeGuideCoefficientsFragmentShader, edgeSafeGuidePackFragmentShader,
} from '@/engine/shaders/ops/edgeSafeDetail';
import { clarityGuideSigma } from './edgeSafeDetail';
import { usesChannelBoundSelectiveColor, usesEdgeSafeDetail } from './registry';
import { smoothSkinFineSigma, smoothSkinSpotSigma, smoothSkinToneSigma, usesBloodIndex } from './smoothSkin';
import {
  areaBlocksFragmentShader, areaBlurFragmentShader, areaLevelsFragmentShader, areaLuminanceFragmentShader,
} from '@/engine/shaders/ops/areaLightness';
import { shadowsHighlightsFragmentShader } from '@/engine/shaders/ops/shadowsHighlights';
import {
  smoothSkinBloodFragmentShader, smoothSkinBloodJoinFragmentShader, smoothSkinBloodPackFragmentShader, smoothSkinCoefficientsFragmentShader, smoothSkinFragmentShader, smoothSkinPackFragmentShader, smoothSkinToneJoinFragmentShader, smoothSkinTonePackFragmentShader,
} from '@/engine/shaders/ops/smoothSkin';

export interface ProgramRecipe { key: string; fragment: string }
const recipe = (key: string, fragment: string): ProgramRecipe => ({ key, fragment });

const fixed: Partial<Record<AdjustmentOpType, ProgramRecipe>> = {
  'brightness-contrast': recipe('point', tone.pointFragmentShader), exposure: recipe('point', tone.pointFragmentShader),
  threshold: recipe('point', tone.pointFragmentShader), 'invert-perceptual': recipe('point', tone.pointFragmentShader),
  'invert-linear': recipe('point', tone.pointFragmentShader), desaturate: recipe('point', tone.pointFragmentShader),
  posterize: recipe('point', tone.pointFragmentShader), 'noise-rgb': recipe('point', tone.pointFragmentShader),
  'noise-hsv': recipe('point', tone.pointFragmentShader), levels: recipe('levels', tone.levelsFragmentShader),
  curves: recipe('curves', tone.curvesFragmentShader), 'hue-saturation': recipe('hue-saturation', color.hueSaturationFragmentShader),
  'color-balance': recipe('color-balance', color.colorBalanceFragmentShader),
  vibrance: recipe('vibrance', color.vibranceFragmentShader), 'color-temperature': recipe('color-temperature', color.colorTemperatureFragmentShader),
  'black-white': recipe('black-white', color.blackWhiteFragmentShader), 'channel-mixer': recipe('channel-mixer', color.channelMixerFragmentShader),
  solarize: recipe('solarize', stylize.solarizeFragmentShader), 'radial-blur': recipe('radial-blur', blur.radialBlurFragmentShader),
  vignette: recipe('vignette', stylize.vignetteFragmentShader), emboss: recipe('emboss', stylize.embossFragmentShader),
  'edge-detect': recipe('edge-detect', stylize.edgeDetectFragmentShader), halftone: recipe('halftone', stylize.halftoneFragmentShader),
  twirl: recipe('twirl', distort.twirlFragmentShader), ripple: recipe('ripple', distort.rippleFragmentShader),
  waves: recipe('waves', distort.wavesFragmentShader), pinch: recipe('pinch', distort.pinchFragmentShader),
  'lens-distortion': recipe('lens-distortion', distort.lensDistortionFragmentShader), 'lens-correction': recipe('lens-correction', distort.lensCorrectionFragmentShader),
  'polar-coords': recipe('polar-coords', distort.polarFragmentShader), 'gradient-map': recipe('gradient-map', color.gradientMapFragmentShader),
  '3d-lut': recipe('3d-lut', color.lut3dFragmentShader), tritone: recipe('tritone', color.tritoneFragmentShader),
  sepia: recipe('sepia', color.sepiaFragmentShader), 'photo-filter': recipe('photo-filter', color.photoFilterFragmentShader),
  'color-fill': recipe('color-fill', color.colorFillFragmentShader), 'split-toning': recipe('split-toning', color.splitToningFragmentShader),
  'chromatic-aberration': recipe('chromatic-aberration', distort.chromaticAberrationFragmentShader), 'film-grain': recipe('film-grain', noise.filmGrainFragmentShader),
  kaleidoscope: recipe('kaleidoscope', distort.kaleidoscopeFragmentShader), scanlines: recipe('scanlines', stylize.scanlinesFragmentShader),
  comic: recipe('comic', stylize.comicFragmentShader), sketch: recipe('sketch', stylize.sketchFragmentShader),
  dither: recipe('dither', stylize.ditherFragmentShader), 'lens-flare': recipe('lens-flare', stylize.lensFlareFragmentShader),
  'light-leak': recipe('light-leak', stylize.lightLeakFragmentShader), clouds: recipe('clouds', noise.cloudsFragmentShader),
  glitch: recipe('glitch', stylize.glitchFragmentShader), spread: recipe('spread', noise.spreadFragmentShader),
};

export const sharedPreviewPrograms: readonly ProgramRecipe[] = [
  recipe('copy', composite.copyFragmentShader), recipe('effect-fade', composite.effectFadeFragmentShader),
  recipe('selection-clip', composite.selectionClipFragmentShader),
];

const areaLightnessPrograms: readonly ProgramRecipe[] = [
  recipe('area-blocks', areaBlocksFragmentShader), recipe('area-levels', areaLevelsFragmentShader),
  recipe('area-blur', areaBlurFragmentShader), recipe('area-luminance', areaLuminanceFragmentShader),
];

/** Use the executor's kernel sizing and pyramid plan; preparation never allocates pixels. */
export function programsForNode(node: AdjustmentNode, width: number, height: number): ProgramRecipe[] {
  if (node.type === 'exposure' && readStudioLightField(node.params.studioLightField)) {
    return [recipe('studio-light-field', tone.studioLightFieldFragmentShader)];
  }
  if (node.type === 'color-fill' && node.params.subjectSafeMask === true) {
    return [recipe('masked-color-fill', maskedColorFillFragmentShader())];
  }
  const direct = fixed[node.type];
  if (direct) return [direct];
  const n = (key: string, fallback: number) => numberParam(node, key, fallback);
  const gaussian = (x: number, y = x) => {
    const sx = Math.max(0, x);
    const sy = Math.max(0, y);
    if (sx <= 1e-6 && sy <= 1e-6) return [];
    const plan = gaussianPyramidPlan(sx, sy, width, height);
    const programs: ProgramRecipe[] = [];
    if (plan.levels > 0) {
      programs.push(
        recipe('gaussian-downsample', composite.downsampleFragmentShader),
        recipe('gaussian-upsample', composite.upsampleFragmentShader),
      );
    }
    if (plan.residualSigmaX > 1e-6 || plan.residualSigmaY > 1e-6) {
      programs.push(recipe('gaussian-pass', blur.gaussianFragmentShader));
    }
    return programs;
  };
  switch (node.type) {
    case 'gaussian-blur': {
      const base = gaussian(n('stdDevX', 1.5), n('stdDevY', 1.5));
      return node.params.subjectSafeMask === true
        ? [recipe('subject-safe-blur-input', maskedBlurInputFragmentShader), ...base, recipe('subject-safe-blur-resolve', maskedBlurResolveFragmentShader)]
        : base;
    }
    case 'selective-color': return [usesChannelBoundSelectiveColor(node.params)
      ? recipe('selective-color-channel-bound', color.selectiveColorChannelBoundFragmentShader) : recipe('selective-color', color.selectiveColorFragmentShader)];
    case 'sharpen': case 'unsharp-mask': return [...gaussian(n('stdDev', node.type === 'sharpen' ? 0.75 : 3)), usesEdgeSafeDetail(node.type, node.params)
      ? recipe('edge-safe-detail', edgeSafeDetailFragmentShader) : recipe('unsharp', blur.unsharpFragmentShader)];
    case 'shadows-highlights': return n('shadows', 0) === 0 && n('highlights', 0) === 0 ? [recipe('copy', composite.copyFragmentShader)]
      : [...shadowsHighlightsGrid(node, width, height) ? areaLightnessPrograms : gaussian(shadowsHighlightsRadius(node, width, height)),
        recipe('shadows-highlights', shadowsHighlightsFragmentShader)];
    case 'clarity': return usesEdgeSafeDetail(node.type, node.params)
      ? [recipe('edge-safe-guide-pack', edgeSafeGuidePackFragmentShader), ...gaussian(clarityGuideSigma(n('radius', 40))),
        recipe('edge-safe-guide-coefficients', edgeSafeGuideCoefficientsFragmentShader), recipe('edge-safe-detail', edgeSafeDetailFragmentShader)]
      : [...gaussian(Math.max(1, n('radius', 40))), recipe('clarity', blur.clarityFragmentShader)];
    case 'smooth-skin': return [recipe('smooth-skin-pack', smoothSkinPackFragmentShader), ...gaussian(smoothSkinSpotSigma(node)), ...gaussian(smoothSkinFineSigma(node)),
      recipe('smooth-skin-coefficients', smoothSkinCoefficientsFragmentShader), node.area && usesBloodIndex(node) ? recipe('smooth-skin-blood', smoothSkinBloodFragmentShader) : recipe('smooth-skin', smoothSkinFragmentShader),
      ...!node.area ? [] : usesBloodIndex(node)
        ? [recipe('smooth-skin-blood-pack', smoothSkinBloodPackFragmentShader), ...gaussian(smoothSkinToneSigma(node)), recipe('smooth-skin-blood-join', smoothSkinBloodJoinFragmentShader)]
        : [recipe('smooth-skin-tone-pack', smoothSkinTonePackFragmentShader), ...gaussian(smoothSkinToneSigma(node)), recipe('smooth-skin-tone-join', smoothSkinToneJoinFragmentShader)]];
    case 'glow': return [recipe('bright-pass', stylize.brightPassFragmentShader), ...gaussian(n('radius', 8)), recipe('glow-composite', composite.glowCompositeFragmentShader)];
    case 'high-pass': return [...gaussian(Math.max(0.5, n('radius', 10))), recipe('high-pass', blur.highPassFragmentShader)];
    case 'tilt-shift': return n('blur', 14) < 0.5 ? [] : [...gaussian(n('blur', 14)), recipe('tilt-shift', blur.tiltShiftCompositeFragmentShader)];
    case 'box-blur': {
      const rx = Math.max(0, Math.min(50, Math.round(n('radiusX', 4))));
      const ry = Math.max(0, Math.min(50, Math.round(n('radiusY', 4))));
      if (rx <= 0 && ry <= 0) return [];
      const strided = (rx >= blur.BOX_STRIDED_MIN_RADIUS && width > 2 * rx)
        || (ry >= blur.BOX_STRIDED_MIN_RADIUS && height > 2 * ry);
      return strided
        ? [recipe('box-blur', blur.boxBlurFragmentShader), recipe('box-blur-strided', blur.boxBlurStridedFragmentShader)]
        : [recipe('box-blur', blur.boxBlurFragmentShader)];
    }
    case 'motion-blur': {
      const distance = Math.max(0, n('distance', 20));
      if (distance < 0.5) return [];
      const taps = Math.max(2, Math.min(128, Math.round(distance) + 1));
      return taps >= blur.MOTION_STRIDED_MIN_TAPS && Math.min(width, height) >= 8
        ? [recipe('motion-blur', blur.motionBlurFragmentShader), recipe('motion-blur-strided', blur.motionBlurStridedFragmentShader)]
        : [recipe('motion-blur', blur.motionBlurFragmentShader)];
    }
    case 'pixelize': return [
      recipe('pixelize-h', pixel.pixelizeHorizFragmentShader),
      recipe('pixelize-v', pixel.pixelizeVertFragmentShader),
      recipe('pixelize-resolve', pixel.pixelizeResolveFragmentShader),
    ];
    case 'oil-paint': return [
      recipe('oil-paint-h', pixel.oilPaintHorizFragmentShader),
      recipe('oil-paint-v', pixel.oilPaintVertFragmentShader),
      recipe('oil-paint-resolve', pixel.oilPaintResolveFragmentShader),
    ];
    default: return [];
  }
}
