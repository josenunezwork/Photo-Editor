import { automationRecipeStats } from '@/lib/automation/recipe/recipeStats';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { parseProjectIntentPlanV1, serializeProjectIntentPlanV1, type ProjectIntentPlanV1 } from '@/lib/automation/project/projectIntentPlan';
import {
  projectIntentReviewerDecisionSummary,
  projectIntentReviewerSubjects,
  type ProjectIntentReviewerDisposition,
  type ProjectIntentReviewerSubject,
} from './projectIntentReviewerDecisions';

export const PROJECT_INTENT_REVIEW_SUMMARY_FILENAME = 'gimpshop-project-plan-review.md';
/** Reviewer-authored notes are bounded to 256 bytes; 96 KiB leaves room for a full local review. */
export const PROJECT_INTENT_REVIEW_SUMMARY_MAX_BYTES = 96 * 1024;

export type ProjectIntentReviewOrigin =
  | { kind: 'generated-locally'; requestedOutcome: string }
  | { kind: 'imported-plan' };

export interface ProjectIntentReviewSummary {
  readonly capabilityGapCount: number;
  readonly capabilityGapRedactedCount: number;
  readonly canary: 'required' | 'not-applicable' | 'unsupported' | null;
  readonly editableStepCount: number;
  readonly exportStepCount: number;
  readonly noteCount: number;
  readonly source: 'local companion proposal' | 'imported plan';
  readonly stepLabels: readonly string[];
  readonly targetCount: number;
  readonly oneTimeProposalCount: number;
  readonly planningOnlyProposalCount: number;
  readonly proposalCanaryCounts: Readonly<Record<'required' | 'not-applicable' | 'unsupported', number>>;
  /** Correlation metadata only; it is never an approval, authentication, or authorization token. */
  readonly reviewerPlanFingerprint: string;
  readonly reviewerAnnotationCounts: Readonly<Record<ProjectIntentReviewerDisposition, number>>;
  readonly reviewerAnnotations: readonly ProjectIntentReviewerAnnotation[];
}

export interface ProjectIntentReviewerAnnotation {
  readonly disposition: ProjectIntentReviewerDisposition;
  /** Static local ordinal label; never contains plan IDs or model-authored prose. */
  readonly subjectLabel: string;
  /** Explicit user-authored handoff content, included only from a validated local session. */
  readonly note: string;
}

const knownReviewSummaries = new WeakSet<object>();

/** Allowlisted labels deliberately omit model-authored prose, identifiers, and arguments. */
export function projectIntentSafeStepLabel(step: AutomationRecipeStep): string {
  switch (step.type) {
    case 'apply-photo-action':
      return `Apply photo action: ${AUTOMATION_PHOTO_ACTIONS.find((action) => action.id === step.action)?.label ?? 'Reviewed action'}`;
    case 'apply-look-preset': return 'Apply a reviewed look preset';
    case 'apply-layer-style-preset': return 'Apply a reviewed layer style preset';
    case 'apply-text-style-preset': return 'Apply a reviewed text style preset';
    case 'add-text-layer': return 'Add a reviewed text layer';
    case 'set-foreground-color': return 'Set the foreground color';
    case 'set-background-color': return 'Set the background color';
    case 'resize-canvas': return 'Resize the canvas';
    case 'isolate-subject': return 'Isolate subject';
    case 'fit-to-window': return 'Fit the document to the viewport';
    case 'export': {
      const details = [step.export.format.toUpperCase()];
      if (typeof step.export.quality === 'number') details.push(`${Math.round(step.export.quality * 100)}% quality`);
      if (typeof step.export.scale === 'number') details.push(`${step.export.scale}× scale`);
      if (step.export.background) details.push(`${step.export.background} background`);
      return `Export reviewed output (${details.join(', ')})`;
    }
    case 'operator-note': return 'Operator note (content omitted)';
    // ADR 0030 deliberate change: minted steps are rejected on the provider
    // intent ingestion path, but the closed step union includes them, so this
    // exhaustive label switch names them honestly.
    case 'minted-effect-add': return 'Replay a reviewed effect from an agent run';
    case 'minted-adjustment-add': return 'Replay a reviewed adjustment from an agent run';
    case 'minted-layer-property': return 'Replay a reviewed layer property from an agent run';
  }
}

/** Re-parses the artifact and projects only a small, local, human review surface. */
function ownData(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  } catch { return undefined; }
}

