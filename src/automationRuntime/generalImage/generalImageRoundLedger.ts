import type { GeneralImagePreservationCheckResult } from '@/lib/automation/generalImage/preservationRubric';
import type { GeneralImageCandidate, GeneralImageProposal, GeneralImageReviewedRound, GeneralImageRoundForecastContext, GeneralImageRoundForecastProposal, GeneralImageRoundForecastRecord, GeneralImageRoundTrajectory } from '@/lib/automation/generalImage/types';
import type { GeneralImageQualityBox } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { extractGeneralImageProgramHelpers } from '@/lib/automation/generalImage/multiPlanPolicy';

type OpenFinding = Readonly<{ id: string; text: string; requirementId?: string; category?: string; bbox?: GeneralImageQualityBox }>;
const MAX_FINDINGS = 12;
const PROMPT_ROUNDS = 4;

export const GENERAL_IMAGE_FORECAST_COPY = Object.freeze({
  repeated: 'The last attempt did not fix the open issues, and the next approach repeats earlier work.',
  limited: 'There is not enough time or allowance to finish another reviewed attempt.',
  noDraft: 'No draft passed the delivery checks.',
  open: 'Still open',
  keepGoing: 'The person asked to keep trying. Take one bounded action on the remaining issues.',
});

function overlaps(a: GeneralImageQualityBox, b: GeneralImageQualityBox): boolean {
  return Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x)
    && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
}

function improves(next: readonly number[] | null, prior: readonly number[] | null): boolean {
  if (!next) return false;
  if (!prior) return true;
  const changed = next.findIndex((part, index) => part !== prior[index]);
  return changed >= 0 && next[changed]! < (prior[changed] ?? 0);
}

