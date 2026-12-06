import { countNoun } from '@/lib/shell/copyFormat';
import type { AffectedDelta } from './projectMethodAffectedScope';

export const PROJECT_METHODS_RUN_SCOPE_COPY = {
  runAffected: (count: number) => `The ${countNoun(count, 'photo')} this change was for`,
  /** "9 ready, 3 still need a check" (before-count first when the run began with some of each). */
  affectedDelta: (delta: AffectedDelta): string => {
    const wasNeedsCheck = delta.before['needs-check'];
    const before = wasNeedsCheck > 0 ? `${wasNeedsCheck} needed a check before` : `${countNoun(delta.total, 'photo')} before`;
    const parts = [
      delta.after.ready + delta.after.kept > 0 ? `${delta.after.ready + delta.after.kept} ready` : '',
      delta.after['needs-check'] > 0 ? `${delta.after['needs-check']} still ${delta.after['needs-check'] === 1 ? 'needs' : 'need'} a check` : '',
      delta.after.none > 0 ? `${delta.after.none} not run` : '',
    ].filter(Boolean);
    return `${before} · now ${parts.join(', ') || 'nothing ready'}`;
  },
} as const;