function snapshotOrigin(value: unknown): ProjectIntentReviewOrigin['kind'] | null {
  if (value === null || typeof value !== 'object') return null;
  try {
    if (Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const names = Object.getOwnPropertyNames(value).sort();
    const kindDescriptor = Object.getOwnPropertyDescriptor(value, 'kind');
    if (!kindDescriptor || !('value' in kindDescriptor)) return null;
    if (kindDescriptor.value === 'imported-plan') return names.length === 1 && names[0] === 'kind' ? 'imported-plan' : null;
    const outcomeDescriptor = Object.getOwnPropertyDescriptor(value, 'requestedOutcome');
    return kindDescriptor.value === 'generated-locally'
      && names.length === 2 && names[0] === 'kind' && names[1] === 'requestedOutcome'
      && outcomeDescriptor !== undefined && 'value' in outcomeDescriptor && typeof outcomeDescriptor.value === 'string'
      ? 'generated-locally'
      : null;
  } catch { return null; }
}

function ownArray(value: unknown): readonly unknown[] | null {
  if (!Array.isArray(value)) return null;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
    return descriptor && 'value' in descriptor && Number.isSafeInteger(descriptor.value) ? value : null;
  } catch { return null; }
}

function sameSubject(value: unknown, expected: ProjectIntentReviewerSubject): boolean {
  return ownData(value, 'key') === expected.key
    && ownData(value, 'lane') === expected.lane
    && ownData(value, 'id') === expected.id
    && ownData(value, 'stepIndex') === expected.stepIndex;
}

function annotationLabel(subject: ProjectIntentReviewerSubject, parsed: ProjectIntentPlanV1): string {
  if (subject.lane === 'replayable-batch-step') {
    const step = parsed.replayableBatch?.recipe.steps[subject.stepIndex ?? -1];
    return step ? projectIntentSafeStepLabel(step) : 'Reviewed step (details omitted)';
  }
  switch (subject.lane) {
    case 'one-time-action': return `One-time proposal ${subject.id === '' ? 0 : 1}`;
    case 'planning-only-action': return `Planning-only proposal ${subject.id === '' ? 0 : 1}`;
    case 'capability-gap': return `Capability gap ${subject.id === '' ? 0 : 1}`;
  }
}

function genericAnnotationLabels(subjects: readonly ProjectIntentReviewerSubject[], parsed: ProjectIntentPlanV1): string[] {
  const counts: Record<Exclude<ProjectIntentReviewerSubject['lane'], 'replayable-batch-step'>, number> = {
    'one-time-action': 0,
    'planning-only-action': 0,
    'capability-gap': 0,
  };
  return subjects.map((subject) => {
    if (subject.lane === 'replayable-batch-step') return annotationLabel(subject, parsed);
    counts[subject.lane] += 1;
    if (subject.lane === 'one-time-action') return `One-time proposal ${counts[subject.lane]}`;
    if (subject.lane === 'planning-only-action') return `Planning-only proposal ${counts[subject.lane]}`;
    return `Capability gap ${counts[subject.lane]}`;
  });
}

/**
 * Sessions are component-memory-only. Revalidate their private provenance and
 * complete canonical binding here so imported/forged/stale state cannot enter
 * the handoff artifact.
 */
function validatedAnnotations(
  plan: ProjectIntentPlanV1,
  originKind: ProjectIntentReviewOrigin['kind'],
  session: unknown,
): { annotations: ProjectIntentReviewerAnnotation[]; counts: Record<ProjectIntentReviewerDisposition, number> } | null {
  const canonicalPlanJson = (() => {
    try { return serializeProjectIntentPlanV1(plan); } catch { return null; }
  })();
  if (canonicalPlanJson === null || projectIntentReviewerDecisionSummary(session) === null) return null;
  if (ownData(session, 'origin') !== originKind
    || ownData(session, 'planFingerprint') !== plan.planFingerprint
    || ownData(session, 'planJson') !== canonicalPlanJson
    || !Number.isSafeInteger(ownData(session, 'sessionId'))) return null;
  const sessionSubjects = ownArray(ownData(session, 'subjects'));
  const expectedSubjects = projectIntentReviewerSubjects(plan);
  if (!sessionSubjects || sessionSubjects.length !== expectedSubjects.length
    || !sessionSubjects.every((subject, index) => sameSubject(subject, expectedSubjects[index]!))) return null;
  const decisions = ownData(session, 'decisions');
  if (decisions === null || typeof decisions !== 'object') return null;
  let keys: string[];
  try { keys = Object.keys(decisions); } catch { return null; }
  if (keys.length !== expectedSubjects.length || !expectedSubjects.every((subject) => Object.prototype.hasOwnProperty.call(decisions, subject.key))) return null;
  const labels = genericAnnotationLabels(expectedSubjects, plan);
  const counts: Record<ProjectIntentReviewerDisposition, number> = { unreviewed: 0, agree: 0, disagree: 0, defer: 0 };
  const annotations: ProjectIntentReviewerAnnotation[] = [];
  for (let index = 0; index < expectedSubjects.length; index += 1) {
    const decision = ownData(decisions, expectedSubjects[index]!.key);
    const disposition = ownData(decision, 'disposition');
    const note = ownData(decision, 'note');
    if ((disposition !== 'unreviewed' && disposition !== 'agree' && disposition !== 'disagree' && disposition !== 'defer') || typeof note !== 'string') return null;
    counts[disposition] += 1;
    annotations.push({ disposition, note, subjectLabel: labels[index]! });
  }
  return { annotations, counts };
}

