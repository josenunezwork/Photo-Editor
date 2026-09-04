import { describe, expect, it } from 'vitest';

import { OP_SPATIAL_CLASS } from '@/engine/ops/opSpatialClass';
import { AGENT_EFFECT_OPS_V1 } from '@/lib/automation/agent/agentEffect';
import { AGENT_ADJUSTMENT_OPS_V1 } from '@/lib/automation/agent/agentAdjustment';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';

import {
  assertProjectLookExecutableRecipeDigestV1,
  createProjectLookExecutableRecipeV1,
  LIBRARY_VERSION_OUTPUT_STEP_V1,
  parseProjectLookExecutableRecipeV1,
  PROJECT_LOOK_ALLOWED_ADJUSTMENT_OPS_V1,
  PROJECT_LOOK_ALLOWED_EFFECT_OPS_V1,
  PROJECT_LOOK_ALLOWED_OPS_V1,
} from './libraryVersionOutput';
import { AUTOMATION_RECIPE_SCHEMA } from './recipeSchemas';
import { AUTOMATION_MINTED_RECIPE_TAG, validateAutomationRecipe } from './recipeValidation';
import type { AutomationRecipe, AutomationRecipeStep } from './recipeTypes';

function mintedRecipe(steps: AutomationRecipeStep[]): AutomationRecipe {
  return {
    id: 'agent-run-minted',
    name: 'Minted look',
    description: 'Two committed edits from a reviewed local run.',
    loop: 'product-cleanup',
    tags: ['agent-run', AUTOMATION_MINTED_RECIPE_TAG],
    steps,
  };
}

const TWO_TONE_STEPS: AutomationRecipeStep[] = [
  { type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.35 } },
  { type: 'minted-effect-add', op: 'hue-saturation', scope: 'document', params: { saturation: 12 } },
];

async function executable(steps: AutomationRecipeStep[] = TWO_TONE_STEPS) {
  const result = await createProjectLookExecutableRecipeV1(mintedRecipe(steps));
  if (result.status !== 'accepted') throw new Error(`expected acceptance, got ${result.reason}`);
  return result.executable;
}

describe('the closed op subset', () => {
  it('names only real engine ops, and only pointwise ones', () => {
    for (const op of PROJECT_LOOK_ALLOWED_OPS_V1) {
      const spatialClass = OP_SPATIAL_CLASS[op as AdjustmentOpType] as { kind: string } | undefined;
      expect(spatialClass, `${op} is not a registered adjustment op`).toBeDefined();
      expect(spatialClass?.kind, `${op} is not pointwise`).toBe('pointwise');
    }
  });

  it('admits only ops the exact parser for that family accepts', () => {
    // A look whose op the parser will refuse could be minted, queued, and then
    // fail at every single target. Refusing it in the compiler is the honest
    // shape, and this keeps the two lists from drifting apart.
    for (const op of PROJECT_LOOK_ALLOWED_EFFECT_OPS_V1) {
      expect(AGENT_EFFECT_OPS_V1 as readonly string[], `${op} is not an agent effect op`).toContain(op);
    }
    for (const op of PROJECT_LOOK_ALLOWED_ADJUSTMENT_OPS_V1) {
      expect(AGENT_ADJUSTMENT_OPS_V1 as readonly string[], `${op} is not an agent adjustment op`).toContain(op);
    }
    // The map- and asset-shaped payloads stay out of both.
    for (const unparsable of ['curves', '3d-lut', 'gradient-map']) {
      expect(PROJECT_LOOK_ALLOWED_OPS_V1.has(unparsable), unparsable).toBe(false);
    }
  });

  it('excludes the pointwise ops whose meaning depends on position or resolution', () => {
    // These compile at 192 px and lie about the full-size result: grain,
    // halftone and dither change frequency with scale, and the procedural
    // overlays are placed in image coordinates.
    for (const geometric of [
      'vignette', 'film-grain', 'halftone', 'dither', 'lens-flare', 'light-leak', 'clouds', 'noise-rgb', 'noise-hsv',
    ]) {
      expect(PROJECT_LOOK_ALLOWED_OPS_V1.has(geometric), `${geometric} must not be admitted`).toBe(false);
    }
  });
});

