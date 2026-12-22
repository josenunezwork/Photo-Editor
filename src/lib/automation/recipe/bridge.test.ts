import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AUTOMATION_BROWSER_API_METHODS,
  AUTOMATION_COMMAND_EVENT,
  AUTOMATION_EVENT_COMMANDS,
  AUTOMATION_MANIFEST_ELEMENT_ID,
  OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
  AUTOMATION_READY_ATTRIBUTE,
  AUTOMATION_REPORT_EVENT,
  AUTOMATION_RESULT_EVENT,
  automationInstalledBrowserApiMethods,
  awaitSeriesRunnerHold,
  holdSeriesRunner,
} from './bridge';
import { AUTOMATION_BRIDGE_SELF_TEST_RECIPE, automationSurfaceMismatch, automationBridgeHealth } from './automationBridgeHealth';
import { AUTOMATION_COMMAND_MANIFEST } from './commandManifest';
import { validateAutomationRecipe } from './recipeValidation';

/** Health input whose transport surfaces match the manifest exactly. */
function healthyInput(overrides: Partial<Parameters<typeof automationBridgeHealth>[0]> = {}) {
  return {
    apiMethods: AUTOMATION_BROWSER_API_METHODS,
    builtInRecipeCount: 5,
    customRecipeCount: 2,
    eventCommands: AUTOMATION_EVENT_COMMANDS,
    hasCanvasActions: true,
    hasDocument: true,
    ...overrides,
  };
}

