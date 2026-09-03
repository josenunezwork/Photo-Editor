import { describe, expect, it } from 'vitest';

import {
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  recordAcceptedAgentMutationV1,
  type AgentAcceptedMutationLedgerV1,
} from './agentRunProcedureRecorder';
import {
  AGENT_RUN_MINTED_RECIPE_ID,
  AGENT_RUN_MINTED_RECIPE_NAME,
  AGENT_RUN_MINTED_RECIPE_TAG,
  AGENT_RUN_RECIPE_MINT_BLOCKER_COPY,
  AGENT_RUN_RECIPE_MINT_REFUSAL_COPY,
  agentRunRecipeMintBlockerSummaryV1,
  isAgentRunMintedRecipeV1,
  mintAgentRunRecipeV1,
} from './agentRunRecipeMint';
import {
  AUTOMATION_MINTED_STEP_INGESTION_ERROR_CODE,
  parseAutomationRecipeJson,
  parseStoredAutomationRecipeJson,
  validateAutomationRecipe,
} from '@/lib/automation/recipe/recipes';
import { projectBatchActionPolicyErrors } from '@/lib/automation/project/projectBatchActionPolicy';

const runDocument = (revision: number) => ({
  id: 'doc-1',
  revision,
  layers: [{ id: 'layer-id-one', type: 'raster' }],
});

function ledgerOf(
  accepted: readonly Readonly<{
    tool: string;
    args: Readonly<Record<string, unknown>>;
  }>[],
  firstRevision = 3,
): AgentAcceptedMutationLedgerV1 {
  let ledger = EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
  let revision = firstRevision;
  for (const entry of accepted) {
    ledger = recordAcceptedAgentMutationV1(ledger, {
      tool: entry.tool,
      args: entry.args,
      document: runDocument(revision),
      revisionBefore: revision,
      revisionAfter: revision + 1,
    });
    revision += 1;
  }
  return ledger;
}

const PHOTO_ACTION = {
  tool: 'gimpshop.apply_recipe',
  args: { steps: [{ type: 'apply-photo-action', action: 'dehaze' }] },
} as const;
const PORTABLE_LOOK = {
  tool: 'gimpshop.apply_portable_look',
  args: { layer: 'layer-1', presetId: 'warm-sunset' },
} as const;
const TEXT_LAYER = {
  tool: 'gimpshop.add_text_layer',
  args: { content: 'Summer Sale', align: 'center', bold: true, color: '#3b82f6' },
} as const;
const RESIZE_CANVAS = {
  tool: 'gimpshop.resize_canvas',
  args: { width: 1080, height: 1080, anchor: 'center' },
} as const;
const EFFECT_ADD_LAYER = {
  tool: 'gimpshop.manage_effect',
  args: {
    action: 'add',
    target: 'layer',
    layer: 'layer-1',
    op: 'gaussian-blur',
    params: { stdDevX: 2, stdDevY: 2 },
    opacityBps: 9_000,
  },
} as const;
const EFFECT_ADD_DOCUMENT = {
  tool: 'gimpshop.manage_effect',
  args: { action: 'add', target: 'document', op: 'sharpen' },
} as const;
const EFFECT_UPDATE = {
  tool: 'gimpshop.manage_effect',
  args: {
    action: 'update',
    target: 'layer',
    layer: 'layer-1',
    effectIndex: 0,
    op: 'gaussian-blur',
    params: { stdDevX: 3 },
  },
} as const;
const ADJUSTMENT_ADD = {
  tool: 'gimpshop.add_adjustment',
  args: {
    action: 'add',
    target: 'layer',
    layer: 'layer-1',
    op: 'brightness-contrast',
    params: { brightness: 0.2, contrast: 0.1 },
  },
} as const;
const LAYER_PROPERTIES = {
  tool: 'gimpshop.set_layer_properties',
  args: { layer: 'layer-1', visible: true, opacityBps: 8_000, blendMode: 'multiply' },
} as const;

