// The damage check and the plain answer catalogue:fix gives for each photo.
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';

import type { DecodedSource } from '../marketplaceBatch/decode';
import type { TriagePhoto } from './batchTriage';
import type { correct } from './consistency';
import type { ConsistencyMarkEvidence } from './consistencyMarks';
import { findPhotoDamage, type PhotoDamage, type PhotoVerdict } from './photoDamage';

type Correction = ReturnType<typeof correct>;

/** Joins the resume key, so a resumed run does not reuse a photo corrected before it was checked. */
export const DAMAGE_CHECK_REVISION = 'photo-damage-v1';

export function findFixDamage(source: DecodedSource, { image, operations, grades }: Correction, marks: readonly ConsistencyMarkEvidence[] = []): PhotoDamage[] {
  if (!image) return [];
  const { scale, translateX, translateY } = operations.transform;
  return findPhotoDamage({
    source, result: { ...image.size, rgba: image.rgba }, transform: operations.transform,
    ...(operations.background.startsWith('#') ? { background: parseHexBackgroundColor(operations.background) } : {}),
    backdropKept: !grades.background.applied,
    drawnShadow: operations.shadow === 'rebuild' ? true : null,
    // A corner mark is lifted off the photo and put back at its own size, so it differs on purpose at both places.
    ignore: marks.flatMap(mark => [mark.paddedBox, ...(mark.targetBox ? [{
      x: (mark.targetBox.x - translateX) / scale, y: (mark.targetBox.y - translateY) / scale, width: mark.targetBox.width / scale, height: mark.targetBox.height / scale,
    }] : [])]),
  });
}

/** Damage outranks every other state; a photo without a corrected file is held; the rest follows triage. */
export function fixVerdict({ status, reasons }: Pick<TriagePhoto, 'status' | 'reasons'>, damage: readonly PhotoDamage[] = []): { verdict: PhotoVerdict; reason: string | null } {
  if (damage.length) return { verdict: 'held', reason: [...new Set(damage.map(item => item.reason))].join('; ') };
  if (status === 'completed') return { verdict: 'pass', reason: null };
  return { verdict: status === 'failed' || status === 'abstained' ? 'held' : 'look', reason: reasons.join('; ') || 'Needs a look' };
}