describe('automation bridge contract', () => {
  it('keeps browser bridge constants stable for agents', () => {
    expect(AUTOMATION_COMMAND_EVENT).toBe('gimpshop:automation-command');
    expect(OPENAI_AUTOMATION_BROWSER_RUN_EVENT).toBe('gimpshop:openai-automation-run');
    expect(AUTOMATION_RESULT_EVENT).toBe('gimpshop:automation-result');
    expect(AUTOMATION_REPORT_EVENT).toBe('gimpshop:automation-report');
    expect(AUTOMATION_MANIFEST_ELEMENT_ID).toBe('gimpshop-automation-manifest');
    expect(AUTOMATION_READY_ATTRIBUTE).toBe('data-gimpshop-automation');
  });

  // The exported transport lists are derived from AUTOMATION_COMMAND_MANIFEST.
  // These assertions pin the derivation output so a manifest edit that changes
  // the published surface has to be deliberate.
  it('derives the browser API method list from the command manifest, in manifest order', () => {
    expect(AUTOMATION_BROWSER_API_METHODS).toEqual([
      'listRecipes()',
      'getManifest()',
      'getPrompt()',
      'getStatus()',
      'listEditorCommands(request?)',
      'previewEditorCommand(request)',
      'runEditorCommand(request)',
      'runLocalMethod(request)',
      'compileLayerProgram(request)',
      'runLayerProgram(request)',
      'correctPhotoTone(policy)',
      'runOpenAiMockEdit(payload)',
      'runOpenAiMockSmoke()',
      'runOpenAiMockSourceImageSmoke()',
      'getCreativeBriefExample()',
      'planCreativeBrief(briefOrJson)',
      'listTaskPacks()',
      'getTaskPackCommand(id)',
      'createBlankDocument(payload)',
      'openImageDataUrl(payload)',
      'createAndRunRecipeJson(payload)',
      'createAndRunRecipeJsonVariants(payload)',
      'validateRecipe(recipeOrJson)',
      'importRecipeJson(json)',
      'deleteCustomRecipe(id)',
      'runRecipeById(id, variables?)',
      'runRecipeJson(json, variables?)',
      'runAiTreatmentArtifact(artifactJson)',
      'runRecipeVariantsById(id, jobs)',
      'runRecipeJsonVariants(json, jobs)',
      'runProjectBatch(payload)',
      'runTaskPackById(id)',
      'listProjects()',
      'createProject(name)',
      'updateProjectMetadata(projectId, patch)',
      'getProjectAnalytics(projectId)',
      'getProjectPhotoMeasurements(projectId)',
      'listRecentFiles()',
      'openProjectDocument(projectId, documentId)',
      'listProjectDocuments(request)',
      'addPhotosToProject(request)',
      'renameDocuments(request)',
      'saveDocumentVersion(request)',
      'exportDocuments(request)',
      'deleteProject(request)',
      'setProjectBrief(request)',
      'queryProjectDocuments(request)',
      'setDocumentRating(request)',
      'setDocumentFlag(request)',
      'undoRenameDocuments(request)',
      'listVersions(request)',
      'restoreVersion(request)',
      'archiveProject(request)',
      'unarchiveProject(request)',
      'restoreProject(request)',
      'getProjectBrief(request)',
      'renameProject(request)',
      'runProjectSelection(request)',
      'getProjectBatchStatus(request)',
      'listProjectLooks(request)',
      'getProjectLookResults(request)',
      'listProjectPhotoMeasurements(request)',
      'runProjectLook(request)',
    ]);
  });

  it('derives the DOM event command list from the command manifest, in manifest order', () => {
    expect(AUTOMATION_EVENT_COMMANDS).toEqual([
      'list-recipes',
      'get-manifest',
      'get-prompt',
      'get-status',
      'list-editor-commands',
      'preview-editor-command',
      'run-editor-command',
      'run-local-method',
      'compile-layer-program',
      'run-layer-program',
      'correct-photo-tone',
      'run-openai-mock-edit',
      'get-creative-brief-example',
      'plan-creative-brief',
      'list-task-packs',
      'get-task-pack-command',
      'create-blank-document',
      'open-image-data-url',
      'create-and-run-recipe-json',
      'create-and-run-recipe-json-variants',
      'validate-recipe',
      'import-recipe-json',
      'delete-custom-recipe',
      'run-recipe-by-id',
      'run-recipe-json',
      'run-ai-treatment-artifact',
      'run-recipe-variants-by-id',
      'run-recipe-json-variants',
      'run-project-batch',
      'run-task-pack-by-id',
      'list-projects',
      'create-project',
      'update-project-metadata',
      'get-project-analytics',
      'get-project-photo-measurements',
      'list-project-documents',
      'add-photos-to-project',
      'rename-documents',
      'save-document-version',
      'export-documents',
      'delete-project',
      'set-project-brief',
      'query-project-documents',
      'set-document-rating',
      'set-document-flag',
      'undo-rename-documents',
      'list-versions',
      'restore-version',
      'archive-project',
      'unarchive-project',
      'restore-project',
      'get-project-brief',
      'rename-project',
      'run-project-selection',
      'get-project-batch-status',
      'list-project-looks',
      'get-project-look-results',
      'list-project-photo-measurements',
      'run-project-look',
    ]);
  });

  it('keeps the retired browser provider commands off every transport', () => {
    expect(AUTOMATION_BROWSER_API_METHODS).not.toContain('getOpenAiEditStatus()');
    expect(AUTOMATION_BROWSER_API_METHODS).not.toContain('runOpenAiEdit(payload)');
    expect(AUTOMATION_BROWSER_API_METHODS).not.toContain('runOpenAiLiveSmoke()');
    expect(AUTOMATION_EVENT_COMMANDS).not.toContain('get-openai-edit-status');
    expect(AUTOMATION_EVENT_COMMANDS).not.toContain('run-openai-edit');

    for (const command of ['get-openai-edit-status', 'run-openai-edit']) {
      const descriptor = AUTOMATION_COMMAND_MANIFEST.find((entry) => entry.command === command);

      expect(descriptor?.transports).toEqual([]);
      expect(descriptor?.dispatch).toBe('removed-provider');
    }
  });

  it('publishes exactly what the manifest declares, recomputed independently', () => {
    const entries: readonly {
      browserMethod: string | null;
      command: string | null;
      transports: readonly string[];
    }[] = AUTOMATION_COMMAND_MANIFEST;

    expect(AUTOMATION_BROWSER_API_METHODS).toEqual(
      entries.filter((entry) => entry.transports.includes('window-api')).map((entry) => entry.browserMethod),
    );
    expect(AUTOMATION_EVENT_COMMANDS).toEqual(
      entries.filter((entry) => entry.transports.includes('dom-event')).map((entry) => entry.command),
    );

    // Every window-api entry must name a method and every dom-event entry a
    // command; the derivation silently drops nulls, so assert none exist.
    for (const entry of entries) {
      if (entry.transports.includes('window-api')) expect(entry.browserMethod).not.toBeNull();
      if (entry.transports.includes('dom-event')) expect(entry.command).not.toBeNull();
      // A visible fallback with no DOM event would be an unreachable claim.
      if (entry.transports.includes('visible-fallback')) expect(entry.transports).toContain('dom-event');
    }
  });

  it('ships a valid self-test recipe for bridge checks', () => {
    expect(validateAutomationRecipe(AUTOMATION_BRIDGE_SELF_TEST_RECIPE)).toEqual({ ok: true, errors: [] });
  });

  it('reports ready when the bridge has recipes, methods, events, actions, and a document', () => {
    const health = automationBridgeHealth(healthyInput());

    expect(health.status).toBe('ready');
    expect(health.summary).toContain('runnable recipes');
    expect(health.checks.every((check) => check.ok)).toBe(true);
  });

  it('distinguishes bridge readiness from document readiness', () => {
    const health = automationBridgeHealth(healthyInput({ customRecipeCount: 0, hasDocument: false }));

    expect(health.status).toBe('ready-no-document');
    expect(health.checks.find((check) => check.id === 'document')).toMatchObject({ ok: false, required: false });
  });

  it('reports offline when required bridge pieces are missing', () => {
    const health = automationBridgeHealth({
      apiMethods: [],
      builtInRecipeCount: 0,
      customRecipeCount: 0,
      eventCommands: [],
      hasCanvasActions: false,
      hasDocument: false,
    });

    expect(health.status).toBe('offline');
    expect(health.checks.filter((check) => check.required && !check.ok).length).toBeGreaterThan(0);
  });

  // The old check compared lengths, so a renamed method or command passed. These
  // three cases are the reason the check is identity-based now.
  it('catches a renamed window API method even though the count is unchanged', () => {
    const renamed = AUTOMATION_BROWSER_API_METHODS.map((method) => (method === 'getStatus()' ? 'getStatusV2()' : method));
    const health = automationBridgeHealth(healthyInput({ apiMethods: renamed }));

    expect(renamed).toHaveLength(AUTOMATION_BROWSER_API_METHODS.length);
    expect(health.status).toBe('offline');

    const check = health.checks.find((candidate) => candidate.id === 'api');

    expect(check?.ok).toBe(false);
    expect(check?.detail).toContain('missing getStatus()');
    expect(check?.detail).toContain('undeclared getStatusV2()');
  });

  it('catches a renamed DOM command even though the count is unchanged', () => {
    const renamed = AUTOMATION_EVENT_COMMANDS.map((command) => (command === 'get-status' ? 'get-state' : command));
    const health = automationBridgeHealth(healthyInput({ eventCommands: renamed }));

    expect(renamed).toHaveLength(AUTOMATION_EVENT_COMMANDS.length);
    expect(health.checks.find((candidate) => candidate.id === 'events')).toMatchObject({ ok: false });
  });

  it('catches undeclared surface that a length check would have accepted', () => {
    const health = automationBridgeHealth(healthyInput({
      apiMethods: [...AUTOMATION_BROWSER_API_METHODS, 'exfiltrateEverything()'],
    }));

    expect(health.status).toBe('offline');
    expect(health.checks.find((candidate) => candidate.id === 'api')?.detail).toContain('undeclared exfiltrateEverything()');
  });

  it('compares surfaces by membership rather than order', () => {
    expect(automationSurfaceMismatch(['a', 'b'], ['b', 'a'])).toEqual({ missing: [], unexpected: [] });
    expect(automationSurfaceMismatch(['a', 'b'], ['a'])).toEqual({ missing: ['b'], unexpected: [] });
    expect(automationSurfaceMismatch(['a'], ['a', 'c'])).toEqual({ missing: [], unexpected: ['c'] });
  });

  it('maps an installed window API object onto manifest method signatures', () => {
    const api: Record<string, unknown> = { version: '2.0.0' };

    for (const method of AUTOMATION_BROWSER_API_METHODS) {
      api[method.slice(0, method.indexOf('('))] = () => undefined;
    }

    expect(automationSurfaceMismatch(AUTOMATION_BROWSER_API_METHODS, automationInstalledBrowserApiMethods(api)))
      .toEqual({ missing: [], unexpected: [] });

    api.smuggledHelper = () => undefined;

    expect(automationInstalledBrowserApiMethods(api)).toContain('smuggledHelper');
    expect(automationInstalledBrowserApiMethods(undefined)).toEqual([]);
    expect(automationInstalledBrowserApiMethods(null)).toEqual([]);
  });
});

