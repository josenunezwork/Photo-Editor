import { describe, expect, it } from 'vitest';

import { AUTOMATION_LLM_TOOL_MANIFEST } from '@/lib/automation/recipe/llmToolManifest';
import { AUTOMATION_PHOTO_ACTIONS } from '@/lib/automation/recipe/recipeTypes';
import { validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import { parseProjectIntentPlanV1Json, serializeProjectIntentPlanV1 } from './projectIntentPlan';
import {
  PROJECT_INTENT_PROVIDER_DTO_SCHEMA,
  compileProjectIntentPlanningDto,
  parseProjectIntentPlanningDto,
  projectIntentCapabilityIndex,
  projectIntentDescribeToolResult,
  projectIntentDisclosesTool,
} from './projectIntentPlanningContract';
import { AUTOMATION_AGENT_CAPABILITIES } from '@/lib/automation/recipe/agentCapabilities';
import { PROJECT_INTENT_CAPABILITY_DISCLOSURE_MAX_BYTES, projectIntentPlanningInstruction } from './projectIntentDisclosure';
import { PROJECT_INTENT_PROVIDER_DTO_SCHEMA as PROJECT_INTENT_PROVIDER_DTO_SCHEMA_NEUTRAL } from './projectIntentPlanningSchema';
import { automationFullToolDefinitions, projectIntentPlanningToolDefinitionsForRound } from '@/lib/automation/recipe/toolCatalog';

const context = {
  project: { id: 'project-1', version: 9 },
  targets: [{ id: 'target-a', version: null }, { id: 'target-b', version: 3 }],
  representativeTargetId: 'target-a',
} as const;
const recipe = {
  id: 'intent-cleanup', name: 'Intent cleanup', description: 'Apply a repeatable cleanup.', loop: 'product-cleanup', tags: ['project'],
  steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'apply-look-preset', presetId: 'vivid' }],
};

