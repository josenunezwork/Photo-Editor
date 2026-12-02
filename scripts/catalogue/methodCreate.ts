import { writeFile } from 'node:fs/promises';
import { encodeReplacementMarkPng } from '@/lib/automation/generalImage/methodBrandMarks';
import {
  GENERAL_IMAGE_METHOD_MARK_LIMITS,
  type GeneralImageMethodLogoCorner,
  type GeneralImageMethodLogos,
} from '@/lib/automation/generalImage/methodRecipeTypes';
import { probeStillLogoHeader } from '@/lib/image/plainPng';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import {
  HAND_BUILT_DEFAULTS,
  HAND_BUILT_MIN_MARGIN,
  HAND_BUILT_MAX_MARGIN,
  handBuiltMethodVersion,
  handBuiltSizeIssue,
  validHandBuiltBackground,
} from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import {
  defaultReplacementSizeForLogo,
  replacementMarkPlacementIssue,
} from '@/ui/projects/project-methods-lazy/projectMethodBrandMarkUi';
import type { Size } from '@/lib/marketplace/types';
import { readRegularMethodFile } from './methodFileIO';

interface CreateMethodFileOptions {
  file: string;
  name: string;
  size: string;
  margin?: string;
  background?: string;
  shadow?: string;
  maxEnlargement?: string;
  whenTooSmall?: string;
  keepSizeMinFill?: string;
  replacement?: string;
  removeLogo: boolean;
  logoCorner?: string;
  logoWidth?: string;
  logoInset?: string;
}

const MARK_LIMITS = GENERAL_IMAGE_METHOD_MARK_LIMITS;
const MAX_LOGO_FILE_BYTES = 20 * 1024 * 1024;

function boundedNumber(value: string | undefined, flag: string, minimum: number, maximum: number, defaultValue?: number) {
  if (value === undefined) return defaultValue;
  const result = Number(value);
  if (!value.trim() || !Number.isFinite(result) || result < minimum || result > maximum) {
    throw new Error(`${flag} must be from ${minimum} to ${maximum}.`);
  }
  return result;
}

function parseCorner(value: string | undefined): GeneralImageMethodLogoCorner {
  if (value === undefined) return 'bottom-right';
  if (value === 'top-left' || value === 'top-right' || value === 'bottom-left' || value === 'bottom-right') return value;
  throw new Error('--logo-corner must be top-left, top-right, bottom-left or bottom-right.');
}

async function resolveLogos(options: CreateMethodFileOptions, target: Size): Promise<GeneralImageMethodLogos> {
  if (options.removeLogo && options.replacement) throw new Error('Choose --remove-logo or --replace-logo.');
  if (!options.replacement) {
    if (options.logoCorner !== undefined || options.logoWidth !== undefined || options.logoInset !== undefined) {
      throw new Error('Logo placement options require --replace-logo.');
    }
    return { policy: options.removeLogo ? 'remove' : 'keep' };
  }
  const corner = parseCorner(options.logoCorner);
  const width = boundedNumber(options.logoWidth, '--logo-width', MARK_LIMITS.minSizeFraction, MARK_LIMITS.maxSizeFraction);
  const inset = boundedNumber(options.logoInset, '--logo-inset', 0, MARK_LIMITS.maxInsetFraction) ?? MARK_LIMITS.defaultInsetFraction;
  const bytes = await readRegularMethodFile(options.replacement, MAX_LOGO_FILE_BYTES);
  const header = probeStillLogoHeader(bytes);
  if (!header.ok || header.format !== 'png' || !canDecodePngWithoutColorConversion(bytes)) {
    throw new Error('--replace-logo requires a still PNG in 8-bit sRGB without a colour transform.');
  }
  if (header.width > MARK_LIMITS.maxDimension || header.height > MARK_LIMITS.maxDimension) {
    throw new Error(`The logo must be at most ${MARK_LIMITS.maxDimension} pixels on each edge.`);
  }
  const pixels = await decodePngPixels(bytes);
  const mark = await encodeReplacementMarkPng({
    width: pixels.width,
    height: pixels.height,
    rgba: pixels.data,
    corner,
    size: width ?? defaultReplacementSizeForLogo(pixels.width, pixels.height, target),
    inset,
  });
  if (replacementMarkPlacementIssue(mark, target)) {
    throw new Error('The logo will not fit that canvas at the chosen width and inset.');
  }
  return { policy: 'replace', mark };
}

export async function createMethodFile(options: CreateMethodFileOptions) {
  if (!options.file.endsWith('.look.json')) throw new Error('--file must end in .look.json.');
  const name = options.name.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 80) throw new Error('--name must contain 1–80 characters.');
  const sizeMatch = /^(\d+)x(\d+)$/.exec(options.size);
  const size = { width: Number(sizeMatch?.[1]), height: Number(sizeMatch?.[2]) };
  if (handBuiltSizeIssue(size)) throw new Error('--size needs supported dimensions in WIDTHxHEIGHT form.');
  const margin = boundedNumber(options.margin, '--margin', HAND_BUILT_MIN_MARGIN, HAND_BUILT_MAX_MARGIN) ?? HAND_BUILT_DEFAULTS.margin;
  const background = options.background ?? HAND_BUILT_DEFAULTS.background;
  if (!validHandBuiltBackground(background)) throw new Error('--background must be a #RRGGBB colour.');
  const shadow = options.shadow ?? HAND_BUILT_DEFAULTS.shadow;
  if (shadow !== 'keep' && shadow !== 'remove') throw new Error('--shadow must be keep or remove.');
  const maxEnlargement = boundedNumber(options.maxEnlargement, '--max-enlargement', MARK_LIMITS.minEnlargement, MARK_LIMITS.maxEnlargement);
  const { whenTooSmall } = options;
  if (whenTooSmall !== undefined && whenTooSmall !== 'needs-check' && whenTooSmall !== 'keep-size') {
    throw new Error('--when-too-small must be needs-check or keep-size.');
  }
  const keepSizeMinFill = boundedNumber(options.keepSizeMinFill, '--keep-size-min-fill',
    MARK_LIMITS.minKeepSizeMinFill, MARK_LIMITS.maxKeepSizeMinFill);
  const logos = await resolveLogos(options, size);
  const { definition, contentDigest } = await handBuiltMethodVersion({
    name, request: '', size, margin, background, shadow, maxEnlargement, whenTooSmall, keepSizeMinFill, logos,
  });
  await writeFile(options.file, JSON.stringify(definition, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { file: options.file, methodDigest: contentDigest };
}