export function projectIntentReviewSummary(
  plan: ProjectIntentPlanV1,
  origin: ProjectIntentReviewOrigin,
  optionalSession?: unknown,
): ProjectIntentReviewSummary {
  const parsed = parseProjectIntentPlanV1(plan);
  if (!parsed.plan) throw new Error('A valid Project Intent Plan is required for review summary.');
  const originKind = snapshotOrigin(origin);
  if (!originKind) throw new Error('A valid Project Intent review origin is required.');
  const batch = parsed.plan.replayableBatch;
  const stats = batch ? automationRecipeStats(batch.recipe) : null;
  const proposalCanaryCounts = { required: 0, 'not-applicable': 0, unsupported: 0 };
  let oneTimeProposalCount = 0;
  let planningOnlyProposalCount = 0;
  for (const action of parsed.plan.oneOffActions) {
    proposalCanaryCounts[action.classification.canary] += 1;
    if (action.classification.replay === 'never') planningOnlyProposalCount += 1;
    else oneTimeProposalCount += 1;
  }
  const fallbackCounts: Record<ProjectIntentReviewerDisposition, number> = { unreviewed: projectIntentReviewerSubjects(parsed.plan).length, agree: 0, disagree: 0, defer: 0 };
  const validated = optionalSession === undefined ? null : validatedAnnotations(parsed.plan, originKind, optionalSession);
  if (optionalSession !== undefined && !validated) throw new Error('A current local reviewer session matching this plan and origin is required for review summary.');
  const subjects = projectIntentReviewerSubjects(parsed.plan);
  const labels = genericAnnotationLabels(subjects, parsed.plan);
  const summary: ProjectIntentReviewSummary = {
    capabilityGapCount: parsed.plan.capabilityGaps.length,
    // Capability prose is model-authored and may contain a personal name or path.
    // Preserve an honest count without exporting that text.
    capabilityGapRedactedCount: parsed.plan.capabilityGaps.length,
    canary: batch?.classification.canary ?? null,
    editableStepCount: stats?.editableStepCount ?? 0,
    exportStepCount: stats?.exportStepCount ?? 0,
    noteCount: stats?.noteCount ?? 0,
    oneTimeProposalCount,
    planningOnlyProposalCount,
    proposalCanaryCounts: Object.freeze(proposalCanaryCounts),
    reviewerAnnotationCounts: Object.freeze(validated?.counts ?? fallbackCounts),
    reviewerAnnotations: Object.freeze((validated?.annotations ?? labels.map((subjectLabel) => ({ disposition: 'unreviewed' as const, note: '', subjectLabel }))).map((annotation) => Object.freeze(annotation))),
    reviewerPlanFingerprint: parsed.plan.planFingerprint,
    source: originKind === 'generated-locally' ? 'local companion proposal' : 'imported plan',
    stepLabels: Object.freeze(batch ? batch.recipe.steps.map(projectIntentSafeStepLabel) : []),
    targetCount: parsed.plan.targets.length,
  };
  Object.freeze(summary);
  knownReviewSummaries.add(summary);
  return summary;
}

