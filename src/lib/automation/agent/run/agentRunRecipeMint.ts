/**
 * ADR 0028 — the settled-run → Jobs bridge, mint half.
 *
 * Turns one settled Interactive Agent Run's ordered ledger of accepted,
 * proven mutations into a reusable `AutomationRecipe` draft, or refuses with
 * closed coded reasons naming exactly which committed edits blocked it.
 *
 * The mint grants nothing. Its output is an ordinary automation recipe draft:
 * queueing it against a project goes through the exact same human-consented
 * project-batch flow as any hand-written recipe (project review, target
 * selection, test-photo canary, explicit queue gesture, and
 * `assertProjectBatchActionPolicy` / `validateAutomationRecipe` at every
 * enqueue). Nothing here submits, schedules, or executes anything.
 *
 * ## The closed expressibility check
 * Each committed mutation must map onto an existing `AutomationRecipeStep`
 * type — the recipe grammar in `recipe/recipes.ts` is the fixed target, and
 * this module never widens it:
 * - `gimpshop.apply_recipe`        → `apply-photo-action` (minus the actions
 *   `projectBatchActionPolicy` structurally forbids in batches);
 * - `gimpshop.apply_portable_look` → `apply-look-preset` (the layer handle is
 *   deliberately dropped: batch recipes run on materialized single-layer
 *   sources, exactly like the reviewed AI-treatment lane);
 * - `gimpshop.add_text_layer`      → `add-text-layer`, only when the accepted
 *   arguments stay inside the recipe step's own vocabulary (extended
 *   typography such as fontFamily/fontWeight cannot be carried);
 * - `gimpshop.resize_canvas`       → `resize-canvas` for explicit
 *   width/height/anchor; whole-document flips/rotations have no recipe step.
 * - `gimpshop.manage_effect` (action `add` only) → `minted-effect-add`,
 *   `gimpshop.add_adjustment` → `minted-adjustment-add`, and
 *   `gimpshop.set_layer_properties` → `minted-layer-property` (ADR 0030):
 *   mint-only steps carrying the journal's committed, human-reviewed values,
 *   frozen at mint. Layer handles are dropped exactly like the portable-look
 *   handle; provider plans and imports can never carry these step types.
 *
 * Destructive raster transforms, selection, mask, layer-stack,
 * spatial-transform, and undo-authority mutations — plus effect update /
 * remove / toggle, which reference an existing effect index on the reviewed
 * document — remain structurally NON-expressible: the mint refuses and lists
 * them. Emission is all-or-nothing — a recipe that silently drops a committed
 * edit would claim to replay a result it does not produce.
 *
 * ## Provenance (the `ai-treatment-plan-v1` idiom, recipe-schema edition)
 * The minted draft carries a versioned mint marker in fields the recipe
 * schema already owns: the closed `agent-run-recipe-mint-v1` tag plus a fixed
 * name/description naming the reviewed interactive origin. The durable Jobs
 * snapshot decoder (`decodeRecipeSnapshot`) canonicalizes recipes against the
 * closed schema, so the marker deliberately rides `tags`/`description` — the
 * same channel the Jobs view model already reads for `ai-treatment` — rather
 * than a new field. No goal text, document identity, layer identity, or image
 * bytes enter the recipe beyond what the recipe schema already carries.
 */
