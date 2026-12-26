/**
 * Single-photo replay plan for a recorded automation (draft ADR rec-automate,
 * decision 9). Pure: binds a compiled plan to one photo and says which
 * existing Keep can make the whole automation one History command. It writes
 * no History, reads no store and never calls a model.
 *
 * The existing Keeps take one tier each:
 * - the role tier (a bound `LayerProgram`) is kept by the Ask/engine canvas
 *   host (`GeneralImageCanvasPort.publish`), one History command, pixels only;
 * - document steps (text, layer properties) are closed recipe steps.
 * `publish` accepts no document mutation (its only extra input is
 * `GeneralImageProjectKeepMutation` = `isolationToken | deferHistoryCleanup`),
 * so an automation with both tiers cannot be one command today. Such a plan is
 * `blocked` with `RECORDED_REPLAY_BLOCKERS.mixedTiers`; it is never split into
 * two commands. Box-placed role steps are in the bound program as a `{ rect }`
 * where (rec-rectrun), so they take the LayerProgram Keep; a box that cannot be
 * placed on this photo is a failed precondition and holds. More than one
 * document step is blocked (each recipe step is its own editor action).
 */

import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { RecordedHoldReasonKeyV1 } from './recordedAutomationCopy';
import type { RecordedSizeLineStyleV1 } from './recordedAutomationTypes';
import {
  bindRecordedToPhotoV1,
  type RecordedCompiledPlanV1,
  type RecordedPhotoBindingV1,
  type RecordedPhotoFactsV1,
} from './recordedCompile';

/** Why a ready plan has no single-command Keep. Developer text for the report and logs, not UI copy. */
export const RECORDED_REPLAY_BLOCKERS = Object.freeze({
  mixedTiers: 'The role-tier Keep (GeneralImageCanvasPort.publish) takes pixels only and accepts no document steps, so role and document steps cannot be one History command.',
  documentSteps: 'Recipe steps run as separate editor actions; no existing Keep groups several of them into one History command.',
  crop: 'A crop is an editor action of its own; no existing Keep makes it and the other steps one History command.',
} as const);

export type RecordedReplayBlockerV1 = keyof typeof RECORDED_REPLAY_BLOCKERS;

/** A failed precondition: `stepId` is `'*'` for a whole-photo steering hold. */
export interface RecordedReplayHoldV1 {
  readonly stepId: string;
  readonly reason: RecordedHoldReasonKeyV1;
  /** Only for 'font-missing': the font family that is not available. */
  readonly font?: string;
}

export type RecordedReplayPlanV1 =
  | Readonly<{ status: 'held'; holds: readonly RecordedReplayHoldV1[]; binding: RecordedPhotoBindingV1 }>
  | Readonly<{ status: 'nothing'; binding: RecordedPhotoBindingV1 }>
  | Readonly<{ status: 'blocked'; blocker: RecordedReplayBlockerV1; binding: RecordedPhotoBindingV1 }>
  | Readonly<{ status: 'ready'; keep: 'layer-program'; layerProgram: LayerProgram; binding: RecordedPhotoBindingV1 }>
  | Readonly<{ status: 'ready'; keep: 'document-recipe'; recipe: AutomationRecipe; binding: RecordedPhotoBindingV1 }>
  | Readonly<{ status: 'ready'; keep: 'size-line-style'; sizeLineStyle: RecordedSizeLineStyleV1; binding: RecordedPhotoBindingV1 }>;

/** The failed preconditions of one binding, in check order. */
export function recordedHoldsOfV1(binding: RecordedPhotoBindingV1): RecordedReplayHoldV1[] {
  const holds: RecordedReplayHoldV1[] = [];
  for (const entry of binding.preconditions) {
    if (!entry.ok && entry.reason !== null) holds.push({ stepId: entry.stepId, reason: entry.reason });
  }
  return holds;
}

/** Binds a plan to one photo and picks the one Keep that can take all of it, or says why none can. */
export function planRecordedReplayV1(plan: RecordedCompiledPlanV1, photo: RecordedPhotoFactsV1): RecordedReplayPlanV1 {
  const binding = bindRecordedToPhotoV1(plan, photo);
  const holds = recordedHoldsOfV1(binding);
  if (binding.held || holds.length > 0) return { status: 'held', holds, binding };
  const roleTier = binding.layerProgram;
  const documentTier = binding.recipe;
  if (roleTier && documentTier) return { status: 'blocked', blocker: 'mixedTiers', binding };
  if (roleTier) return { status: 'ready', keep: 'layer-program', layerProgram: roleTier, binding };
  if (documentTier && documentTier.steps.length > 1) return { status: 'blocked', blocker: 'documentSteps', binding };
  if (documentTier) return { status: 'ready', keep: 'document-recipe', recipe: documentTier, binding };
  if (plan.sizeLineStyle) return { status: 'ready', keep: 'size-line-style', sizeLineStyle: plan.sizeLineStyle.style, binding };
  return { status: 'nothing', binding };
}