describe('parseProjectLookExecutableRecipeV1', () => {
  it('accepts a locally minted, whole-image recipe with one terminal sink', async () => {
    const accepted = await executable();

    expect(accepted.steps[accepted.steps.length - 1]).toEqual(LIBRARY_VERSION_OUTPUT_STEP_V1);
    expect(accepted.steps).toHaveLength(3);
    expect(accepted.recipeDigest).toMatch(/^[0-9a-f]{16,128}$/);
  });

  it('refuses a recipe without the local mint provenance tag', async () => {
    const source = await executable();
    const result = parseProjectLookExecutableRecipeV1({
      ...source,
      recipe: { ...source.recipe, tags: ['agent-run'] },
    });

    expect(result).toEqual({ status: 'refused', reason: 'not-locally-minted' });
  });

  it('refuses every step class outside the subset, one at a time', async () => {
    const source = await executable();
    const cases: Array<readonly [AutomationRecipeStep | unknown, string]> = [
      [{ type: 'export', export: { format: 'png', fileSuffix: '-out' } }, 'unsupported-step'],
      [{ type: 'operator-note', note: 'check this one' }, 'unsupported-step'],
      [{ type: 'apply-photo-action', action: 'dehaze' }, 'unsupported-step'],
      [{ type: 'resize-canvas', width: 100, height: 100 }, 'unsupported-step'],
      [{ type: 'minted-layer-property', visible: true }, 'unsupported-step'],
      [{ type: 'minted-effect-add', op: 'gaussian-blur', scope: 'document' }, 'unsupported-op'],
      [{ type: 'minted-effect-add', op: 'vignette', scope: 'document' }, 'unsupported-op'],
      [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'layer' }, 'not-document-scope'],
      // The shared validator owns param shape, so a parameter token is
      // refused one gate earlier than the subset check. That is the point:
      // this compiler adds a restriction, it does not restate one.
      [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: '{{amount}}' } }, 'recipe-invalid'],
    ];

    for (const [step, reason] of cases) {
      const result = parseProjectLookExecutableRecipeV1({
        recipe: { ...source.recipe, steps: [step] },
        steps: [step, LIBRARY_VERSION_OUTPUT_STEP_V1],
        recipeDigest: source.recipeDigest,
      });
      expect(result, JSON.stringify(step)).toEqual({ status: 'refused', reason });
    }
  });

  it('refuses zero, duplicated, and non-terminal sinks', async () => {
    const source = await executable();

    expect(parseProjectLookExecutableRecipeV1({ ...source, steps: [...TWO_TONE_STEPS] }))
      .toEqual({ status: 'refused', reason: 'sink-missing' });
    expect(parseProjectLookExecutableRecipeV1({
      ...source,
      steps: [LIBRARY_VERSION_OUTPUT_STEP_V1, ...TWO_TONE_STEPS, LIBRARY_VERSION_OUTPUT_STEP_V1],
    })).toEqual({ status: 'refused', reason: 'sink-not-terminal' });
    expect(parseProjectLookExecutableRecipeV1({ ...source, steps: [LIBRARY_VERSION_OUTPUT_STEP_V1] }))
      .toEqual({ status: 'refused', reason: 'sink-missing' });
  });

  it('refuses a step list that is not exactly the recipe it is digested against', async () => {
    const source = await executable();
    const result = parseProjectLookExecutableRecipeV1({
      ...source,
      steps: [TWO_TONE_STEPS[0]!, LIBRARY_VERSION_OUTPUT_STEP_V1],
    });

    expect(result).toEqual({ status: 'refused', reason: 'steps-do-not-match-recipe' });
  });

  it('refuses a parameterized recipe: no value may be chosen after review', async () => {
    const source = await executable();
    const result = parseProjectLookExecutableRecipeV1({
      ...source,
      recipe: {
        ...source.recipe,
        parameters: [{ id: 'amount', label: 'Amount', defaultValue: '1' }],
      },
    });

    expect(result).toEqual({ status: 'refused', reason: 'parameterized' });
  });

  it('refuses an unparseable envelope, extra keys, and a malformed digest', async () => {
    const source = await executable();

    expect(parseProjectLookExecutableRecipeV1(null)).toEqual({ status: 'refused', reason: 'not-an-object' });
    expect(parseProjectLookExecutableRecipeV1({ ...source, recipeDigest: 'nope' }))
      .toEqual({ status: 'refused', reason: 'digest-invalid' });
    expect(parseProjectLookExecutableRecipeV1({ ...source, extra: 1 }))
      .toEqual({ status: 'refused', reason: 'not-an-object' });
  });
});

describe('the sink stays out of every authoring grammar', () => {
  it('is absent from the provider-facing recipe schema', () => {
    const schema = JSON.stringify(AUTOMATION_RECIPE_SCHEMA);

    expect(schema).not.toContain('library-version');
    expect(schema).not.toContain('replace-library-head');
  });

  it('is rejected by the shared recipe validator as an ordinary step', () => {
    const result = validateAutomationRecipe(mintedRecipe([
      LIBRARY_VERSION_OUTPUT_STEP_V1 as unknown as AutomationRecipeStep,
    ]));

    expect(result.ok).toBe(false);
  });
});

describe('assertProjectLookExecutableRecipeDigestV1', () => {
  it('accepts the recipe it was digested from', async () => {
    await expect(assertProjectLookExecutableRecipeDigestV1(await executable())).resolves.toBeUndefined();
  });

  it('refuses a recipe whose steps changed after review', async () => {
    const source = await executable();
    const tampered = {
      ...source,
      recipe: {
        ...source.recipe,
        steps: [
          { type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 3.5 } },
          source.recipe.steps[1]!,
        ] as AutomationRecipeStep[],
      },
    };

    await expect(assertProjectLookExecutableRecipeDigestV1(tampered)).rejects.toThrow(/no longer matches/);
  });
});
