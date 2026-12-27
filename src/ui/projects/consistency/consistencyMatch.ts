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
const SEEN_TINT = 0.008, SEEN_LIGHT = 0.012, SEEN_FILL = 0.03, SEEN_PLACE = 0.015, SEEN_SLOPE = 0.07;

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
  const misplaced = (photo: ConsistencyMeasurement, wanted: Pick<ConsistencyNormals, 'fill' | 'center'>) => photo.framing !== null && wanted.fill !== null
    && (Math.abs(photo.framing.fill - wanted.fill) > SEEN_FILL
      || (wanted.center !== null && Math.max(Math.abs(photo.framing.x - wanted.center.x), Math.abs(photo.framing.y - wanted.center.y)) > SEEN_PLACE));
  const reshaped = (photo: ConsistencyMeasurement) => normals.aspect !== null && Math.abs(Math.log(photo.width / photo.height / normals.aspect)) > 0.01;
  // Reframing always centers. Where one photo needs it, those that share another place are centered with it, or they would now differ.
  const reframes = wants.has('size') && normals.fill !== null && plain.some(photo => !photo.measurement.cropped && (misplaced(photo.measurement, normals) || reshaped(photo.measurement)));
  const centered = { fill: normals.fill, center: { x: 0.5, y: 0.5 } };

  const changeFor = (photo: ConsistencyMeasurement): Change => {
    const own = photo.backdrop, frame = reframes && !photo.cropped && (misplaced(photo, centered) || reshaped(photo)) ? framing(normals, shapeFrame(normals) ?? {}) : null;
    let operations: readonly CreativeAssignmentOperationValueV1[] = [], replace = photo.kind === 'cutout', unable: ConsistencyKind | null = null;
    if (own && photo.kind === 'plain') {
      const found = backdropFinding(photo, normals, bands, false), sloped = photo.uneven !== null && photo.uneven > slope;
      const differs = tintDistance(tintOf(own), tintOf(backdrop)) > SEEN_TINT || Math.abs(luma(...own) - luma(...backdrop)) > SEEN_LIGHT;
      if (found === 'background' || sloped) replace = true;
      else if (differs && wants.has('light')) {
        operations = castFor(photo, normals);
        if (!operations.length) { const light = exposureFor(photo, normals); if (light) operations = [light]; }
        if (!operations.length && found) unable = found;
      } else if (differs && wants.has('background')) replace = true;
      if (replace && !wants.has('background')) { replace = false; if (found) unable = found; }
    }
    // The new backdrop is drawn in the set's own color, so nothing may be laid over it afterwards.
    if (replace) return { operations: [], fill: { ...newBackdrop, ...(frame ? { ...frame, preserveBackground: false, rgb: newBackdrop.rgb, hex: newBackdrop.hex, label: newBackdrop.label } : {}) }, unable: null };
    return { operations, fill: frame, unable };
  };

  const photoOperations: Record<string, MeasuredPhotoCorrection> = {}, photoFills: Record<string, AskSetBackgroundFillIntent> = {};
  const changed: string[] = [], leftOut: { refId: string; kind: ConsistencyKind }[] = [];
  for (const { refId, sourceKey, measurement } of others) {
    if (measurement.kind === 'scene') { leftOut.push({ refId, kind: 'scene' }); continue; }
    const { operations, fill, unable } = changeFor(measurement);
    if (unable) leftOut.push({ refId, kind: unable });
    else if (reframes && measurement.cropped) leftOut.push({ refId, kind: 'cropped' });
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