describe('mintAgentRunRecipeV1', () => {
  it('mints a valid recipe from a clean expressible ledger, steps in run order', () => {
    const result = mintAgentRunRecipeV1(
      ledgerOf([PHOTO_ACTION, PORTABLE_LOOK, TEXT_LAYER, RESIZE_CANVAS]),
      { mutationsUsed: 4 },
    );
    expect(result.status).toBe('minted');
    if (result.status !== 'minted') return;
    expect(result.stepCount).toBe(4);
    expect(result.recipe.steps).toEqual([
      { type: 'apply-photo-action', action: 'dehaze' },
      { type: 'apply-look-preset', presetId: 'warm-sunset' },
      {
        type: 'add-text-layer',
        text: {
          content: 'Summer Sale',
          align: 'center',
          bold: true,
          color: '#3b82f6',
        },
      },
      { type: 'resize-canvas', width: 1080, height: 1080, anchor: 'center' },
    ]);
    // The draft already satisfies the exact validators the enqueue flow
    // re-runs, so pre-filling can never skip a check.
    expect(validateAutomationRecipe(result.recipe).ok).toBe(true);
    expect(projectBatchActionPolicyErrors(result.recipe)).toEqual([]);
  });

  it('carries the closed mint-provenance marker and no run identity', () => {
    const result = mintAgentRunRecipeV1(ledgerOf([PHOTO_ACTION]), {
      mutationsUsed: 1,
    });
    expect(result.status).toBe('minted');
    if (result.status !== 'minted') return;
    expect(result.recipe.id).toBe(AGENT_RUN_MINTED_RECIPE_ID);
    expect(result.recipe.name).toBe(AGENT_RUN_MINTED_RECIPE_NAME);
    expect(result.recipe.tags).toContain(AGENT_RUN_MINTED_RECIPE_TAG);
    expect(isAgentRunMintedRecipeV1(result.recipe)).toBe(true);
    expect(result.recipe.description).toContain(
      'reviewed interactive Agent Run',
    );
    // No goal text, document identity, layer identity, or image bytes: the
    // serialized draft carries only recipe-schema fields and closed values.
    const serialized = JSON.stringify(result.recipe);
    expect(serialized).not.toContain('doc-1');
    expect(serialized).not.toContain('layer-1');
    expect(serialized).not.toContain('layer-id-one');
    expect(Object.keys(result.recipe).sort()).toEqual([
      'description',
      'id',
      'loop',
      'name',
      'steps',
      'tags',
    ]);
  });

  it('refuses a journal with a non-expressible mutation, naming the blockers', () => {
    const result = mintAgentRunRecipeV1(
      // ADR 0030: effect update/remove/toggle reference an existing effect
      // index on the reviewed document and stay non-expressible, as does a
      // malformed committed manage_effect entry.
      ledgerOf([
        PHOTO_ACTION,
        { tool: 'gimpshop.manage_effect', args: { op: 'add' } },
        EFFECT_UPDATE,
      ]),
      { mutationsUsed: 3 },
    );
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'steps-not-recipe-expressible',
    });
    if (result.status !== 'refused') return;
    expect(result.blockers).toEqual([
      {
        step: 2,
        tool: 'gimpshop.manage_effect',
        reason: 'effect-not-in-recipe-grammar',
      },
      {
        step: 3,
        tool: 'gimpshop.manage_effect',
        reason: 'effect-not-in-recipe-grammar',
      },
    ]);
    expect(agentRunRecipeMintBlockerSummaryV1(result.blockers[0]!)).toBe(
      `Edit 2: ${AGENT_RUN_RECIPE_MINT_BLOCKER_COPY['effect-not-in-recipe-grammar']}`,
    );
  });

  it('mints effect, adjustment, and layer-property journals as minted-* steps (ADR 0030)', () => {
    const result = mintAgentRunRecipeV1(
      ledgerOf([EFFECT_ADD_LAYER, EFFECT_ADD_DOCUMENT, ADJUSTMENT_ADD, LAYER_PROPERTIES]),
      { mutationsUsed: 4 },
    );
    expect(result.status).toBe('minted');
    if (result.status !== 'minted') return;
    expect(result.recipe.steps).toEqual([
      {
        type: 'minted-effect-add',
        op: 'gaussian-blur',
        scope: 'layer',
        params: { stdDevX: 2, stdDevY: 2 },
        opacityBps: 9_000,
      },
      { type: 'minted-effect-add', op: 'sharpen', scope: 'document' },
      {
        type: 'minted-adjustment-add',
        op: 'brightness-contrast',
        scope: 'layer',
        params: { brightness: 0.2, contrast: 0.1 },
      },
      {
        type: 'minted-layer-property',
        visible: true,
        opacityBps: 8_000,
        blendMode: 'multiply',
      },
    ]);
    // The minted draft still satisfies the enqueue validators, carries the
    // provenance tag the validator requires for minted-* steps, and drops the
    // local layer handle exactly like the portable-look lane.
    expect(isAgentRunMintedRecipeV1(result.recipe)).toBe(true);
    expect(validateAutomationRecipe(result.recipe).ok).toBe(true);
    expect(projectBatchActionPolicyErrors(result.recipe)).toEqual([]);
    expect(JSON.stringify(result.recipe)).not.toContain('layer-1');
  });

  it('keeps minted drafts out of every ingestion parse while the stored parse round-trips them', () => {
    const result = mintAgentRunRecipeV1(ledgerOf([EFFECT_ADD_LAYER]), {
      mutationsUsed: 1,
    });
    expect(result.status).toBe('minted');
    if (result.status !== 'minted') return;
    const json = JSON.stringify(result.recipe);
    // Ingestion refusal does not depend on the (present, genuine) tag.
    const ingested = parseAutomationRecipeJson(json);
    expect(ingested.recipe).toBeNull();
    expect(
      ingested.errors.some((error) => error.startsWith(AUTOMATION_MINTED_STEP_INGESTION_ERROR_CODE)),
    ).toBe(true);
    const stored = parseStoredAutomationRecipeJson(json);
    expect(stored.errors).toEqual([]);
    expect(stored.recipe).toEqual(result.recipe);
  });

  it('refuses selection, mask, structure, transform, and authority steps by class', () => {
    const cases = [
      ['gimpshop.manage_selection', 'selection-or-mask-step'],
      ['gimpshop.manage_layer_mask', 'selection-or-mask-step'],
      ['gimpshop.manage_layer_stack', 'layer-structure-step'],
      ['gimpshop.transform_layer', 'layer-geometry-step'],
      ['gimpshop.transform_raster_layer', 'destructive-raster-step'],
      ['gimpshop.revert_last_agent_change', 'authority-step'],
    ] as const;
    for (const [tool, reason] of cases) {
      const result = mintAgentRunRecipeV1(ledgerOf([{ tool, args: { any: 1 } }]), {
        mutationsUsed: 1,
      });
      expect(result).toMatchObject({
        status: 'refused',
        reason: 'steps-not-recipe-expressible',
        blockers: [{ step: 1, tool, reason }],
      });
    }
  });

  it('refuses batch-forbidden photo actions and whole-document geometry', () => {
    const forbidden = mintAgentRunRecipeV1(
      ledgerOf([
        {
          tool: 'gimpshop.apply_recipe',
          args: {
            steps: [{ type: 'apply-photo-action', action: 'content-aware-fill' }],
          },
        },
      ]),
      { mutationsUsed: 1 },
    );
    expect(forbidden).toMatchObject({
      status: 'refused',
      blockers: [{ step: 1, reason: 'batch-forbidden-photo-action' }],
    });
    const geometry = mintAgentRunRecipeV1(
      ledgerOf([
        { tool: 'gimpshop.resize_canvas', args: { operation: 'rotate-90-cw' } },
      ]),
      { mutationsUsed: 1 },
    );
    expect(geometry).toMatchObject({
      status: 'refused',
      blockers: [{ step: 1, reason: 'whole-document-geometry-step' }],
    });
  });

  it('refuses text edits whose typography exceeds the recipe grammar', () => {
    const result = mintAgentRunRecipeV1(
      ledgerOf([
        {
          tool: 'gimpshop.add_text_layer',
          args: { content: 'Headline', fontWeight: 700 },
        },
      ]),
      { mutationsUsed: 1 },
    );
    expect(result).toMatchObject({
      status: 'refused',
      blockers: [{ step: 1, reason: 'typography-not-in-recipe-grammar' }],
    });
  });

  it('refuses an empty ledger, a count mismatch, an overflow, and a broken proof chain', () => {
    expect(
      mintAgentRunRecipeV1(EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1, {
        mutationsUsed: 0,
      }),
    ).toMatchObject({ status: 'refused', reason: 'no-committed-mutations' });
    expect(
      mintAgentRunRecipeV1(ledgerOf([PHOTO_ACTION]), { mutationsUsed: 2 }),
    ).toMatchObject({ status: 'refused', reason: 'ledger-inconsistent' });
    const overflowed: AgentAcceptedMutationLedgerV1 = {
      ...ledgerOf([PHOTO_ACTION]),
      overflowed: true,
    };
    expect(
      mintAgentRunRecipeV1(overflowed, { mutationsUsed: 1 }),
    ).toMatchObject({ status: 'refused', reason: 'ledger-inconsistent' });
    let broken = recordAcceptedAgentMutationV1(
      EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
      {
        tool: PHOTO_ACTION.tool,
        args: PHOTO_ACTION.args,
        document: runDocument(3),
        revisionBefore: 3,
        revisionAfter: 6,
      },
    );
    expect(
      mintAgentRunRecipeV1(broken, { mutationsUsed: 1 }),
    ).toMatchObject({ status: 'refused', reason: 'unproven-mutation' });
    broken = recordAcceptedAgentMutationV1(ledgerOf([PHOTO_ACTION]), {
      tool: PORTABLE_LOOK.tool,
      args: PORTABLE_LOOK.args,
      document: runDocument(9),
      revisionBefore: 9,
      revisionAfter: 10,
    });
    expect(
      mintAgentRunRecipeV1(broken, { mutationsUsed: 2 }),
    ).toMatchObject({ status: 'refused', reason: 'ledger-inconsistent' });
    expect(mintAgentRunRecipeV1(null, { mutationsUsed: 1 })).toMatchObject({
      status: 'refused',
      reason: 'ledger-inconsistent',
    });
  });

  it('keeps refusal and blocker copy closed and human-readable', () => {
    for (const copy of Object.values(AGENT_RUN_RECIPE_MINT_REFUSAL_COPY)) {
      expect(copy.length).toBeGreaterThan(0);
      expect(copy).not.toMatch(/\.\.\./);
    }
    for (const copy of Object.values(AGENT_RUN_RECIPE_MINT_BLOCKER_COPY)) {
      expect(copy.length).toBeGreaterThan(0);
    }
  });
});
