/**
 * The role atlas of one recorded step (plan rec-automate, rec-wire follow-up 4): which parts of the photo are the
 * product, the background and the whole frame, read from the pixels of the document just before the step. On
 * device and pure; no model. A photo without a light, even backdrop gets the whole frame only, so role rules stay
 * off there and selection, canvas and text rules still work.
 */

import { analyseLightBackground, lightBackgroundSubjectMask } from '@/lib/automation/agent/creativePartner/lightBackground';
import type { PartAtlas, PartRef, PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';

export interface RecordedRoleMaskV1 {
  /** A part id `partToSymbolicRole` understands: 'subject', 'backdrop', 'whole-photo', … */
  readonly id: string;
  /** One byte per pixel, 0..255, `width × height`. */
  readonly alpha: Uint8Array;
  readonly reliable: boolean;
}

export interface RecordedRoleSampleV1 {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

function crop(alpha: Uint8Array, width: number, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(Math.max(0, roi.width) * Math.max(0, roi.height));
  for (let y = 0; y < roi.height; y += 1) {
    const start = (roi.y + y) * width + roi.x;
    out.set(alpha.subarray(start, start + roi.width), y * roi.width);
  }
  return out;
}

/** A read-only atlas over already-computed masks; working and native grids are the same size. */
export function recordedRoleAtlasFromMasksV1(width: number, height: number, parts: readonly RecordedRoleMaskV1[]): PartAtlas {
  const byId = new Map(parts.filter((part) => part.alpha.length === width * height).map((part) => [part.id, part]));
  const find = (ref: PartRef) => ('part' in ref ? byId.get(ref.part) : undefined);
  const size = Object.freeze({ width, height });
  return Object.freeze({
    workingSize: size,
    nativeSize: size,
    getMask(ref: PartRef, _grid: unknown, roi?: PixelRect) {
      const part = find(ref);
      if (!part) return null;
      return roi ? crop(part.alpha, width, roi) : part.alpha;
    },
    isReliable: (ref: PartRef) => find(ref)?.reliable ?? false,
    listPicks: () => [],
    listParts: () => [...byId.keys()],
  });
}

/** Whole frame always; product and background when the photo has a light, even backdrop around the product. */
export function recordedRoleAtlasFromPixelsV1(sample: RecordedRoleSampleV1): PartAtlas {
  const { width, height } = sample;
  const parts: RecordedRoleMaskV1[] = [{ id: 'whole-photo', alpha: new Uint8Array(width * height).fill(255), reliable: true }];
  const reference = analyseLightBackground(sample);
  if (reference) {
    const subject = lightBackgroundSubjectMask(sample, reference).alpha;
    let covered = 0;
    for (const value of subject) if (value >= 128) covered += 1;
    // Nothing (or everything) left after the flood is not a product on a backdrop.
    if (covered > 0 && covered < subject.length) {
      parts.push({ id: 'subject', alpha: subject, reliable: true });
      parts.push({ id: 'backdrop', alpha: subject.map((value) => 255 - value), reliable: true });
    }
  }
  return recordedRoleAtlasFromMasksV1(width, height, parts);
}
