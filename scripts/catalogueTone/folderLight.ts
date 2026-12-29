/**
 * The light of a folder, evened out as the app does it for a project (the same measure, the same rule): the photo that is
 * off is brought to the others, and one that already looks like them is not touched. A photo far off is changed as well,
 * and named, as a person should look at it.
 */
import type { CreativeAssignmentOperationValueV1 as Operation } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { TonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import type { ConsistencyMeasurement } from '@/lib/library/projectConsistencyStore';
import { matchSet } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMatch';
import { isTextPhoto, measureConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement';

export type LightReason = 'far-from-the-set' | 'no-plain-backdrop' | 'another-backdrop' | 'limited-by-policy' | 'would-wash-out' | 'text-page';
export interface PhotoLight { readonly operations: readonly Operation[]; readonly look: LightReason | null }

/** Half a stop, or a cast as strong as a room lamp's: past this a person looks at the photo once. */
const FAR_MILLI_EV = 500, FAR_CAST_PERMILLE = 150;

export function measureLight(source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }): ConsistencyMeasurement {
  const fine = downsamplePixelBuffer({ width: source.width, height: source.height, data: source.rgba }, 640);
  return measureConsistencyPhoto(fine, downsamplePixelBuffer(fine, 320), source.width, source.height);
}

/** The check that `measureLight` and `catalogue:one-shape` make, for runs that do not compare the photos with each other. */
export const showsTextPage = (source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }): boolean =>
  isTextPhoto(downsamplePixelBuffer({ width: source.width, height: source.height, data: source.rgba }, 640));

function within(operations: readonly Operation[], { allowed, caps }: TonePolicy): readonly Operation[] {
  const to = (value: number, cap: number) => Math.max(-cap, Math.min(cap, value));
  return operations.flatMap((op): Operation[] => {
    if (op.kind === 'exposure') return allowed.exposure && caps.exposure ? [{ ...op, exposureMilliEv: to(op.exposureMilliEv, caps.exposure) }] : [];
    if (op.kind === 'curves') {
      // The curve stands for a light its photo could not take whole: the same cap holds, read at middle gray.
      const share = Math.min(1, 500 * (2 ** (caps.exposure / 2200) - 1) / Math.max(1, op.midPermille)), part = (value: number) => Math.round(value * share);
      return allowed.exposure && caps.exposure ? [share < 1 ? { ...op, toePermille: part(op.toePermille), midPermille: part(op.midPermille), shoulderPermille: part(op.shoulderPermille) } : op] : [];
    }
    if (op.kind === 'temperature') return allowed.whiteBalance && caps.whiteBalance ? [{ ...op, temperaturePermille: to(op.temperaturePermille, caps.whiteBalance), tintPermille: to(op.tintPermille, caps.whiteBalance) }] : [];
    if (op.kind === 'brightness-contrast') return allowed.contrast && caps.contrast ? [{ ...op, brightnessPermille: to(op.brightnessPermille, caps.contrast), contrastPermille: to(op.contrastPermille, caps.contrast) }] : [];
    if (op.kind === 'vibrance') return allowed.vibrance && caps.vibrance ? [{ ...op, vibrancePermille: to(op.vibrancePermille, caps.vibrance), saturationPermille: to(op.saturationPermille, caps.vibrance) }] : [];
    return [];
  });
}

/** What to do with each photo, by id; null where the photos are too few or have no backdrop in common to go by. */
export function folderLight(photos: readonly { readonly id: string; readonly measurement: ConsistencyMeasurement }[], policy: TonePolicy | null): ReadonlyMap<string, PhotoLight> | null {
  const match = matchSet(photos.map(({ id, measurement }) => ({ refId: id, sourceKey: id, measurement })), { kind: 'set' }, new Set(['light']), '', '', true);
  if ('none' in match && match.none !== 'alike') return null;
  // Left as it is: its light is past what may be changed safely, or its backdrop is another one.
  const left = new Map(match.leftOut.filter(({ kind }) => kind !== 'cropped').map(({ refId, kind }) => [refId, kind === 'text' ? 'text-page' : kind === 'pale' ? 'would-wash-out' : kind === 'background' ? 'another-backdrop' : 'far-from-the-set'] as const));
  return new Map(photos.map(({ id, measurement }) => {
    const wanted = 'none' in match ? [] : match.intent.photoOperations?.[id]?.operations ?? [], operations = policy ? within(wanted, policy) : wanted;
    const far = operations.some(op => op.kind === 'exposure' ? Math.abs(op.exposureMilliEv) > FAR_MILLI_EV : op.kind === 'temperature' && Math.max(Math.abs(op.temperaturePermille), Math.abs(op.tintPermille)) > FAR_CAST_PERMILLE);
    const look = measurement.text ? 'text-page' : measurement.kind !== 'plain' ? 'no-plain-backdrop' : JSON.stringify(operations) !== JSON.stringify(wanted) ? 'limited-by-policy' : left.get(id) ?? (far ? 'far-from-the-set' : null);
    return [id, { operations, look }] as const;
  }));
}