import {
  AGENT_RUN_PROCEDURE_RECORDER_VERSION,
  type AgentAcceptedMutationLedgerV1,
  type AgentAcceptedMutationLedgerEntryV1,
} from './agentRunProcedureRecorder';
import { extractAgentPhotoActionV1 } from '@/lib/automation/agent/recipe/agentPhotoAction';
import { parseAgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import { parseAgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { parseAgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import {
  parseAgentAddTextLayerV1,
  parseAgentApplyPortableLookV1,
  parseAgentResizeCanvasV1,
} from '@/lib/automation/agent/recipe/agentRecipeActions';
import { PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS } from '@/lib/automation/project/projectBatchActionPolicy';
import {
  AUTOMATION_MINTED_RECIPE_TAG,
  validateAutomationRecipe,
  type AutomationMintedStepParams,
  type AutomationRecipe,
  type AutomationRecipeStep,
} from '@/lib/automation/recipe/recipes';

export const AGENT_RUN_RECIPE_MINT_VERSION = 'agent-run-recipe-mint-v1' as const;
/**
 * The provenance marker carried in the minted recipe's closed tag list. The
 * value is owned by the recipe schema (`AUTOMATION_MINTED_RECIPE_TAG`, ADR
 * 0030) because the shared validator gates `minted-*` steps on it.
 */
export const AGENT_RUN_MINTED_RECIPE_TAG: typeof AGENT_RUN_RECIPE_MINT_VERSION = AUTOMATION_MINTED_RECIPE_TAG as typeof AGENT_RUN_RECIPE_MINT_VERSION;
/** Base id; the save path still uniquifies it against the local library. */
export const AGENT_RUN_MINTED_RECIPE_ID = 'agent-run-minted-batch-recipe' as const;
export const AGENT_RUN_MINTED_RECIPE_NAME = 'Reviewed Agent Run Result' as const;

export type AgentRunRecipeMintBlockerReasonV1 =
  | 'selection-or-mask-step'
  | 'layer-structure-step'
  | 'layer-geometry-step'
  | 'whole-document-geometry-step'
  | 'destructive-raster-step'
  | 'effect-not-in-recipe-grammar'
  | 'typography-not-in-recipe-grammar'
  | 'batch-forbidden-photo-action'
  | 'authority-step';

/** One committed edit the recipe grammar cannot carry; `step` is 1-based run order. */
export interface AgentRunRecipeMintBlockerV1 {
  readonly step: number;
  readonly tool: string;
  readonly reason: AgentRunRecipeMintBlockerReasonV1;
}

export type AgentRunRecipeMintRefusalCodeV1 =
  | 'no-committed-mutations'
  | 'ledger-inconsistent'
  | 'unproven-mutation'
  | 'steps-not-recipe-expressible';

export type AgentRunRecipeMintResultV1 =
  | Readonly<{
      readonly status: 'minted';
      readonly recipe: AutomationRecipe;
      readonly stepCount: number;
    }>
  | Readonly<{
      readonly status: 'refused';
      readonly reason: AgentRunRecipeMintRefusalCodeV1;
      /** Nonempty exactly when `reason` is `steps-not-recipe-expressible`. */
      readonly blockers: readonly AgentRunRecipeMintBlockerV1[];
    }>;

/** Closed local copy for every refusal; never model text. */
export const AGENT_RUN_RECIPE_MINT_REFUSAL_COPY: Readonly<
  Record<AgentRunRecipeMintRefusalCodeV1, string>
> = Object.freeze({
  'no-committed-mutations':
    'This run has no committed edits to apply to more images.',
  'ledger-inconsistent':
    'The in-tab record of committed edits is incomplete or inconsistent for this run, so no batch recipe was minted.',
  'unproven-mutation':
    'A committed edit lacks its exact one-revision proof, so no batch recipe was minted.',
  'steps-not-recipe-expressible':
    'Some committed edits cannot be expressed as reusable recipe steps, so no batch recipe was minted.',
});

/** Closed per-blocker copy; rendered beneath the refusal sentence. */
export const AGENT_RUN_RECIPE_MINT_BLOCKER_COPY: Readonly<
  Record<AgentRunRecipeMintBlockerReasonV1, string>
> = Object.freeze({
  'selection-or-mask-step':
    'Selection and mask edits are structurally excluded from batch recipes.',
  'layer-structure-step':
    'Layer stack changes have no reusable-recipe step.',
  'layer-geometry-step':
    'Layer transforms are spatial and cannot enter a batch recipe.',
  'whole-document-geometry-step':
    'Whole-document flips and rotations have no reusable-recipe step.',
  'destructive-raster-step':
    'Destructive raster transforms are excluded from batch recipes by construction.',
  'effect-not-in-recipe-grammar':
    'Only newly added effects can replay in a batch recipe; edits to an existing effect (update, remove, toggle) have no reusable-recipe step.',
  'typography-not-in-recipe-grammar':
    'This text edit uses typography settings the reusable-recipe grammar cannot carry.',
  'batch-forbidden-photo-action':
    'This photo action depends on selection, workspace, or another layer, and project batches exclude it.',
  'authority-step':
    'Undo-authority steps never enter a batch recipe.',
});

export function agentRunRecipeMintBlockerSummaryV1(
  blocker: AgentRunRecipeMintBlockerV1,
): string {
  return `Edit ${blocker.step}: ${AGENT_RUN_RECIPE_MINT_BLOCKER_COPY[blocker.reason]}`;
}

/** True when a recipe carries the closed ADR 0028 mint-provenance marker. */
export function isAgentRunMintedRecipeV1(
  recipe: Pick<AutomationRecipe, 'tags'>,
): boolean {
  return recipe.tags.includes(AGENT_RUN_MINTED_RECIPE_TAG);
}

const FORBIDDEN_PHOTO_ACTIONS = new Set<string>(
  PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS,
);

/** Every known non-expressible mutation tool, keyed to its closed reason. */
const NON_EXPRESSIBLE_TOOL_REASONS: ReadonlyMap<
  string,
  AgentRunRecipeMintBlockerReasonV1
> = new Map([
  ['gimpshop.manage_selection', 'selection-or-mask-step'],
  ['gimpshop.manage_layer_mask', 'selection-or-mask-step'],
  ['gimpshop.manage_layer_stack', 'layer-structure-step'],
  ['gimpshop.transform_layer', 'layer-geometry-step'],
  ['gimpshop.transform_raster_layer', 'destructive-raster-step'],
  ['gimpshop.revert_last_agent_change', 'authority-step'],
]);

const EXPRESSIBLE_TOOLS = new Set([
  'gimpshop.apply_recipe',
  'gimpshop.apply_portable_look',
  'gimpshop.add_text_layer',
  'gimpshop.resize_canvas',
  'gimpshop.manage_effect',
  'gimpshop.add_adjustment',
  'gimpshop.set_layer_properties',
]);

/**
 * Copies frozen, possibly null-prototype parsed params into plain JSON data
 * for the recipe step. Committed values are already registry-validated; this
 * only normalizes object identity so the recipe clones and serializes.
 */
function plainMintedParams(
  params: Readonly<Record<string, unknown>> | undefined,
): AutomationMintedStepParams | undefined {
  if (params === undefined || Object.keys(params).length === 0) return undefined;
  return JSON.parse(JSON.stringify(params)) as AutomationMintedStepParams;
}

function refuse(
  reason: AgentRunRecipeMintRefusalCodeV1,
  blockers: readonly AgentRunRecipeMintBlockerV1[] = [],
): AgentRunRecipeMintResultV1 {
  return Object.freeze({
    status: 'refused' as const,
    reason,
    blockers: Object.freeze([...blockers]),
  });
}

function ledgerShape(value: unknown): AgentAcceptedMutationLedgerV1 | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Partial<AgentAcceptedMutationLedgerV1>;
  if (
    candidate.version !== AGENT_RUN_PROCEDURE_RECORDER_VERSION ||
    typeof candidate.overflowed !== 'boolean' ||
    !Array.isArray(candidate.entries)
  )
    return null;
  return candidate as AgentAcceptedMutationLedgerV1;
}

function provenEntry(
  value: unknown,
): AgentAcceptedMutationLedgerEntryV1 | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entry = value as AgentAcceptedMutationLedgerEntryV1;
  if (
    typeof entry.tool !== 'string' ||
    !entry.args ||
    typeof entry.args !== 'object' ||
    !Number.isSafeInteger(entry.revisionBefore) ||
    !Number.isSafeInteger(entry.revisionAfter)
  )
    return null;
  return entry;
}

/**
 * Maps one accepted, proven mutation onto one recipe step, or names why it
 * cannot be carried. `null` step + `null` blocker means the ledger itself is
 * inconsistent (an accepted mutation whose recorded arguments no longer parse
 * through the same closed grammar the run accepted them with).
 */
function mapEntry(
  entry: AgentAcceptedMutationLedgerEntryV1,
  step: number,
):
  | { readonly step: AutomationRecipeStep; readonly blocker: null }
  | { readonly step: null; readonly blocker: AgentRunRecipeMintBlockerV1 }
  | { readonly step: null; readonly blocker: null } {
  const blocked = (
    reason: AgentRunRecipeMintBlockerReasonV1,
  ): { readonly step: null; readonly blocker: AgentRunRecipeMintBlockerV1 } => ({
    step: null,
    blocker: Object.freeze({ step, tool: entry.tool, reason }),
  });
  const inconsistent = { step: null, blocker: null } as const;

  const knownReason = NON_EXPRESSIBLE_TOOL_REASONS.get(entry.tool);
  if (knownReason !== undefined) return blocked(knownReason);
  if (!EXPRESSIBLE_TOOLS.has(entry.tool)) return inconsistent;

  if (entry.tool === 'gimpshop.apply_recipe') {
    const action = extractAgentPhotoActionV1(entry.args);
    if (!action) return inconsistent;
    if (FORBIDDEN_PHOTO_ACTIONS.has(action.action))
      return blocked('batch-forbidden-photo-action');
    return {
      step: { type: 'apply-photo-action', action: action.action },
      blocker: null,
    };
  }
  if (entry.tool === 'gimpshop.apply_portable_look') {
    const look = parseAgentApplyPortableLookV1(entry.args);
    if (!look) return inconsistent;
    // The local layer handle is deliberately dropped: batch recipes run on
    // materialized single-layer sources, and no local identity may survive.
    return {
      step: { type: 'apply-look-preset', presetId: look.presetId },
      blocker: null,
    };
  }
  if (entry.tool === 'gimpshop.add_text_layer') {
    const text = parseAgentAddTextLayerV1(entry.args);
    if (!text) return inconsistent;
    if (
      text.fontFamily !== undefined ||
      text.fontWeight !== undefined ||
      text.fontStretch !== undefined ||
      text.letterSpacing !== undefined ||
      text.lineHeight !== undefined
    )
      return blocked('typography-not-in-recipe-grammar');
    return {
      step: {
        type: 'add-text-layer',
        text: {
          content: text.content,
          ...(text.align !== undefined ? { align: text.align } : {}),
          ...(text.bold !== undefined ? { bold: text.bold } : {}),
          ...(text.italic !== undefined ? { italic: text.italic } : {}),
          ...(text.color !== undefined ? { color: text.color } : {}),
          ...(text.fontSize !== undefined ? { fontSize: text.fontSize } : {}),
        },
      },
      blocker: null,
    };
  }
  if (entry.tool === 'gimpshop.manage_effect') {
    const effect = parseAgentManageEffectV1(entry.args);
    // ADR 0030: only a newly added effect carries frozen reviewed values that
    // replay on a fresh target. update/remove/toggle reference an existing
    // effect index on the reviewed document and stay non-expressible; an
    // unparseable committed entry is treated the same closed way (the visible
    // blocker names the edit instead of a bare ledger refusal).
    if (!effect || effect.action !== 'add')
      return blocked('effect-not-in-recipe-grammar');
    // The local layer handle is dropped, exactly like apply_portable_look:
    // batch recipes run on materialized single-layer sources, and the batch
    // executor targets the active layer for layer scope.
    const params = plainMintedParams(effect.params);
    return {
      step: {
        type: 'minted-effect-add',
        op: effect.op,
        scope: effect.target,
        ...(params !== undefined ? { params } : {}),
        ...(effect.opacityBps !== undefined
          ? { opacityBps: effect.opacityBps }
          : {}),
      },
      blocker: null,
    };
  }
  if (entry.tool === 'gimpshop.add_adjustment') {
    const adjustment = parseAgentAddAdjustmentV1(entry.args);
    if (!adjustment) return inconsistent;
    const params = plainMintedParams(adjustment.params);
    return {
      step: {
        type: 'minted-adjustment-add',
        op: adjustment.op,
        scope: adjustment.target,
        ...(params !== undefined ? { params } : {}),
        ...(adjustment.opacityBps !== undefined
          ? { opacityBps: adjustment.opacityBps }
          : {}),
      },
      blocker: null,
    };
  }
  if (entry.tool === 'gimpshop.set_layer_properties') {
    const properties = parseAgentSetLayerPropertiesV1(entry.args);
    if (!properties) return inconsistent;
    // The opaque layer handle is dropped; replay targets the active layer of
    // the materialized single-layer batch source.
    return {
      step: {
        type: 'minted-layer-property',
        ...(properties.visible !== undefined
          ? { visible: properties.visible }
          : {}),
        ...(properties.opacityBps !== undefined
          ? { opacityBps: properties.opacityBps }
          : {}),
        ...(properties.blendMode !== undefined
          ? { blendMode: properties.blendMode }
          : {}),
      },
      blocker: null,
    };
  }
  // gimpshop.resize_canvas: explicit bounds carry over; whole-document
  // geometry (flips/rotations) has no recipe step.
  const resize = parseAgentResizeCanvasV1(entry.args);
  if (!resize) return inconsistent;
  if ('operation' in resize) return blocked('whole-document-geometry-step');
  return {
    step: {
      type: 'resize-canvas',
      width: resize.width,
      height: resize.height,
      anchor: resize.anchor,
    },
    blocker: null,
  };
}

/**
 * All-or-nothing mint. `mutationsUsed` is the run's consumed
 * mutation-authority count: when the ledger does not account for every unit
 * (an uncertain commit, a hydrated resume, a poisoned append), the mint
 * refuses instead of emitting a recipe that silently omits a committed edit.
 */
export function mintAgentRunRecipeV1(
  ledger: AgentAcceptedMutationLedgerV1 | unknown,
  options: Readonly<{ readonly mutationsUsed: number }>,
): AgentRunRecipeMintResultV1 {
  try {
    const record = ledgerShape(ledger);
    if (!record || record.overflowed) return refuse('ledger-inconsistent');
    if (record.entries.length === 0) return refuse('no-committed-mutations');
    if (
      !Number.isSafeInteger(options.mutationsUsed) ||
      options.mutationsUsed < 0 ||
      record.entries.length !== options.mutationsUsed
    )
      return refuse('ledger-inconsistent');

    const steps: AutomationRecipeStep[] = [];
    const blockers: AgentRunRecipeMintBlockerV1[] = [];
    for (let index = 0; index < record.entries.length; index += 1) {
      const entry = provenEntry(record.entries[index]);
      if (!entry) return refuse('ledger-inconsistent');
      if (entry.revisionAfter !== entry.revisionBefore + 1)
        return refuse('unproven-mutation');
      if (
        index > 0 &&
        entry.revisionBefore !==
          (record.entries[index - 1] as AgentAcceptedMutationLedgerEntryV1)
            .revisionAfter
      )
        return refuse('ledger-inconsistent');
      const mapped = mapEntry(entry, index + 1);
      if (mapped.step) steps.push(mapped.step);
      else if (mapped.blocker) blockers.push(mapped.blocker);
      else return refuse('ledger-inconsistent');
    }
    if (blockers.length > 0)
      return refuse('steps-not-recipe-expressible', blockers);

    const stepCount = steps.length;
    const recipe: AutomationRecipe = {
      id: AGENT_RUN_MINTED_RECIPE_ID,
      name: AGENT_RUN_MINTED_RECIPE_NAME,
      description:
        `Minted from a reviewed interactive Agent Run: ${stepCount} committed ` +
        `${stepCount === 1 ? 'edit' : 'edits'}, in run order. Queueing still ` +
        'requires the project batch review: choose a project and targets, ' +
        'test one photo, then queue.',
      loop: 'product-cleanup',
      tags: ['agent-run', AGENT_RUN_MINTED_RECIPE_TAG],
      steps,
    };
    // Fail closed: a minted draft must already satisfy the exact validator the
    // enqueue flow re-runs. A failure here is an internal inconsistency, never
    // something to hand to the operator as a queueable recipe.
    if (!validateAutomationRecipe(recipe).ok)
      return refuse('ledger-inconsistent');
    return Object.freeze({ status: 'minted' as const, recipe, stepCount });
  } catch {
    return refuse('ledger-inconsistent');
  }
}