/**
 * R113 — the development-only hold the two `canvas-reply-project-rollout` Stop
 * cases need. These prove the primitive: that a runner awaiting the gate really
 * is suspended until the release runs, that the release is idempotent, that a
 * second hold cannot leave an orphan gate behind, and that a development build
 * installs the entry point a Playwright case reaches through `window`.
 *
 * The production half of the contract is not a unit-test claim: `import.meta.env.DEV`
 * is true under this runner, so it is proven instead by grepping a real
 * production bundle for `gimpshop-series-runner-hold-v1` and
 * `__gimpshopSeriesRunnerHold` and finding neither.
 */
describe('development-only series runner hold', () => {
  afterEach(() => {
    // A leaked gate would hang the next case rather than fail it.
    holdSeriesRunner()();
    vi.unstubAllGlobals();
  });

  it('resolves at once when no hold is taken', async () => {
    await expect(awaitSeriesRunnerHold()).resolves.toBeUndefined();
  });

  it('suspends a runner at a target boundary until the hold is released', async () => {
    const release = holdSeriesRunner();
    let resumed = false;
    const suspended = awaitSeriesRunnerHold().then(() => {
      resumed = true;
    });

    // Enough turns for any accidental immediate resolution to have run.
    for (let turn = 0; turn < 8; turn += 1) {
      await Promise.resolve();
    }

    expect(resumed).toBe(false);

    release();
    await suspended;

    expect(resumed).toBe(true);
  });

  it('releases idempotently and hands a second hold the same release', async () => {
    const first = holdSeriesRunner();
    const second = holdSeriesRunner();

    expect(second).toBe(first);

    first();
    first();
    second();

    await expect(awaitSeriesRunnerHold()).resolves.toBeUndefined();
  });

  it('does not let a stale release open a hold taken after it', async () => {
    const stale = holdSeriesRunner();
    stale();

    const current = holdSeriesRunner();
    // The stale release must be inert: a runner that reaches the boundary AFTER
    // it ran is the one this guard protects, so the wait starts after the call.
    stale();

    let resumed = false;
    const suspended = awaitSeriesRunnerHold().then(() => {
      resumed = true;
    });

    for (let turn = 0; turn < 8; turn += 1) {
      await Promise.resolve();
    }

    expect(resumed).toBe(false);

    current();
    await suspended;

    expect(resumed).toBe(true);
  });

  it('installs the development entry point on window', async () => {
    const installed: Record<string, unknown> = {};
    vi.stubGlobal('window', installed);
    vi.resetModules();

    const fresh = await import('./bridge');

    expect(installed.__gimpshopSeriesRunnerHold).toBe(fresh.holdSeriesRunner);

    vi.resetModules();
  });
});
