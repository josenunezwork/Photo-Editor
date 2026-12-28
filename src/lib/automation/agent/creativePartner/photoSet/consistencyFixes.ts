/**
 * The on-device change that would bring a group to the set's normal, as a set draft: per-photo light and color values
 * from the measurements, or one background or framing change for the group. Nothing here runs or keeps anything, and
 * no intent ever names engine work. A photo no safe change can bring into line is left out, and said.
 */
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import {
  MAX_MEASURED_MILLI_EV, MAX_MEASURED_TEMPERATURE_PERMILLE, MAX_MEASURED_TINT_PERMILLE, type MeasuredPhotoCorrection,
} from '@/lib/automation/agent/creativePartner/measuredPhotoCorrection';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import type { AskSetBackgroundFillIntent, AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { ConsistencyMeasurement } from '@/lib/library/projectConsistencyStore';
import { MAX_FIX_PHOTOS } from '@/lib/shell/askSetFixRequest';
import { luma } from './consistencyMeasurement';
import { photoLight, type ConsistencyKind, type ConsistencyNormals, type ConsistencyPhoto } from './consistencyFindings';
import { holdLight } from './paleParts';

type Rgb = readonly [number, number, number];

const linear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const MAX_TINT = MAX_MEASURED_TINT_PERMILLE / 1000;
const MAX_TEMPERATURE = MAX_MEASURED_TEMPERATURE_PERMILLE / 1000;
const MAX_FRAME_EDGE = 4096;
const MAX_FRAME_PIXELS = 4_194_304;

export function exposureFor(photo: ConsistencyMeasurement, normals: ConsistencyNormals, backdrop = photo.backdrop): CreativeAssignmentOperationValueV1 | null {
  const from = backdrop && normals.backdrop ? luma(...backdrop) : photoLight(photo);
  const to = photo.backdrop && normals.backdrop ? luma(...normals.backdrop) : normals.light;
  if (to === null || from <= 0.01) return null;
  const exposureMilliEv = Math.round(Math.log2(linear(to) / linear(from)) * 1000);
  return Math.abs(exposureMilliEv) >= 20 && Math.abs(exposureMilliEv) <= MAX_MEASURED_MILLI_EV ? { kind: 'exposure', exposureMilliEv } : null;
}

/**
 * The temperature and tint that carry `from`'s channel ratios to `to`'s. The editor scales sRGB values by
 * r = 1 + .3t + .06n, g = 1 - .12n, b = 1 - .3t + .06n, so the two wanted ratios r/g and b/g give t and n directly.
 */
export function castCorrection(from: Rgb, to: Rgb): CreativeAssignmentOperationValueV1 | null {
  if (Math.min(...from, ...to) < 8) return null;
  const red = to[0] / to[1] * from[1] / from[0], blue = to[2] / to[1] * from[1] / from[2];
  const tint = (red + blue - 2) / (0.12 * (1 + red + blue));
  const temperature = (red - blue) * (1 - 0.12 * tint) / 0.6;
  // A little past the reach is still the right direction and lands inside the band; far past it is not a fix.
  if (Math.abs(tint) > MAX_TINT * 1.8 || Math.abs(temperature) > MAX_TEMPERATURE) return null;
  const tintPermille = Math.round(Math.max(-MAX_TINT, Math.min(MAX_TINT, tint)) * 1000) || 0;
  const temperaturePermille = Math.round(temperature * 1000) || 0;
  // A few thousandths are the rounding of the measured backdrop. They change no pixel, and Keep refuses a draft that holds one.
  return Math.max(Math.abs(tintPermille), Math.abs(temperaturePermille)) >= 6 ? { kind: 'temperature', temperaturePermille, tintPermille } : null;
}

/** A gray with the given tint, for a scene that has no backdrop color to read. */
function tintedGray({ warm, green }: { warm: number; green: number }): Rgb {
  const g = 0.6 + green * 0.4;
  return [(g - green * 0.6 + warm * 0.3) * 255, g * 255, (g - green * 0.6 - warm * 0.3) * 255];
}

/** Color first, then the light that taking a tint out costs, so a yellow photo does not come back gray. */
export function castFor(photo: ConsistencyMeasurement, normals: ConsistencyNormals): readonly CreativeAssignmentOperationValueV1[] {
  if (photo.backdrop && normals.backdrop) {
    const cast = castCorrection(photo.backdrop, normals.backdrop);
    if (cast?.kind !== 'temperature') return [];
    const t = cast.temperaturePermille / 1000, n = cast.tintPermille / 1000, [r, g, b] = photo.backdrop;
    const light = exposureFor(photo, normals, [r * (1 + 0.3 * t + 0.06 * n), g * (1 - 0.12 * n), b * (1 - 0.3 * t + 0.06 * n)]);
    return light ? [cast, light] : [cast];
  }
  const cast = photo.neutral && normals.tint ? castCorrection(tintedGray(photo.neutral), tintedGray(normals.tint)) : null;
  return cast ? [cast] : [];
}

export const hex = (rgb: Rgb) => `#${rgb.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;

export function framing(normals: ConsistencyNormals, extra: Partial<AskSetBackgroundFillIntent> = {}): AskSetBackgroundFillIntent | null {
  if (normals.fill === null) return null;
  return {
    rgb: [255, 255, 255], hex: '#ffffff', label: SET_FRAMING_COPY.existingBackground, transparent: false, shadow: 'keep',
    preserveBackground: true, frameSubject: true, frameToShorterSide: true,
    margin: (1 - Math.min(0.95, Math.max(0.3, normals.fill))) / 2, ...extra,
  };
}

export function shapeFrame(normals: ConsistencyNormals): Partial<AskSetBackgroundFillIntent> | null {
  if (normals.aspect === null || !normals.size) return null;
  if (Math.abs(Math.log(normals.aspect)) < 0.01) return { frameShape: 'square' };
  const { width, height } = normals.size;
  const scale = Math.min(1, MAX_FRAME_EDGE / Math.max(width, height), Math.sqrt(MAX_FRAME_PIXELS / (width * height)));
  return { frameSize: { width: Math.floor(width * scale), height: Math.floor(height * scale) } };
}

function backgroundFillFor(kind: ConsistencyKind, normals: ConsistencyNormals): AskSetBackgroundFillIntent | null {
  if (kind === 'background' || kind === 'uneven' || kind === 'cutout') {
    if (!normals.backdrop) return null;
    const rgb = normals.backdrop.map(Math.round) as [number, number, number];
    return { rgb, hex: hex(rgb), label: hex(rgb), transparent: false, frameSubject: false, margin: 0.1, shadow: 'keep' };
  }
  if (kind === 'small' || kind === 'large' || kind === 'off-center') return framing(normals);
  if (kind === 'shape') { const frame = shapeFrame(normals); return frame && framing(normals, frame); }
  return null;
}

export interface ConsistencyFix {
  readonly refIds: readonly string[];
  readonly intent: AskSetCompiledIntent;
  /** Photos of the group with no safe on-device change. */
  readonly cannot: number;
  /** Photos past one set's limit, for a second press. */
  readonly later: number;
}

export function consistencyFix(kind: ConsistencyKind, photos: readonly ConsistencyPhoto[], normals: ConsistencyNormals, words: string): ConsistencyFix | null {
  const base = {
    originalText: words, summaryLabel: words, scope: 'selection', subjectFilter: 'all', backgroundFill: null, toneMatch: 'none',
    referenceLook: null, directAdjustmentWords: null, engineStepWords: null,
  } satisfies AskSetCompiledIntent;
  const light = kind === 'darker' || kind === 'brighter', cast = kind === 'warm' || kind === 'cool' || kind === 'green' || kind === 'pink';
  if (light || cast) {
    const operations: Record<string, MeasuredPhotoCorrection> = {};
    for (const { refId, sourceKey, measurement } of photos) {
      const exposure = light ? exposureFor(measurement, normals) : null;
      const { operations: change } = holdLight(measurement, light ? exposure ? [exposure] : [] : castFor(measurement, normals));
      if (change.length) operations[refId] = { sourceKey, operations: change };
    }
    const able = Object.keys(operations), refIds = able.slice(0, MAX_FIX_PHOTOS);
    if (!refIds.length) return null;
    return { refIds, intent: { ...base, photoOperations: operations }, cannot: photos.length - able.length, later: able.length - refIds.length };
  }
  const backgroundFill = backgroundFillFor(kind, normals);
  if (!backgroundFill) return null;
  // A framing change needs the whole product and a quiet backdrop to work from; the draft would only refuse.
  const able = photos.filter(({ measurement }) => backgroundFill.frameSubject ? !measurement.cropped && measurement.framing && measurement.kind === 'plain' : true);
  const refIds = able.slice(0, MAX_FIX_PHOTOS).map(photo => photo.refId);
  return refIds.length ? { refIds, intent: { ...base, backgroundFill }, cannot: photos.length - able.length, later: able.length - refIds.length } : null;
}
