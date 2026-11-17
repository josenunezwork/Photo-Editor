/**
 * Operator-initiated History → recipe mint (ADR 0030 amendment).
 *
 * History labels are presentation copy, never an instruction grammar. A
 * command is recordable only when its local producer attached an exact,
 * already-admitted recipe step under the local-only `recipeMint` envelope.
 * Everything else is named as an unmappable command instead of guessed.
 */
import type { Command } from '@/state/history';

import { type AutomationRecipe, type AutomationRecipeStep } from './recipeTypes';
import { AUTOMATION_MINTED_RECIPE_TAG, validateAutomationRecipe } from './recipeValidation';
import { readHistoryRecipeMintWitnessV1, type HistoryRecipeMintLineageV1 } from './historyRecipeMintWitness';
export { historyRecipeDigestV1 } from './historyRecipeDigest';

export const HISTORY_RECIPE_MINT_VERSION = 'operator-history-recipe-mint-v1' as const;
export const HISTORY_RECIPE_MINT_TAG = HISTORY_RECIPE_MINT_VERSION;
export const HISTORY_RECIPE_MINT_ID = 'operator-history-minted-recipe' as const;

export interface HistoryRecipeMintEnvelopeV1 {
  readonly source: typeof HISTORY_RECIPE_MINT_VERSION;
  /** An existing, exact recipe step captured by the local command producer. */
  readonly step: unknown;
}

export type HistoryRecipeMintBlockerReasonV1 =
  | 'missing-exact-step'
  | 'invalid-exact-step'
  | 'duplicate-exact-step';

export interface HistoryRecipeMintBlockerV1 {
  readonly historyIndex: number;
  readonly label: string;
  readonly reason: HistoryRecipeMintBlockerReasonV1;
}

export interface HistoryRecipeMintReceiptV1 {
  readonly lineage: readonly HistoryRecipeMintLineageV1[];
  readonly producer: 'operator-history-mint';
}

export interface HistoryRecipeRangeV1 {
  readonly endIndex: number;
  readonly startIndex: number;
}

export type HistoryRecipeMintResultV1 = Readonly<{
  readonly blockers: readonly HistoryRecipeMintBlockerV1[];
  readonly range: HistoryRecipeRangeV1;
  readonly recipe: AutomationRecipe | null;
  readonly receipt: HistoryRecipeMintReceiptV1 | null;
  readonly stepCount: number;
}>;

function recipeStepFromCommand(command: Command): AutomationRecipeStep | null {
  const envelope = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command);
  if (!envelope) return null;
  const candidate: AutomationRecipe = {
    id: HISTORY_RECIPE_MINT_ID,
    name: 'History Recipe',
    description: 'Local validation envelope.',
    loop: 'product-cleanup',
    tags: [HISTORY_RECIPE_MINT_TAG, AUTOMATION_MINTED_RECIPE_TAG],
    steps: [envelope.step],
  };
  return validateAutomationRecipe(candidate).ok ? candidate.steps[0] ?? null : null;
}

function historyRange(entries: readonly Command[], range: HistoryRecipeRangeV1): readonly Command[] {
  if (!Number.isSafeInteger(range.startIndex) || !Number.isSafeInteger(range.endIndex)
    || range.startIndex < 0 || range.endIndex < range.startIndex || range.endIndex >= entries.length) {
    return [];
  }
  return entries.slice(range.startIndex, range.endIndex + 1);
}

/**
 * Builds a preview-only recipe. The caller must still show it and explicitly
 * persist it; this pure function has no storage, executor, or provider path.
 */
export function mintHistoryRecipeV1(
  undoStack: readonly Command[],
  range: HistoryRecipeRangeV1,
  details: Readonly<{ description: string; name: string }>,
): HistoryRecipeMintResultV1 {
  const commands = historyRange(undoStack, range);
  const blockers: HistoryRecipeMintBlockerV1[] = [];
  const lineage: HistoryRecipeMintLineageV1[] = [];
  const steps: AutomationRecipeStep[] = [];
  const consumedCommands = new Set<Command>();
  const lastSupersessionOffset = new Map<string, number>();

  commands.forEach((command, offset) => {
    const key = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command)?.lineage.supersedesKey;
    if (key) lastSupersessionOffset.set(key, offset);
  });

  commands.forEach((command, offset) => {
    const historyIndex = range.startIndex + offset;
    if (consumedCommands.has(command)) {
      blockers.push({ historyIndex, label: command.label, reason: 'duplicate-exact-step' });
      return;
    }
    consumedCommands.add(command);
    const witness = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command);
    const supersedesKey = witness?.lineage.supersedesKey;
    if (supersedesKey && lastSupersessionOffset.get(supersedesKey) !== offset) {
      return;
    }
    const step = recipeStepFromCommand(command);
    if (step) {
      steps.push(step);
      if (witness) lineage.push(witness.lineage);
      return;
    }
    blockers.push({
      historyIndex,
      label: command.label,
      reason: command.recipeMintWitness ? 'invalid-exact-step' : 'missing-exact-step',
    });
  });

  const recipe: AutomationRecipe | null = blockers.length === 0 && steps.length > 0
    ? {
      id: HISTORY_RECIPE_MINT_ID,
      name: details.name.trim() || 'Recorded History Recipe',
      description: details.description.trim()
        || 'Recorded locally from selected editor history steps. Queueing still requires project review, a test photo, and an explicit queue action.',
      loop: 'product-cleanup',
      tags: [...new Set([HISTORY_RECIPE_MINT_TAG, AUTOMATION_MINTED_RECIPE_TAG, ...lineage.map((entry) => 'history-parent:' + (entry.parentRecipeId ?? 'local'))])],
      steps,
    }
    : null;

  return Object.freeze({
    blockers: Object.freeze(blockers),
    range: Object.freeze({ ...range }),
    recipe: recipe && validateAutomationRecipe(recipe).ok ? Object.freeze(recipe) : null,
    receipt: recipe && validateAutomationRecipe(recipe).ok ? Object.freeze({ producer: 'operator-history-mint' as const, lineage: Object.freeze(lineage) }) : null,
    stepCount: steps.length,
  });
}

export function historyRecipeMintBlockerCopy(blocker: HistoryRecipeMintBlockerV1): string {
  return blocker.reason === 'missing-exact-step'
    ? 'This command did not retain an exact reusable recipe step.'
    : blocker.reason === 'duplicate-exact-step'
      ? 'This exact history command was selected more than once.'
      : 'This command retained values that no longer satisfy the closed recipe grammar.';
}

export function historyRecipeStepLabel(step: AutomationRecipeStep): string {
  switch (step.type) {
    case 'minted-effect-add': return 'Add effect: ' + step.op;
    case 'minted-adjustment-add': return 'Add adjustment: ' + step.op;
    case 'minted-layer-property': return 'Set layer properties';
    case 'apply-photo-action': return 'Apply photo action: ' + step.action;
    case 'apply-look-preset': return 'Apply look preset: ' + step.presetId;
    case 'apply-layer-style-preset': return 'Apply layer style preset: ' + step.presetId;
    case 'apply-text-style-preset': return 'Apply text style preset: ' + step.presetId;
    case 'add-text-layer': return 'Add text layer';
    case 'set-foreground-color': return 'Set foreground color';
    case 'set-background-color': return 'Set background color';
    case 'resize-canvas': return 'Resize canvas';
    case 'isolate-subject': return 'Isolate subject';
    case 'fit-to-window': return 'Fit to window';
    case 'export': return 'Export';
    case 'operator-note': return 'Operator note';
  }
}
