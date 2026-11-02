import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { installPrototypePoison } from '@/test/prototypePoison';

import { AI_TREATMENT_PORTABLE_LOOK_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import { buildAgentDocumentGraphV1 } from './agentDocumentGraph';
import { AGENT_RUN_PROFILE, AGENT_RUN_PROTOCOL_VERSION, fingerprintAgentProposalV1 } from './agentRunProtocol';
import { buildAgentObservationV1 } from './review/agentObservation';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import {
  AGENT_PROVIDER_SYSTEM_INSTRUCTIONS,
  AgentProviderTurnError,
  MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1,
  agentProviderSystemInstructionsV1,
  agentProviderPlanProposalFromArgumentsV1,
  agentProviderTurnPlanDeclarationFitsV1,
  agentProviderTurnPlanEligibleV1,
  agentProviderTurnPlanToolDefinitionV1,
  agentProviderTurnToolDefinitionsV1,
  agentProviderTurnToolDefinitionsForGoalV1,
  validateProviderEffectLifecycleV1,
  runAgentProviderTurnV1,
} from './agentProviderTurn';
import { AGENT_PLAN_ELIGIBLE_TOOLS_V1 } from './run/agentRunPlan';
import { AGENT_PROVIDER_FIXED_DECLARATION_NAMES_V1 } from './agentProviderDeclarationBudget';
import { AGENT_OUTCOME_METRIC_IDS, parseAgentOutcomeExpectationV1 } from './agentOutcomeAssertion';
import { AGENT_POLICY_FEEDBACK_HINT_TEXT_V1 } from './run/agentPolicyFeedbackCopy';
import { parseAgentManageEffectV1 } from './agentEffect';
import { parseAgentManageLayerStackV1 } from './layer/agentLayerStack';
import type { OpenAiResponsesRequest } from '@/lib/automation/provider/responsesProtocol';

const hash = 'a'.repeat(64);
const graph = {
  activeHandle: 'layer-2',
  document: { height: 480, revision: 4, width: 640 },
  graphDigest: 'c'.repeat(64),
  layers: [
    { adjustmentScope: 'backdrop', blendMode: 'normal', clipToBelow: false, effectTypes: [], handle: 'layer-1', hasMask: false, locked: false, maskEnabled: true, opacityBps: 10_000, parentHandle: null, styleTypes: [], transform: { height: 480, offsetX: 0, offsetY: 0, rotationMilliDegrees: 0, width: 640 }, type: 'group', visible: true },
    { adjustmentScope: 'backdrop', blendMode: 'normal', clipToBelow: false, effectTypes: [], handle: 'layer-2', hasMask: false, locked: true, maskEnabled: true, opacityBps: 8000, parentHandle: 'layer-1', styleTypes: [], transform: { height: 100, offsetX: 10, offsetY: 12, rotationMilliDegrees: 0, width: 120 }, type: 'raster', visible: true },
  ],
  version: 'agent-document-graph-v1',
};
const request = {
  allowRemoteContent: true,
  budget: { maxMutations: 4, maxTurns: 8, maxVisualObservations: 3 },
  goal: 'Improve the image safely',
  journal: [],
  observation: {
    commandCatalogGeneration: 'b'.repeat(64),
    localBinding: { documentId: 'local-document-name-must-not-leak', height: 480, revision: 4, width: 640 },
    observationDigest: hash,
    summary: {
      activeLayer: { effectCount: 1, locked: false, maskCount: 0, styleCount: 0, type: 'raster', visible: true },
      document: { height: 480, revision: 4, width: 640 },
      selection: null,
      structure: { groupCount: 0, layerCount: 2, visibleLayerCount: 2 },
    },
  },
  runId: 'run-1',
  turn: 1,
  version: AGENT_RUN_PROTOCOL_VERSION,
};

function call(name: string, args: Record<string, unknown> = {}) {
  return { output: [{ arguments: JSON.stringify(args), call_id: 'provider-call', name, type: 'function_call' }] };
}

function run(response: unknown, overrides: Partial<Parameters<typeof runAgentProviderTurnV1>[0]> = {}) {
  return runAgentProviderTurnV1({
    idFactory: () => 'action-local',
    request,
    responder: async () => response,
    route: { model: 'gemini-3.5-flash-lite', profile: AGENT_RUN_PROFILE },
    ...overrides,
  });
}

describe('agent provider turn v1', () => {
  it('keeps documentGraph teaching bidirectionally aligned with the graph sent to the provider', async () => {
    const background = createRasterLayer({ id: 'private-background-id', name: 'Private background name', width: 640, height: 480 });
    const raster = createRasterLayer({ id: 'private-layer-id', name: 'Private layer name', width: 120, height: 100 });
    raster.effects = [{
      enabled: true,
      id: 'private-effect-id',
      params: { stdDevX: 4, stdDevY: 2 },
      type: 'gaussian-blur',
    }] as typeof raster.effects;
    const document = createDocument({
      activeLayerId: raster.id,
      height: 480,
      id: 'private-document-id',
      layers: [background, raster],
      name: 'Private document name',
      width: 640,
    });
    document.revision = 4;
    const emittedGraph = await buildAgentDocumentGraphV1(document);
    expect(emittedGraph).not.toBeNull();
    if (!emittedGraph) throw new Error('Expected the complete provider graph fixture to build.');

    const seen: OpenAiResponsesRequest[] = [];
    const graphRequest = {
      ...request,
      observation: { ...request.observation, documentGraph: emittedGraph },
    };
    await run(call('gimpshop_get_status'), {
      request: graphRequest,
      responder: async (providerRequest) => {
        seen.push(structuredClone(providerRequest));
        return call('gimpshop_get_status');
      },
    });
    const content = (seen[0]?.input[0] as { content: Array<{ text: string }> }).content[0].text;
    const serialized = JSON.parse(content.slice('Edit instruction:\n'.length)) as {
      observation: {
        documentGraph: {
          document: Record<string, unknown>;
          layers: Array<Record<string, unknown>>;
        } & Record<string, unknown>;
      };
    };
    const sentGraph = serialized.observation.documentGraph;
    const sentLayer = sentGraph.layers[1]!;
    const sentTransform = sentLayer.transform as Record<string, unknown>;
    const instructions = agentProviderSystemInstructionsV1();
    const taughtKeys = (pattern: RegExp): string[] => {
      const list = instructions.match(pattern)?.[1];
      return list ? list.replace(/,? and /u, ', ').split(', ') : [];
    };

    // IMP62 A2's first direction: every emitted wire key is named in the
    // teaching, and every key named by that teaching really rides the wire.
    expect.soft(taughtKeys(/documentGraph carries ([^.]+)\./u).sort()).toEqual(Object.keys(sentGraph).sort());
    expect.soft(taughtKeys(/document carries ([^.]+)\./u).sort()).toEqual(Object.keys(sentGraph.document).sort());
    expect.soft(taughtKeys(/Every layer carries ([^.]+)\./u).sort()).toEqual(Object.keys(sentLayer).sort());
    expect.soft(taughtKeys(/transform carries ([^.]+)\./u).sort()).toEqual(Object.keys(sentTransform).sort());

    // IMP62 A2's reverse-direction mutant: `effectParams` is actually sent,
    // so the privacy sentence must never classify effect parameters as absent.
    expect.soft(Object.prototype.hasOwnProperty.call(sentLayer, 'effectParams')).toBe(true);
    const absenceTeaching = instructions.split('\n').find((line) => line.includes('intentionally absent')) ?? '';
    expect.soft(absenceTeaching).not.toContain('effect parameters');
    const contentKindTeaching = instructions.split('\n').find((line) => line.includes('contentKind distinguishes')) ?? '';
    expect.soft(contentKindTeaching).toContain('pixels, text, and vector');
    expect.soft(contentKindTeaching).toContain('apply_portable_look requires pixels');
  });

  it('keeps the live provider effect wire lifecycle-only while the local parser remains exact', () => {
    const add = { action: 'add', target: 'layer', layer: 'layer-2', op: 'gaussian-blur' };
    const update = { action: 'update', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'gaussian-blur', opacityBps: 7000 };
    const toggle = { action: 'toggle', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'gaussian-blur', enabled: false };
    const remove = { action: 'remove', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'gaussian-blur' };
    for (const input of [add, update, toggle, remove]) {
      const lifecycle = validateProviderEffectLifecycleV1(input);
      expect(lifecycle).toEqual(input);
      expect(parseAgentManageEffectV1(lifecycle!)).not.toBeNull();
    }
    for (const invalid of [
      { ...add, params: { stdDevX: 2 } },
      { ...add, edits: [{ name: 'stdDevX', numberValue: 2 }] },
      { ...add, documentId: 'authority' },
    ]) expect(validateProviderEffectLifecycleV1(invalid)).toBeNull();
    const hostile = Object.create(null) as Record<string, unknown>; Object.defineProperty(hostile, 'op', { enumerable: true, get: () => 'gaussian-blur' });
    expect(validateProviderEffectLifecycleV1(hostile)).toBeNull();
    // Over-approximate provider vocabulary grants nothing: the canonical parser
    // is still the fail-closed authority for action-specific combinations.
    const overApproximation = validateProviderEffectLifecycleV1({ ...add, enabled: true });
    expect(overApproximation).not.toBeNull();
    expect(parseAgentManageEffectV1(overApproximation!)).toBeNull();
    for (const invalidLifecycle of [
      { action: 'add', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'gaussian-blur' },
      { action: 'update', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'gaussian-blur' },
      { action: 'update', target: 'document', op: 'gaussian-blur', opacityBps: 7000 },
      { action: 'toggle', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'gaussian-blur' },
      { action: 'remove', target: 'layer', layer: 'layer-2', effectIndex: 0, op: 'gaussian-blur', opacityBps: 7000 },
    ]) {
      const lifecycle = validateProviderEffectLifecycleV1(invalidLifecycle);
      expect(lifecycle).not.toBeNull();
      expect(parseAgentManageEffectV1(lifecycle!)).toBeNull();
    }
  });
  it('pins the serialized provider-schema wire for every declared function', () => {
    const wire = agentProviderTurnToolDefinitionsV1().map(({ name, parameters }) => ({ name, parameters }));
    expect(JSON.stringify(wire)).toMatchSnapshot();
  });

  it('exposes only the closed round tool surface', () => {
    const definitions = agentProviderTurnToolDefinitionsV1();
    const names = definitions.map((definition) => definition.name);
    // ADR 0032: the fixed goal-independent declaration set, exactly.
    expect(names).toEqual([
      'gimpshop_inspect_image', 'gimpshop_apply_photo_action',
      'gimpshop_set_layer_properties', 'gimpshop_add_adjustment',
      'gimpshop_transform_layer', 'gimpshop_revert_last_agent_change', 'gimpshop_resize_canvas',
      'gimpshop_apply_portable_look', 'gimpshop_add_text_layer', 'gimpshop_update_text_content',
      'gimpshop_manage_effect', 'gimpshop_manage_selection', 'gimpshop_manage_layer_stack',
      'gimpshop_manage_layer_mask', 'gimpshop_request_export',
      'gimpshop_request_agent_review', 'gimpshop_finish_agent_run', 'gimpshop_report_agent_capability_gap',
    ]);
    // Consolidated out of the declaration set (parsers remain for wire compat).
    expect(names).not.toEqual(expect.arrayContaining(['gimpshop_get_status']));
    expect(names).not.toEqual(expect.arrayContaining(['gimpshop_select_rect']));
    expect(names).not.toEqual(expect.arrayContaining(['gimpshop_inspect_rect']));
    expect(names).not.toEqual(expect.arrayContaining(['gimpshop_transform_raster_layer']));
    expect(names).not.toEqual(expect.arrayContaining([
      'gimpshop_invoke_tool', 'gimpshop_apply_recipe', 'gimpshop_validate_recipe', 'gimpshop_create_blank_document',
      'gimpshop_run_project_batch', 'gimpshop_export', 'gimpshop_list_editor_commands',
      'gimpshop_preview_editor_command', 'gimpshop_run_editor_command',
    ]));
    const photoAction = definitions.find((definition) => definition.name === 'gimpshop_apply_photo_action');
    const addText = definitions.find((definition) => definition.name === 'gimpshop_add_text_layer');
    expect(addText?.description).toContain('canonical #RRGGBB');
    expect(addText?.description).toContain('never send coordinates');
    expect(addText?.description).toContain('Include every requested supported style');
    expect(addText?.description).toContain('legacy bold or numeric fontWeight, never both');
    expect(addText?.description).toContain('Content with curly or ASCII double quotes is unavailable in Agent V1');
    expect(photoAction?.parameters).toEqual({
      additionalProperties: false,
      properties: {
        action: { description: expect.stringContaining('denoise = Denoise'), enum: expect.any(Array), type: 'string' },
        expectation: { maxLength: 1024, type: 'string' },
        intent: { maxLength: 280, type: 'string' },
      },
      required: ['action'],
      type: 'object',
    });
    expect(JSON.stringify(photoAction?.parameters)).not.toContain('steps');
    expect(JSON.stringify(photoAction?.parameters)).not.toContain('content-aware-fill');
    expect(JSON.stringify(photoAction?.parameters)).not.toContain('extract-palette');
    expect(JSON.stringify(photoAction?.parameters)).not.toContain('match-color-to-below');
    expect(photoAction?.description).toContain('single active unlocked raster-layer document');
    const layerProperties = definitions.find((definition) => definition.name === 'gimpshop_set_layer_properties');
    expect(layerProperties?.parameters).toEqual({
      additionalProperties: false,
      properties: {
        blendMode: { enum: expect.any(Array), type: 'string' },
        expectation: { maxLength: 1024, type: 'string' },
        intent: { maxLength: 280, type: 'string' },
        // D10: one unified declared handle grammar across every tool.
        layer: { pattern: '^layer-(?:[1-9]|[1-9][0-9]{0,3})$', type: 'string' },
        opacityBps: { maximum: 10_000, minimum: 0, type: 'integer' },
        visible: { type: 'boolean' },
      },
      required: ['layer'],
      type: 'object',
    });
    const layerSchema = JSON.stringify(layerProperties?.parameters);
    expect(layerSchema).not.toContain('anyOf');
    expect(layerSchema).not.toContain('oneOf');
    expect(layerSchema).not.toContain('const');
    expect(layerSchema).toContain('"minimum":0');
    expect(layerSchema).toContain('"maximum":10000');
    // D10: every declared layer-handle pattern is the one shared constant.
    for (const definition of definitions) {
      const patterns = JSON.stringify(definition.parameters).match(/\^layer-[^"]+/g) ?? [];
      for (const pattern of patterns) expect(pattern).toBe('^layer-(?:[1-9]|[1-9][0-9]{0,3})$');
    }
    for (const name of ['gimpshop_inspect_image', 'gimpshop_add_adjustment', 'gimpshop_transform_layer', 'gimpshop_revert_last_agent_change', 'gimpshop_apply_portable_look', 'gimpshop_add_text_layer', 'gimpshop_update_text_content', 'gimpshop_manage_selection', 'gimpshop_manage_layer_stack']) {
      const schema = JSON.stringify(definitions.find((definition) => definition.name === name)?.parameters);
      expect(schema).not.toContain('anyOf');
      expect(schema).not.toContain('oneOf');
      expect(schema).not.toContain('const');
    }
    // manage_effect is a compact lifecycle grammar. The local parser retains
    // exact action and parameter authority after the provider call.
    const effectSchema = JSON.stringify(definitions.find((definition) => definition.name === 'gimpshop_manage_effect')?.parameters);
    expect(effectSchema).not.toContain('anyOf');
    expect(effectSchema).not.toContain('oneOf');
    // Keep the live declaration small enough for Gemini's function-schema
    // transport, and prevent unsupported combinators from returning here.
    expect(Buffer.byteLength(effectSchema, 'utf8')).toBeLessThanOrEqual(4096);
    expect(effectSchema).not.toMatch(/"(?:oneOf|anyOf|const|params|edits|items)"/);
    const effectAnyOf = (definitions.find((definition) => definition.name === 'gimpshop_manage_effect')?.parameters as { anyOf?: Array<{ properties?: Record<string, unknown> }> }).anyOf ?? [];
    expect(effectAnyOf).toHaveLength(0);
    const effectRootProperties = (definitions.find((definition) => definition.name === 'gimpshop_manage_effect')?.parameters as { properties?: Record<string, unknown> }).properties;
    expect(effectRootProperties?.intent).toEqual({ maxLength: 280, type: 'string' });
    expect(effectRootProperties?.expectation).toEqual({ maxLength: 1024, type: 'string' });
    expect(effectRootProperties?.op).toEqual({ description: 'A known local effect registry id. Unsupported ids are rejected locally.', type: 'string' });
    // D10: resize_canvas states its either/or grammar as far as JSON Schema
    // allows — an anyOf of bare required alternatives plus a described XOR.
    const resize = definitions.find((definition) => definition.name === 'gimpshop_resize_canvas');
    expect((resize?.parameters as { anyOf: unknown }).anyOf).toEqual([
      { required: ['width', 'height', 'anchor'] },
      { required: ['operation'] },
    ]);
    expect((resize?.parameters as { description: string }).description).toContain('never both');
    // ADR 0032/0033: the one inspection door covers the rect scope.
    const inspect = definitions.find((definition) => definition.name === 'gimpshop_inspect_image');
    const inspectProperties = (inspect?.parameters as { properties: Record<string, { enum?: string[]; items?: { enum: string[] } }> }).properties;
    expect(inspectProperties.scope?.enum).toEqual(['document', 'active-layer', 'selection', 'rect']);
    expect(inspectProperties.metrics?.items?.enum).toEqual([
      'luminance-percentiles', 'channel-means', 'clipping', 'contrast', 'noise', 'edge-sharpness', 'alpha-coverage',
      'luminance-histogram', 'zone-stats', 'white-balance', 'saturation', 'selection-coverage',
    ]);
    expect(inspectProperties.rect).toBeDefined();
    // ADR 0032: transform_layer's declared enum folds in the raster flips and
    // D10 bounds rotation to one full turn in millidegrees.
    const transformProperties = (definitions.find((definition) => definition.name === 'gimpshop_transform_layer')?.parameters as { properties: Record<string, { enum?: string[]; maximum?: number; minimum?: number }> }).properties;
    expect(transformProperties.operation?.enum).toEqual(expect.arrayContaining(['flip-horizontal', 'flip-vertical', 'rotate', 'set-position']));
    expect(transformProperties.milliDegrees?.maximum).toBe(360_000);
    expect(transformProperties.milliDegrees?.minimum).toBe(-360_000);
    // D10: export required set shrinks to the real decisions; the rest carry
    // documented defaults.
    const exportSchema = definitions.find((definition) => definition.name === 'gimpshop_request_export')?.parameters as { properties: Record<string, { description?: string }>; required: string[] };
    expect(exportSchema.required).toEqual(['format', 'scope', 'background']);
    expect(exportSchema.properties.maxBytes?.description).toContain('52428800');
    expect(exportSchema.properties.quality?.description).toContain('0.9');
    expect(exportSchema.properties.filenamePrefix?.description).toContain('"export"');
    // ADR 0033: request_agent_review gains the optional crop-framing rect.
    const review = definitions.find((definition) => definition.name === 'gimpshop_request_agent_review')?.parameters as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(review.properties).sort()).toEqual(['expectation', 'intent', 'reasonCode', 'rect', 'reviewType']);
    expect(review.required).toEqual(['reviewType', 'reasonCode']);
    const addAdjustment = definitions.find((definition) => definition.name === 'gimpshop_add_adjustment');
    const textParameters = addText?.parameters as { readonly properties?: Record<string, unknown> };
    expect(textParameters.properties?.fontFamily).toEqual({ enum: expect.any(Array), type: 'string' });
    expect(textParameters.properties?.fontWeight).toEqual({ maximum: 1_000, minimum: 1, type: 'integer' });
    expect(textParameters.properties?.fontStretch).toEqual({ maximum: 200, minimum: 50, type: 'integer' });
    expect(textParameters.properties?.letterSpacing).toEqual({ maximum: 80, minimum: -20, multipleOf: 0.1, type: 'number' });
    expect(textParameters.properties?.lineHeight).toEqual({ maximum: 3, minimum: 0.5, multipleOf: 0.01, type: 'number' });
    const selectionParameters = definitions.find((definition) => definition.name === 'gimpshop_manage_selection')?.parameters as { readonly properties?: Record<string, unknown> };
    const portableLookParameters = definitions.find((definition) => definition.name === 'gimpshop_apply_portable_look')?.parameters as { readonly properties?: Record<string, unknown> };
    expect(selectionParameters.properties?.radius).toEqual({ maximum: 512, minimum: 1, type: 'integer' });
    expect(portableLookParameters.properties?.presetId).toEqual({ description: expect.stringContaining('cyanotype = Cyanotype'), enum: AI_TREATMENT_PORTABLE_LOOK_IDS, type: 'string' });
    // The one transform door still teaches the mandatory post-flip review.
    expect(definitions.find((definition) => definition.name === 'gimpshop_transform_layer')?.description).toContain('fresh visual review');
    const adjustmentParameters = addAdjustment?.parameters as {
      readonly additionalProperties?: boolean;
      readonly properties?: { readonly params?: { readonly additionalProperties?: boolean; readonly properties?: Record<string, unknown> } };
    };
    const effectParameters = definitions.find((definition) => definition.name === 'gimpshop_manage_effect')?.parameters as { readonly properties?: Record<string, unknown> };
    expect(effectParameters.properties?.enabled).toEqual({ type: 'boolean' });
    expect(definitions.find((definition) => definition.name === 'gimpshop_manage_effect')?.description).toContain('desired state, never a blind inversion');
    const assertClosedObjectSchemas = (schema: unknown): void => {
      if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return;
      const record = schema as Record<string, unknown>;
      if (record.type === 'object') expect(record.additionalProperties).toBe(false);
      for (const value of Object.values(record)) assertClosedObjectSchemas(value);
    };
    assertClosedObjectSchemas(adjustmentParameters);
    expect(adjustmentParameters.properties?.params).toMatchObject({ additionalProperties: false, minProperties: 1, type: 'object' });
    expect(Object.keys(adjustmentParameters.properties?.params?.properties ?? {}).sort()).toEqual([
      'blackLevel', 'brightness', 'contrast', 'exposure', 'saturation', 'scale', 'stdDev', 'temperature', 'threshold', 'tint', 'vibrance',
    ]);
    expect(adjustmentParameters.properties?.params?.properties).toMatchObject({
      blackLevel: { maximum: 0.95, minimum: -0.25, type: 'number' },
      brightness: { maximum: 1, minimum: -1, type: 'number' },
      contrast: { maximum: 1, minimum: -1, type: 'number' },
      exposure: { maximum: 8, minimum: -8, type: 'number' },
      saturation: { maximum: 1, minimum: -1, type: 'number' },
      scale: { maximum: 3, minimum: 0, type: 'number' },
      stdDev: { maximum: 4, minimum: 0.24, type: 'number' },
      temperature: { maximum: 1, minimum: -1, type: 'number' },
      threshold: { maximum: 1, minimum: 0, type: 'number' },
      tint: { maximum: 1, minimum: -1, type: 'number' },
      vibrance: { maximum: 1, minimum: -1, type: 'number' },
    });
  });

  it('declares one fixed, goal-independent set on every turn (ADR 0032)', () => {
    const fixed = agentProviderTurnToolDefinitionsV1();
    // Goal text and journal history no longer route declarations: the exact
    // same list rides "fix the white balance", "make the subject pop", a flip
    // request, and a long-journal turn alike, so the recovery tool and every
    // mutation door are always present (defect D1).
    for (const [goal, priorTools] of [
      ['fix the white balance', []],
      ['make the subject pop', []],
      ['brighten just the sky', []],
      ['Flip the active layer horizontally', []],
      ['Add a headline', ['gimpshop.apply_recipe', 'gimpshop.manage_effect', 'gimpshop.manage_selection']],
    ] as const) {
      expect(agentProviderTurnToolDefinitionsForGoalV1(goal, priorTools)).toEqual(fixed);
    }
    const names = fixed.map((definition) => definition.name);
    expect(names).toEqual(AGENT_PROVIDER_FIXED_DECLARATION_NAMES_V1);
    expect(names).toContain('gimpshop_revert_last_agent_change');
    expect(names).toContain('gimpshop_apply_photo_action');
    expect(names).toContain('gimpshop_apply_portable_look');
    expect(fixed.length).toBeLessThanOrEqual(MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1);
    // The raised cap holds the fixed set plus the turn-one plan declaration
    // with slack, and stays a hard guard for future additions.
    expect(MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1).toBe(20);
    expect(fixed.length).toBe(18);
    expect(agentProviderTurnToolDefinitionsForGoalV1('any goal', [], { planEligible: true }).length).toBe(19);
  });

  it('keeps the plan declaration within the provider declaration cap', () => {
    expect(
      agentProviderTurnPlanDeclarationFitsV1(),
      'The fixed provider declarations plus propose_plan exceed the hard cap; revisit ADR 0032 with Frontier M6 instead of silently dropping Plan Mode.',
    ).toBe(true);
  });

  it('teaches exactly the declared set: every declared tool taught, every taught tool declared', () => {
    const instructions = agentProviderSystemInstructionsV1();
    const declaredShortNames = agentProviderTurnToolDefinitionsV1()
      .map((definition) => definition.name.replace(/^gimpshop_/, ''));
    // Every declared tool is taught by name in the fixed system instruction.
    for (const shortName of declaredShortNames) {
      expect(instructions).toContain(shortName);
    }
    // The plan declaration is taught exactly when it is declared: by the
    // turn-conditional plan instructions, never the base instruction.
    expect(instructions).not.toContain('propose_plan');
    // Every tool-like name the instruction teaches is declared. The tokenizer
    // finds snake_case identifiers; narration/feedback field names are not
    // tool names and are allowed.
    const nonToolIdentifiers = new Set([
      'agent_run_v1', 'needs_user_input',
    ]);
    const taught = [...new Set(instructions.match(/[a-z][a-z0-9]*(?:_[a-z0-9]+)+/g) ?? [])]
      .filter((identifier) => !nonToolIdentifiers.has(identifier));
    for (const identifier of taught) {
      expect(declaredShortNames, identifier + ' is taught but not declared').toContain(identifier);
    }
    // The consolidated spellings are gone from the teaching entirely.
    for (const gone of ['get_status', 'select_rect', 'inspect_rect', 'transform_raster_layer']) {
      expect(instructions).not.toContain(gone);
    }
  });

  it('teaches the graded expectation grammar verbatim with a complete example (fixes D5)', () => {
    const instructions = agentProviderSystemInstructionsV1();
    expect(instructions).toContain('"version":"agent-outcome-expectation-v1"');
    expect(instructions).toContain('"scope":"whole-image"');
    expect(instructions).toContain('"rangeBp":[lo,hi]');
    // The complete example parses under the real grammar it teaches.
    const exampleMatch = instructions.match(/Complete example: (\{.*?\}\]\})/u);
    expect(exampleMatch?.[1]).toBeDefined();
    const parsed = parseAgentOutcomeExpectationV1(exampleMatch?.[1]);
    expect(parsed.ok).toBe(true);
    // Every graded metric id is taught; nothing unteachable is graded.
    for (const metric of AGENT_OUTCOME_METRIC_IDS) {
      expect(instructions).toContain(metric);
    }
    // Units legend (D7) and comparator semantics.
    expect(instructions).toContain('basis points');
    expect(instructions).toContain('0 to 10000');
    expect(instructions).toContain('"within" only');
  });

  it('teaches the journal, feedback, image-labeling, and fallback conventions (fixes D7/D8/D9)', () => {
    const instructions = agentProviderSystemInstructionsV1();
    // Journal field legend, including revert lowering the revision.
    expect(instructions).toContain('revisionBefore');
    expect(instructions).toContain('a successful revert lowers it back');
    expect(instructions).toContain('repair-attempt-reverted');
    // Baseline reads are the before half of before/after.
    expect(instructions).toContain('baselineReadResults');
    expect(instructions).toContain('pre-mutation');
    // Outcome feedback teaches the signed shortfall.
    expect(instructions).toContain('shortfallBp');
    expect(instructions).toContain('negative means below the target band');
    // The complete 12-hint policyFeedback legend rides the instruction.
    for (const [hintId, text] of Object.entries(AGENT_POLICY_FEEDBACK_HINT_TEXT_V1)) {
      expect(instructions).toContain(hintId);
      expect(instructions).toContain(text);
    }
    // ADR 0033 labeling and the measurements-first reconciliation ask.
    expect(instructions).toContain('previewManifest');
    expect(instructions).toContain('IMAGE n — <role>');
    expect(instructions).toContain('read the measured numbers first');
    // D9: the qualitative-goal fallback ranking.
    expect(instructions).toContain('first prefer one closed portable look');
    expect(instructions).toContain('second prefer one closed photo action');
    // D8: the selection copy matches the schema it describes.
    expect(instructions).toContain('selection-from-geometry');
    expect(instructions).toContain('color-range');
  });

  it('maps a single status proposal and keeps the provider request bounded', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const result = await run(call('gimpshop_get_status'), { responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    expect(result).toMatchObject({ actionId: 'action-local', basedOnObservationDigest: hash, model: 'gemini-3.5-flash-lite', proposal: { args: {}, kind: 'tool-call', tool: 'gimpshop.get_status' } });
    expect(result.actionDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ max_output_tokens: 4096, parallel_tool_calls: false, store: false, tool_choice: 'required' });
    expect(seen[0]?.instructions).toContain('untrusted visual content');
    expect(seen[0]?.instructions).toContain('avoid repeating a successful read or edit');
    expect(seen[0]?.instructions).toContain('Work like a careful editor script across turns');
    expect(seen[0]?.instructions).toContain('only the earliest requested operation that the journal does not already prove successful');
    expect(seen[0]?.instructions).toContain('Never return multiple function calls in one response');
    expect(seen[0]?.instructions).toContain('inspect, act, verify, adapt loop');
    expect(seen[0]?.instructions).toContain('may accept that measurement as the post-mutation evidence');
    expect(seen[0]?.instructions).toContain('After a successful mutation with no later successful visual observation in the journal');
    expect(seen[0]?.instructions).toContain('never propose another mutation until that observation succeeds');
    expect(seen[0]?.instructions).toContain('one active unlocked raster layer');
    expect(seen[0]?.instructions).toContain('finish with capability-gap');
    expect(seen[0]?.instructions).toContain('60% must be opacityBps 6000');
    expect(seen[0]?.instructions).toContain('blendMode "multiply"');
    expect(seen[0]?.instructions).toContain('at least one requested property only');
    expect(seen[0]?.instructions).toContain('milliDegrees is the absolute target angle');
    expect(seen[0]?.instructions).toContain('never radians or a delta');
    expect(seen[0]?.instructions).toContain('never “by” an angle');
    expect(seen[0]?.instructions).toContain('Text content containing curly or ASCII double quotes is unavailable in Agent V1');
    const transform = agentProviderTurnToolDefinitionsV1().find((definition) => definition.name === 'gimpshop_transform_layer');
    expect(transform?.description).toContain('absolute target angle, never a relative delta');
    expect((transform?.parameters as { properties: { milliDegrees: { description: string } } }).properties.milliDegrees.description).toContain('Absolute target rotation');
    const providerRequest = JSON.stringify(seen[0]);
    expect(providerRequest).not.toContain('list_editor_commands');
    expect(providerRequest).not.toContain('preview_editor_command');
    expect(providerRequest).not.toContain('run_editor_command');
  });

  it('maps a typed provider photo action to the canonical local recipe and preserves all terminal proposals', async () => {
    await expect(run(call('gimpshop_apply_photo_action', { action: 'denoise' }))).resolves.toMatchObject({
      proposal: { args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] }, kind: 'tool-call', tool: 'gimpshop.apply_recipe' },
    });
    await expect(run(call('gimpshop_set_layer_properties', { layer: 'layer-2', visible: false }))).resolves.toMatchObject({ proposal: { args: { layer: 'layer-2', visible: false }, kind: 'tool-call', tool: 'gimpshop.set_layer_properties' } });
    await expect(run(call('gimpshop_set_layer_properties', { layer: 'layer-2', opacityBps: 6000 }))).resolves.toMatchObject({ proposal: { args: { layer: 'layer-2', opacityBps: 6000 }, kind: 'tool-call', tool: 'gimpshop.set_layer_properties' } });
    await expect(run(call('gimpshop_set_layer_properties', { blendMode: 'multiply', layer: 'layer-2' }))).resolves.toMatchObject({ proposal: { args: { blendMode: 'multiply', layer: 'layer-2' }, kind: 'tool-call', tool: 'gimpshop.set_layer_properties' } });
    await expect(run(call('gimpshop_inspect_image', { metrics: ['noise'], scope: 'document' }))).resolves.toMatchObject({ proposal: { args: { metrics: ['noise'], scope: 'document' }, kind: 'tool-call', tool: 'gimpshop.inspect_image' } });
    for (const args of [
      { action: 'add', op: 'brightness-contrast', params: { brightness: 0.2, contrast: -0.1 }, target: 'document' },
      { action: 'add', op: 'exposure', params: { blackLevel: 0.05, exposure: 0.4 }, target: 'document' },
      { action: 'add', op: 'vibrance', params: { saturation: -0.1, vibrance: 0.2 }, target: 'document' },
      { action: 'add', op: 'color-temperature', params: { temperature: 0.2, tint: -0.1 }, target: 'document' },
      { action: 'add', op: 'sharpen', params: { scale: 0.8, stdDev: 0.9, threshold: 0 }, target: 'document' },
    ]) {
      await expect(run(call('gimpshop_add_adjustment', args))).resolves.toMatchObject({ proposal: { kind: 'tool-call', tool: 'gimpshop.add_adjustment' } });
    }
    await expect(run(call('gimpshop_transform_layer', { layer: 'layer-2', operation: 'rotate', milliDegrees: 90_000 }))).resolves.toMatchObject({ proposal: { kind: 'tool-call', tool: 'gimpshop.transform_layer' } });
    await expect(run(call('gimpshop_transform_layer', { layer: 'layer-2', operation: 'anchor', anchor: 'bottom-right', target: 'canvas' }))).resolves.toMatchObject({ proposal: { args: { anchor: 'bottom-right', layer: 'layer-2', operation: 'anchor', target: 'canvas' }, kind: 'tool-call', tool: 'gimpshop.transform_layer' } });
    await expect(run(call('gimpshop_transform_raster_layer', { layer: 'layer-2', operation: 'flip-vertical' }))).resolves.toMatchObject({ proposal: { args: { layer: 'layer-2', operation: 'flip-vertical' }, kind: 'tool-call', tool: 'gimpshop.transform_raster_layer' } });
    await expect(run(call('gimpshop_revert_last_agent_change'))).resolves.toMatchObject({ proposal: { args: {}, kind: 'tool-call', tool: 'gimpshop.revert_last_agent_change' } });
    await expect(run(call('gimpshop_resize_canvas', { anchor: 'center', height: 800, width: 1200 }))).resolves.toMatchObject({ proposal: { kind: 'tool-call', tool: 'gimpshop.resize_canvas' } });
    await expect(run(call('gimpshop_apply_portable_look', { layer: 'layer-2', presetId: 'risograph' }))).resolves.toMatchObject({ proposal: { args: { layer: 'layer-2', presetId: 'risograph' }, kind: 'tool-call', tool: 'gimpshop.apply_portable_look' } });
    await expect(run(call('gimpshop_add_text_layer', { content: 'Summer sale', fontFamily: 'Inter, system-ui, sans-serif', fontSize: 48, fontStretch: 100, fontWeight: 600, letterSpacing: 0.2, lineHeight: 1.2 }))).resolves.toMatchObject({ proposal: { kind: 'tool-call', tool: 'gimpshop.add_text_layer' } });
    await expect(run(call('gimpshop_manage_effect', { action: 'add', op: 'invert-perceptual', target: 'document' }))).resolves.toMatchObject({ proposal: { kind: 'tool-call', tool: 'gimpshop.manage_effect' } });
    await expect(run(call('gimpshop_manage_selection', { operation: 'feather', radius: 4 }))).resolves.toMatchObject({ proposal: { kind: 'tool-call', tool: 'gimpshop.manage_selection' } });
    await expect(run(call('gimpshop_manage_layer_stack', { action: 'rename', layer: 'layer-2', name: 'Retouch' }))).resolves.toMatchObject({ proposal: { kind: 'tool-call', tool: 'gimpshop.manage_layer_stack' } });
    await expect(run(call('gimpshop_request_agent_review', { reasonCode: 'verify-result', reviewType: 'visual-check' }))).resolves.toMatchObject({ proposal: { kind: 'visual-check', reasonCode: 'verify-result' } });
    await expect(run(call('gimpshop_request_agent_review', { reasonCode: 'ambiguous-region', reviewType: 'local-region-review' }))).resolves.toMatchObject({ proposal: { kind: 'local-region-review', reasonCode: 'ambiguous-region' } });
    await expect(run(call('gimpshop_finish_agent_run', { outcomeCode: 'completed' }))).resolves.toMatchObject({ proposal: { kind: 'finish', outcomeCode: 'completed' } });
    await expect(run(call('gimpshop_report_agent_capability_gap', { reasonCode: 'unsupported-command' }))).resolves.toMatchObject({ proposal: { kind: 'capability-gap', reasonCode: 'unsupported-command' } });
  });

  it('correlates an exact review-only select-rect advisory without changing ordinary proposal digests', async () => {
    const selectRect = (rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }) => run(call('gimpshop_select_rect', {
      disposition: 'local-region-review-required', rect, version: 'agent-select-rect-v2',
    }));
    const first = await selectRect({ x: 12, y: 24, width: 60, height: 80 });
    const substituted = await selectRect({ x: 13, y: 24, width: 60, height: 80 });
    expect(first).toMatchObject({
      proposal: { kind: 'local-region-review', reasonCode: 'human-choice-required' },
      reviewProposalV2: { disposition: 'local-region-review-required', rect: { x: 12, y: 24, width: 60, height: 80 }, version: 'agent-select-rect-v2' },
    });
    expect(substituted.actionDigest).not.toBe(first.actionDigest);
    const ordinary = await run(call('gimpshop_finish_agent_run', { outcomeCode: 'completed' }));
    expect(ordinary.actionDigest).toBe((await fingerprintAgentProposalV1(ordinary.proposal)).actionDigest);
  });

  it('collapses optional narration into the response envelope and never into proposal arguments', async () => {
    const result = await run(call('gimpshop_finish_agent_run', { expectation: '{"revisionDelta":0}', intent: 'Wrap up: the requested edit is verified', outcomeCode: 'completed' }));
    expect(result.proposal).toEqual({ kind: 'finish', outcomeCode: 'completed' });
    expect(result.intent).toBe('Wrap up: the requested edit is verified');
    expect(result.expectation).toBe('{"revisionDelta":0}');
    const bare = await run(call('gimpshop_finish_agent_run', { outcomeCode: 'completed' }));
    expect(bare.intent).toBeUndefined();
    expect(bare.expectation).toBeUndefined();
    // Narration-free digests keep the exact V1 proposal fingerprint; narration
    // moves the digest to its separated correlation domain.
    expect(bare.actionDigest).toBe((await fingerprintAgentProposalV1(bare.proposal)).actionDigest);
    expect(result.actionDigest).not.toBe(bare.actionDigest);
    const stripped = await run(call('gimpshop_set_layer_properties', { intent: 'Hide the active layer as requested', layer: 'layer-2', visible: false }));
    expect(stripped.proposal).toMatchObject({ args: { layer: 'layer-2', visible: false }, kind: 'tool-call', tool: 'gimpshop.set_layer_properties' });
    expect(stripped.intent).toBe('Hide the active layer as requested');
    expect(JSON.stringify(stripped.proposal)).not.toContain('Hide the active layer as requested');
  });

  it('strips malformed narration and accepts the call \u2014 a display-only field is never call-fatal (D2)', async () => {
    // Each of these calls is executable-valid; only the narration is bad. The
    // bad field is dropped, nothing malformed reaches the envelope, and the
    // proposal survives.
    for (const args of [
      { intent: '\u200b\u200b', outcomeCode: 'completed' },
      { intent: 'a'.repeat(281), outcomeCode: 'completed' },
      { expectation: 'not json', outcomeCode: 'completed' },
      { expectation: '"' + 'a'.repeat(1023) + '"', outcomeCode: 'completed' },
    ]) {
      const result = await run(call('gimpshop_finish_agent_run', args));
      expect(result.proposal).toEqual({ kind: 'finish', outcomeCode: 'completed' });
      expect(result.intent).toBeUndefined();
      expect(result.expectation).toBeUndefined();
    }
    // A good field beside a bad one survives alone, and stripped narration
    // keeps the plain proposal digest (nothing malformed is correlated).
    const mixed = await run(call('gimpshop_finish_agent_run', { expectation: 'not json', intent: 'Wrap up the verified edit', outcomeCode: 'completed' }));
    expect(mixed.intent).toBe('Wrap up the verified edit');
    expect(mixed.expectation).toBeUndefined();
  });

  it('forwards only consented operator feedback as the bounded conversation continuation', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const feedbackRequest = { ...request, operatorFeedback: { consentAcknowledged: true, text: 'Prefer a milder correction than the last one.' } };
    await run(call('gimpshop_get_status'), { request: feedbackRequest, responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    const content = JSON.stringify(seen[0]?.input);
    expect(content).toContain('Prefer a milder correction than the last one.');
    expect(content).not.toContain('consentAcknowledged');
    expect(seen[0]?.instructions).toContain('adds no new authority');
    await expect(run(call('gimpshop_get_status'), { request: { ...request, operatorFeedback: { consentAcknowledged: false, text: 'x' } } })).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_get_status'), { request: { ...request, operatorFeedback: { text: 'no consent flag' } } })).rejects.toBeInstanceOf(AgentProviderTurnError);
  });

  it('forwards closed continuation context only as first-turn information', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const continuation = { version: 'agent-run-continuation-v2', finalRevision: 4, mutations: [{ tool: 'gimpshop.manage_selection', summaryCode: 'executed', outcome: 'ok' }] };
    await run(call('gimpshop_get_status'), { request: { ...request, continuation }, responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    expect(JSON.stringify(seen[0]?.input)).toContain('gimpshop.manage_selection');
    expect(JSON.stringify(seen[0]?.input)).toContain('finalRevision');
    expect(seen[0]?.instructions).toContain('does not replace the current observation');
  });

  it('rejects missing, multiple, prose, malformed, unsafe and unavailable calls', async () => {
    await expect(run({ output: [] }, { responder: async () => ({ output: [] }) })).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run({ output: [call('gimpshop_get_status').output[0], call('gimpshop_finish_agent_run', { outcomeCode: 'completed' }).output[0]] })).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run({ output_text: 'I will help', output: [call('gimpshop_get_status').output[0]] })).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run({ output: [{ arguments: '{', call_id: 'provider-call', name: 'gimpshop_get_status', type: 'function_call' }] })).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_list_editor_commands'))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_preview_editor_command', { id: 'editor.view.fit' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_run_editor_command', { id: 'editor.view.fit' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_set_layer_properties', { layer: 'layer-2', layerId: 'private', visible: false }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_set_layer_properties', { layer: 'layer-2' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_set_layer_properties', { layer: 'layer-2', locked: false }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_set_layer_properties', { allowUi: true, layer: 'layer-2', visible: false }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_apply_photo_action', { action: 'unknown-action' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_apply_photo_action', { action: 'content-aware-fill' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_apply_photo_action', { action: 'denoise', steps: [] }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_inspect_image', { metrics: ['noise', 'noise'], scope: 'document' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_add_adjustment', { action: 'add', op: 'vibrance', params: { vibrance: 0.2 }, target: 'document', documentId: 'private' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_add_adjustment', { action: 'add', op: 'vibrance', params: { vibrance: 0.2, seed: 42 }, target: 'document' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_add_adjustment', { action: 'add', op: 'vibrance', params: { allowUi: true, vibrance: 0.2 }, target: 'document' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_transform_layer', { layer: 'layer-2', operation: 'rotate', milliDegrees: 1, x: 1 }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_transform_layer', { layer: 'layer-2', operation: 'anchor', anchor: 'middle', target: 'canvas' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_transform_layer', { layer: 'layer-2', operation: 'anchor', anchor: 'top-left', target: 'document' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_transform_layer', { layer: 'layer-2', operation: 'anchor', anchor: 'top-left', target: 'canvas', x: 1 }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_transform_raster_layer', { layer: 'layer-2', operation: 'rotate' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_transform_raster_layer', { layer: 'layer-2', operation: 'flip-horizontal', x: 2 }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_revert_last_agent_change', { actionId: 'human-change' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_resize_canvas', { anchor: 'center', height: 800, width: 1200, documentId: 'private' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_apply_portable_look', { layer: 'layer-2', presetId: 'custom' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_apply_portable_look', { layer: 'layer-2', presetId: 'vivid\u200b' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_apply_portable_look', { layer: 'layer-2', params: { contrast: 0.2 }, presetId: 'vivid' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_add_text_layer', { content: 'safe', x: 9 }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_add_text_layer', { bold: true, content: 'safe', fontWeight: 700 }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_manage_effect', { action: 'add', op: 'noise-rgb', params: { seed: 1 }, target: 'document' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_manage_selection', { operation: 'select-all', x: 1 }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_manage_selection', { operation: 'feather', radius: 513 }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_manage_layer_stack', { action: 'rename', layer: 'layer-2', name: 'Retouch', path: '/tmp/private' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_apply_recipe', { steps: [{ action: 'denoise', type: 'apply-photo-action' }] }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_validate_recipe', { steps: [{ action: 'denoise', type: 'apply-photo-action' }] }))).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call('gimpshop_invoke_tool', { tool: 'gimpshop.get_status' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
  });

  it('does not misclassify a provider transport failure as an invalid proposal', async () => {
    const transportFailure = new Error('Gemini request failed: 429 hidden provider body');
    await expect(run(call('gimpshop_get_status'), {
      responder: async () => { throw transportFailure; },
    })).rejects.toBe(transportFailure);
  });

  it('spends no more than one fixed correction and only attaches a supplied preview', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    let count = 0;
    const result = await run({ output: [] }, { responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); count += 1; return count === 1 ? { output: [] } : call('gimpshop_finish_agent_run', { outcomeCode: 'no-safe-action' }); } });
    expect(result.proposal).toEqual({ kind: 'finish', outcomeCode: 'no-safe-action' });
    expect(seen).toHaveLength(2);
    expect(JSON.stringify(seen[1]?.input)).toContain('Fixed final-round correction');
    expect(JSON.stringify(seen[1]?.input)).not.toContain('function_call_output');
    expect(JSON.stringify(seen[0]?.input)).not.toContain('input_image');

    const previewRequest = { ...request, observation: { ...request.observation, preview: { byteLength: 8, dataUrl: 'data:image/png;base64,iVBORw0KGgo=', height: 1, sha256: hash, width: 1 } } };
    const previewSeen: OpenAiResponsesRequest[] = [];
    await run(call('gimpshop_get_status'), { request: previewRequest, responder: async (providerRequest) => { previewSeen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    expect(JSON.stringify(previewSeen[0]?.input)).toContain('input_image');
  });

  it.each([
    ['extra field', { action: 'add', layer: 'layer-2', op: 'gaussian-blur', params: { radius: 2 }, target: 'layer', url: 'https://unsafe.test' }],
    ['authority', { action: 'add', authority: true, layer: 'layer-2', op: 'gaussian-blur', params: { radius: 2 }, target: 'layer' }],
    ['wrong target', { action: 'add', op: 'gaussian-blur', params: { radius: 2 }, target: 'document' }],
    ['wrong handle', { action: 'add', layer: 'layer-1', op: 'gaussian-blur', params: { radius: 2 }, target: 'layer' }],
    ['wrong operation', { action: 'update', layer: 'layer-2', op: 'gaussian-blur', params: { radius: 2 }, target: 'layer' }],
    ['multiple aliases', { action: 'add', layer: 'layer-2', op: 'gaussian-blur', params: { radius: 2, stdDev: 2 }, target: 'layer' }],
  ])('does not repair an unsafe Gaussian %s beyond one corrective round', async (_label, args) => {
    const seen: OpenAiResponsesRequest[] = [];
    const gaussianRequest = { ...request, goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.', observation: { ...request.observation, documentGraph: graph } };
    await expect(run(call('gimpshop_manage_effect', args), {
      request: gaussianRequest,
      responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_manage_effect', args); },
    })).rejects.toBeInstanceOf(AgentProviderTurnError);
    // D2: these are no longer instantly fatal — the closed family (authority /
    // invalid-arguments) buys exactly one taught corrective round, the
    // corrected call re-runs the SAME validation, and an uncorrected repeat
    // still fails the turn.
    expect(seen).toHaveLength(2);
    const correction = JSON.stringify(seen[1]?.input);
    expect(correction).toContain('Fixed final-round correction');
    // The Gaussian mini-schema is reserved for the exact alias repair; a
    // family correction keeps the stable full declaration set.
    expect(seen[1]?.tools.length).toBe(agentProviderTurnToolDefinitionsV1().length);
  });

  it('does not permit a third request after a no-call repair consumed the shared budget', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const gaussianRequest = { ...request, goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.', observation: { ...request.observation, documentGraph: graph } };
    await expect(run({ output: [] }, {
      request: gaussianRequest,
      responder: async (providerRequest) => {
        seen.push(providerRequest);
        return seen.length === 1 ? { output: [] } : call('gimpshop_manage_effect', { action: 'add', layer: 'layer-2', op: 'gaussian-blur', params: { radius: 2 }, target: 'layer' });
      },
    })).rejects.toBeInstanceOf(AgentProviderTurnError);
    expect(seen).toHaveLength(2);
  });

  it('fails closed when the corrected Gaussian call is still invalid', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const gaussianRequest = { ...request, goal: 'Add Gaussian Blur to the active layer with radius 2 pixels.', observation: { ...request.observation, documentGraph: graph } };
    const invalid = call('gimpshop_manage_effect', { action: 'add', layer: 'layer-2', op: 'gaussian-blur', params: { radius: 2 }, target: 'layer' });
    await expect(run(invalid, {
      request: gaussianRequest,
      responder: async (providerRequest) => { seen.push(providerRequest); return invalid; },
    })).rejects.toBeInstanceOf(AgentProviderTurnError);
    expect(seen).toHaveLength(2);
  });

  it('serializes journal progress without local ids, names, raw arguments, or provider metadata', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const journalRequest = { ...request, turn: 2, journal: [{ actionId: 'local-action-secret', errorCode: null, kind: 'observation', outcome: 'ok', revisionAfter: 4, revisionBefore: 4, sideEffect: 'none', summaryCode: 'observed', tool: 'none', turn: 1 }] };
    await run(call('gimpshop_get_status'), { request: journalRequest, responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    const content = JSON.stringify(seen[0]?.input);
    expect(content).not.toContain('local-action-secret');
    expect(content).not.toContain('local-document-name-must-not-leak');
    expect(content).not.toContain('call_id');
    expect(content).toContain('observed');
  });

  it('serializes the provider instruction without invoking inherited toJSON', async () => {
    const providerResponse = call('gimpshop_get_status');
    const seen: OpenAiResponsesRequest[] = [];
    const poison = installPrototypePoison();
    try {
      const graphRequest = { ...request, observation: { ...request.observation, documentGraph: graph } };
      await run(providerResponse, {
        request: graphRequest,
        responder: async (providerRequest) => { seen.push(providerRequest); return providerResponse; },
      });
      expect(poison.productToJsonCalls()).toHaveLength(0);
    } finally {
      poison.restore();
    }
    const content = (seen[0]?.input[0] as { content: Array<{ text: string }> }).content[0].text;
    const serialized = JSON.parse(content.slice('Edit instruction:\n'.length)) as Record<string, unknown>;
    expect(serialized.goal).toBe(request.goal);
    expect(serialized.observation).toMatchObject({ documentGraph: graph, summary: request.observation.summary });
    expect(JSON.stringify(serialized)).not.toContain('substituted');
  });

  it('never serializes a local undo count into the provider instruction', async () => {
    const uniqueUndoCount = 73_191;
    const status: AutomationEditorStatus = {
      activeLayer: null,
      activeTool: 'brush', automationExecution: { available: true, mode: 'web-locks' }, canRunRecipes: true,
      colors: { background: '#000000', foreground: '#ffffff' }, experienceMode: 'pro', effectComparison: { active: false, enabled: false, peek: false, split: 0.5 },
      document: { dpi: 72, height: 480, id: 'local-document-name-must-not-leak', name: 'Private', revision: 4, width: 640 }, hasDocument: true,
      guides: { count: 0, snapping: false, visible: false }, history: { redoCount: 0, undoCount: uniqueUndoCount }, memory: { bytes: 0, label: '0 B' }, recipes: { builtIn: 0, custom: 0, total: 0 }, saveStatus: 'Saved',
      selection: null,
      structure: { effectCount: 0, groupCount: 0, hiddenLayerCount: 0, layerCount: 2, lockedLayerCount: 0, maskCount: 0, statusText: 'private', styleCount: 0, visibleLayerCount: 2 }, viewport: { panX: 0, panY: 0, zoom: 1 },
    };
    const observation = await buildAgentObservationV1(status, []);
    const seen: OpenAiResponsesRequest[] = [];
    await run(call('gimpshop_get_status'), {
      request: { ...request, observation },
      responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); },
    });
    expect(JSON.stringify(seen[0]?.input)).not.toContain(String(uniqueUndoCount));
    expect(JSON.stringify(seen[0]?.input)).not.toContain('historyCount');
  });

  it('sends the opaque document graph without local identity or names', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const graphRequest = { ...request, observation: { ...request.observation, documentGraph: graph } };
    await run(call('gimpshop_get_status'), { request: graphRequest, responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    const content = JSON.stringify(seen[0]?.input);
    expect(content).toContain('layer-2');
    expect(content).toContain('opacityBps');
    expect(content).not.toContain('local-document-name-must-not-leak');
    expect(content).not.toContain('Confidential');
  });
  it('serializes only bounded safe inspection results without action ids, local identity, or pixels', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const readRequest = {
      ...request,
      readResults: [{
        actionId: 'local-inspection-action', documentRevision: 4, observationDigest: hash,
        result: { digest: 'c'.repeat(64), metrics: { noise: { localResidual: 321 } }, sampleCount: 42, scope: 'document', version: 'agent-image-inspection-v1' },
      }],
    };
    await run(call('gimpshop_get_status'), { request: readRequest, responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    const content = JSON.stringify(seen[0]?.input);
    expect(content).toContain('localResidual');
    expect(content).not.toContain('local-inspection-action');
    expect(content).not.toContain('local-document-name-must-not-leak');
    expect(content).not.toContain('pixels');
  });

  it('gives a wrong property name one taught corrective round instead of a fatal error (D2 A/B)', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const result = await run(call('gimpshop_set_layer_properties', { layer: 'layer-2', opacity: 0.6 }), {
      responder: async (providerRequest) => {
        seen.push(structuredClone(providerRequest));
        return seen.length === 1
          ? call('gimpshop_set_layer_properties', { layer: 'layer-2', opacity: 0.6 })
          : call('gimpshop_set_layer_properties', { layer: 'layer-2', opacityBps: 6000 });
      },
    });
    expect(result.proposal).toEqual({ args: { layer: 'layer-2', opacityBps: 6000 }, kind: 'tool-call', tool: 'gimpshop.set_layer_properties' });
    expect(seen).toHaveLength(2);
    const correction = JSON.stringify(seen[1]?.input);
    // The correction teaches: family text, the failing key by name, and one
    // fixed valid example for the same function. The rejected call itself is
    // never echoed.
    expect(correction).toContain('did not match that function’s declared schema');
    expect(correction).toContain('Problem keys: opacity');
    expect(correction).toContain('Valid example for gimpshop.set_layer_properties');
    expect(correction).not.toContain('0.6');
    expect(correction).not.toContain('function_call_output');
    // Corrective rounds keep the stable declaration set (research principle 8).
    expect(seen[1]?.tools).toEqual(seen[0]?.tools);
  });

  it('coaches an undeclared tool call toward the declared surface for one round', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const result = await run(call('gimpshop_list_editor_commands'), {
      responder: async (providerRequest) => {
        seen.push(structuredClone(providerRequest));
        return seen.length === 1
          ? call('gimpshop_list_editor_commands')
          : call('gimpshop_finish_agent_run', { outcomeCode: 'needs-user-input' });
      },
    });
    expect(result.proposal).toEqual({ kind: 'finish', outcomeCode: 'needs-user-input' });
    expect(seen).toHaveLength(2);
    expect(JSON.stringify(seen[1]?.input)).toContain('does not declare');
  });

  it('renames recipe-branch journal rows to the function the model called (D8c)', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const journalRequest = {
      ...request,
      turn: 2,
      journal: [{ actionId: 'action-recipe', errorCode: null, kind: 'execution', outcome: 'ok', revisionAfter: 4, revisionBefore: 3, sideEffect: 'mutation', summaryCode: 'executed', tool: 'gimpshop.apply_recipe', turn: 1 }],
    };
    await run(call('gimpshop_get_status'), { request: journalRequest, responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    const content = JSON.stringify(seen[0]?.input);
    expect(content).toContain('gimpshop.apply_photo_action');
    expect(content).not.toContain('apply_recipe');
  });

  it('forwards ADR 0031 outcome/policy feedback and sanitized baseline reads to the provider', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const feedbackRequest = {
      ...request,
      turn: 2,
      outcomeFeedback: {
        aggregateDistanceBp: 450,
        assertions: [{ afterBp: 5200, beforeBp: 5000, comparator: 'increase', deltaBp: 200, metric: 'luminance-p50', pass: false, targetHiBp: 1200, targetLoBp: 300 }],
        shortfall: [{ comparator: 'increase', metric: 'luminance-p50', observedBp: 200, shortfallBp: -100, targetHiBp: 1200, targetLoBp: 300 }],
        verdict: 'fail',
      },
      policyFeedback: { code: 'adjustment_goal_unproven', hint: 'policy-hint-goal-unproven', tool: 'gimpshop.add_adjustment' },
      baselineReadResults: [{
        actionId: 'local-baseline-action', documentRevision: 3, observationDigest: hash,
        result: { digest: 'c'.repeat(64), metrics: { noise: { localResidual: 100 } }, sampleCount: 42, scope: 'document', version: 'agent-image-inspection-v1' },
      }],
    };
    await run(call('gimpshop_get_status'), { request: feedbackRequest, responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    const content = JSON.stringify(seen[0]?.input);
    expect(content).toContain('outcomeFeedback');
    expect(content).toContain('shortfallBp');
    expect(content).toContain(':-100');
    expect(content).toContain('policy-hint-goal-unproven');
    expect(content).toContain('baselineReadResults');
    // Baseline reads are sanitized exactly like current reads.
    expect(content).not.toContain('local-baseline-action');
  });

  it('labels image parts per the ADR 0033 manifest at high detail and serializes the manifest', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    const manifestRequest = {
      ...request,
      observation: {
        ...request.observation,
        preview: { byteLength: 8, dataUrl: 'data:image/png;base64,iVBORw0KGgo=', height: 1, sha256: hash, width: 1 },
        previewManifest: { document: { height: 480, width: 640 }, parts: [{ height: 1, role: 'after', width: 1 }] },
      },
    };
    await run(call('gimpshop_get_status'), { request: manifestRequest, responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    const input = seen[0]?.input as Array<{ content: Array<{ text?: string; type: string; detail?: string }> }>;
    const parts = input[0]?.content ?? [];
    const imageIndex = parts.findIndex((part) => part.type === 'input_image');
    // The label is its own ordered text part directly before the image, and
    // the image rides at high detail (research principles 5/6).
    expect(parts[imageIndex - 1]).toEqual({ text: 'IMAGE 1 — after', type: 'input_text' });
    expect(parts[imageIndex]?.detail).toBe('high');
    // The manifest itself (the stated coordinate mapping) rides the payload.
    expect(JSON.stringify(seen[0]?.input)).toContain('previewManifest');
    // A manifest-free preview keeps a current label at high detail.
    const bareSeen: OpenAiResponsesRequest[] = [];
    const bareRequest = { ...request, observation: { ...request.observation, preview: { byteLength: 8, dataUrl: 'data:image/png;base64,iVBORw0KGgo=', height: 1, sha256: hash, width: 1 } } };
    await run(call('gimpshop_get_status'), { request: bareRequest, responder: async (providerRequest) => { bareSeen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    expect(JSON.stringify(bareSeen[0]?.input)).toContain('IMAGE 1 — current');
  });

  it('labels extra previewParts in manifest order and refuses any part it cannot bind exactly (ADR 0033)', async () => {
    // Distinct wire-valid PNG payloads so each label's bytes are attributable.
    const beforeUrl = 'data:image/png;base64,iVBORw0KGgoA';   // 9 decoded bytes
    const previewUrl = 'data:image/png;base64,iVBORw0KGgo=';  // 8 decoded bytes
    const withParts = {
      ...request,
      observation: {
        ...request.observation,
        // The observation's single preview is the post-mutation 'after'.
        preview: { byteLength: 8, dataUrl: previewUrl, height: 1, sha256: hash, width: 1 },
        previewManifest: {
          document: { height: 480, width: 640 },
          parts: [{ height: 2, role: 'before', width: 2 }, { height: 1, role: 'after', width: 1 }],
        },
      },
      previewParts: [{ byteLength: 9, dataUrl: beforeUrl, height: 2, role: 'before', sha256: 'b'.repeat(64), width: 2 }],
    };
    const seen: OpenAiResponsesRequest[] = [];
    await run(call('gimpshop_get_status'), { request: withParts, responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); } });
    const input = seen[0]?.input as Array<{ content: Array<{ text?: string; type: string; detail?: string; image_url?: string }> }>;
    const parts = input[0]?.content ?? [];
    const images = parts
      .map((part, index) => ({ index, part }))
      .filter(({ part }) => part.type === 'input_image');
    // Two labeled images in manifest order: the extra part is IMAGE 1 —
    // before, the observation preview fills IMAGE 2 — after (never a collage).
    expect(images).toHaveLength(2);
    expect(parts[(images[0]?.index ?? 0) - 1]).toEqual({ text: 'IMAGE 1 — before', type: 'input_text' });
    expect(images[0]?.part.image_url).toBe(beforeUrl);
    expect(parts[(images[1]?.index ?? 0) - 1]).toEqual({ text: 'IMAGE 2 — after', type: 'input_text' });
    expect(images[1]?.part.image_url).toBe(previewUrl);
    expect(images.every(({ part }) => part.detail === 'high')).toBe(true);
    // Rather than skip an unbindable part and risk a mislabel, the wire fails
    // closed. A manifest may state exactly one primary part, so a second one
    // is refused outright — the 1x1 preview can never pose as a 4x4 'after'.
    const twoPrimaries = {
      ...request,
      observation: {
        ...request.observation,
        preview: { byteLength: 8, dataUrl: previewUrl, height: 1, sha256: hash, width: 1 },
        previewManifest: {
          document: { height: 480, width: 640 },
          parts: [{ height: 4, role: 'after', width: 4 }, { height: 1, role: 'current', width: 1 }],
        },
      },
    };
    await expect(run(call('gimpshop_get_status'), { request: twoPrimaries })).rejects.toThrow('Agent Run request is invalid.');
    // Likewise an extra part must arrive at exactly the dimensions its
    // manifest entry states; a disagreement refuses the turn, never relabels.
    const mismatchedExtra = {
      ...withParts,
      previewParts: [{ byteLength: 9, dataUrl: beforeUrl, height: 3, role: 'before', sha256: 'b'.repeat(64), width: 3 }],
    };
    await expect(run(call('gimpshop_get_status'), { request: mismatchedExtra })).rejects.toThrow('Agent Run request is invalid.');
  });

  it('collapses the folded declarations onto their unchanged parsers (ADR 0032)', async () => {
    // transform_layer flip → the raster transform parser and policy branch.
    await expect(run(call('gimpshop_transform_layer', { layer: 'layer-2', operation: 'flip-horizontal' }))).resolves.toMatchObject({
      proposal: { args: { layer: 'layer-2', operation: 'flip-horizontal' }, kind: 'tool-call', tool: 'gimpshop.transform_raster_layer' },
    });
    // inspect_image scope "rect" → the rect-inspection parser (defect D11).
    await expect(run(call('gimpshop_inspect_image', { metrics: ['channel-means'], rect: { height: 64, width: 64, x: 0, y: 0 }, scope: 'rect' }))).resolves.toMatchObject({
      proposal: { kind: 'tool-call', tool: 'gimpshop.inspect_rect' },
    });
    // A flip with extra geometry is still refused by the raster parser.
    await expect(run(call('gimpshop_transform_layer', { layer: 'layer-2', milliDegrees: 1, operation: 'flip-horizontal' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
  });

  it('applies the documented export defaults harness-side (D10)', async () => {
    const result = await run(call('gimpshop_request_export', { background: 'transparent', format: 'png', scope: 'document' }));
    expect(result.proposal).toEqual({
      args: {
        background: 'transparent', count: 1, filenamePattern: 'export-{index}.{format}', filenamePrefix: 'export',
        format: 'png', maxBytes: 52_428_800, maxPixels: 50_000_000, quality: 0.9, scale: 1, scope: 'document',
      },
      kind: 'tool-call',
      tool: 'gimpshop.request_export',
    });
    // A supplied value is never repaired: presence keeps full validation.
    await expect(run(call('gimpshop_request_export', { background: 'transparent', format: 'png', quality: 2, scope: 'document' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
  });

  it('accepts the ADR 0033 review rect and carries it as the region-review advisory', async () => {
    const withRect = await run(call('gimpshop_request_agent_review', { reasonCode: 'ambiguous-region', rect: { height: 80, width: 60, x: 12, y: 24 }, reviewType: 'local-region-review' }));
    expect(withRect).toMatchObject({
      proposal: { kind: 'local-region-review', reasonCode: 'ambiguous-region' },
      reviewProposalV2: { disposition: 'local-region-review-required', rect: { height: 80, width: 60, x: 12, y: 24 }, version: 'agent-select-rect-v2' },
    });
    // A visual-check rect is validated and accepted; the envelope advisory
    // stays region-review-only until the loop lane relaxes the response parse.
    const visual = await run(call('gimpshop_request_agent_review', { reasonCode: 'verify-result', rect: { height: 80, width: 60, x: 12, y: 24 }, reviewType: 'visual-check' }));
    expect(visual.proposal).toEqual({ kind: 'visual-check', reasonCode: 'verify-result' });
    expect(visual.reviewProposalV2).toBeUndefined();
    // An out-of-bounds rect fails the same closed validation as select_rect.
    await expect(run(call('gimpshop_request_agent_review', { reasonCode: 'ambiguous-region', rect: { height: 80, width: 60, x: 700, y: 24 }, reviewType: 'local-region-review' }))).rejects.toBeInstanceOf(AgentProviderTurnError);
  });
});

describe('agent provider turn v1 — ADR 0013 plan declaration', () => {
  const PLAN_FUNCTION = 'gimpshop_propose_plan';
  const journalEntry = {
    actionId: 'action-prior', errorCode: null, kind: 'proposal' as const, outcome: 'ok' as const,
    revisionAfter: 4, revisionBefore: 4, sideEffect: 'none' as const, summaryCode: 'proposed',
    tool: 'none', turn: 1,
  };
  const mutationEntry = {
    actionId: 'action-mutation', errorCode: null, kind: 'execution' as const, outcome: 'ok' as const,
    revisionAfter: 6, revisionBefore: 5, sideEffect: 'mutation' as const, summaryCode: 'executed',
    tool: 'gimpshop.manage_effect', turn: 2,
  };

  it('leaves the committed catalog untouched and keeps the declaration opt-in', () => {
    const catalogNames = agentProviderTurnToolDefinitionsV1().map((definition) => definition.name);
    expect(catalogNames).not.toContain(PLAN_FUNCTION);
    expect(agentProviderTurnPlanToolDefinitionV1().name).toBe(PLAN_FUNCTION);
    const ordinary = agentProviderTurnToolDefinitionsForGoalV1('Increase the exposure a little');
    expect(ordinary.map((definition) => definition.name)).not.toContain(PLAN_FUNCTION);
    const eligible = agentProviderTurnToolDefinitionsForGoalV1(
      'Increase the exposure a little',
      [],
      { planEligible: true },
    );
    expect(eligible.map((definition) => definition.name)).toContain(PLAN_FUNCTION);
    // Nothing is removed or reordered to make room: the ordinary selection is
    // a byte-identical prefix of the plan-eligible one.
    expect(eligible.slice(0, ordinary.length)).toEqual(ordinary);
    expect(eligible.length).toBe(ordinary.length + 1);
  });

  it('holds the raised declaration cap with room for the plan declaration', () => {
    // ADR 0032: the fixed set never crowds the plan out — 17 + 1 sits under
    // the 20 cap with slack, and the cap stays a hard guard for growth.
    const crowdedGoal = 'Revert, then group, select all, gaussian blur, add text, apply sepia, resize canvas, flip, rotate, increase brightness, and denoise.';
    const withPlan = agentProviderTurnToolDefinitionsForGoalV1(crowdedGoal, [], { planEligible: true });
    expect(withPlan.length).toBeLessThanOrEqual(MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1);
    expect(withPlan.map((definition) => definition.name)).toContain(PLAN_FUNCTION);
    expect(agentProviderTurnToolDefinitionsForGoalV1(crowdedGoal).map((definition) => definition.name)).not.toContain(PLAN_FUNCTION);
  });

  it('declares a closed schema over the plan-eligible tools only', () => {
    const schema = JSON.stringify(agentProviderTurnPlanToolDefinitionV1().parameters);
    for (const tool of AGENT_PLAN_ELIGIBLE_TOOLS_V1) {
      expect(schema).toContain(tool.replace('.', '_'));
    }
    expect(schema).not.toContain('gimpshop_resize_canvas');
    // Narration stays available and display-only, exactly as on every function.
    expect(schema).toContain('intent');
    expect(schema).toContain('expectation');
  });

  it('keeps the system instruction cacheable while plan teaching moves to the user request', () => {
    expect(agentProviderSystemInstructionsV1()).toBe(AGENT_PROVIDER_SYSTEM_INSTRUCTIONS);
  });

  // The operator's Plan Mode gesture is the FIRST conjunct of eligibility, so
  // a run nobody armed can never reach the declaration however its turn and
  // journal look. Anything but a literal `true` is un-armed.
  it('derives eligibility from the arming gesture and the first turn together', () => {
    expect(agentProviderTurnPlanEligibleV1({ turn: 1, journal: [] }, true)).toBe(true);
    expect(agentProviderTurnPlanEligibleV1({ turn: 1, journal: [] }, false)).toBe(false);
    expect(agentProviderTurnPlanEligibleV1({ turn: 1, journal: [] }, undefined)).toBe(false);
    expect(agentProviderTurnPlanEligibleV1({ turn: 2, journal: [] }, true)).toBe(false);
    expect(agentProviderTurnPlanEligibleV1({ turn: 1, journal: [journalEntry] }, true)).toBe(false);
    // A truthy non-boolean is a malformed gesture, never an armed one.
    expect(agentProviderTurnPlanEligibleV1({ turn: 1, journal: [] }, '1' as unknown as boolean)).toBe(false);
    expect(agentProviderTurnPlanEligibleV1({ turn: 1, journal: [] }, 1 as unknown as boolean)).toBe(false);
  });

  // THE binding rule of this lane: a run the operator did not arm sends the
  // pre-ADR-0013 request. This asserts the whole outbound shape — declaration
  // list, count, order, and instruction bytes — against the untouched
  // selector and the untouched instruction constant, not just the absence of
  // one name.
  it('sends the pre-ADR-0013 request on every turn of an un-armed run', async () => {
    const cases = [
      { priorTools: [] as readonly string[], request },
      { priorTools: ['none'] as readonly string[], request: { ...request, turn: 2, journal: [journalEntry] } },
      { priorTools: [] as readonly string[], request: { ...request, goal: 'Brighten the photo and add a little contrast.' } },
      {
        priorTools: ['none', 'gimpshop.manage_effect'] as readonly string[],
        request: { ...request, turn: 4, journal: [journalEntry, mutationEntry] },
      },
    ];
    for (const testCase of cases) {
      for (const planArmed of [undefined, false] as const) {
        const seen: OpenAiResponsesRequest[] = [];
        await run(call('gimpshop_get_status'), {
          planArmed,
          request: testCase.request,
          responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); },
        });
        expect(seen[0]?.tools).toEqual(
          agentProviderTurnToolDefinitionsForGoalV1(testCase.request.goal, testCase.priorTools),
        );
        expect((seen[0]?.tools ?? []).map((tool) => tool.name)).not.toContain(PLAN_FUNCTION);
        expect(JSON.stringify(seen[0]?.tools ?? [])).not.toContain('propose_plan');
        expect(seen[0]?.instructions).toBe(AGENT_PROVIDER_SYSTEM_INSTRUCTIONS);
      }
    }
  });

  it('declares exactly the plan function and teaches it in the first user request', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    await run(call('gimpshop_get_status'), {
      planArmed: true,
      responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); },
    });
    const baseline = agentProviderTurnToolDefinitionsForGoalV1(request.goal, []);
    // Appended into spare capacity only: the un-armed selection is a
    // byte-identical prefix, and exactly one declaration joins it.
    expect(seen[0]?.tools).toEqual([...baseline, agentProviderTurnPlanToolDefinitionV1()]);
    expect(seen[0]?.instructions).toBe(agentProviderSystemInstructionsV1());
    expect(JSON.stringify(seen[0]?.input ?? '')).toContain('propose_plan');
  });

  it('keeps Gemini-compatible systemInstruction bytes identical across successive turns while preserving turn data', async () => {
    const cases = [
      { planArmed: true, request },
      { planArmed: false, request: { ...request, turn: 2, journal: [journalEntry] } },
      { planArmed: false, request: { ...request, goal: 'Reduce the highlights safely.', turn: 3, journal: [journalEntry] } },
    ] as const;
    const seen: OpenAiResponsesRequest[] = [];
    for (const testCase of cases) {
      await run(call('gimpshop_get_status'), {
        planArmed: testCase.planArmed,
        request: testCase.request,
        responder: async (providerRequest) => {
          seen.push(structuredClone(providerRequest));
          return call('gimpshop_get_status');
        },
      });
    }
    expect(seen.map((providerRequest) => providerRequest.instructions)).toEqual([
      AGENT_PROVIDER_SYSTEM_INSTRUCTIONS,
      AGENT_PROVIDER_SYSTEM_INSTRUCTIONS,
      AGENT_PROVIDER_SYSTEM_INSTRUCTIONS,
    ]);
    expect(JSON.stringify(seen[0]?.input ?? '')).toContain('propose_plan');
    expect(JSON.stringify(seen[1]?.input ?? '')).toContain('\\"turn\\":2');
    expect(JSON.stringify(seen[2]?.input ?? '')).toContain('Reduce the highlights safely.');
  });

  it('selects a coherent fixed Autopilot system policy while preserving the reviewed bytes', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    await run(call('gimpshop_get_status'), {
      responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); },
    });
    await run(call('gimpshop_get_status'), {
      request: { ...request, interactionMode: 'autopilot' },
      responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); },
    });
    const ordinary = JSON.stringify(seen[0]?.input ?? '');
    const autopilot = JSON.stringify(seen[1]?.input ?? '');
    expect(ordinary).not.toContain('Autopilot posture');
    expect(ordinary).not.toContain('interactionMode');
    expect(autopilot).toContain('Autopilot posture');
    expect(autopilot).toContain('\\"interactionMode\\":\\"autopilot\\"');
    expect(seen[0]?.instructions).toBe(AGENT_PROVIDER_SYSTEM_INSTRUCTIONS);
    expect(seen[1]?.instructions).toBe(agentProviderSystemInstructionsV1('autopilot'));
    const autopilotPolicy = seen[1]?.instructions ?? '';
    for (const reviewedOnlyClause of [
      'Use add_adjustment only for explicit goal parameters',
      'exact requested geometry; never infer coordinates',
      'apply_portable_look, and add_text_layer only for explicit user requests',
      'Use each only for an explicit requested operation and property',
      'Never infer an effect parameter or add an unrequested parameter',
      'If any modifier is ambiguous, multiple, comparative, outside this list, or if placement is non-default, finish with needs-user-input.',
      'at least one requested property only. Do not infer or add visible, opacityBps, or blendMode',
      'Otherwise finish with needs-user-input.',
      'Never invent a numeric parameter the goal does not state.',
    ]) expect(autopilotPolicy).not.toContain(reviewedOnlyClause);
    expect(autopilotPolicy).toContain('choose conservative schema-valid add_adjustment parameters');
    expect(autopilotPolicy).toContain('bounded whole-layer x, y, or rotation values');
    expect(autopilotPolicy).toContain('schema-valid resize_canvas operation, portable look, or add_text_layer treatment');
    expect(autopilotPolicy).toContain('schema-valid operations and current-observation-compatible properties');
    expect(autopilotPolicy).toContain('Never provide confirmation, UI authority, credentials, paths, URLs');
    expect(autopilotPolicy).toContain('It never accepts a coordinate, region, explicit color value, or mask');
    expect(autopilotPolicy).not.toContain('Use request_export only when the goal explicitly asks');
    expect(autopilotPolicy).toContain('Export is outside Autopilot');
    expect(autopilotPolicy).toContain('local-region review is outside Autopilot');
    const autopilotTools = new Map((seen[1]?.tools ?? []).map((definition) => [definition.name, definition.description]));
    expect(autopilotTools.get('gimpshop_add_adjustment')).toContain('schema-valid parameters selected for the bounded Autopilot task');
    expect(autopilotTools.get('gimpshop_transform_layer')).toContain('may choose x, y, or absolute milliDegrees values from observed document and layer geometry');
    expect(autopilotTools.get('gimpshop_resize_canvas')).toContain('may choose a schema-valid operation from the observed document');
    expect(autopilotTools.get('gimpshop_add_text_layer')).toContain('may author prompt-relevant content');
    expect(autopilotTools.get('gimpshop_manage_effect')).toContain('may choose conservative schema-valid operations and parameters');
    expect(autopilotTools.get('gimpshop_request_export')).toContain('Outside the Autopilot task grant');
    expect(autopilotTools.get('gimpshop_request_agent_review')).toContain('Request only a fresh local visual check');
    const ordinaryLayerStack = agentProviderTurnToolDefinitionsV1().find((definition) => definition.name === 'gimpshop_manage_layer_stack');
    const autopilotLayerStack = (seen[1]?.tools ?? []).find((definition) => definition.name === 'gimpshop_manage_layer_stack');
    expect((ordinaryLayerStack?.parameters as { required: readonly string[] }).required).toEqual(['layer', 'action']);
    const schema = autopilotLayerStack?.parameters as { properties: Record<string, { description?: string }>; required: readonly string[] };
    expect(schema.required).toEqual(['action']);
    expect(schema.properties.action?.description).toContain('add-layer omits layer');
    expect(parseAgentManageLayerStackV1({ action: 'add-layer', name: 'Poster copy' })).toEqual({ action: 'add-layer', name: 'Poster copy' });
    expect(parseAgentManageLayerStackV1({ action: 'add-adjustment-layer', op: 'exposure' })).toEqual({ action: 'add-adjustment-layer', op: 'exposure' });
    expect(parseAgentManageLayerStackV1({ action: 'rename', name: 'Missing handle' })).toBeNull();
  });

  it('admits a schema-valid Autopilot creative choice and never declares the reviewed Plan Mode approval surface', async () => {
    const seen: OpenAiResponsesRequest[] = [];
    await run(call('gimpshop_add_adjustment', {
      action: 'add', op: 'brightness-contrast', params: { brightness: 0.12 }, target: 'document',
    }), {
      planArmed: true,
      request: { ...request, goal: 'Make it pop', interactionMode: 'autopilot' },
      responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_add_adjustment', {
        action: 'add', op: 'brightness-contrast', params: { brightness: 0.12 }, target: 'document',
      }); },
    });
    expect(seen[0]?.instructions).toBe(agentProviderSystemInstructionsV1('autopilot'));
    const providerText = JSON.stringify(seen[0]?.input ?? '');
    expect(providerText).toContain('Autopilot posture');
    expect(providerText).toContain('Autopilot consumes visual-check results automatically');
    expect(providerText).not.toContain('propose_plan');
    const plan = (seen[0]?.tools ?? []).find((definition) => definition.name === PLAN_FUNCTION);
    expect(plan).toBeUndefined();
  });

  it('declares nothing after turn one, even while Plan Mode stays armed', async () => {
    const cases = [
      { priorTools: ['none'] as readonly string[], request: { ...request, turn: 2, journal: [journalEntry] } },
      {
        priorTools: ['none', 'gimpshop.manage_effect'] as readonly string[],
        request: { ...request, turn: 4, journal: [journalEntry, mutationEntry] },
      },
    ];
    for (const testCase of cases) {
      const seen: OpenAiResponsesRequest[] = [];
      await run(call('gimpshop_get_status'), {
        planArmed: true,
        request: testCase.request,
        responder: async (providerRequest) => { seen.push(structuredClone(providerRequest)); return call('gimpshop_get_status'); },
      });
      expect(seen[0]?.tools).toEqual(
        agentProviderTurnToolDefinitionsForGoalV1(testCase.request.goal, testCase.priorTools),
      );
      expect(seen[0]?.instructions).toBe(AGENT_PROVIDER_SYSTEM_INSTRUCTIONS);
    }
  });

  // Reachability, asserted rather than assumed: an armed first turn actually
  // produces the sixth proposal kind, so the plan subsystem behind it is live
  // code and not a dead branch.
  it('reaches the sixth proposal kind through an armed first turn', async () => {
    const result = await run(call(PLAN_FUNCTION, {
      steps: [
        { targetKind: 'none', tool: 'gimpshop_inspect_image' },
        { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop_manage_effect' },
      ],
    }), { planArmed: true });
    expect(result.proposal).toEqual({
      kind: 'plan-proposal',
      steps: [
        { targetKind: 'none', tool: 'gimpshop.inspect_image' },
        { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' },
      ],
    });
  });

  it('splits narration out of a plan call and keeps it display-only', async () => {
    const result = await run(call(PLAN_FUNCTION, {
      intent: 'Measure first, then soften the layer.',
      steps: [
        { targetKind: 'none', tool: 'gimpshop_inspect_image' },
        { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop_manage_effect' },
      ],
    }), { planArmed: true });
    expect(result.intent).toBe('Measure first, then soften the layer.');
    expect(JSON.stringify(result.proposal)).not.toContain('Measure first');
  });

  // A returned call name is not by itself a proposal: `propose_plan` collapses
  // only on a turn that actually declared it, so it can never arrive on turn 4
  // of a run that has already mutated the document twice.
  it('refuses a propose_plan call on any turn that did not declare it', async () => {
    const planCall = call(PLAN_FUNCTION, {
      steps: [
        { targetKind: 'none', tool: 'gimpshop_inspect_image' },
        { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop_manage_effect' },
      ],
    });
    const midRun = { ...request, turn: 4, journal: [journalEntry, mutationEntry] };
    // Positive control: this mid-run request is well formed, so a rejection
    // below is about the undeclared plan call and not about the fixture.
    expect((await run(call('gimpshop_get_status'), { planArmed: true, request: midRun })).proposal)
      .toEqual({ kind: 'tool-call', tool: 'gimpshop.get_status', args: {} });
    await expect(run(planCall)).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(planCall, { planArmed: false })).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(planCall, { planArmed: true, request: midRun })).rejects.toBeInstanceOf(AgentProviderTurnError);
  });

  it('refuses an armed plan call that carries authority or an ineligible tool', async () => {
    await expect(run(call(PLAN_FUNCTION, {
      confirmed: true,
      steps: [
        { targetKind: 'none', tool: 'gimpshop_inspect_image' },
        { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop_manage_effect' },
      ],
    }), { planArmed: true })).rejects.toBeInstanceOf(AgentProviderTurnError);
    await expect(run(call(PLAN_FUNCTION, {
      steps: [
        // resize_canvas stays plan-ineligible after the ADR 0021 widening; a
        // valid operation keeps the refusal attributable to eligibility alone.
        { operation: 'flip-horizontal', targetKind: 'document', tool: 'gimpshop_resize_canvas' },
        { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop_manage_effect' },
      ],
    }), { planArmed: true })).rejects.toBeInstanceOf(AgentProviderTurnError);
  });

  it('collapses a plan call into the sixth proposal kind when one is declared', () => {
    expect(agentProviderPlanProposalFromArgumentsV1({
      steps: [
        { targetKind: 'none', tool: 'gimpshop_inspect_image' },
        { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop_manage_effect' },
      ],
    })).toEqual({
      kind: 'plan-proposal',
      steps: [
        { targetKind: 'none', tool: 'gimpshop.inspect_image' },
        { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop.manage_effect' },
      ],
    });
  });

  it('refuses a plan naming a tool outside the eligible set, or a wrong arity', () => {
    expect(agentProviderPlanProposalFromArgumentsV1({
      steps: [
        { operation: 'flip-horizontal', targetKind: 'document', tool: 'gimpshop_resize_canvas' },
        { operation: 'gaussian-blur', targetKind: 'active-layer', tool: 'gimpshop_manage_effect' },
      ],
    })).toBeNull();
    expect(agentProviderPlanProposalFromArgumentsV1({
      steps: [{ targetKind: 'none', tool: 'gimpshop_inspect_image' }],
    })).toBeNull();
    // Narration is split off before the collapse runs, so an extra key here is
    // an unknown key and refuses.
    expect(agentProviderPlanProposalFromArgumentsV1({
      intent: 'Measure first, then soften the layer.',
      steps: [
        { targetKind: 'none', tool: 'gimpshop_inspect_image' },
        { targetKind: 'active-layer', tool: 'gimpshop_manage_effect' },
      ],
    })).toBeNull();
    expect(agentProviderPlanProposalFromArgumentsV1({ steps: 'two steps' })).toBeNull();
    expect(agentProviderPlanProposalFromArgumentsV1(null)).toBeNull();
  });

  // ADR 0034: `presetId` is a closed-table reference, never a value channel.
  it('round-trips a valid presetId through the plan collapse and protocol parse', () => {
    expect(agentProviderPlanProposalFromArgumentsV1({
      steps: [
        { targetKind: 'none', tool: 'gimpshop_inspect_image' },
        { operation: 'color-temperature', presetId: 'warm-subtle', targetKind: 'document', tool: 'gimpshop_add_adjustment' },
      ],
    })).toEqual({
      kind: 'plan-proposal',
      steps: [
        { targetKind: 'none', tool: 'gimpshop.inspect_image' },
        { operation: 'color-temperature', presetId: 'warm-subtle', targetKind: 'document', tool: 'gimpshop.add_adjustment' },
      ],
    });
  });

  it('refuses a plan step whose presetId fails the closed id grammar', () => {
    const planStepsWith = (presetId: unknown) => ({
      steps: [
        { targetKind: 'none', tool: 'gimpshop_inspect_image' },
        { operation: 'color-temperature', presetId, targetKind: 'document', tool: 'gimpshop_add_adjustment' },
      ],
    });
    // The protocol parse is the refusing layer: pattern violations never
    // survive into a proposal, whatever the id might have resolved to.
    for (const malformed of ['Warm-Subtle', 'x', '-warm', 'a'.repeat(60), 'warm subtle', 'warm​subtle']) {
      expect(agentProviderPlanProposalFromArgumentsV1(planStepsWith(malformed))).toBeNull();
    }
  });
});
