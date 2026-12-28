import type { Size } from '@/lib/marketplace/types';
import type { ProjectSampleOption, ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';

/** A mixed shop folder can pass one photo in three; beyond this many the look is wrong for the folder, not the picks. */
export const MAX_EXTRA_SAMPLE_TRIES = 15;
/** The most samples a look is shown on. */
const SHOWN_SAMPLES = 5;
const NEEDED_SAMPLES = 3;

export const samplePassed = (trial: ProjectSampleTrial) => trial.trial?.result.status === 'checks-passed';

/** The next photos worth a try: untouched ones, those big enough for the look first, never the same picture twice. */
export function nextSampleCandidates(options: readonly ProjectSampleOption[], usedIds: ReadonlySet<string>, count: number, size: Size | undefined): readonly string[] {
  const digests = new Set(options.filter(option => usedIds.has(option.sample.id)).map(option => option.sample.originalByteDigest));
  const small = ({ sample }: ProjectSampleOption) => Boolean(size && Math.max(sample.width, sample.height) < Math.max(size.width, size.height));
  const open = options.filter(option => !usedIds.has(option.sample.id) && !option.subjectRefusal && !option.rejected && !option.edited);
  const chosen: string[] = [];
  for (const { sample } of [...open.filter(option => !small(option)), ...open.filter(small)]) {
    if (chosen.length === count) break;
    if (digests.has(sample.originalByteDigest)) continue;
    digests.add(sample.originalByteDigest);
    chosen.push(sample.id);
  }
  return chosen;
}

export interface PassingSamples {
  /** What stays on screen: the photos that passed, or, when fewer than three did, those and the last ones that did not. */
  readonly trials: readonly ProjectSampleTrial[];
  readonly passed: number;
  /** Every photo the look was tried on, the first samples included, so a second search goes on instead of repeating. */
  readonly triedIds: ReadonlySet<string>;
}

/**
 * Tries the look on further photos until five pass, or three do after the limit. It accepts nothing: every photo that
 * passed still waits for the person's own Accept. Null when the person stopped it.
 */
export async function findPassingSamples(input: {
  readonly options: readonly ProjectSampleOption[];
  readonly trials: readonly ProjectSampleTrial[];
  /** Photos that never count as passed, such as one the person rejected. */
  readonly leaveOut: ReadonlySet<string>;
  readonly triedBefore: ReadonlySet<string>;
  readonly size: Size | undefined;
  /** Tries the photos of `ids` that are not in `kept`, and answers with all their trials; null when stopped. */
  readonly tryPhotos: (ids: readonly string[], kept: readonly ProjectSampleTrial[]) => Promise<readonly ProjectSampleTrial[] | null>;
}): Promise<PassingSamples | null> {
  const used = new Set([...input.triedBefore, ...input.trials.map(trial => trial.refId)]);
  const first = used.size;
  let shown = input.trials;
  for (;;) {
    const passing = shown.filter(trial => samplePassed(trial) && !input.leaveOut.has(trial.refId));
    const left = MAX_EXTRA_SAMPLE_TRIES - (used.size - first);
    const next = passing.length >= SHOWN_SAMPLES ? [] : nextSampleCandidates(input.options, used, Math.min(SHOWN_SAMPLES - passing.length, left), input.size);
    if (!next.length) return { trials: passing.length >= NEEDED_SAMPLES ? passing : shown, passed: passing.length, triedIds: used };
    next.forEach(id => used.add(id));
    const tried = await input.tryPhotos([...passing.map(trial => trial.refId), ...next], passing);
    if (!tried) return null;
    shown = tried;
  }
}
