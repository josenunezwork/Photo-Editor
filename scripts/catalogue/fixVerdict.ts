// The damage check and the plain answer catalogue:fix gives for each photo.
import type { RunFinding } from '@/lib/run/contract';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';

import type { DecodedSource } from '../marketplaceBatch/decode';
import type { TriagePhoto } from './batchTriage';
import { CONSISTENCY_CLEAN_SOURCE_SUFFIX, CONSISTENCY_ENLARGEMENT_MAX, needsPerson, type correct, type Finding } from './consistency';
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

export interface FixEvidence {
  readonly damage?: readonly PhotoDamage[];
  readonly withheld?: readonly string[];
  readonly marks?: readonly ConsistencyMarkEvidence[];
  readonly enlargement?: number;
  /** Why the photo's approved view does not count. */
  readonly view?: string;
  readonly conflicts?: readonly string[];
  readonly flags: readonly Finding[];
}

/**
 * Everything said about one corrected photo. `deciding` has the reasons that made it held or a photo to look at, in the order
 * they weigh, with their places; `leftAlone` only says what was not matched in light and color.
 */
export function fixFindings({ damage = [], withheld = [], marks = [], enlargement, view, conflicts = [], flags }: FixEvidence): { deciding: (RunFinding & { readonly text: string })[]; leftAlone: string[] } {
  const said = (text: string): RunFinding & { text: string } => ({ reason: text, text });
  const open = withheld.filter(needsPerson), tooSmall = (reason: string) => reason.endsWith(CONSISTENCY_CLEAN_SOURCE_SUFFIX);
  const flagText = (flag: Finding) => flag.reason ?? flag.metric;
  return {
    deciding: [
      ...damage.map(({ kind, reason, box, measure }) => ({ reason: kind, text: 'Held: ' + reason, box, value: measure.value, limit: measure.limit })),
      // It needs another original, whatever else was found: that is also how the photo is sorted.
      ...open.filter(tooSmall).map(reason => ({ ...said(reason), ...(enlargement === undefined ? {} : { value: Math.round(enlargement * 100) / 100, limit: CONSISTENCY_ENLARGEMENT_MAX }) })),
      ...open.filter(reason => !tooSmall(reason)).flatMap(reason => {
        const at = marks.filter(mark => mark.reason === reason);
        return at.length ? at.map(mark => ({ ...said(reason), box: mark.paddedBox })) : [said(reason)];
      }),
      ...view === undefined ? [] : [said(view)], ...conflicts.map(said),
      ...flags.filter(needsPerson).map(flag => ({ reason: flag.metric, text: flagText(flag) })),
    ],
    leftAlone: [...withheld.filter(reason => !needsPerson(reason)), ...flags.filter(flag => !needsPerson(flag)).map(flagText)],
  };
}

/** Damage outranks every other state; a photo without a corrected file is held; the rest follows triage. */
export function fixVerdict({ status, reasons }: Pick<TriagePhoto, 'status' | 'reasons'>, damage: readonly PhotoDamage[] = []): { verdict: PhotoVerdict; reason: string | null } {
  if (damage.length) return { verdict: 'held', reason: [...new Set(damage.map(item => item.reason))].join('; ') };
  if (status === 'completed') return { verdict: 'pass', reason: null };
  return { verdict: status === 'failed' || status === 'abstained' ? 'held' : 'look', reason: reasons.join('; ') || 'Needs a look' };
}
