import {
  AI_TREATMENT_MUTATION_STEP_TYPES,
  aiTreatmentReplaySafeRecipeErrors,
  createAiTreatmentPlanArtifact,
  extractAiTreatmentRecipeProposal,
  parseAiTreatmentPlanArtifact,
  type AiTreatmentPlanArtifact,
} from './aiTreatmentPlan';
import { type AutomationRecipe, type AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';

export type AiTreatmentRunMode = 'live' | 'mock';
export type AiTreatmentStage = 'preparing' | 'planning' | 'applying' | 'canary-ready' | 'rolling-out' | 'completed' | 'failed';

export interface AiTreatmentExample {
  before: string;
  desiredAfter: string;
}

export interface AiTreatmentPlanInput {
  approveAll?: boolean;
  examples: AiTreatmentExample[];
  goal: string;
  targets: string[];
}

export interface AiTreatmentTargetPlan {
  index: number;
  name: string;
  path: string;
}

export interface AiTreatmentRunPlan {
  canary: AiTreatmentTargetPlan;
  examples: AiTreatmentExample[];
  goal: string;
  remaining: AiTreatmentTargetPlan[];
  selected: AiTreatmentTargetPlan[];
}

export interface AiTreatmentTargetProof {
  applied: boolean;
  editorExportFiles?: string[];
  error?: string;
  exportReceipt?: { files: string[] };
  planned: boolean;
  screenshotPath?: string;
  target: AiTreatmentTargetPlan;
  /** A mutation/export may have happened, but the runner could not complete its receipt/capture boundary. */
  uncertain?: boolean;
}

export interface AiTreatmentMutationEvidence {
  applied: boolean;
  exportFiles: string[];
}

export interface AiTreatmentRunReport {
  approvalFingerprint: string | null;
  /** Rollout receipts never imply that target 1 was replayed in this invocation. */
  canaryReplayPerformed: boolean;
  canaryOk: boolean;
  executionSource: 'approved-artifact-rollout' | 'provider-planned-canary';
  mode: AiTreatmentRunMode;
  mutationState: 'not-started' | 'uncertain' | 'verified';
  ok: boolean;
  planFingerprint: string | null;
  proof: {
    appliedCount: number;
    exportProven: boolean;
    plannedCount: number;
    savedSourceProven: false;
  };
  proofSource: 'approved-artifact-local-replay' | 'approved-artifact-verification' | 'local-canary-replay' | 'none';
  providerRequestCount: number;
  rolloutOk: boolean;
  targets: AiTreatmentTargetProof[];
  /** Present when the runner stopped outside a target-level receipt boundary. */
  failure?: { message: string; uncertain: boolean };
}

export function validateAiTreatmentInput(input: AiTreatmentPlanInput): string[] {
  const errors: string[] = [];
  if (!input.goal.trim()) errors.push('An instruction is required.');
  if (input.targets.length === 0) errors.push('At least one --target is required.');
  if (new Set(input.targets).size !== input.targets.length) errors.push('--target paths must be distinct.');
  input.examples.forEach((example, index) => {
    if (!example.before.trim()) errors.push('Example ' + (index + 1).toString() + ' is missing --before.');
    if (!example.desiredAfter.trim()) errors.push('Example ' + (index + 1).toString() + ' is missing --desired-after.');
  });
  return errors;
}

export function createAiTreatmentRunPlan(input: AiTreatmentPlanInput): AiTreatmentRunPlan {
  const errors = validateAiTreatmentInput(input);
  if (errors.length > 0) throw new Error(errors.join('\n'));
  const all = input.targets.map((path, index) => ({ index, name: path.split(/[\\/]/).pop() || path, path }));
  return {
    canary: all[0],
    examples: input.examples,
    goal: input.goal.trim(),
    remaining: all.slice(1),
    selected: input.approveAll ? all : all.slice(0, 1),
  };
}

export interface AiTreatmentRunReportOptions {
  approvalFingerprint?: string;
  canaryExportVerifiedFromApproval?: boolean;
  canaryVerifiedFromApproval?: boolean;
  executionSource?: AiTreatmentRunReport['executionSource'];
  failureMessage?: string;
  failureUncertain?: boolean;
  mutationState?: AiTreatmentRunReport['mutationState'];
  planFingerprint?: string;
  proofSource?: AiTreatmentRunReport['proofSource'];
  providerRequestCount?: number;
  requireExports?: boolean;
  verificationOnly?: boolean;
}

function privacySafeTargetProof(
  proof: AiTreatmentTargetProof,
  executionSource: AiTreatmentRunReport['executionSource'],
): AiTreatmentTargetProof {
  const ordinal = proof.target.index + 1;
  const padded = ordinal.toString().padStart(3, '0');
  const evidenceStem = executionSource === 'provider-planned-canary' && ordinal === 1
    ? 'canary.png'
    : 'target-' + padded + '.png';
  return {
    applied: proof.applied,
    ...(proof.editorExportFiles
      ? { editorExportFiles: proof.editorExportFiles.map((_file, index) => (
        'target-' + padded + '-editor-export-' + (index + 1).toString() + '.png'
      )) }
      : {}),
    ...(proof.error ? { error: 'Target replay stopped without complete proof.' } : {}),
    ...(proof.exportReceipt
      ? {
        exportReceipt: {
          files: proof.exportReceipt.files.map((_file, index) => (
            index === 0 ? 'exports/' + evidenceStem : 'exports/extra-' + padded + '-' + (index + 1).toString() + '.png'
          )),
        },
      }
      : {}),
    planned: proof.planned,
    ...(proof.screenshotPath ? { screenshotPath: 'evidence/' + evidenceStem } : {}),
    target: {
      index: proof.target.index,
      name: 'Target ' + padded,
      path: 'target-ordinal-' + padded,
    },
    ...(proof.uncertain ? { uncertain: true } : {}),
  };
}

export function createAiTreatmentRunReport(
  mode: AiTreatmentRunMode,
  targets: AiTreatmentTargetProof[],
  options: AiTreatmentRunReportOptions = {},
): AiTreatmentRunReport {
  const appliedCount = targets.filter((target) => target.applied).length;
  const plannedCount = targets.filter((target) => target.planned).length;
  const currentExportsProven = targets.length > 0 && targets.every((target) => (target.exportReceipt?.files.length ?? 0) > 0);
  const exportProven = currentExportsProven || (options.verificationOnly === true && options.canaryExportVerifiedFromApproval === true);
  const canaryOk = options.canaryVerifiedFromApproval
    ?? (targets[0]?.applied === true && targets[0]?.uncertain !== true);
  const replayedTargetsOk = targets.every((target) => (
    target.applied
    && target.uncertain !== true
    && (target.exportReceipt?.files.length ?? 0) > 0
  ));
  const approvedRolloutOk = canaryOk
    && replayedTargetsOk
    && (targets.length > 0 ? currentExportsProven : options.verificationOnly === true && options.canaryExportVerifiedFromApproval === true);
  const executionSource = options.executionSource ?? 'provider-planned-canary';
  const rolloutOk = executionSource === 'approved-artifact-rollout' && approvedRolloutOk;
  const mutationState = options.mutationState
    ?? (targets.some((target) => target.uncertain) ? 'uncertain' : appliedCount > 0 ? 'verified' : 'not-started');
  const proofSource = options.proofSource
    ?? (targets.length > 0 ? 'local-canary-replay' : 'none');
  const providerRequestCount = Number.isSafeInteger(options.providerRequestCount) && (options.providerRequestCount ?? -1) >= 0
    ? options.providerRequestCount!
    : 0;
  const base = {
    approvalFingerprint: options.approvalFingerprint ?? null,
    canaryReplayPerformed: executionSource === 'provider-planned-canary' && targets.length > 0,
    canaryOk,
    executionSource,
    mode,
    mutationState,
    ok: options.requireExports
      ? executionSource === 'approved-artifact-rollout'
        ? rolloutOk
        : targets.length > 0 && targets.every((target) => target.applied && target.uncertain !== true) && currentExportsProven
      : options.verificationOnly === true
        ? canaryOk
        : targets.length > 0 && targets.every((target) => target.applied && target.uncertain !== true),
    planFingerprint: options.planFingerprint ?? null,
    proof: { appliedCount, exportProven, plannedCount, savedSourceProven: false as const },
    proofSource,
    providerRequestCount,
    rolloutOk,
    targets: targets.map((target) => privacySafeTargetProof(target, executionSource)),
  };
  if (options.failureMessage) {
    return { ...base, failure: { message: options.failureMessage, uncertain: options.failureUncertain ?? true }, ok: false };
  }
  return base;
}

export function aiTreatmentRecipeHasRequiredFinalPngExport(recipe: AutomationRecipe): boolean {
  const exports = recipe.steps.filter((step) => step.type === 'export');
  const final = recipe.steps[recipe.steps.length - 1];
  return exports.length === 1
    && final?.type === 'export'
    && final.export.format === 'png'
    && final.export.fileSuffix === 'ai-treatment';
}

export interface ExternalAiTreatmentPlanInput {
  createdAt?: string;
  goal: string;
  modelLabel: string;
  providerLabel: string;
  providerExecutions: readonly unknown[];
}

/**
 * Converts one closed provider proposal into the exact portable artifact that
 * local replay will use. Source identities are deliberately generic.
 */
export function createExternalAiTreatmentPlanArtifact(input: ExternalAiTreatmentPlanInput): AiTreatmentPlanArtifact {
  const proposal = extractAiTreatmentRecipeProposal(input.providerExecutions);
  if (!proposal.recipe) throw new Error(proposal.errors.join(' ') || 'Provider did not return one validated AI treatment recipe.');
  if (!aiTreatmentRecipeHasRequiredFinalPngExport(proposal.recipe)) {
    throw new Error('AI treatment plans require exactly one final PNG export with the “ai-treatment” suffix.');
  }
  return createAiTreatmentPlanArtifact({
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    goal: input.goal,
    modelLabel: input.modelLabel,
    projectId: 'external-ai-treatment',
    projectUpdatedAt: 0,
    providerLabel: input.providerLabel,
    recipeSnapshot: proposal.recipe,
    selectedProjectRefIds: ['target-ordinal-1'],
    toolCallSummaries: proposal.summaries,
  });
}

export interface AiTreatmentLocalReplayProof {
  applied: boolean;
  editorExportFiles: string[];
  mutationState: 'uncertain' | 'verified';
}

/**
 * A direct bridge result is accepted only when every declared step ran, every
 * outcome was applied, at least one document revision changed, and the editor
 * reported exactly one export. Once dispatch occurred, all other shapes remain
 * uncertain rather than being interpreted as a clean failure.
 */
export function aiTreatmentLocalReplayProof(
  value: unknown,
  expectedSteps: readonly AutomationRecipeStep[],
): AiTreatmentLocalReplayProof {
  const outer = record(value);
  const candidate = outer && record(outer.result) ? record(outer.result) : outer;
  const steps = candidate && Array.isArray(candidate.steps) ? candidate.steps : null;
  const exportFiles = candidate && Array.isArray(candidate.exportFiles)
    ? candidate.exportFiles.filter((file): file is string => typeof file === 'string' && file.trim().length > 0)
    : [];
  if (!steps || steps.length !== expectedSteps.length || exportFiles.length !== 1) {
    return { applied: false, editorExportFiles: exportFiles, mutationState: 'uncertain' };
  }
  const stepRecords = steps.map(record);
  if (stepRecords.some((step, index) => (
    !step
    || step.status !== 'ran'
    || step.index !== index
    || step.type !== expectedSteps[index]?.type
  ))) {
    return { applied: false, editorExportFiles: exportFiles, mutationState: 'uncertain' };
  }
  let previousRevisionAfter: number | null = null;
  let mutationCount = 0;
  for (let index = 0; index < expectedSteps.length; index += 1) {
    const expected = expectedSteps[index]!;
    const actual = stepRecords[index]!;
    const mutationExpected = expected.type === 'apply-look-preset'
      || AI_TREATMENT_MUTATION_STEP_TYPES.includes(expected.type as typeof AI_TREATMENT_MUTATION_STEP_TYPES[number]);
    const outcome = record(actual.outcome);
    if (mutationExpected) {
      const before = outcome?.documentRevisionBefore;
      const after = outcome?.documentRevisionAfter;
      if (
        !outcome
        || outcome.sideEffect !== 'document'
        || outcome.status !== 'applied'
        || !Number.isSafeInteger(before)
        || !Number.isSafeInteger(after)
        || (after as number) <= (before as number)
        || (previousRevisionAfter !== null && before !== previousRevisionAfter)
      ) {
        return { applied: false, editorExportFiles: exportFiles, mutationState: 'uncertain' };
      }
      previousRevisionAfter = after as number;
      mutationCount += 1;
      continue;
    }
    if (expected.type !== 'export' || outcome) {
      return { applied: false, editorExportFiles: exportFiles, mutationState: 'uncertain' };
    }
    const artifact = record(actual.artifact);
    if (
      !artifact
      || artifact.format !== 'png'
      || typeof artifact.fileName !== 'string'
      || artifact.fileName !== exportFiles[0]
      || !artifact.fileName.toLowerCase().endsWith('.png')
    ) {
      return { applied: false, editorExportFiles: exportFiles, mutationState: 'uncertain' };
    }
  }
  return mutationCount > 0
    ? { applied: true, editorExportFiles: exportFiles, mutationState: 'verified' }
    : { applied: false, editorExportFiles: exportFiles, mutationState: 'uncertain' };
}

/** A tool call is not proof of an edit: only an applied mutation receipt counts. */
export function aiTreatmentEvidenceFromMutationProofs(proofs: AiTreatmentMutationEvidence[]): {
  applied: boolean;
  editorExportFiles: string[];
} {
  const applied = proofs.some((proof) => proof.applied);
  const exportFiles = proofs.flatMap((proof) => proof.applied ? proof.exportFiles : []);
  return { applied, editorExportFiles: exportFiles };
}

/** An editor claiming export is insufficient: the browser download must persist too. */
export function aiTreatmentPersistedExportReceipt(editorExportFiles: string[], savedPaths: string[]): { files: string[] } | undefined {
  return editorExportFiles.length > 0 && savedPaths.length > 0 ? { files: savedPaths } : undefined;
}

export function safeAiTreatmentExportName(suggestedName: string, occupiedNames: ReadonlySet<string>, fallback = 'gimpshop-treatment-export'): string {
  const source = suggestedName.split(/[\\/]/).pop() || fallback;
  const clean = source.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '') || fallback;
  const dot = clean.lastIndexOf('.');
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const extension = dot > 0 ? clean.slice(dot) : '';
  let index = 1;
  let candidate = clean;
  while (occupiedNames.has(candidate)) { candidate = stem + '-' + index.toString() + extension; index += 1; }
  return candidate;
}

