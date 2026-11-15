import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import * as blur from '@/engine/shaders/ops/blur';
import * as color from '@/engine/shaders/ops/color';
import * as composite from '@/engine/shaders/ops/composite';
import * as distort from '@/engine/shaders/ops/distort';
import * as noise from '@/engine/shaders/ops/noise';
import * as pixel from '@/engine/shaders/ops/pixel';
import * as stylize from '@/engine/shaders/ops/stylize';
import * as tone from '@/engine/shaders/ops/tone';
import { gaussianHalf, numberParam } from './curveMath';
import { gaussianPyramidPlan } from './gaussianPyramid';
import { shadowsHighlightsRadius } from './shadowsHighlights';
import { maskedBlurInputFragmentShader, maskedBlurResolveFragmentShader } from '@/engine/shaders/ops/maskedGaussianBlur';
import { shadowsHighlightsFragmentShader } from '@/engine/shaders/ops/shadowsHighlights';

export interface ProgramRecipe { key: string; fragment: string }
const recipe = (key: string, fragment: string): ProgramRecipe => ({ key, fragment });

const fixed: Partial<Record<AdjustmentOpType, ProgramRecipe>> = {
  'brightness-contrast': recipe('point', tone.pointFragmentShader), exposure: recipe('point', tone.pointFragmentShader),
  threshold: recipe('point', tone.pointFragmentShader), 'invert-perceptual': recipe('point', tone.pointFragmentShader),
  'invert-linear': recipe('point', tone.pointFragmentShader), desaturate: recipe('point', tone.pointFragmentShader),
  posterize: recipe('point', tone.pointFragmentShader), 'noise-rgb': recipe('point', tone.pointFragmentShader),
  'noise-hsv': recipe('point', tone.pointFragmentShader), levels: recipe('levels', tone.levelsFragmentShader),
  curves: recipe('curves', tone.curvesFragmentShader), 'hue-saturation': recipe('hue-saturation', color.hueSaturationFragmentShader),
  'color-balance': recipe('color-balance', color.colorBalanceFragmentShader), 'selective-color': recipe('selective-color', color.selectiveColorFragmentShader),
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

/** Use the executor's kernel sizing and pyramid plan; preparation never allocates pixels. */
export function programsForNode(node: AdjustmentNode, width: number, height: number): ProgramRecipe[] {
  const direct = fixed[node.type];
  if (direct) return [direct];
  const n = (key: string, fallback: number) => numberParam(node, key, fallback);
  const gaussian = (x: number, y = x) => {
    const plan = gaussianPyramidPlan(Math.max(0, x), Math.max(0, y), width, height);
    const programs: ProgramRecipe[] = [];
    if (plan.levels) programs.push(recipe('gaussian-downsample', composite.downsampleFragmentShader), recipe('gaussian-upsample', composite.upsampleFragmentShader));
    for (const sigma of [plan.residualSigmaX, plan.residualSigmaY]) if (sigma > 1e-6) {
      const half = gaussianHalf(sigma);
      programs.push(recipe('gaussian-' + half.toString(), blur.gaussianFragmentShader(half)));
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
    case 'sharpen': case 'unsharp-mask': return [...gaussian(n('stdDev', node.type === 'sharpen' ? 0.75 : 3)), recipe('unsharp', blur.unsharpFragmentShader)];
    case 'shadows-highlights': return n('shadows', 0) === 0 && n('highlights', 0) === 0 ? [recipe('copy', composite.copyFragmentShader)]
      : [...gaussian(shadowsHighlightsRadius(node, width, height)), recipe('shadows-highlights', shadowsHighlightsFragmentShader)];
    case 'clarity': return [...gaussian(Math.max(1, n('radius', 40))), recipe('clarity', blur.clarityFragmentShader)];
    case 'glow': return [recipe('bright-pass', stylize.brightPassFragmentShader), ...gaussian(n('radius', 8)), recipe('glow-composite', composite.glowCompositeFragmentShader)];
    case 'high-pass': return [...gaussian(Math.max(0.5, n('radius', 10))), recipe('high-pass', blur.highPassFragmentShader)];
    case 'tilt-shift': return n('blur', 14) < 0.5 ? [] : [...gaussian(n('blur', 14)), recipe('tilt-shift', blur.tiltShiftCompositeFragmentShader)];
    case 'box-blur': return [n('radiusX', 4), n('radiusY', 4)].map(r => Math.max(0, Math.min(50, Math.round(r)))).filter(r => r > 0).map(r => recipe('box-' + r.toString(), blur.boxBlurFragmentShader(r)));
    case 'motion-blur': {
      const distance = Math.max(0, n('distance', 20));
      const taps = Math.max(2, Math.min(128, Math.round(distance) + 1));
      return distance < 0.5 ? [] : [recipe('motion-' + taps.toString(), blur.motionBlurFragmentShader(taps))];
    }
    case 'pixelize': {
      const sizeX = Math.max(1, Math.min(96, Math.round(n('sizeX', 16))));
      const sizeY = Math.max(1, Math.min(96, Math.round(n('sizeY', 16))));
      return [recipe('pixelize-' + sizeX.toString() + 'x' + sizeY.toString(), pixel.pixelizeFragmentShader(sizeX, sizeY))];
    }
    case 'oil-paint': {
      const r = Math.max(1, Math.min(6, Math.round(n('radius', 4))));
      return [recipe('oil-paint-' + r.toString(), pixel.oilPaintFragmentShader(r))];
    }
    default: return [];
  }
}