/** Compare the dispatched technique, since changing a plan's label or tweaking numbers is not a different approach. */
export function generalImageForecastStrategies(proposal: GeneralImageProposal): readonly string[] {
  const python = (program: string, base: string) => {
    const code = program.replace(/#[^\n]*/g, '');
    const helpers = extractGeneralImageProgramHelpers(code, 12).filter(name => new RegExp(`\\b${name}\\s*\\(`).test(code)).sort();
    const operations = [...new Set([...code.matchAll(/\b(?:np|cv2|ndi|ndimage|Image|ImageFilter)\.([a-zA-Z_]+)\s*\(/g)].map(match => match[1]!))].sort();
    return `Python ${base} ${helpers.join('+') || operations.slice(0, 6).join('+') || 'custom'}`;
  };
  switch (proposal.kind) {
    case 'multi-plan': return proposal.plans.map(({ action }) => python(action.program, action.program.includes('previous-candidate') ? 'previous' : 'source'));
    case 'experiment': return [python(proposal.program, proposal.input ?? (proposal.program.includes('previous-candidate') ? 'previous' : 'source'))];
    case 'image-edit': return [`Image edit ${proposal.sourceAssetId === 'CURRENT' || proposal.sourceAssetId === 'REPAIR' ? proposal.sourceAssetId : 'source'}`];
    case 'image-edit-variants': return ['Image variants'];
    case 'chain': return proposal.edit ? ['Image edit source'] : [];
    case 'compose': return [`Composition ${proposal.plan.kind}`];
    case 'native-adjustment-step': return ['Native adjustment'];
    case 'method-use': return [`Saved method ${proposal.methodId}`];
    case 'method-create': return ['New method'];
    default: return [];
  }
}

interface ReviewRoundInput {
  readonly intentRevision: number;
  readonly candidate: GeneralImageCandidate | null;
  readonly reviewedCandidateId?: string;
  readonly verdict: 'accept' | 'revise' | 'reject' | 'uncertain';
  readonly met: readonly string[];
  readonly issues: readonly string[];
  readonly preservationChecks?: readonly GeneralImagePreservationCheckResult[];
  readonly requirements: readonly Readonly<{ id: string; text: string }>[];
  readonly bestCandidateId: string | null;
  readonly bestScore: readonly number[] | null;
  readonly elapsedMs: number;
  readonly paidCalls: number;
  readonly imageCostMicros: number;
  readonly attempts: GeneralImageReviewedRound['attempts'];
}

/** Keeps a host-owned trajectory independent of what the planner predicts about it. */
export class GeneralImageRoundLedger {
  #rounds: GeneralImageReviewedRound[] = [];
  #forecasts: GeneralImageRoundForecastRecord[] = [];
  #open: readonly OpenFinding[] = [];
  #candidateOpen = new Map<string, readonly OpenFinding[]>();
  #recent: readonly string[] = [];
  #pending: number | null = null;
  #findingSequence = 0;
  #attemptSequence = 0;
  #missedStreak = 0;
  enabled = false;
  paused = false;
  personRequestedWork = false;
  requiresNewStrategy = false;
  missedStreakGuidance = false;

  constructor(options?: Readonly<{ missedStreakGuidance?: boolean }>) {
    this.missedStreakGuidance = options?.missedStreakGuidance === true;
  }

  snapshot(): GeneralImageRoundTrajectory {
    return Object.freeze({ rounds: Object.freeze([...this.#rounds]), forecasts: Object.freeze([...this.#forecasts]) });
  }

  openFor(candidateId?: string): readonly Readonly<{ id: string; text: string }>[] {
    return (candidateId ? this.#candidateOpen.get(candidateId) : null) ?? this.#open;
  }
  get lastAttemptSequence(): number { return this.#attemptSequence; }
  get hasReview(): boolean { return this.#open.length > 0 || this.#rounds.length > 0; }
  get needsForecast(): boolean { return this.enabled && this.hasReview && this.#pending === null && !this.personRequestedWork; }

  context(maxAdditionalRounds: GeneralImageRoundForecastContext['maxAdditionalRounds']): GeneralImageRoundForecastContext {
    return { openFindingIds: this.#open.map(finding => finding.id), maxAdditionalRounds, requiresNewStrategy: this.requiresNewStrategy };
  }

  strategyRepeats(strategies: readonly string[]): boolean {
    return this.requiresNewStrategy && !this.personRequestedWork && strategies.length > 0 && strategies.every(key => this.#recent.includes(key));
  }

  noteAttempt(strategies: readonly string[]): void {
    if (!strategies.length) return;
    this.#recent = [...this.#recent, ...strategies].slice(-2);
    if (this.#pending !== null && !this.#forecasts[this.#pending]!.strategy.length) {
      this.#forecasts[this.#pending] = Object.freeze({ ...this.#forecasts[this.#pending]!, strategy: Object.freeze([...strategies]) });
    }
    this.requiresNewStrategy = false;
    this.personRequestedWork = false;
  }

  recordForecast(revision: number, forecast: GeneralImageRoundForecastProposal, outcome: GeneralImageRoundForecastRecord['outcome']): void {
    const continuing = forecast.decision === 'continue';
    this.#forecasts.push(Object.freeze({
      intentRevision: revision, afterRound: this.#rounds.length, decision: forecast.decision,
      findingIds: Object.freeze(continuing ? [...forecast.findingIds] : []),
      additionalRounds: continuing ? forecast.additionalRounds : 0, reason: forecast.reason,
      strategy: Object.freeze(continuing ? generalImageForecastStrategies(forecast.action) : []),
      ...(continuing && forecast.base ? { base: forecast.base } : {}),
      outcome, closed: Object.freeze([]),
    }));
    if (outcome === 'pending') this.#pending = this.#forecasts.length - 1;
  }

  #settle(outcome: GeneralImageRoundForecastRecord['outcome'], closed: readonly string[] = []): void {
    if (this.#pending === null) return;
    this.#forecasts[this.#pending] = Object.freeze({ ...this.#forecasts[this.#pending]!, outcome, closed: Object.freeze([...closed]) });
    this.#pending = null;
  }

  interrupt(): void { this.#settle('interrupted'); }
  limit(): void { this.#settle('limited'); }
  blockRepeatedStrategy(): void { this.#settle('repeated-strategy'); }
  advanceIntent(): void {
    this.interrupt();
    this.#open = [];
    this.#candidateOpen.clear();
    this.#recent = [];
    this.#missedStreak = 0;
    this.enabled = false;
    this.paused = false;
    this.personRequestedWork = false;
    this.requiresNewStrategy = false;
  }

  resume(): void {
    this.paused = false;
    this.personRequestedWork = true;
    this.#missedStreak = 0;
    const last = this.#forecasts.at(-1);
    if (last) this.#forecasts[this.#forecasts.length - 1] = Object.freeze({ ...last, personOverrode: true });
  }

  review(input: ReviewRoundInput): void {
    if (!this.enabled) return;
    const prior = this.#rounds.at(-1);
    const previous = this.#open;
    const activeFindings = input.candidate?.qualityEvidence?.findings.filter(finding => finding.disposition !== 'nonissue' && finding.severity !== 'none') ?? [];
    const checks = new Map(input.preservationChecks?.map(check => [`check-${check.id}`, check]));
    const open: OpenFinding[] = !input.candidate && previous.length > 0 ? [...previous] : input.requirements.filter(required => !input.met.includes(required.id)).map(required => ({ id: required.id, text: required.text, requirementId: required.id }));
    for (const [id, check] of checks) {
      if (check.result !== 'pass' && !open.some(item => item.id === id)) open.push({ id, text: check.observation });
    }
    for (const finding of activeFindings) {
      const before = previous.find(item => item.requirementId === finding.requirementId && item.category === finding.category
        && item.bbox && overlaps(item.bbox, finding.bbox) && !open.some(entry => entry.id === item.id));
      open.push({ id: before?.id ?? `finding-${++this.#findingSequence}`, text: finding.candidateObservation,
        requirementId: finding.requirementId, category: finding.category, bbox: finding.bbox });
    }
    if (input.candidate && open.length === 0 && (input.verdict !== 'accept' || input.issues.length > 0)) {
      open.push({ id: 'review', text: input.issues[0] || input.candidate.reviewSummary });
    }
    const closed = previous.filter(finding => {
      if (!input.candidate || open.some(item => item.id === finding.id)) return false;
      const check = checks.get(finding.id);
      if (check) return check.result === 'pass';
      if (finding.id.startsWith('check-')) return false;
      if (!finding.bbox) return finding.requirementId ? input.met.includes(finding.requirementId) : input.verdict === 'accept';
      return (finding.requirementId !== undefined && input.met.includes(finding.requirementId)) ||
        input.candidate.qualityEvidence?.findings.some(item => item.disposition === 'nonissue'
          && item.requirementId === finding.requirementId && overlaps(item.bbox, finding.bbox!)) === true;
    }).map(finding => finding.id);
    const carried = previous.filter(finding => !closed.includes(finding.id) && !open.some(item => item.id === finding.id));
    const next = [...open, ...carried];
    // Extra localized findings must not displace required checklist failures from the forecast.
    next.sort((a, b) => Number(b.id.startsWith('check-')) - Number(a.id.startsWith('check-')));
    this.#open = Object.freeze(next.slice(0, MAX_FINDINGS));
    if (input.candidate) this.#candidateOpen.set(input.candidate.id, this.#open);
    this.#attemptSequence = input.attempts.at(-1)?.sequence ?? this.#attemptSequence;
    const round = this.#rounds.length + 1;
    this.#rounds.push(Object.freeze({
      intentRevision: input.intentRevision, round, ...(input.reviewedCandidateId ? { reviewedCandidateId: input.reviewedCandidateId } : {}),
      bestCandidateId: input.bestCandidateId, bestScore: input.bestScore,
      elapsedMs: input.elapsedMs, paidCalls: input.paidCalls, imageCostMicros: input.imageCostMicros,
      open: Object.freeze(this.#open.map(({ id, text }) => Object.freeze({ id, text }))),
      closed: Object.freeze(closed), attempts: Object.freeze([...input.attempts]),
    }));
    if (this.#pending === null) return;
    const forecast = this.#forecasts[this.#pending]!;
    const kept = forecast.findingIds.every(id => closed.includes(id));
    const improved = improves(input.bestScore, prior?.bestScore ?? null);
    this.requiresNewStrategy = !kept && !improved;
    this.#missedStreak = kept || improved ? 0 : this.#missedStreak + 1;
    this.#settle(kept ? 'kept' : improved ? 'improved' : 'missed', forecast.findingIds.filter(id => closed.includes(id)));
  }

  feedback(): string {
    const recentRounds = this.#rounds.slice(-PROMPT_ROUNDS);
    const last = this.#forecasts.at(-1);
    const lines = recentRounds.map(round => [
      `Round ${round.round}: best ${round.bestCandidateId ?? 'none'}; score ${round.bestScore?.join(',') ?? 'none'} (lower is better)`,
      `${round.elapsedMs} ms elapsed; ${round.paidCalls} paid image calls; ${round.imageCostMicros} image micros`,
      `open ${round.open.map(finding => finding.id).join(', ') || 'none'}; closed ${round.closed.join(', ') || 'none'}`,
      `attempts ${round.attempts.map(attempt => `#${attempt.sequence} ${attempt.strategy} (${attempt.outcome})`).join(', ') || 'none'}`,
    ].join(' | '));
    const findings = this.#open.map(finding => `${finding.id}: ${finding.text.slice(0, 160)}`);
    return [
      'Reviewed round trajectory:',
      ...findings,
      ...(last ? [`Previous forecast: ${last.decision}, ${last.additionalRounds} more, ${last.findingIds.join(', ') || 'none'}; ${last.outcome}.`] : []),
      ...(this.requiresNewStrategy ? [`Use a different approach from the last two attempted strategies: ${this.#recent.join(', ')}.`] : []),
      ...(this.missedStreakGuidance && this.#missedStreak >= 2 && !this.personRequestedWork ? [`${this.#missedStreak} consecutive forecasted rounds missed their target findings with no improvement to the best score. Only continue if a genuinely different offered tool or approach can fix what remains; otherwise return round-forecast stop and explain why.`] : []),
      ...(this.personRequestedWork ? [GENERAL_IMAGE_FORECAST_COPY.keepGoing] : []),
      ...lines,
    ].join('\n').slice(0, 4200);
  }
}
