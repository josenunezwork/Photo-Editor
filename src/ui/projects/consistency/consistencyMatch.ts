/**
 * Everything a set needs to look alike, as one draft: each photo gets the light, tint, background and framing that bring
 * it to what the set shares (or to the one photo chosen as the pattern). Pure numbers in, one intent out. Color is read
 * from the backdrop alone, so a red product stays red beside a blue one. A photo of another kind is named, never bent.
 */
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { MeasuredPhotoCorrection } from '@/lib/automation/agent/creativePartner/measuredPhotoCorrection';
import type { AskSetBackgroundFillIntent, AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { SetMatchTrait } from '@/lib/automation/agent/creativePartner/setMatchWords';
import type { ConsistencyMeasurement, ConsistencySettings } from '@/lib/library/projectConsistencyStore';
import { MAX_FIX_PHOTOS } from '@/lib/shell/askSetFixRequest';
import { backdropFinding, consistencyNormals, MIN_SET_PHOTOS, tintDistance, type ConsistencyKind, type ConsistencyNormals, type ConsistencyPhoto } from './consistencyFindings';
import { castFor, exposureFor, framing, hex, shapeFrame } from './consistencyFixes';
import { luma, tintOf } from './consistencyMeasurement';

/** Side by side these are the smallest differences a person sees; the check's own bands are wider, as it only warns. */
const SEEN_TINT = 0.008, SEEN_LIGHT = 0.012, SEEN_FILL = 0.08, SEEN_PLACE = 0.028, SEEN_SLOPE = 0.07;
/** A paper this close to the set's in tint and light is brought there by a light and color change; cutting the product out for it does more harm. */
const NEAR_TINT = 0.13, NEAR_LIGHT = 0.16;

export interface SetMatch {
  readonly refIds: readonly string[];
  readonly intent: AskSetCompiledIntent;
  /** Photos of another kind than the set, or with no safe change, and why. */
  readonly leftOut: readonly { readonly refId: string; readonly kind: ConsistencyKind }[];
  /** Photos past one draft's limit, for a second press. */
  readonly later: number;
}
/** `mixed`: the photos share no plain backdrop, so nothing here says what alike would be. `alike`: nothing to change. */
export type SetMatchAnswer = SetMatch | { readonly none: 'mixed' | 'few' | 'alike'; readonly leftOut: SetMatch['leftOut'] };

/**
 * The backdrop most of the photos nearly have, or else the one closest to all of them: always one that a photo really has,
 * as a middle taken channel by channel can be a color that none of them shows.
 */
function agreedBackdrop(photos: readonly ConsistencyPhoto[]): ConsistencyNormals['backdrop'] {
  const colors = photos.flatMap(({ measurement: { kind, backdrop } }) => kind === 'plain' && backdrop ? [backdrop] : []);
  const apart = colors.map(color => colors.map(other => Math.abs(luma(...color) - luma(...other)) + tintDistance(tintOf(color), tintOf(other))));
  const alike = apart.map(row => row.filter(gap => gap < 0.025).length), most = Math.max(0, ...alike);
  const rank = (i: number) => (most > 1 ? alike[i]! * 1000 : 0) - apart[i]!.reduce((sum, gap) => sum + gap, 0);
  return colors[colors.reduce((best, _, i) => rank(i) > rank(best) ? i : best, 0)] ?? null;
}

/**
 * The frame that shows this photo's product as large and in the same place as the set's. The whole photo moves in it, with
 * its own shadow and backdrop; where the frame reaches past the photo, that plain backdrop is carried on.
 */
function frameLike({ width, height, framing: own }: ConsistencyMeasurement, { fill, aspect }: ConsistencyNormals, place: { readonly x: number; readonly y: number }): CreativeAssignmentOperationValueV1 | null {
  if (!own || !fill) return null;
  const scale = own.fill / fill, shape = aspect ?? width / height;
  let w = width * scale, h = height * scale;
  if (w / h > shape) h = w / shape; else w = h * shape;
  const left = Math.round(own.x * width - place.x * w), top = Math.round(own.y * height - place.y * h);
  return { kind: 'crop', leftPixels: left, topPixels: top, rightPixels: width - left - Math.round(w), bottomPixels: height - top - Math.round(h), aspectWidth: 0, aspectHeight: 0 };
}

const middle = (values: readonly number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

interface Change { readonly operations: readonly CreativeAssignmentOperationValueV1[]; readonly fill: AskSetBackgroundFillIntent | null; readonly unable: ConsistencyKind | null }

export function matchSet(photos: readonly ConsistencyPhoto[], target: ConsistencySettings['target'], wants: ReadonlySet<SetMatchTrait>, words: string, summaryLabel: string): SetMatchAnswer {
  const { normals: shared, bands } = consistencyNormals(photos, target);
  if (photos.length < (target.kind === 'photo' ? 2 : MIN_SET_PHOTOS)) return { none: 'few', leftOut: [] };
  const backdrop = target.kind === 'set' ? agreedBackdrop(photos) : shared.backdrop;
  if (shared.backdropKind !== 'plain' || !backdrop) return { none: 'mixed', leftOut: [] };
  const normals: ConsistencyNormals = { ...shared, backdrop, tint: tintOf(backdrop) }, others = photos.filter(photo => target.kind !== 'photo' || photo.refId !== target.refId);
  const plain = others.filter(photo => photo.measurement.kind === 'plain');
  const slope = Math.max(SEEN_SLOPE, middle(plain.map(photo => photo.measurement.uneven ?? 0)) + 0.05);
  const newBackdrop: AskSetBackgroundFillIntent = {
    rgb: backdrop.map(Math.round) as [number, number, number], hex: hex(backdrop), label: 'Matching', transparent: false, frameSubject: false, margin: 0.1, shadow: 'keep',
  };
  // A product turned round sits as far to one side of the middle as its other view sits to the other.
  const aside = target.kind === 'photo' ? Math.abs((normals.center?.x ?? 0.5) - 0.5) : middle(plain.flatMap(({ measurement: { framing: own } }) => own ? [Math.abs(own.x - 0.5)] : []));
  const placeFor = (x: number) => ({ x: x < 0.5 ? 0.5 - aside : 0.5 + aside, y: normals.center?.y ?? 0.5 });
  const misplaced = ({ framing: own }: ConsistencyMeasurement) => own !== null && normals.fill !== null
    && (Math.abs(Math.log(own.fill / normals.fill)) > SEEN_FILL || Math.max(Math.abs(own.x - placeFor(own.x).x), Math.abs(own.y - placeFor(own.x).y)) > SEEN_PLACE);
  const reshaped = (photo: ConsistencyMeasurement) => normals.aspect !== null && Math.abs(Math.log(photo.width / photo.height / normals.aspect)) > 0.01;

  const changeFor = (photo: ConsistencyMeasurement): Change => {
    const own = photo.backdrop, moves = wants.has('size') && !photo.cropped && (misplaced(photo) || reshaped(photo));
    let operations: readonly CreativeAssignmentOperationValueV1[] = [], replace = photo.kind === 'cutout', unable: ConsistencyKind | null = null;
    if (own && photo.kind === 'plain') {
      const found = backdropFinding(photo, normals, bands, false), sloped = photo.uneven !== null && photo.uneven > slope;
      const differs = tintDistance(tintOf(own), tintOf(backdrop)) > SEEN_TINT || Math.abs(luma(...own) - luma(...backdrop)) > SEEN_LIGHT;
      const near = tintDistance(tintOf(own), tintOf(backdrop)) <= NEAR_TINT && Math.abs(luma(...own) - luma(...backdrop)) <= NEAR_LIGHT;
      if ((found === 'background' && !near) || sloped) replace = true;
      else if (differs && wants.has('light')) {
        operations = castFor(photo, normals);
        if (!operations.length) { const light = exposureFor(photo, normals); if (light) operations = [light]; }
        if (!operations.length && found) unable = found;
      } else if (differs && wants.has('background')) replace = true;
      if (replace && !wants.has('background')) { replace = false; if (found) unable = found; }
    }
    // The new backdrop is drawn in the set's own color, so nothing may be laid over it afterwards.
    // Cutting a photo out centers it, so that is done to its frame only where the frame is off as well.
    const frame = replace && moves ? framing(normals, shapeFrame(normals) ?? {}) : null;
    if (replace) return { operations: [], fill: { ...newBackdrop, ...(frame ? { ...frame, preserveBackground: false, rgb: newBackdrop.rgb, hex: newBackdrop.hex, label: newBackdrop.label } : {}) }, unable: null };
    const moved = moves && photo.framing ? frameLike(photo, normals, placeFor(photo.framing.x)) : null;
    return { operations: moved ? [moved, ...operations] : operations, fill: null, unable };
  };

  const photoOperations: Record<string, MeasuredPhotoCorrection> = {}, photoFills: Record<string, AskSetBackgroundFillIntent> = {};
  const changed: string[] = [], leftOut: { refId: string; kind: ConsistencyKind }[] = [];
  for (const { refId, sourceKey, measurement } of others) {
    if (measurement.kind === 'scene') { leftOut.push({ refId, kind: 'scene' }); continue; }
    const { operations, fill, unable } = changeFor(measurement);
    if (unable) leftOut.push({ refId, kind: unable });
    else if (wants.has('size') && measurement.cropped && normals.fill !== null) leftOut.push({ refId, kind: 'cropped' });
    if (!operations.length && !fill) continue;
    if (changed.length < MAX_FIX_PHOTOS) {
      if (operations.length) photoOperations[refId] = { sourceKey, operations };
      if (fill) photoFills[refId] = fill;
    }
    changed.push(refId);
  }
  if (!changed.length) return { none: 'alike', leftOut };
  return {
    refIds: changed.slice(0, MAX_FIX_PHOTOS), later: Math.max(0, changed.length - MAX_FIX_PHOTOS), leftOut,
    intent: {
      originalText: words, summaryLabel, scope: 'selection', subjectFilter: 'all', backgroundFill: null, toneMatch: 'none', referenceLook: null,
      directAdjustmentWords: null, engineStepWords: null, photoOperations, photoFills,
    },
  };
}
