import { describe, expect, it } from 'vitest';

import { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';
import { AUTOMATION_DESIGNER_LOOP_TASK_PACKS } from './designerLoopTaskPacks';
import { automationRecipeJson } from './recipeMarkdown';
import { automationCreativeBriefExample } from './briefs';
import { automationJobSheetExample } from './jobSheets';
import {
  validateAutomationBriefText,
  validateAutomationCommandText,
  validateAutomationJobSheetText,
  automationCapabilityManifestErrors,
  validateAutomationManifestContract,
  validateAutomationRecipeText,
} from './validation';
import { AUTOMATION_COMMAND_MANIFEST, type AutomationCommandDescriptorShape } from './commandManifest';
import type { AutomationAgentCapability } from './agentCapabilities';

/**
 * A capability entry that matches the manifest, used as the mismatch baseline.
 *
 * `overrides` is deliberately widened: the manifest-derived literal unions make
 * drift a compile error in real source, so a test that needs to inject drift has
 * to opt out of that guarantee on purpose.
 */
function capability(overrides: Record<string, unknown> = {}): AutomationAgentCapability {
  return {
    browserMethod: 'getStatus()',
    command: 'get-status',
    description: 'Read editor status.',
    input: 'none',
    producesRunReport: false,
    recommendedFor: ['preflight'],
    requiresOpenDocument: false,
    schemaRef: 'none',
    sideEffect: 'none',
    transports: ['window-api', 'dom-event', 'visible-fallback'],
    validatesWith: 'not required; read-only command',
    ...overrides,
  } as AutomationAgentCapability;
}

const manifest: readonly AutomationCommandDescriptorShape[] = AUTOMATION_COMMAND_MANIFEST;

describe('automation validation reports', () => {
  it('validates recipe JSON with a compact report', () => {
    const report = validateAutomationRecipeText(automationRecipeJson(BUILT_IN_AUTOMATION_RECIPES[0]));

    expect(report).toMatchObject({
      ok: true,
      recipeId: BUILT_IN_AUTOMATION_RECIPES[0].id,
      summary: 'Recipe is valid.',
    });
    expect(report.stepCount).toBeGreaterThan(0);
  });

  it('reports invalid recipe JSON without throwing', () => {
    const report = validateAutomationRecipeText('{nope');

    expect(report.ok).toBe(false);
    expect(report.errors.length).toBeGreaterThan(0);
  });

  it('validates read-only and by-id commands', () => {
    expect(validateAutomationCommandText(JSON.stringify({ command: 'get-status' }))).toMatchObject({
      command: 'get-status',
      ok: true,
      summary: 'Read-only agent command is valid.',
    });
    expect(validateAutomationCommandText(JSON.stringify({ command: 'get-openai-edit-status' }))).toMatchObject({
      command: 'get-openai-edit-status',
      ok: false,
      summary: 'Agent command uses a retired browser provider path.',
    });
    expect(validateAutomationCommandText(JSON.stringify({
      command: 'run-recipe-by-id',
      payload: BUILT_IN_AUTOMATION_RECIPES[0].id,
    }))).toMatchObject({
      command: 'run-recipe-by-id',
      ok: true,
      recipeId: BUILT_IN_AUTOMATION_RECIPES[0].id,
    });
    expect(validateAutomationCommandText(JSON.stringify({
      command: 'create-blank-document',
      payload: { width: 1200, height: 630, name: 'Launch proof' },
    }))).toMatchObject({
      command: 'create-blank-document',
      ok: true,
      summary: 'Document bootstrap agent command is valid.',
    });
    expect(validateAutomationCommandText(JSON.stringify({
      command: 'run-openai-edit',
      payload: { instruction: 'Make this a polished social proof.', includeImageContext: true },
    }))).toMatchObject({
      command: 'run-openai-edit',
      ok: false,
      summary: 'Agent command uses a retired browser provider path.',
    });
    expect(validateAutomationCommandText(JSON.stringify({
      command: 'open-image-data-url',
      payload: { dataUrl: 'data:image/png;base64,c291cmNl', name: 'source.png' },
    }))).toMatchObject({
      command: 'open-image-data-url',
      ok: true,
    });
    expect(validateAutomationCommandText(JSON.stringify({
      command: 'get-creative-brief-example',
    }))).toMatchObject({
      command: 'get-creative-brief-example',
      ok: true,
      summary: 'Read-only agent command is valid.',
    });
    expect(validateAutomationCommandText(JSON.stringify({
      command: 'plan-creative-brief',
      payload: automationCreativeBriefExample(),
    }))).toMatchObject({
      bundleCount: 4,
      command: 'plan-creative-brief',
      jobCount: 4,
      ok: true,
      summary: 'Agent command creative brief is valid and plans into a runnable job sheet.',
    });
  });

  it('validates embedded command recipes and variant counts', () => {
    const recipe = BUILT_IN_AUTOMATION_RECIPES[0];
    expect(validateAutomationCommandText(JSON.stringify({
      command: 'create-and-run-recipe-json',
      payload: {
        document: { width: 1200, height: 630, name: 'Launch proof' },
        json: recipe,
        variables: {},
      },
    }))).toMatchObject({
      command: 'create-and-run-recipe-json',
      ok: true,
      recipeId: recipe.id,
    });

    const report = validateAutomationCommandText(JSON.stringify({
      command: 'run-recipe-json-variants',
      payload: {
        jobs: [
          { name: 'A', variables: {} },
          { name: 'B', variables: {} },
        ],
        json: recipe,
      },
    }));

    expect(report).toMatchObject({
      command: 'run-recipe-json-variants',
      ok: true,
      recipeId: recipe.id,
      variantCount: 2,
    });

    expect(validateAutomationCommandText(JSON.stringify({
      command: 'create-and-run-recipe-json-variants',
      payload: {
        document: { width: 1080, height: 1080 },
        jobs: [
          { name: 'A', variables: {} },
          { name: 'B', variables: {} },
        ],
        json: recipe,
      },
    }))).toMatchObject({
      command: 'create-and-run-recipe-json-variants',
      ok: true,
      recipeId: recipe.id,
      variantCount: 2,
    });
  });

  it('validates shipped designer loop task pack commands', () => {
    for (const pack of AUTOMATION_DESIGNER_LOOP_TASK_PACKS) {
      expect(validateAutomationCommandText(JSON.stringify(pack.command))).toMatchObject({
        command: pack.command.command,
        ok: true,
        recipeId: pack.command.payload.json.id,
      });
    }

    expect(validateAutomationCommandText(JSON.stringify({
      command: 'get-task-pack-command',
      payload: 'social-launch-variant-pack',
    }))).toMatchObject({
      command: 'get-task-pack-command',
      ok: true,
      recipeId: 'agent-social-launch-variants',
      variantCount: 3,
    });

    expect(validateAutomationCommandText(JSON.stringify({
      command: 'run-task-pack-by-id',
      payload: { id: 'thumbnail-ab-test-pack' },
    }))).toMatchObject({
      command: 'run-task-pack-by-id',
      ok: true,
      recipeId: 'agent-thumbnail-ab-test',
      variantCount: 2,
    });

    expect(validateAutomationCommandText(JSON.stringify({
      command: 'run-task-pack-by-id',
      payload: 'missing-pack',
    }))).toMatchObject({
      command: 'run-task-pack-by-id',
      ok: false,
      summary: 'Agent command references an unknown task pack.',
    });
  });

  it('validates job sheets before bundle emission', () => {
    expect(validateAutomationJobSheetText(JSON.stringify(automationJobSheetExample()))).toEqual({
      bundleCount: 2,
      errors: [],
      jobCount: 2,
      ok: true,
      summary: 'Automation job sheet is valid and all generated bundle commands passed validation.',
    });

    expect(validateAutomationJobSheetText('{nope')).toMatchObject({
      ok: false,
      summary: 'Automation job sheet JSON is invalid.',
    });

    expect(validateAutomationJobSheetText(JSON.stringify({
      title: 'Broken queue',
      jobs: [{ id: 'missing', taskPackId: 'missing-pack' }],
    }))).toEqual({
      bundleCount: 0,
      errors: ['missing: unknown task pack id "missing-pack".'],
      jobCount: 1,
      ok: false,
      summary: 'Automation job sheet has errors.',
    });

    const unsafeReport = validateAutomationJobSheetText(JSON.stringify({
      title: 'Unsafe queue',
      jobs: [{ id: 'bad-color', taskPackId: 'social-launch-variant-pack', variables: { accent: 'blue' } }],
    }));

    expect(unsafeReport.ok).toBe(false);
    expect(unsafeReport.errors[0]).toContain('bad-color: Resolved automation recipe is invalid');
  });

  it('validates creative briefs before planning bundle queues', () => {
    expect(validateAutomationBriefText(JSON.stringify(automationCreativeBriefExample()))).toEqual({
      bundleCount: 4,
      errors: [],
      jobCount: 4,
      ok: true,
      summary: 'Automation creative brief is valid and plans into a runnable job sheet.',
      warningCount: 0,
    });

    expect(validateAutomationBriefText('{nope')).toMatchObject({
      ok: false,
      summary: 'Automation creative brief JSON is invalid.',
    });

    expect(validateAutomationBriefText(JSON.stringify({
      accent: 'blue',
      deliverables: ['poster'],
      title: '',
    }))).toMatchObject({
      ok: false,
      summary: 'Automation creative brief is invalid.',
    });
  });

  // These cases are the reason the capability cross-check compares identities
  // rather than counts: each mismatch below keeps the count correct.
  it('catches a capability that describes a command the manifest does not publish', () => {
    expect(automationCapabilityManifestErrors(
      [capability({ browserMethod: 'getStatusV2()', command: 'get-status-v2' })],
      manifest,
      ['get-status'],
    )).toEqual([
      'Agent capability map must include get-status.',
      'Agent capability map must not describe unpublished command get-status-v2.',
      'Agent capability get-status-v2 must name the manifest browser method none.',
    ]);
  });

  it('catches a capability that names the wrong window API method', () => {
    expect(automationCapabilityManifestErrors(
      [capability({ browserMethod: 'listRecipes()' })],
      manifest,
      ['get-status'],
    )).toEqual([
      'Agent capability get-status must name the manifest browser method getStatus().',
    ]);
  });

  it('catches a capability that claims a transport the manifest withholds', () => {
    const withheld: readonly AutomationCommandDescriptorShape[] = [{
      browserMethod: 'getStatus()',
      command: 'get-status',
      dispatch: 'bridge-handler',
      payload: 'none',
      transports: ['window-api', 'dom-event'],
    }];

    expect(automationCapabilityManifestErrors([capability()], withheld, ['get-status'])).toEqual([
      'Agent capability get-status claims transport visible-fallback the command manifest does not publish.',
    ]);
  });

  it('accepts a capability that matches its manifest descriptor exactly', () => {
    expect(automationCapabilityManifestErrors([capability()], manifest, ['get-status'])).toEqual([]);
  });

  it('validates the generated automation manifest contract', () => {
    expect(validateAutomationManifestContract()).toEqual({
      errors: [],
      ok: true,
      summary: 'Automation manifest contract is valid.',
    });
  });
});