export type AiTreatmentExecutionMode = 'preview' | 'rollout';
export interface AiTreatmentExecutionPolicyResult {
  allowed: boolean;
  /** Present only for a strict artifact, so its captured audited snapshot reaches the browser runtime. */
  executionCommand?: { command: 'run-ai-treatment-artifact'; payload: { artifact: string } };
  reason?: string;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function jsonRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') return record(value);
  try { return record(JSON.parse(value) as unknown); } catch { return null; }
}

function recipeInputFromCommand(command: Record<string, unknown>): Record<string, unknown> | null {
  const payload = jsonRecord(command.payload);
  if (!payload) return null;
  return jsonRecord(payload.json) ?? payload;
}

function artifactInput(value: Record<string, unknown>): Record<string, unknown> | null {
  const nested = record(value.artifact) ?? record(value.plan);
  return nested ?? (value.artifactKind === 'gimpshop-ai-treatment-plan' ? value : null);
}

function replaySafeRecipeFromCommand(
  command: Record<string, unknown>,
  mode: AiTreatmentExecutionMode,
): { artifact?: AiTreatmentPlanArtifact; recipe: AutomationRecipe | null; reason?: string } {
  const input = recipeInputFromCommand(command);
  if (!input) return { recipe: null, reason: 'Recipe JSON must be an object.' };

  const artifact = artifactInput(input);
  if (artifact) {
    // This is the same strict parse boundary used by the product: v3 portable
    // looks carry one exact audited snapshot, and legacy v2 remains standard-only.
    const parsed = parseAiTreatmentPlanArtifact(JSON.stringify(artifact));
    return parsed.artifact
      ? { recipe: parsed.artifact.recipeSnapshot, artifact: parsed.artifact }
      : { recipe: null, reason: 'AI treatment plan artifact is invalid: ' + parsed.errors.join(' ') };
  }

  const validation = validateAutomationRecipe(input);
  if (!validation.ok) return { recipe: null, reason: 'Recipe is invalid: ' + validation.errors.join(' ') };
  const recipe = input as unknown as AutomationRecipe;
  // A raw preview does not export, but its mutations must still satisfy the
  // authoritative replay grammar. Model the intentionally absent receipt as
  // the only fixed export shape before asking that authority.
  const policyRecipe = mode === 'preview' && !recipe.steps.some((step) => step.type === 'export')
    ? { ...recipe, steps: [...recipe.steps, { type: 'export' as const, export: { fileSuffix: 'ai-treatment', format: 'png' as const } }] }
    : recipe;
  const errors = aiTreatmentReplaySafeRecipeErrors(policyRecipe);
  if (errors.length > 0) return { recipe: null, reason: 'Recipe is not replay-safe: ' + errors.join(' ') };
  try {
    // Re-use the complete product artifact boundary for limits and imported
    // text/shape checks that sit alongside the shared replay grammar. A raw
    // look intentionally fails here: it has no immutable audited snapshot.
    createAiTreatmentPlanArtifact({
      goal: 'External AI treatment runner validation.',
      modelLabel: 'external-runner',
      projectId: 'external-runner',
      projectUpdatedAt: 0,
      providerLabel: 'external-runner',
      recipeSnapshot: policyRecipe,
      selectedProjectRefIds: ['external-runner'],
      toolCallSummaries: [{ command: 'run-recipe-json', stepCount: policyRecipe.steps.length, tool: 'external-runner' }],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Recipe failed strict AI treatment artifact validation.';
    return {
      recipe: null,
      reason: recipe.steps.some((step) => step.type === 'apply-look-preset')
        ? 'Portable look recipes require a version 3 AI treatment plan artifact with its exact audited snapshot. ' + message
        : 'Recipe is not a strict AI treatment artifact: ' + message,
    };
  }
  return { recipe };
}

/** Fail-closed policy below tool discovery, sharing the product replay authority. */
export function aiTreatmentExecutionPolicy(
  value: unknown,
  mode: AiTreatmentExecutionMode,
  capabilitySideEffect?: string | null,
): AiTreatmentExecutionPolicyResult {
  const command = record(value);
  if (!command || typeof command.command !== 'string') return { allowed: false, reason: 'Unknown automation command is rejected.' };
  if (capabilitySideEffect && !['none', 'planning', 'document'].includes(capabilitySideEffect)) return { allowed: false, reason: 'Non-document capability side effects are rejected.' };
  const name = command.command;
  const readOnly = new Set(['get-status', 'get-manifest', 'get-prompt', 'list-recipes', 'list-editor-commands', 'preview-editor-command', 'get-creative-brief-example', 'plan-creative-brief', 'list-task-packs', 'get-task-pack-command', 'validate-recipe']);
  if (readOnly.has(name)) return { allowed: true };
  if (name !== 'run-recipe-json') return { allowed: false, reason: 'Only inspected reads and a target-document recipe are allowed.' };
  const validated = replaySafeRecipeFromCommand(command, mode);
  if (!validated.recipe) return { allowed: false, reason: validated.reason };
  return validated.artifact
    ? { allowed: true, executionCommand: { command: 'run-ai-treatment-artifact', payload: { artifact: JSON.stringify(validated.artifact) } } }
    : { allowed: true };
}

/** Progress is relative to the actual rollout selection, never a source-file index. */
export function aiTreatmentProgressIndex(selectedIndex: number, targetCount: number): number {
  if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= targetCount) {
    throw new Error('Selected target index is outside the rollout.');
  }
  return selectedIndex + 1;
}