describe('project intent planning contract', () => {
  it('offers only a local describe selector and terminal intent submission, materially smaller than generic tools', () => {
    const tools = projectIntentPlanningToolDefinitionsForRound(0, []);
    expect(tools.map((tool) => tool.name)).toEqual(['gimpshop_describe_tool', 'gimpshop_submit_project_intent']);
    expect((tools[0]?.parameters as { properties: { tool: { enum: string[] } } }).properties.tool.enum).toEqual(AUTOMATION_LLM_TOOL_MANIFEST.tools.filter(projectIntentDisclosesTool).map((tool) => tool.name));
    expect(new TextEncoder().encode(JSON.stringify(tools)).byteLength).toBeLessThan(new TextEncoder().encode(JSON.stringify(automationFullToolDefinitions())).byteLength);
    expect(JSON.stringify(PROJECT_INTENT_PROVIDER_DTO_SCHEMA)).not.toMatch(/projectId|targetId|version|classification|confirmed|allowUi|canary|witness|snapshot|idempotency|fingerprint|provider/i);
    expect(PROJECT_INTENT_PROVIDER_DTO_SCHEMA).toBe(PROJECT_INTENT_PROVIDER_DTO_SCHEMA_NEUTRAL);
  });

  it('does not advertise the project batch command in the provider one-off enum', () => {
    const schema = PROJECT_INTENT_PROVIDER_DTO_SCHEMA as { properties: { oneOffActions: { items: { properties: { toolName: { enum: string[] } } } } } };
    expect(schema.properties.oneOffActions.items.properties.toolName.enum).not.toContain('gimpshop.run_project_batch');
  });

  it('publishes the exact closed durable recipe subset on the common direct-submit tool', () => {
    const schema = PROJECT_INTENT_PROVIDER_DTO_SCHEMA as unknown as {
      properties: {
        batchRecipe: {
          additionalProperties: boolean;
          properties: {
            steps: {
              items: {
                oneOf: Array<{
                  properties: {
                    action?: { enum: string[] };
                    type: { const?: string; enum?: string[] };
                  };
                }>;
              };
              maxItems: number;
            };
            tags: { maxItems: number };
          } & Record<string, unknown>;
          required: string[];
        };
      };
    };
    const batch = schema.properties.batchRecipe;
    const stepTypes = batch.properties.steps.items.oneOf.flatMap((variant) => (
      variant.properties.type.const
        ? [variant.properties.type.const]
        : variant.properties.type.enum ?? []
    ));
    const photoActions = batch.properties.steps.items.oneOf.find(
      (variant) => variant.properties.type.const === 'apply-photo-action',
    )?.properties.action?.enum;

    expect(batch.additionalProperties).toBe(false);
    expect(Object.keys(batch.properties)).toEqual(['description', 'id', 'loop', 'name', 'steps', 'tags']);
    expect(batch.required).toEqual(['id', 'name', 'description', 'loop', 'tags', 'steps']);
    expect(batch.properties.steps.maxItems).toBe(64);
    expect(batch.properties.tags.maxItems).toBe(16);
    expect(stepTypes).toEqual([
      'apply-look-preset',
      'apply-photo-action',
      'apply-layer-style-preset',
      'apply-text-style-preset',
      'add-text-layer',
      'set-foreground-color',
      'set-background-color',
      'resize-canvas',
      'isolate-subject',
      'fit-to-window',
      'export',
      'operator-note',
    ]);
    expect(photoActions).toEqual(AUTOMATION_PHOTO_ACTIONS
      .map((action) => action.id)
      .filter((action) => !['content-aware-fill', 'extract-palette', 'match-color-to-below'].includes(action)));
    expect(batch).toEqual(projectIntentDescribeToolResult('gimpshop.run_project_batch').contract?.parameters);
  });

  it('never discloses a Library-acting or ID-taking capability to planning-only Project Intent', () => {
    const libraryTools = new Set(AUTOMATION_AGENT_CAPABILITIES.filter((capability) => capability.sideEffect === 'project-library')
      .map((capability) => ('toolName' in capability && capability.toolName) || `gimpshop.${capability.command.replaceAll('-', '_')}`));
    const disclosed = projectIntentCapabilityIndex().map((entry) => entry.toolName);
    expect(libraryTools.size).toBeGreaterThan(20);
    expect(disclosed.filter((name) => libraryTools.has(name))).toEqual([]);
    for (const tool of AUTOMATION_LLM_TOOL_MANIFEST.tools.filter((candidate) => disclosed.includes(candidate.name) && candidate.name !== 'gimpshop.run_project_batch')) {
      expect((tool.inputSchema as { required?: string[] }).required ?? []).not.toContain('projectId');
      expect((tool.inputSchema as { required?: string[] }).required ?? []).not.toContain('documentIds');
    }
    expect(projectIntentDescribeToolResult('gimpshop.delete_project')).toEqual({ ok: false, readOnly: true });
    const instruction = projectIntentPlanningInstruction('Warm every portrait.', 2, projectIntentCapabilityIndex());
    const disclosure = instruction.split('\n').find((line) => line.startsWith('Compact capabilities: '))!.slice('Compact capabilities: '.length);
    expect(new TextEncoder().encode(disclosure).byteLength).toBeLessThanOrEqual(PROJECT_INTENT_CAPABILITY_DISCLOSURE_MAX_BYTES);
  });

  it('reaches and classifies all 19 canonical tools from local manifest metadata', () => {
    const index = projectIntentCapabilityIndex();
    expect(index).toHaveLength(19);
    expect(index.map((entry) => entry.toolName)).toEqual(AUTOMATION_LLM_TOOL_MANIFEST.tools.filter(projectIntentDisclosesTool).map((tool) => tool.name));
    expect(index.find((entry) => entry.toolName === 'gimpshop.get_status')?.executable).toBe(false);
    expect(index.find((entry) => entry.toolName === 'gimpshop.run_project_batch')?.classification.replay).toBe('batch-safe');
    expect(JSON.stringify(index)).not.toMatch(/allowUi|confirmed|idempotencyKey|projectId|targetId/);
    expect(index.find((entry) => entry.toolName === 'gimpshop.run_editor_command')?.description).toContain('human confirmation separately');
    expect(index.find((entry) => entry.toolName === 'gimpshop.run_project_batch')?.description).toContain('binds project scope');
    expect(index.find((entry) => entry.toolName === 'gimpshop.run_project_batch')?.argumentHint).toMatchObject({
      optional: [],
      required: ['id', 'name', 'description', 'loop', 'tags', 'steps'],
    });
    expect(index.find((entry) => entry.toolName === 'gimpshop.run_project_batch')?.batchRecipeHint).toMatchObject({
      direct: true,
      examplePolicy: expect.stringContaining('never copy this example by default'),
      example: {
        steps: [{ type: 'fit-to-window' }],
      },
      lookPresetIds: expect.arrayContaining(['cool-cinema', 'matte-fade']),
      parameterTokens: false,
      photoActionIds: expect.arrayContaining(['denoise', 'extract-palette', 'match-color-to-below']),
      photoActionPolicy: {
        'content-aware-fill': expect.stringContaining('capability gap'),
        'extract-palette': expect.stringContaining('shared workspace swatches'),
        'match-color-to-below': expect.stringContaining('capability gap'),
      },
      stepForms: {
        'add-text-layer': ['text.content'],
        'apply-layer-style-preset': ['presetId'],
        'apply-look-preset': ['presetId'],
        'apply-photo-action': ['action'],
        'apply-text-style-preset': ['presetId'],
        export: ['export.fileSuffix', 'export.format'],
        'fit-to-window': [],
        'isolate-subject': [],
        'operator-note': ['note'],
        'resize-canvas': ['width', 'height'],
        'set-background-color': ['color'],
        'set-foreground-color': ['color'],
      },
    });
    const exampleJson = JSON.stringify(index.find((entry) => entry.toolName === 'gimpshop.run_project_batch')?.batchRecipeHint?.example);
    expect(exampleJson).not.toMatch(/denoise|cool-cinema|add-text-layer|operator-note/i);
    expect(validateAutomationRecipe(index.find((entry) => entry.toolName === 'gimpshop.run_project_batch')?.batchRecipeHint?.example)).toEqual({ errors: [], ok: true });
  });

  it('describes planning-safe inputs instead of execution authority wrappers', () => {
    const batch = projectIntentDescribeToolResult('gimpshop.run_project_batch');
    const editor = projectIntentDescribeToolResult('gimpshop.run_editor_command');
    const batchJson = JSON.stringify(batch);
    const editorJson = JSON.stringify(editor);

    expect(batch).toMatchObject({
      contract: {
        name: 'gimpshop.run_project_batch',
        parameters: {
          additionalProperties: false,
          properties: {
            steps: { maxItems: 64 },
            tags: { maxItems: 16 },
          },
          required: ['id', 'name', 'description', 'loop', 'tags', 'steps'],
        },
      },
      ok: true,
      readOnly: true,
    });
    expect(batchJson).not.toMatch(/projectId|targetId|idempotencyKey|confirmed|allowUi/);
    expect((batch.contract?.parameters as { properties?: Record<string, unknown> }).properties).not.toHaveProperty('parameters');
    expect(batchJson).not.toContain('{{');
    expect(editorJson).toContain('"id"');
    expect(editorJson).not.toMatch(/confirmed|allowUi/);
  });

  it('publishes only durable fully bound recipe fields and compiles the advertised boundary', () => {
    const described = projectIntentDescribeToolResult('gimpshop.run_project_batch').contract?.parameters as {
      properties: {
        description: { maxLength: number };
        id: { maxLength: number };
        name: { maxLength: number };
        steps: { maxItems: number };
        tags: { maxItems: number };
      };
      required: string[];
    };
    expect(Object.keys(described.properties)).toEqual(['description', 'id', 'loop', 'name', 'steps', 'tags']);
    expect(described).toMatchObject({
      properties: {
        description: { maxLength: 2048 },
        id: { maxLength: 128 },
        name: { maxLength: 256 },
        steps: { maxItems: 64 },
        tags: { maxItems: 16 },
      },
      required: ['id', 'name', 'description', 'loop', 'tags', 'steps'],
    });

    const boundary = {
      ...recipe,
      steps: Array.from({ length: described.properties.steps.maxItems }, () => ({
        action: 'denoise' as const,
        type: 'apply-photo-action' as const,
      })),
      tags: Array.from({ length: described.properties.tags.maxItems }, (_, index) => `tag-${index}`),
    };
    expect(compileProjectIntentPlanningDto({
      batchRecipe: boundary,
      capabilityGaps: [],
      oneOffActions: [],
    }, context).plan?.replayableBatch?.recipe).toEqual(boundary);
  });

  it('compiles one terminal DTO locally, captures look snapshots, preserves null revisions, and round-trips the durable plan', () => {
    const result = compileProjectIntentPlanningDto({
      batchRecipe: recipe,
      oneOffActions: [{ toolName: 'gimpshop.get_status', arguments: {} }, { toolName: 'gimpshop.apply_photo_action', arguments: { action: 'denoise' } }],
      capabilityGaps: [{ capability: 'No local segmentation operation is available.' }],
    }, context);
    expect(result.errors).toEqual([]);
    expect(result.plan?.targets[0]?.version).toBeNull();
    expect(result.plan?.replayableBatch?.lookPresetSnapshots.map((snapshot) => snapshot.id)).toEqual(['vivid']);
    expect(result.nonExecutableActions).toEqual([{ id: result.plan?.oneOffActions[0]?.id, toolName: 'gimpshop.get_status' }]);
    expect(parseProjectIntentPlanV1Json(serializeProjectIntentPlanV1(result.plan!))).toEqual({ errors: [], plan: result.plan });
  });

  it('derives stable local ids without execution side effects', () => {
    const dto = { oneOffActions: [{ toolName: 'gimpshop.get_status', arguments: {} }], capabilityGaps: [{ capability: 'A local capability is missing.' }] };
    const first = compileProjectIntentPlanningDto(dto, context);
    const second = compileProjectIntentPlanningDto(dto, context);
    expect(first.plan?.oneOffActions[0]?.id).toEqual(second.plan?.oneOffActions[0]?.id);
    expect(first.plan?.capabilityGaps[0]?.id).toEqual(second.plan?.capabilityGaps[0]?.id);
  });

  it('rejects an empty terminal proposal before durable plan creation', () => {
    const result = compileProjectIntentPlanningDto({ oneOffActions: [], capabilityGaps: [] }, context);
    expect(result).toEqual({
      errors: ['Project Intent DTO must include a batch recipe, one-off action, or capability gap.'],
      plan: null,
      nonExecutableActions: [],
    });
  });

  it('validates the exact canonical input schema before retaining original one-off arguments', () => {
    const valid = compileProjectIntentPlanningDto({ oneOffActions: [{ toolName: 'gimpshop.apply_photo_action', arguments: { action: 'denoise', note: 'Keep natural texture' } }], capabilityGaps: [] }, context);
    expect(valid.plan?.oneOffActions[0]?.arguments).toEqual({ action: 'denoise', note: 'Keep natural texture' });

    const invalid = [
      { toolName: 'gimpshop.apply_photo_action', arguments: { action: 'denoise', bogus: true } },
      { toolName: 'gimpshop.apply_photo_action', arguments: { action: 'denoise', note: [0, 1, 2, 3] } },
    ];
    for (const action of invalid) expect(parseProjectIntentPlanningDto({ oneOffActions: [action], capabilityGaps: [] }).dto).toBeNull();
  });

  it('applies pattern-only canonical schema branches for recipe colors before adapter validation', () => {
    for (const color of ['not-a-color', '#12zz99']) {
      for (const toolName of ['gimpshop.validate_recipe', 'gimpshop.apply_recipe']) {
        const proposal = { oneOffActions: [{ toolName, arguments: { ...recipe, steps: [{ type: 'set-foreground-color', color }] } }], capabilityGaps: [] };
        expect(parseProjectIntentPlanningDto(proposal).dto).toBeNull();
      }
    }
  });

  it('rejects unknown fields for every argless canonical tool', () => {
    const arglessToolNames = AUTOMATION_LLM_TOOL_MANIFEST.tools
      .filter((tool) => Object.keys((tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}).length === 0)
      .map((tool) => tool.name);
    expect(arglessToolNames).toEqual(expect.arrayContaining(['gimpshop.get_status', 'gimpshop.get_creative_brief_example', 'gimpshop.list_task_packs']));
    for (const toolName of arglessToolNames) {
      expect(parseProjectIntentPlanningDto({ oneOffActions: [{ toolName, arguments: { bogus: true } }], capabilityGaps: [] }).dto).toBeNull();
    }
  });

  it('captures repeated look presets once in first-reference order', () => {
    const repeatedLooks = { ...recipe, steps: [...recipe.steps, { type: 'apply-look-preset' as const, presetId: 'vivid' }] };
    const result = compileProjectIntentPlanningDto({ batchRecipe: repeatedLooks, oneOffActions: [], capabilityGaps: [] }, context);
    expect(result.errors).toEqual([]);
    expect(result.plan?.replayableBatch?.lookPresetSnapshots.map((snapshot) => snapshot.id)).toEqual(['vivid']);
  });

  it.each(['content-aware-fill', 'extract-palette', 'match-color-to-below'] as const)(
    'requires a capability gap instead of classifying %s as a context-free project batch',
    (action) => {
      const result = compileProjectIntentPlanningDto({
        batchRecipe: { ...recipe, steps: [{ type: 'apply-photo-action', action }] },
        oneOffActions: [],
        capabilityGaps: [],
      }, context);

      expect(result.plan).toBeNull();
      expect(result.errors).toEqual([
        expect.stringMatching(/cannot classify these photo actions as batch-safe.*Record capability gaps instead/),
      ]);
    },
  );

  it('accepts the durable 64-step recipe limit and rejects the just-over limit', () => {
    const sixtyFourSteps = { ...recipe, steps: Array.from({ length: 64 }, () => ({ type: 'apply-photo-action' as const, action: 'denoise' as const })) };
    const accepted = compileProjectIntentPlanningDto({ batchRecipe: sixtyFourSteps, oneOffActions: [], capabilityGaps: [] }, context);
    expect(accepted.errors).toEqual([]);
    expect(accepted.plan?.replayableBatch?.recipe.steps).toHaveLength(64);

    const sixtyFiveSteps = { ...recipe, steps: Array.from({ length: 65 }, () => ({ type: 'apply-photo-action' as const, action: 'denoise' as const })) };
    const rejected = compileProjectIntentPlanningDto({ batchRecipe: sixtyFiveSteps, oneOffActions: [], capabilityGaps: [] }, context);
    expect(rejected.plan).toBeNull();
    expect(rejected.errors).toEqual(['replayableBatch.recipe.steps must contain 1 through 64 dense steps.']);
  });

  it('bounds oversized variant queues before downstream plan parsing can amplify error output', () => {
    const result = compileProjectIntentPlanningDto({ batchRecipe: { ...recipe, variants: Array.from({ length: 20_000 }, () => ({})) }, oneOffActions: [], capabilityGaps: [] }, context);
    expect(result.plan).toBeNull();
    expect(result.errors).toHaveLength(1);
    expect(result.errors.join(' ')).toContain('array item limit');
    expect(result.errors.join(' ').length).toBeLessThan(300);
  });

  it('fails closed for malformed batch recipes without throwing during look snapshot discovery', () => {
    const result = compileProjectIntentPlanningDto({ batchRecipe: {}, oneOffActions: [], capabilityGaps: [] }, context);
    expect(result.plan).toBeNull();
    expect(result.errors).toEqual(['batchRecipe must be a valid automation recipe.']);
    expect(result.errors.join(' ')).not.toContain('TypeError');
  });

  it('fails closed for authority, unknown fields, invalid actions, multiple batch lanes, pixels, secrets, prototypes, and oversized input', () => {
    const invalid = [
      { oneOffActions: [{ toolName: 'gimpshop.unknown', arguments: {} }], capabilityGaps: [] },
      { oneOffActions: [{ toolName: 'gimpshop.run_project_batch', arguments: {} }], capabilityGaps: [] },
      { oneOffActions: [{ toolName: 'gimpshop.apply_photo_action', arguments: { action: 'missing' } }], capabilityGaps: [] },
      { oneOffActions: [{ toolName: 'gimpshop.get_status', arguments: { allowUi: true } }], capabilityGaps: [] },
      { oneOffActions: [{ toolName: 'gimpshop.get_status', arguments: { secret: 'AIzaSyD123456789012345678901234567890' } }], capabilityGaps: [] },
      { batchRecipe: recipe, oneOffActions: [], capabilityGaps: [], project: { id: 'smuggled' } },
      { batchRecipe: recipe, oneOffActions: [], capabilityGaps: [{ capability: 'data:image/png;base64,AAAA' }] },
      { batchRecipe: recipe, oneOffActions: [], capabilityGaps: [], extra: true },
    ];
    for (const dto of invalid) expect(compileProjectIntentPlanningDto(dto, context).plan).toBeNull();
    const prototype = JSON.parse('{"oneOffActions":[{"toolName":"gimpshop.get_status","arguments":{"__proto__":{"polluted":true}}}],"capabilityGaps":[]}');
    expect(parseProjectIntentPlanningDto(prototype).dto).toBeNull();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    expect(parseProjectIntentPlanningDto({ oneOffActions: [], capabilityGaps: [{ capability: 'x'.repeat(513) }] }).dto).toBeNull();
    expect(parseProjectIntentPlanningDto({ oneOffActions: [], capabilityGaps: [], batchRecipe: { recipe: 'x'.repeat(96 * 1024) } }).dto).toBeNull();
  });
});

// ADR 0030 — the Full Project provider path refuses mint-only recipe steps
// unconditionally: a forged mint provenance tag changes nothing here.
describe('minted-step rejection on the provider batchRecipe path (ADR 0030)', () => {
  it('refuses a provider batchRecipe carrying a minted step, with the named code, despite a forged tag', () => {
    const forged = {
      ...recipe,
      tags: ['agent-run-recipe-mint-v1'],
      steps: [
        { type: 'apply-photo-action', action: 'denoise' },
        { type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { stdDevX: 2, stdDevY: 2 } },
      ],
    };
    const result = compileProjectIntentPlanningDto({
      batchRecipe: forged,
      capabilityGaps: [],
      oneOffActions: [],
    }, context);
    expect(result.plan).toBeNull();
    expect(result.errors.some((error) => error.includes('minted-step-not-ingestible'))).toBe(true);
    expect(result.errors.some((error) => error.includes('minted-effect-add'))).toBe(true);
  });

  it('keeps minted step types out of the published replayable batch schema', () => {
    expect(JSON.stringify(PROJECT_INTENT_PROVIDER_DTO_SCHEMA)).not.toContain('minted-');
  });
});
