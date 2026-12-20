import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { prepareBrandMark, type BrandMarkPlacementKind } from '@/lib/automation/generalImage/logoPlacement';
import { encodeReplacementMarkPng } from '@/lib/automation/generalImage/methodBrandMarks';
import type { LocalProjectReferenceTone } from '@/lib/automation/generalImage/methodLocalRunner';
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
  decodeReplacementLogoFile,
  defaultReplacementSizeForLogo,
  replacementMarkPlacementIssue,
} from '@/ui/projects/project-methods-lazy/projectMethodBrandMarkUi';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import type { Size } from '@/lib/marketplace/types';
import type { DecodeResult } from '../marketplaceBatch/decode';
import { readRegularMethodFile } from './methodFileIO';

interface CreateMethodFileOptions {
  file: string;
  name: string;
  size: string;
  margin?: string;
  background?: string;
  shadow?: string;
  referencePhoto?: string;
  leaveOutMarginMarks?: string;
  maxEnlargement?: string;
  whenTooSmall?: string;
  keepSizeMinFill?: string;
  anchorClipped?: boolean;
  replacement?: string;
  removeLogo: boolean;
  logoCorner?: string;
  logoWidth?: string;
  logoInset?: string;
  logoPlacement?: string;
}

const MARK_LIMITS = GENERAL_IMAGE_METHOD_MARK_LIMITS;
const MAX_LOGO_FILE_BYTES = 20 * 1024 * 1024;
const MAX_REFERENCE_PHOTO_BYTES = 128 * 1024 * 1024;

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

function parsePlacement(value: string | undefined): 'legacy' | BrandMarkPlacementKind | undefined {
  if (value === undefined || value === 'legacy' || value === 'canvas-anchor' || value === 'surface-quad') return value;
  throw new Error('--logo-placement must be legacy, canvas-anchor or surface-quad.');
}

interface ResolvedLogos {
  readonly logos: GeneralImageMethodLogos;
  /** True when an opaque logo stayed on legacy placement because no placement was requested. */
  readonly opaqueLogoKeptLegacy?: true;
}

async function resolveLogos(options: CreateMethodFileOptions, target: Size): Promise<ResolvedLogos> {
  if (options.removeLogo && options.replacement) throw new Error('Choose --remove-logo or --replace-logo.');
  if (!options.replacement) {
    if (options.logoCorner !== undefined || options.logoWidth !== undefined || options.logoInset !== undefined
      || options.logoPlacement !== undefined) {
      throw new Error('Logo placement options require --replace-logo.');
    }
    return { logos: { policy: options.removeLogo ? 'remove' : 'keep' } };
  }
  const requested = parsePlacement(options.logoPlacement);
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
  // Authored transparency means the file's edges are padding, not artwork, so the ink is what gets placed.
  // An opaque badge's fill may be artwork, so it is only keyed out when someone asks for a measured placement.
  const transparent = pixels.data.some((value, index) => index % 4 === 3 && value < 255);
  const placement = requested === 'legacy' ? undefined : requested ?? (transparent ? 'canvas-anchor' : undefined);
  if (!placement) {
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
    return { logos: { policy: 'replace', mark }, ...(requested === undefined ? { opaqueLogoKeptLegacy: true as const } : {}) };
  }
  // The editor's logo intake keys, trims and sizes measured placements, so both surfaces store the same mark.
  const decoded = await decodeReplacementLogoFile(new File([Uint8Array.from(bytes)], 'logo.png', { type: 'image/png' }), {
    corner, placement, ...(width !== undefined ? { size: width } : {}), inset, targetSize: target,
  });
  if (!decoded.ok) throw new Error(decoded.message);
  // The runner places the trimmed ink, so the fit is checked at that size rather than the padded file's.
  const ink = prepareBrandMark({ width: decoded.pixels.width, height: decoded.pixels.height, data: decoded.pixels.rgba });
  if (!ink) throw new Error(PROJECT_METHODS_COPY.logoMatteError);
  if (replacementMarkPlacementIssue({ ...decoded.mark, width: ink.width, height: ink.height }, target)) {
    throw new Error('The logo will not fit that canvas at the chosen width and inset.');
  }
  return { logos: { policy: 'replace', mark: decoded.mark } };
}