export function serializeProjectIntentReviewSummary(summary: unknown): string {
  if (summary === null || typeof summary !== 'object' || !knownReviewSummaries.has(summary)) {
    throw new Error('A locally created Project Intent review summary is required for export.');
  }
  const trusted = summary as ProjectIntentReviewSummary;
  const count = (value: number, maximum = 1_000): number => Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : 0;
  const stepLabel = (value: string): string => value.length <= 160 && /^[A-Za-z0-9 ×%(),:.-]+$/.test(value)
    ? value
    : 'Reviewed step (details omitted)';
  const source = trusted.source === 'local companion proposal' || trusted.source === 'imported plan'
    ? trusted.source
    : (() => { throw new Error('A valid Project Intent review summary source is required for export.'); })();
  const steps = trusted.stepLabels.slice(0, 64).map(stepLabel);
  const targetCount = count(trusted.targetCount);
  const editableStepCount = count(trusted.editableStepCount, 64);
  const exportStepCount = count(trusted.exportStepCount, 64);
  const noteCount = count(trusted.noteCount, 64);
  const gapCount = count(trusted.capabilityGapCount, 16);
  const gapRedactedCount = Math.min(count(trusted.capabilityGapRedactedCount, 16), gapCount);
  const canary = trusted.canary === 'required' || trusted.canary === 'unsupported' || trusted.canary === 'not-applicable' ? trusted.canary : null;
  const fingerprint = /^project-intent-plan-v1:[a-f0-9]{16}$/i.test(trusted.reviewerPlanFingerprint) ? trusted.reviewerPlanFingerprint : 'unavailable';
  const safeDisposition = (value: unknown): ProjectIntentReviewerDisposition => value === 'agree' || value === 'disagree' || value === 'defer' ? value : 'unreviewed';
  const annotationLabel = (value: unknown): string => typeof value === 'string' && value.length <= 180 && /^[A-Za-z0-9 ×%(),:.-]+$/.test(value) ? value : 'Reviewed item (details omitted)';
  const escapedNote = (value: unknown): string => {
    if (typeof value !== 'string' || new TextEncoder().encode(value).byteLength > 256) return '';
    return value.replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/[\\`*_{}[\]<>()#+\-.!|&~]/g, '\\$&').trim();
  };
  const annotations = Array.isArray(trusted.reviewerAnnotations) ? trusted.reviewerAnnotations.slice(0, 256).map((annotation) => ({
    disposition: safeDisposition(annotation?.disposition),
    note: escapedNote(annotation?.note),
    subjectLabel: annotationLabel(annotation?.subjectLabel),
  })) : [];
  const annotationCounts = { unreviewed: 0, agree: 0, disagree: 0, defer: 0 } as Record<ProjectIntentReviewerDisposition, number>;
  for (const annotation of annotations) annotationCounts[annotation.disposition] += 1;
  const lines = [
    '# GIMPshop Web Project Plan Review',
    '',
    `Source: ${source}.`,
    source === 'imported plan' ? 'Requested outcome: unavailable for an imported plan.' : 'Requested outcome: intentionally omitted from this local companion proposal handoff.',
    `Current plan targets: ${targetCount}.`,
    `Replayable batch: ${steps.length ? 'proposed' : 'not proposed'}.`,
    `Editable or mutation steps: ${editableStepCount}.`,
    `Exports: ${exportStepCount}.`,
    `Operator notes: ${noteCount}${noteCount ? ' (content omitted).' : '.'}`,
    `Replayable batch canary review: ${canary ?? 'not applicable because no replayable batch was proposed'}.`,
    `One-time proposals: ${count(trusted.oneTimeProposalCount, 16)}; planning-only proposals: ${count(trusted.planningOnlyProposalCount, 16)}.`,
    `Proposal canary classifications: ${count(trusted.proposalCanaryCounts.required, 16)} required, ${count(trusted.proposalCanaryCounts.unsupported, 16)} unsupported, ${count(trusted.proposalCanaryCounts['not-applicable'], 16)} not applicable.`,
    `Plan fingerprint: ${fingerprint} (correlation only; not authentication or authorization).`,
    '',
    '## Reviewed Steps',
    '',
    ...(steps.length ? steps.map((label, index) => `${index + 1}. ${label}`) : ['No replayable batch was proposed.']),
    '',
    '## One-Time and Planning-Only Proposals',
    '',
    'Any one-time proposal remains a local capability classification only. It is planning-only here and requires current-state review before any future use.',
    '',
    '## Capability Gaps',
    '',
    gapCount === 0
      ? '- None identified.'
      : `- ${gapCount} identified; ${gapRedactedCount} model-authored gap ${gapRedactedCount === 1 ? 'statement was' : 'statements were'} omitted from this export to avoid transferring unreviewed prose.`,
    '',
    'Planning only. Nothing executed. Future execution requires current-state, schema, consent, and canary review.',
    '',
    '## Reviewer Annotations',
    '',
    `Source origin: ${source}.`,
    `Disposition counts: ${annotationCounts.unreviewed} unreviewed, ${annotationCounts.agree} agree, ${annotationCounts.disagree} disagree, ${annotationCounts.defer} defer.`,
    ...(annotations.length ? annotations.map((annotation, index) => `${index + 1}. ${annotation.subjectLabel} — ${annotation.disposition[0]!.toUpperCase()}${annotation.disposition.slice(1)}.${annotation.note ? ` User-authored note: ${annotation.note}` : ''}`) : ['No reviewer subjects were available.']),
    '',
    'Advisory reviewer annotations only. Nothing was accepted for execution, approved, authorized, canaried, queued, or run.',
    '',
  ];
  const text = lines.join('\n');
  if (new TextEncoder().encode(text).byteLength > PROJECT_INTENT_REVIEW_SUMMARY_MAX_BYTES) throw new Error('Project plan review summary exceeds the local export limit.');
  return text;
}
