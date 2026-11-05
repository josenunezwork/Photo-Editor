/**
 * Bounds repeated image-edit refusals that happen before dispatch (no spend).
 *
 * A worker can refuse an image edit locally — for example a reviewed-repair activation whose
 * edit mask disagrees with the request — and a planner that keeps proposing the same edit then
 * spends one planner call per refusal while producing nothing. The guard counts consecutive
 * not-sent refusals of the same normalized reason class on the same input path: the second steers
 * the planner toward another modality, the third withdraws that path for the rest of the task.
 * Any issued candidate resets the streak; a dispatched (paid) failure neither counts nor resets.
 */

export type GeneralImageRefusalPath = 'repair' | 'current' | 'source';

export const GENERAL_IMAGE_REFUSAL_STEER_AT = 2;
export const GENERAL_IMAGE_REFUSAL_DISABLE_AT = 3;

const PATH_LABEL: Readonly<Record<GeneralImageRefusalPath, string>> = { repair: 'REPAIR', current: 'CURRENT', source: 'SOURCE' };
const MAX_REASON_CHARACTERS = 240;

/** Strips per-attempt identifiers so refusals that differ only by ids or digests share one class. */
export function normalizeGeneralImageRefusalReason(reason: string): string {
  return reason
    .replace(/repair_[0-9a-f]+/gi, 'repair_<id>')
    .replace(/[0-9a-f]{16,}/gi, '<digest>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_REASON_CHARACTERS);
}

const ALTERNATIVES = 'Use a different modality — a Python experiment on REPAIR or CURRENT input, or an image edit from CURRENT or SOURCE with a targetRegionId — or finish.';

export function createGeneralImageRefusalGuard() {
  let streak: { path: GeneralImageRefusalPath; reason: string; count: number } | null = null;
  let repairDisabled = false;
  let imageEditsDisabled = false;
  let disabledReason: { path: GeneralImageRefusalPath; reason: string; count: number } | null = null;
  return {
    /** Records one not-sent refusal; returns whether this refusal withdrew a path. */
    refused(path: GeneralImageRefusalPath, rawReason: string): { count: number; disabled: boolean } {
      const reason = normalizeGeneralImageRefusalReason(rawReason);
      streak = streak && streak.path === path && streak.reason === reason ? { path, reason, count: streak.count + 1 } : { path, reason, count: 1 };
      if (streak.count < GENERAL_IMAGE_REFUSAL_DISABLE_AT) return { count: streak.count, disabled: false };
      const wasDisabled = path === 'repair' ? repairDisabled : imageEditsDisabled;
      if (path === 'repair') repairDisabled = true; else imageEditsDisabled = true;
      disabledReason = { ...streak };
      return { count: streak.count, disabled: !wasDisabled };
    },
    /** A candidate was issued: the streak ends, but a withdrawn path stays withdrawn for the task. */
    succeeded() { streak = null; },
    repairDisabled: () => repairDisabled,
    imageEditsDisabled: () => imageEditsDisabled,
    feedback(): string {
      const lines: string[] = [];
      if (disabledReason) {
        const scope = imageEditsDisabled ? 'Image edits are disabled for the rest of this task' : 'REPAIR image edits are disabled for the rest of this task';
        lines.push(`${scope}: image edits on the ${PATH_LABEL[disabledReason.path]} path were refused before dispatch ${disabledReason.count} times in a row (reason: ${disabledReason.reason}). ${ALTERNATIVES}`);
      }
      if (streak && streak.count >= GENERAL_IMAGE_REFUSAL_STEER_AT && streak.count < GENERAL_IMAGE_REFUSAL_DISABLE_AT) {
        lines.push(`Image edits on the ${PATH_LABEL[streak.path]} path were refused before dispatch twice (reason: ${streak.reason}). Do not propose that image edit again. ${ALTERNATIVES}`);
      }
      return lines.join('\n');
    },
    reset() { streak = null; repairDisabled = false; imageEditsDisabled = false; disabledReason = null; },
  };
}