async function resolveReferenceTone(path: string): Promise<LocalProjectReferenceTone> {
  const bytes = await readRegularMethodFile(path, MAX_REFERENCE_PHOTO_BYTES);
  const { decodeSourceSrgb, BrowserColorDecoderUnavailableError } = await import('../marketplaceBatch/decode');
  let decoded: DecodeResult;
  try {
    decoded = await decodeSourceSrgb(bytes);
  } catch (error) {
    if (error instanceof BrowserColorDecoderUnavailableError) {
      throw new Error('--reference-photo could not be decoded because colour-managed intake is unavailable.');
    }
    throw error;
  }
  if (!decoded.ok) throw new Error(`--reference-photo could not be decoded (${decoded.reason}).`);

  const { source } = decoded;
  const originalByteDigest = createHash('sha256').update(bytes).digest('hex');
  const { measureLocalProjectReferenceTone } = await import('@/lib/automation/generalImage/methodLocalRunner');
  const referenceTone = await measureLocalProjectReferenceTone('reference', {
    width: source.width, height: source.height, rgba: source.rgba,
    identity: originalByteDigest, revision: originalByteDigest, originalByteDigest, originalByteLength: bytes.byteLength,
    ...(source.colorProfile ? { originalProfile: source.colorProfile } : {}),
    decoder: source.colorProfile ? 'marketplace-colour-managed-srgb-v1' : 'marketplace-srgb-v1',
    orientation: source.orientation, profile: 'srgb',
  });
  if (!referenceTone) throw new Error('--reference-photo needs one whole product on a plain background.');
  return referenceTone;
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
  if (shadow !== 'keep' && shadow !== 'remove' && shadow !== 'add') throw new Error('--shadow must be keep, remove or add.');
  const maxEnlargement = boundedNumber(options.maxEnlargement, '--max-enlargement', MARK_LIMITS.minEnlargement, MARK_LIMITS.maxEnlargement);
  const { whenTooSmall } = options;
  if (whenTooSmall !== undefined && whenTooSmall !== 'needs-check' && whenTooSmall !== 'keep-size') {
    throw new Error('--when-too-small must be needs-check or keep-size.');
  }
  const keepSizeMinFill = boundedNumber(options.keepSizeMinFill, '--keep-size-min-fill',
    MARK_LIMITS.minKeepSizeMinFill, MARK_LIMITS.maxKeepSizeMinFill)
    ?? (whenTooSmall === 'keep-size' ? 0.9 : undefined);
  const { logos, opaqueLogoKeptLegacy } = await resolveLogos(options, size);
  const referenceTone = options.referencePhoto === undefined ? undefined : await resolveReferenceTone(options.referencePhoto);
  const marginText = options.leaveOutMarginMarks === undefined ? undefined
    : await (await import('./methodMarginMarks')).readMethodMarginMarks(options.leaveOutMarginMarks);
  const { definition, contentDigest } = await handBuiltMethodVersion({
    name, request: '', size, margin, background, shadow, maxEnlargement, whenTooSmall, keepSizeMinFill,
    ...(options.anchorClipped ? { anchorClipped: true } : {}),
    logos, referenceTone, marginText,
  });
  await writeFile(options.file, JSON.stringify(definition, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return {
    file: options.file, methodDigest: contentDigest,
    ...(opaqueLogoKeptLegacy ? { opaqueLogoKeptLegacy } : {}),
    ...(referenceTone ? { referenceTone: {
      luminance: referenceTone.tone.luminance,
      whiteBalance: referenceTone.tone.linearRgb ? 'measured' : 'exposure-only',
    } } : {}),
  };
}
