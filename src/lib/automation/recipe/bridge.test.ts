import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_BRIDGE_SELF_TEST_RECIPE,
  AUTOMATION_BROWSER_API_METHODS,
  AUTOMATION_COMMAND_EVENT,
  AUTOMATION_EVENT_COMMANDS,
  AUTOMATION_MANIFEST_ELEMENT_ID,
  OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
  AUTOMATION_READY_ATTRIBUTE,
  AUTOMATION_REPORT_EVENT,
  AUTOMATION_RESULT_EVENT,
  automationBridgeHealth,
} from './bridge';
import { validateAutomationRecipe } from './recipes';

describe('automation bridge contract', () => {
  it('keeps browser bridge constants stable for agents', () => {
    expect(AUTOMATION_COMMAND_EVENT).toBe('gimpshop:automation-command');
    expect(OPENAI_AUTOMATION_BROWSER_RUN_EVENT).toBe('gimpshop:openai-automation-run');
    expect(AUTOMATION_RESULT_EVENT).toBe('gimpshop:automation-result');
    expect(AUTOMATION_REPORT_EVENT).toBe('gimpshop:automation-report');
    expect(AUTOMATION_MANIFEST_ELEMENT_ID).toBe('gimpshop-automation-manifest');
    expect(AUTOMATION_READY_ATTRIBUTE).toBe('data-gimpshop-automation');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('getStatus()');
    expect(AUTOMATION_BROWSER_API_METHODS).not.toContain('getOpenAiEditStatus()');
    expect(AUTOMATION_BROWSER_API_METHODS).not.toContain('runOpenAiEdit(payload)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('runOpenAiMockEdit(payload)');
    expect(AUTOMATION_BROWSER_API_METHODS).not.toContain('runOpenAiLiveSmoke()');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('runOpenAiMockSmoke()');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('runOpenAiMockSourceImageSmoke()');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('getCreativeBriefExample()');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('planCreativeBrief(briefOrJson)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('listTaskPacks()');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('getTaskPackCommand(id)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('createBlankDocument(payload)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('openImageDataUrl(payload)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('createAndRunRecipeJson(payload)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('createAndRunRecipeJsonVariants(payload)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('runRecipeJson(json, variables?)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('runAiTreatmentArtifact(artifactJson)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('runTaskPackById(id)');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('get-status');
    expect(AUTOMATION_EVENT_COMMANDS).not.toContain('get-openai-edit-status');
    expect(AUTOMATION_EVENT_COMMANDS).not.toContain('run-openai-edit');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('run-openai-mock-edit');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('get-creative-brief-example');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('plan-creative-brief');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('list-task-packs');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('get-task-pack-command');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('create-blank-document');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('open-image-data-url');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('create-and-run-recipe-json');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('create-and-run-recipe-json-variants');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('runRecipeVariantsById(id, jobs)');
    expect(AUTOMATION_BROWSER_API_METHODS).toContain('runProjectBatch(payload)');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('run-recipe-json');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('run-ai-treatment-artifact');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('run-recipe-variants-by-id');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('run-project-batch');
    expect(AUTOMATION_EVENT_COMMANDS).toContain('run-task-pack-by-id');
  });

  it('ships a valid self-test recipe for bridge checks', () => {
    expect(validateAutomationRecipe(AUTOMATION_BRIDGE_SELF_TEST_RECIPE)).toEqual({ ok: true, errors: [] });
  });

  it('reports ready when the bridge has recipes, methods, events, actions, and a document', () => {
    const health = automationBridgeHealth({
      apiMethodCount: AUTOMATION_BROWSER_API_METHODS.length,
      builtInRecipeCount: 5,
      customRecipeCount: 2,
      eventCommandCount: AUTOMATION_EVENT_COMMANDS.length,
      hasCanvasActions: true,
      hasDocument: true,
    });

    expect(health.status).toBe('ready');
    expect(health.summary).toContain('runnable recipes');
    expect(health.checks.every((check) => check.ok)).toBe(true);
  });

  it('distinguishes bridge readiness from document readiness', () => {
    const health = automationBridgeHealth({
      apiMethodCount: AUTOMATION_BROWSER_API_METHODS.length,
      builtInRecipeCount: 5,
      customRecipeCount: 0,
      eventCommandCount: AUTOMATION_EVENT_COMMANDS.length,
      hasCanvasActions: true,
      hasDocument: false,
    });

    expect(health.status).toBe('ready-no-document');
    expect(health.checks.find((check) => check.id === 'document')).toMatchObject({ ok: false, required: false });
  });

  it('reports offline when required bridge pieces are missing', () => {
    const health = automationBridgeHealth({
      apiMethodCount: 0,
      builtInRecipeCount: 0,
      customRecipeCount: 0,
      eventCommandCount: 0,
      hasCanvasActions: false,
      hasDocument: false,
    });

    expect(health.status).toBe('offline');
    expect(health.checks.filter((check) => check.required && !check.ok).length).toBeGreaterThan(0);
  });
});
