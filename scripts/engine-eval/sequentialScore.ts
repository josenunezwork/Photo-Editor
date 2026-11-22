import type { EvalQueueItem } from './evalPlan';
import {
  DETECTABLE_DIFFERENCE_MULTIPLIER, pairedPhotoDifferences, photoDifferenceStats, type RubricObservation,
} from './score';

export const PRACTICAL_RUBRIC_GAIN = 0.05;
const CENTRAL_90_CRITICAL = 1.644853627;

// One-sided Bonferroni spending. The four tail probabilities sum to 0.0475.
// Round critical values up so the recorded spend is an upper bound under the normal approximation.
export const SCORE_LOOKS = [
  { fraction: 0.25, alpha: 0.0025, critical: 2.808 },
  { fraction: 0.50, alpha: 0.005, critical: 2.576 },
  { fraction: 0.75, alpha: 0.01, critical: 2.327 },
  { fraction: 1, alpha: 0.03, critical: 1.881 },
] as const;

export type ScoreLook = (typeof SCORE_LOOKS)[number];
type TrialGroup = { readonly photos: readonly EvalQueueItem[] };

export interface ScoreStage<T extends TrialGroup> {
  readonly groups: readonly T[];
  readonly look: ScoreLook | null;
}

export function scoreRandom(seed: number): () => number {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

export function planScoreStages<T extends TrialGroup>(
  groups: readonly T[], mode: 'sequential' | 'screen' | 'heldout', random: () => number,
): readonly ScoreStage<T>[] {
  const repeats = ['r1', 'r2', 'r3'];
  if (!groups.length || groups.some(group => !group.photos.length || group.photos.some(photo =>
    photo.runTag === null || photo.runTag !== group.photos[0]!.runTag || !repeats.includes(photo.runTag)))) {
    throw new Error('Scoring stages require nonempty groups from the three registered repeats.');
  }
  const total = groups.reduce((count, group) => count + group.photos.length, 0);
  const stages: ScoreStage<T>[] = [];
  let count = 0;
  let nextLook = 0;
  for (const repeat of mode === 'screen' ? ['r1'] : repeats) {
    const round = groups.filter(group => group.photos[0]!.runTag === repeat);
    let batch: T[] = [];
    for (const group of mode === 'heldout' ? round : shuffled(round, random)) {
      batch.push(group);
      count += group.photos.length;
      let look: ScoreLook | null = null;
      while (mode === 'sequential' && nextLook < SCORE_LOOKS.length
        && count >= Math.ceil(total * SCORE_LOOKS[nextLook]!.fraction)) {
        look = SCORE_LOOKS[nextLook++]!;
      }
      if (look) {
        stages.push({ groups: batch, look });
        batch = [];
      }
    }
    if (batch.length) stages.push({ groups: batch, look: null });
  }
  return stages;
}

export function poolScoreBaselines(
  items: readonly EvalQueueItem[], a: ReadonlyMap<string, RubricObservation>, b: ReadonlyMap<string, RubricObservation>,
): PooledBaseline {
  const observations = new Map<string, RubricObservation>();
  for (const { runKey } of items) {
    const left = a.get(runKey);
    const right = b.get(runKey);
    if (!left || !right || observations.has(runKey)) throw new Error('The baseline arms must cover the same unique trial keys.');
    observations.set(runKey, { ...left, rubric: (left.rubric + right.rubric) / 2 });
  }
  const noise = photoDifferenceStats([...pairedPhotoDifferences(items, a, b, false).values()]);
  if (noise?.standardError == null) throw new Error('The baseline pair needs at least two distinct source photos.');
  // With equally variable independent arms, C − mean(A, B) has three quarters the variance of B − A.
  const standardError = noise.standardError * Math.sqrt(0.75);
  return { observations, standardError, detectableDifference: standardError * DETECTABLE_DIFFERENCE_MULTIPLIER, trials: items.length };
}

interface PooledBaseline {
  readonly observations: ReadonlyMap<string, RubricObservation>;
  readonly standardError: number;
  readonly detectableDifference: number;
  readonly trials: number;
}

export type DevDecision = 'continue' | 'futility' | 'efficacy' | 'inconclusive' | 'promote';

export function evaluateDevLook(
  items: readonly EvalQueueItem[], baseline: PooledBaseline, candidate: ReadonlyMap<string, RubricObservation>,
  look: ScoreLook | 'screen',
) {
  const paired = pairedPhotoDifferences(items, baseline.observations, candidate, false);
  if (candidate.size !== items.length || items.some(({ runKey }) => !candidate.has(runKey) || !baseline.observations.has(runKey))) {
    throw new Error('A scoring boundary requires all planned paired receipts.');
  }
  const stats = photoDifferenceStats([...paired.values()]);
  if (stats?.standardError == null) throw new Error('A scoring boundary needs at least two distinct source photos.');
  const { difference, photos } = stats;
  const standardError = Math.max(stats.standardError, baseline.standardError * Math.sqrt(baseline.trials / items.length));
  const interval90 = [difference - CENTRAL_90_CRITICAL * standardError, difference + CENTRAL_90_CRITICAL * standardError] as const;
  const adjustedLower = look === 'screen' ? null : difference - look.critical * standardError;
  let decision: DevDecision = 'continue';
  if (interval90[1] < PRACTICAL_RUBRIC_GAIN) decision = 'futility';
  else if (look === 'screen') decision = 'promote';
  else if (adjustedLower! > 0 && difference >= baseline.detectableDifference) decision = 'efficacy';
  else if (look.fraction === 1) decision = 'inconclusive';
  return {
    look: look === 'screen' ? look : look.fraction, decision, trials: items.length, photos,
    difference, interval90, adjustedLower, detectableDifference: baseline.detectableDifference,
  };
}

export function heldoutScoreOutcome(fresh: {
  readonly matched: number;
  readonly planned: number;
  readonly allRequests: { readonly interval: readonly [number, number] | null } | null;
} | undefined, independentJudgingEnabled: boolean) {
  if (!independentJudgingEnabled) return 'qualification-required';
  const bounds = fresh?.allRequests?.interval;
  if (!fresh || fresh.matched !== fresh.planned || !bounds) return 'heldout-inconclusive';
  if (bounds[0] > 0) return 'qualified';
  return bounds[1] < 0 ? 'heldout-regression' : 'heldout-inconclusive';
}
