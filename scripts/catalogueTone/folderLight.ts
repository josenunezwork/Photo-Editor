import type { CreativeAssignmentOperationValueV1 as Operation } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { TonePolicy } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import type { ConsistencyMeasurement } from '@/lib/library/projectConsistencyStore';
import { matchSet } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMatch';
import { isTextPhoto, measureConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement';

export type LightReason = 'far-from-the-set' | 'no-plain-backdrop' | 'another-backdrop' | 'limited-by-policy' | 'would-wash-out' | 'text-page';
export interface PhotoLight { readonly operations: readonly Operation[]; readonly look: LightReason | null }

const FAR_MILLI_EV = 500, FAR_CAST_PERMILLE = 150;

export function measureLight(source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }): ConsistencyMeasurement {
  const fine = downsamplePixelBuffer({ width: source.width, height: source.height, data: source.rgba }, 640);
  return measureConsistencyPhoto(fine, downsamplePixelBuffer(fine, 320), source.width, source.height);
}

export const showsTextPage = (source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }): boolean =>
  isTextPhoto(downsamplePixelBuffer({ width: source.width, height: source.height, data: source.rgba }, 640));

function within(operations: readonly Operation[], { allowed, caps }: TonePolicy): readonly Operation[] {
  const to = (value: number, cap: number) => Math.max(-cap, Math.min(cap, value));
  return operations.flatMap((op): Operation[] => {
    if (op.kind === 'exposure') return allowed.exposure && caps.exposure ? [{ ...op, exposureMilliEv: to(op.exposureMilliEv, caps.exposure) }] : [];
    if (op.kind === 'curves') {
      const share = Math.min(1, 500 * (2 ** (caps.exposure / 2200) - 1) / Math.max(1, op.midPermille)), part = (value: number) => Math.round(value * share);
      return allowed.exposure && caps.exposure ? [share < 1 ? { ...op, toePermille: part(op.toePermille), midPermille: part(op.midPermille), shoulderPermille: part(op.shoulderPermille) } : op] : [];
    }
    if (op.kind === 'temperature') return allowed.whiteBalance && caps.whiteBalance ? [{ ...op, temperaturePermille: to(op.temperaturePermille, caps.whiteBalance), tintPermille: to(op.tintPermille, caps.whiteBalance) }] : [];
    if (op.kind === 'brightness-contrast') return allowed.contrast && caps.contrast ? [{ ...op, brightnessPermille: to(op.brightnessPermille, caps.contrast), contrastPermille: to(op.contrastPermille, caps.contrast) }] : [];
    if (op.kind === 'vibrance') return allowed.vibrance && caps.vibrance ? [{ ...op, vibrancePermille: to(op.vibrancePermille, caps.vibrance), saturationPermille: to(op.saturationPermille, caps.vibrance) }] : [];
    return [];
  });
}

export function folderLight(photos: readonly { readonly id: string; readonly measurement: ConsistencyMeasurement }[], policy: TonePolicy | null): ReadonlyMap<string, PhotoLight> | null {
  const match = matchSet(photos.map(({ id, measurement }) => ({ refId: id, sourceKey: id, measurement })), { kind: 'set' }, new Set(['light']), '', '', true);
  if ('none' in match && match.none !== 'alike') return null;
  const left = new Map(match.leftOut.filter(({ kind }) => kind !== 'cropped').map(({ refId, kind }) => [refId, kind === 'text' ? 'text-page' : kind === 'pale' ? 'would-wash-out' : kind === 'background' ? 'another-backdrop' : 'far-from-the-set'] as const));
  return new Map(photos.map(({ id, measurement }) => {
    const wanted = 'none' in match ? [] : match.intent.photoOperations?.[id]?.operations ?? [], operations = policy ? within(wanted, policy) : wanted;
    const far = operations.some(op => op.kind === 'exposure' ? Math.abs(op.exposureMilliEv) > FAR_MILLI_EV : op.kind === 'temperature' && Math.max(Math.abs(op.temperaturePermille), Math.abs(op.tintPermille)) > FAR_CAST_PERMILLE);
    const look = measurement.text ? 'text-page' : measurement.kind !== 'plain' ? 'no-plain-backdrop' : JSON.stringify(operations) !== JSON.stringify(wanted) ? 'limited-by-policy' : left.get(id) ?? (far ? 'far-from-the-set' : null);
    return [id, { operations, look }] as const;
  }));
}
