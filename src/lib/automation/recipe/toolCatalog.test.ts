import { describe, expect, it } from 'vitest';

import { OP_PRESETS } from '@/engine/ops/presets';
import { AUTOMATION_LLM_TOOL_MANIFEST, automationCanonicalToolName } from './llmToolManifest';
import { AUTOMATION_PHOTO_ACTIONS } from './recipeTypes';
import { AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import { PROJECT_INTENT_PROVIDER_DTO_SCHEMA } from '@/lib/automation/project/projectIntentPlanningSchema';
import {
  AUTOMATION_GATEWAY_TOOL_NAMES,
  AUTOMATION_CONTINUATION_ROUTER_TOOL_NAME,
  AUTOMATION_CONTINUATION_SCHEMA_TOOL_NAME,
  aiTreatmentPlanningToolDefinitionsForRound,
  automationFullToolDefinitions,
  automationGatewayToolDefinitions,
  automationToolDefinitionsForRound,
  projectIntentPlanningToolDefinitionsForRound,
} from './toolCatalog';

describe('automation tool catalog', () => {
  it('keeps the full catalog available for explicit consumers but uses a lazy catalog from round zero', () => {
    const full = automationFullToolDefinitions();
    const lazy = automationToolDefinitionsForRound(0, [], full);

    expect(full).toHaveLength(19);
    expect(lazy).toHaveLength(9);
    expect(lazy).toEqual(automationToolDefinitionsForRound(1, [], full));
    expect(new TextEncoder().encode(JSON.stringify(lazy)).byteLength)
      .toBeLessThan(new TextEncoder().encode(JSON.stringify(full)).byteLength);
  });

  it('keeps semantic-command and recipe gateways available after discovery', () => {
    const gateway = automationGatewayToolDefinitions();
    const canonicalNames = gateway.map((tool) => automationCanonicalToolName(tool.name));

    expect(canonicalNames).toEqual(expect.arrayContaining([...AUTOMATION_GATEWAY_TOOL_NAMES]));
    expect(canonicalNames).toHaveLength(AUTOMATION_GATEWAY_TOOL_NAMES.length);
  });

  it('projects editor-command authority out of every model-facing catalog while preserving the canonical manifest', () => {
    const full = automationFullToolDefinitions();
    const gateway = automationGatewayToolDefinitions(full);
    const lazy = automationToolDefinitionsForRound(0, [], full);
    const canonical = AUTOMATION_LLM_TOOL_MANIFEST.tools.find((tool) => tool.name === 'gimpshop.run_editor_command');

    for (const catalog of [full, gateway, lazy]) {
      const command = catalog.find((tool) => automationCanonicalToolName(tool.name) === 'gimpshop.run_editor_command');
      expect(command?.parameters).toEqual({
        additionalProperties: false,
        properties: {
          id: expect.objectContaining({ type: 'string' }),
        },
        required: ['id'],
        type: 'object',
      });
      expect(JSON.stringify(command?.parameters)).not.toMatch(/confirmed|allowUi/);
    }

    expect(JSON.stringify(canonical?.inputSchema)).toMatch(/confirmed/);
    expect(JSON.stringify(canonical?.inputSchema)).toMatch(/allowUi/);
  });

  it('retains a validated continuation router after discovery', () => {
    const full = automationFullToolDefinitions();
    const laterRound = automationToolDefinitionsForRound(1, ['gimpshop_apply_photo_action'], full);

    const router = laterRound.find((tool) => tool.name === 'gimpshop_invoke_tool');

    expect(router).toMatchObject({
      parameters: expect.objectContaining({
        properties: expect.objectContaining({
          tool: expect.objectContaining({ enum: expect.arrayContaining(['gimpshop.apply_photo_action']) }),
        }),
      }),
    });
    expect(AUTOMATION_CONTINUATION_ROUTER_TOOL_NAME).toBe('gimpshop.invoke_tool');
    expect(laterRound).toHaveLength(9);
    expect(laterRound.length).toBeLessThan(full.length);
  });

  it('reduces a status-only preflight to the compact gateway', () => {
    const full = automationFullToolDefinitions();
    const laterRound = automationToolDefinitionsForRound(1, ['gimpshop_get_status'], full);

    expect(laterRound.slice(0, -2)).toEqual(automationGatewayToolDefinitions(full));
    expect(laterRound.map((tool) => tool.name)).toContain('gimpshop_invoke_tool');
    expect(laterRound).toHaveLength(9);
    expect(laterRound.length).toBeLessThan(full.length);
  });

  it('offers a typed read-only schema gateway before an omitted complex tool is routed', () => {
    const full = automationFullToolDefinitions();
    const laterRound = automationToolDefinitionsForRound(1, []);
    const describe = laterRound.find((tool) => tool.name === 'gimpshop_describe_tool');
    const router = laterRound.find((tool) => tool.name === 'gimpshop_invoke_tool');

    expect(AUTOMATION_CONTINUATION_SCHEMA_TOOL_NAME).toBe('gimpshop.describe_tool');
    expect(describe).toMatchObject({
      description: expect.stringContaining('read-only'),
      parameters: {
        properties: {
          tool: { enum: expect.arrayContaining(['gimpshop.run_project_batch']) },
        },
      },
    });
    expect(router).toBeDefined();
    expect(laterRound.map((tool) => tool.name)).not.toContain('gimpshop_run_project_batch');
    const reachable = new Set((describe?.parameters as { properties: { tool: { enum: string[] } } }).properties.tool.enum);
    expect(reachable).toEqual(new Set(full.map((tool) => automationCanonicalToolName(tool.name))));
  });

  it('exposes exactly the closed recipe-or-capability-gap outcomes to the AI Treatment planner on every round', () => {
    const firstRound = aiTreatmentPlanningToolDefinitionsForRound(0, []);
    const continuation = aiTreatmentPlanningToolDefinitionsForRound(1, ['gimpshop_get_status']);

    expect(firstRound).toEqual(continuation);
    expect(firstRound.map((tool) => tool.name)).toEqual([
      'gimpshop_apply_recipe',
      'gimpshop_report_capability_gap',
    ]);
    expect(firstRound.map((tool) => tool.name)).not.toEqual(expect.arrayContaining([
      'gimpshop_invoke_tool',
      'gimpshop_run_project_batch',
      'gimpshop_run_editor_command',
      'gimpshop_run_task_pack',
    ]));
    expect(firstRound[1]).toMatchObject({
      parameters: {
        additionalProperties: false,
        properties: { outcome: { enum: ['capability-gap'] } },
        required: ['outcome'],
      },
    });
  });

  it('keeps Project Intent planning separate from generic and AI Treatment provider catalogs', () => {
    const planning = projectIntentPlanningToolDefinitionsForRound(0, []);
    expect(planning.map((tool) => tool.name)).toEqual(['gimpshop_describe_tool', 'gimpshop_submit_project_intent']);
    expect(planning.map((tool) => tool.name)).not.toContain('gimpshop_invoke_tool');
    expect(planning.map((tool) => tool.name)).not.toContain('gimpshop_apply_recipe');
    expect(planning[1]?.parameters).toBe(PROJECT_INTENT_PROVIDER_DTO_SCHEMA);
    expect(JSON.stringify(planning[1]?.parameters)).not.toContain('gimpshop.run_project_batch');
    expect(projectIntentPlanningToolDefinitionsForRound(1, ['gimpshop_describe_tool']).map((tool) => tool.name))
      .toEqual(['gimpshop_submit_project_intent']);
    expect(projectIntentPlanningToolDefinitionsForRound(1, []).map((tool) => tool.name))
      .toEqual(['gimpshop_submit_project_intent']);
    expect(projectIntentPlanningToolDefinitionsForRound(2, []).map((tool) => tool.name))
      .toEqual(['gimpshop_submit_project_intent']);
  });

  it('uses a compact flat treatment DTO with closed look and safe action choices', () => {
    const [tool] = aiTreatmentPlanningToolDefinitionsForRound(0, []);
    const serialized = JSON.stringify(tool?.parameters);
    expect(serialized).toContain('vivid');
    expect(serialized).toContain('matte-fade');
    expect(serialized).toContain('sepia');
    expect(serialized).not.toContain('content-aware-fill');
    expect(serialized).not.toContain('extract-palette');
    expect(serialized).not.toContain('match-color-to-below');
    expect(serialized).not.toContain('create-and-apply-recipe');
    expect(tool?.parameters).toMatchObject({ additionalProperties: false });
    expect(serialized).not.toContain('"id"');
    expect(serialized).not.toContain('"description"');
    expect(serialized).not.toContain('"loop"');
    expect(serialized).not.toContain('"tags"');
    expect(serialized).not.toContain('"export"');
  });

  it('uses a shallow Gemini-compatible schema without provider-authored recipe discriminators', () => {
    const parameters = aiTreatmentPlanningToolDefinitionsForRound(0, [])[0]!.parameters as {
      properties: {
        lookPresetIds: { items: { enum: string[] } };
        photoActionIds: { items: { enum: string[] } };
        resizeSteps: { items: { properties: { anchor: { enum: string[] } } } };
      };
    };
    const serialized = JSON.stringify(parameters);

    expect(serialized).not.toContain('"anyOf"');
    expect(serialized).not.toContain('"const"');
    expect(serialized).not.toContain('"oneOf"');
    expect(parameters.properties.lookPresetIds.items.enum).toEqual(OP_PRESETS.map((preset) => preset.id));
    expect(parameters.properties.photoActionIds.items.enum).not.toContain('content-aware-fill');
    expect(parameters.properties.resizeSteps.items.properties.anchor.enum).toContain('center');
    expect(Object.keys(parameters.properties)).toEqual(['lookPresetIds', 'photoActionIds', 'resizeSteps', 'textLayers']);
  });

  it('keeps every supported fixed-text field aligned with treatment replay limits', () => {
    const serialized = JSON.stringify(aiTreatmentPlanningToolDefinitionsForRound(0, [])[0]?.parameters);

    expect(serialized).toContain('"align"');
    expect(serialized).toContain('"bold"');
    expect(serialized).toContain('"italic"');
    expect(serialized).toContain('"color"');
    expect(serialized).toContain('"fontSize"');
    expect(serialized).toContain('"position"');
    expect(serialized).toContain('"minimum":6');
    expect(serialized).toContain('"maximum":400');
    expect(serialized).toContain('"maximum":16383');
    expect(serialized).toContain('^#[0-9a-fA-F]{6}$');
  });

  it('derives the provider photo action enum from every published action minus only treatment-unsafe ids', () => {
    const parameters = aiTreatmentPlanningToolDefinitionsForRound(0, [])[0]!.parameters as { properties: { photoActionIds: { items: { enum?: string[] } } } };
    const photo = parameters.properties.photoActionIds.items.enum;
    expect(photo).toEqual(AUTOMATION_PHOTO_ACTIONS.map((action) => action.id).filter((id) => !AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS.includes(id as typeof AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS[number])));
  });
});
