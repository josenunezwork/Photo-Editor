import { expect, test, type Page } from '@playwright/test';
import {
  AGENT_RUN_DEFAULT_BUDGET_V1,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  parseAgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_COMPLETED_STATUS_COPY,
  AGENT_LAYER_PROPERTIES_MUTATION_DETAIL_COPY,
  AGENT_RUN_LOCAL_FINAL_REVIEW_COPY,
  CAPABILITY_GAP_COPY,
  CHECKPOINT_STATUS_COPY,
  STATUS_COPY,
  statusMessage,
} from '@/ui/automation/agentRun/workspace/copy';
import { AGENT_INTAKE_MARK_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import {
  canvasArtifact,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  expectStableAcrossFrames,
  openLegacyAgentRunWorkspace,
  settleRender,
  sha256,
} from './helpers';
import {
  STATUS_PATH,
  type AgentRequest,
  type AgentAutomationWindow,
  installReadyCompanion,
  prepareAgentRunEditor,
  openAgentRun,
  openAgentRunLedger,
  closeAgentRunLedger,
  primaryAgentAction,
  expectFreshPreviewRecapture,
  AGENT_CONSENT,
  approvePendingAgentProposal,
  prepareAndRunProviderGoal,
  reviewAndApproveAgentProposal,
} from './agent-run-support';

type GeometryResourceState = Readonly<{
  documentWidth: number;
  documentHeight: number;
  revision: number;
  undo: number;
  sourceWidth: number;
  sourceHeight: number;
  source: readonly number[];
  masks: readonly Readonly<{ id: string; type: string; width: number; height: number; data: readonly number[] }>[];
}>;

async function prepareAsymmetricGeometryResources(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const uploadActiveMask = () => {
      const live = editor.useEditorStore.getState();
      const layer = live.document?.layers.find((candidate) => candidate.id === live.document?.activeLayerId);
      if (!layer || !live.resourceBridge) throw new Error('Geometry mask target unavailable.');
      live.addLayerMask('white');
      const current = editor.useEditorStore.getState();
      const admitted = current.document?.layers.find((candidate) => candidate.id === layer.id);
      if (!admitted?.hasMask || !current.resourceBridge) throw new Error('Geometry mask allocation failed.');
      const { w, h } = admitted.sourceSize;
      current.resourceBridge.uploadMask(admitted.id, w, h, Float32Array.from({ length: w * h }, (_, index) => ((index * 37 + 11) % 101) / 100));
      current.setActiveEditTarget(null);
    };
    uploadActiveMask();
    editor.useEditorStore.getState().addGroup({ name: 'Geometry Group' });
    uploadActiveMask();
    editor.useEditorStore.getState().addAdjustmentLayer('brightness-contrast');
    uploadActiveMask();
    editor.useEditorStore.getState().clearHistory();
  });
}

async function geometryResourceState(page: Page): Promise<GeometryResourceState> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const document = state.document;
    const bridge = state.resourceBridge;
    if (!document || !bridge?.readLayerPixels || !bridge.readMaskPixels) throw new Error('Geometry readback unavailable.');
    const raster = document.layers.find((layer) => layer.type === 'raster');
    if (!raster) throw new Error('Geometry raster unavailable.');
    const source = bridge.readLayerPixels(raster);
    if (!source) throw new Error('Geometry source readback failed.');
    return {
      documentWidth: document.width,
      documentHeight: document.height,
      revision: document.revision,
      undo: state.history.undoStack.length,
      sourceWidth: source.width,
      sourceHeight: source.height,
      source: Array.from(source.data),
      masks: document.layers.filter((layer) => layer.hasMask).map((layer) => {
        const mask = bridge.readMaskPixels!(layer);
        if (!mask) throw new Error('Geometry mask readback failed.');
        return { id: layer.id, type: layer.type, width: mask.width, height: mask.height, data: Array.from(mask.data) };
      }),
    };
  });
}

function transformCanonicalRgba(
  input: readonly number[],
  width: number,
  height: number,
  operation: 'flip-horizontal' | 'flip-vertical' | 'rotate-90-cw' | 'rotate-90-ccw',
): readonly number[] {
  const rotated = operation.startsWith('rotate');
  const outputWidth = rotated ? height : width;
  const output = new Array<number>(input.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const targetX = operation === 'flip-horizontal' ? width - 1 - x
        : operation === 'rotate-90-cw' ? height - 1 - y
          : operation === 'rotate-90-ccw' ? y : x;
      const targetY = operation === 'flip-vertical' ? height - 1 - y
        : operation === 'rotate-90-cw' ? x
          : operation === 'rotate-90-ccw' ? width - 1 - x : y;
      const sourceOffset = (y * width + x) * 4;
      const targetOffset = (targetY * outputWidth + targetX) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        output[targetOffset + channel] = input[sourceOffset + channel]!;
      }
    }
  }
  return output;
}

async function installGeometryRestoreFault(
  page: Page,
  mode: 'first-call' | 'every-call',
): Promise<void> {
  await page.evaluate(async (faultMode) => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const original = Compositor.prototype.restoreAgentDocumentGeometryResourcesChecked;
    let calls = 0;
    Compositor.prototype.restoreAgentDocumentGeometryResourcesChecked = function (
      plan,
      bundle,
      maxBytes,
    ) {
      calls += 1;
      if (faultMode === 'every-call' || calls === 1) {
        throw new Error('Injected Agent geometry restore fault.');
      }
      return original.call(this, plan, bundle, maxBytes);
    };
  }, mode);
}

async function installGeometryStorageObserver(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const original = Compositor.prototype.captureAgentDocumentGeometryResources;
    const observed: Array<{ source: string | null; mask: string | null }> = [];
    (window as unknown as { __agentGeometryStorage?: typeof observed }).__agentGeometryStorage = observed;
    Compositor.prototype.captureAgentDocumentGeometryResources = function (plan, maxBytes) {
      const captured = original.call(this, plan, maxBytes);
      observed.push(...captured.entries.map((entry) => ({
        source: entry.source?.storage ?? null,
        mask: entry.mask?.storage ?? null,
      })));
      return captured;
    };
  });
}

async function geometryStorageObservation(page: Page) {
  return page.evaluate(() => (
    (window as unknown as { __agentGeometryStorage?: Array<{ source: string | null; mask: string | null }> }).__agentGeometryStorage ?? []
  ));
}

async function geometryIsolationState(page: Page) {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      active: state.automationDocumentIsolationActive,
      quarantine: state.automationIsolationQuarantine,
    };
  });
}

async function prepareGeometryProposal(
  page: Page,
  operation: 'flip-horizontal' | 'flip-vertical' | 'rotate-90-cw' | 'rotate-90-ccw',
  providerRequests?: AgentRequest[],
) {
  await installReadyCompanion(page, (_turn, request) => {
    providerRequests?.push(request);
    return {
      kind: 'tool-call',
      tool: 'gimpshop.resize_canvas',
      args: { operation },
    };
  });
  await prepareAgentRunEditor(page, `Agent geometry ${operation}`, 'compact-raster');
  await prepareAsymmetricGeometryResources(page);
  await openLegacyAgentRunWorkspace(page);
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  const goal = operation === 'flip-horizontal'
    ? 'Flip the whole document horizontally.'
    : operation === 'flip-vertical'
      ? 'Flip the whole document vertically.'
      : operation === 'rotate-90-cw'
        ? 'Rotate the whole document 90 degrees clockwise.'
        : 'Rotate the whole document 90 degrees counterclockwise.';
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(goal);
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  return workspace;
}

for (const geometryOperation of ['flip-horizontal', 'flip-vertical', 'rotate-90-cw', 'rotate-90-ccw'] as const) {
  test(`Agent whole-document geometry ${geometryOperation} transforms real source and non-raster mask bytes with exact undo and redo`, async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    const workspace = await prepareGeometryProposal(page, geometryOperation);
    const before = await geometryResourceState(page);
    expect(before.masks.map((entry) => entry.type)).toEqual(['raster', 'group', 'adjustment']);
    await installGeometryStorageObserver(page);
    await approvePendingAgentProposal(page, workspace);
    await expect.poll(() => page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      return useEditorStore.getState().document?.revision;
    })).toBe(before.revision + 1);
    await expect(workspace.getByRole('heading', { name: 'Applied — Review Result' }).or(
      workspace.getByRole('button', { name: 'Prepare Recovery Preview' }),
    )).toBeVisible();

    const after = await geometryResourceState(page);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.undo).toBe(before.undo + 1);
    expect(after.source).toEqual(transformCanonicalRgba(
      before.source,
      before.sourceWidth,
      before.sourceHeight,
      geometryOperation,
    ));
    expect(after.masks.map((entry) => entry.data)).toEqual(before.masks.map((entry) => transformCanonicalRgba(
      entry.data,
      entry.width,
      entry.height,
      geometryOperation,
    )));
    const storage = await geometryStorageObservation(page);
    const sourceStorage = storage.filter((entry) => entry.source !== null);
    const maskStorage = storage.filter((entry) => entry.mask !== null);
    expect(sourceStorage.length).toBeGreaterThan(0);
    expect(maskStorage.length).toBeGreaterThan(0);
    expect(sourceStorage.every((entry) => entry.source === 'rgba16f-float32')).toBe(true);
    expect(maskStorage.every((entry) => entry.mask === 'rgba8')).toBe(true);
    if (geometryOperation.startsWith('rotate')) {
      expect([after.documentWidth, after.documentHeight]).toEqual([before.documentHeight, before.documentWidth]);
      expect([after.sourceWidth, after.sourceHeight]).toEqual([before.sourceHeight, before.sourceWidth]);
      expect(after.masks.map(({ width, height }) => [width, height])).toEqual(before.masks.map(({ width, height }) => [height, width]));
    }

    await page.evaluate(async () => (await import('/src/state/editorStore.ts')).useEditorStore.getState().undo());
    const undone = await geometryResourceState(page);
    expect({ ...undone, revision: before.revision, undo: before.undo }).toEqual(before);
    await page.evaluate(async () => (await import('/src/state/editorStore.ts')).useEditorStore.getState().redo());
    const redone = await geometryResourceState(page);
    expect(redone).toEqual(after);
    await page.evaluate(async () => (await import('/src/state/editorStore.ts')).useEditorStore.getState().undo());
    const undoneAgain = await geometryResourceState(page);
    expect({ ...undoneAgain, revision: before.revision, undo: before.undo }).toEqual(before);
    await page.evaluate(async () => (await import('/src/state/editorStore.ts')).useEditorStore.getState().redo());
    expect(await geometryResourceState(page)).toEqual(after);
    expect(await geometryIsolationState(page)).toEqual({ active: false, quarantine: null });
    browserErrors.assertClean();
  });
}

test('Agent whole-document geometry restores exact real GPU bytes after an injected apply failure', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const providerRequests: AgentRequest[] = [];
  const workspace = await prepareGeometryProposal(page, 'flip-horizontal', providerRequests);
  const before = await geometryResourceState(page);
  await installGeometryRestoreFault(page, 'first-call');

  await approvePendingAgentProposal(page, workspace);
  await expect.poll(() => providerRequests.length).toBe(2);
  const status = workspace.locator('[data-agent-run-status-code="proposal-review-ready"]');
  await expect(status).toHaveAttribute('data-agent-run-activity', 'waiting');
  await expect(status).toHaveAttribute('role', 'status');
  await expect(workspace.getByRole('button', { exact: true, name: 'Approve' })).toBeVisible();
  expect(providerRequests[1]?.journal).toEqual(expect.arrayContaining([
    expect.objectContaining({
      kind: 'execution',
      tool: 'gimpshop.resize_canvas',
      outcome: 'failed',
      sideEffect: 'none',
      summaryCode: 'no-safe-action',
      errorCode: 'execution-failed',
      revisionBefore: before.revision,
      revisionAfter: before.revision,
    }),
  ]));

  expect(await geometryResourceState(page)).toEqual(before);
  expect(await geometryIsolationState(page)).toEqual({ active: false, quarantine: null });
  browserErrors.assertClean();
});

test('Agent whole-document geometry quarantines real GPU recovery when apply and rollback both fault', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const workspace = await prepareGeometryProposal(page, 'rotate-90-cw');
  const before = await geometryResourceState(page);
  await installGeometryRestoreFault(page, 'every-call');

  await approvePendingAgentProposal(page, workspace);
  await expect(page.getByRole('alertdialog', { name: 'Automation Recovery Required' })).toBeVisible();

  expect(await geometryResourceState(page)).toEqual(before);
  expect(await geometryIsolationState(page)).toEqual({
    active: true,
    quarantine: {
      documentId: expect.any(String),
      reason: 'restore-integrity-failed',
    },
  });
  expect(await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    try {
      editor.useEditorStore.getState().addLayer();
      return 'allowed';
    } catch {
      return 'blocked';
    }
  })).toBe('blocked');
  expect(await geometryResourceState(page)).toEqual(before);
  browserErrors.assertClean();
});


test('admits the initial preview plus four post-edit review previews before visual budget exhaustion', () => {
  // AgentRunWorkspace derives its displayed/captured visual budget from the
  // FLAT default budget; the protocol constant is the wire ceiling. ADR 0025
  // raised the cost budgets (20 turns / 12 observations, ceiling 24) while
  // the four-mutation authority budget is unchanged. The boundary this test
  // protects: the default budget always admits the initial reviewed preview
  // plus one post-edit review preview for every permitted mutation — without
  // making five sequential WebGL resource mutations depend on a renderer
  // timing race.
  expect(MAX_AGENT_VISUAL_OBSERVATIONS).toBe(24);
  expect(AGENT_RUN_DEFAULT_BUDGET_V1.maxVisualObservations).toBe(12);
  const budget = parseAgentRunBudgetV1({ ...AGENT_RUN_DEFAULT_BUDGET_V1 });
  expect(budget).toEqual(AGENT_RUN_DEFAULT_BUDGET_V1);
  expect(1 + AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations).toBeLessThanOrEqual(
    budget?.maxVisualObservations ?? 0,
  );
});

test('reverts the exact preceding Agent mutation and pauses for a fresh review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) =>
    turn === 1
      ? {
          args: {
            action: 'add',
            op: 'brightness-contrast',
            params: { contrast: 0.2 },
            target: 'document',
          },
          kind: 'tool-call',
          tool: 'gimpshop.add_adjustment',
        }
      : {
          args: {},
          kind: 'tool-call',
          tool: 'gimpshop.revert_last_agent_change',
        },
  );
  await openAgentRun(page, 'Agent Run exact revert proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2, then revert the last agent change.',
  );

  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  expect(requestCount()).toBe(2);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      revision: current.document?.revision,
      effects: current.document?.layers.flatMap((layer) => layer.effects),
      redo: current.history.redoStack.length,
      undo: current.history.undoStack.length,
    };
  });
  expect(state.revision).toBe(1);
  expect(state.effects).toHaveLength(0);
  expect(state.undo).toBe(0);
  expect(state.redo).toBe(1);
  await expect(
    ledger.getByRole('list', { name: 'Full bounded Agent Run journal' }),
  ).toContainText('revision 1 → 2');
  await expect(
    ledger.getByRole('list', { name: 'Full bounded Agent Run journal' }),
  ).toContainText('revision 2 → 1');
  browserErrors.assertClean();
});

test('restores a resource-backed Agent photo action into a local-only final review', async ({
  page,
}, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  const providerRequests: AgentRequest[] = [];
  const requestCount = await installReadyCompanion(page, (turn, request) => {
    providerRequests.push(request);
    if (turn === 1) {
      return {
        args: {
          steps: [{ type: 'apply-photo-action', action: 'adaptive-equalize' }],
        },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    if (turn === 2) {
      return {
        args: {},
        kind: 'tool-call',
        tool: 'gimpshop.revert_last_agent_change',
      };
    }
    throw new Error('The resource restore fixture permits exactly two turns.');
  });

  // This recipe is deliberately whole-image-only. Use the stable single-raster
  // document created by the Agent Run helper rather than a raster nested in a
  // layered sample, which the local policy must reject.
  await openAgentRun(page, 'Agent resource revert proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  // This spec compares canvas pixels across the resource revert, so the
  // drawer is opened only around the ledger assertions below and closed again
  // before the next capture; see closeAgentRunLedger.

  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Correct the overall photo exposure and contrast, then revert the last agent change.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
  await consent.check();
  await expect(consent).toBeChecked();
  await expect(primaryAgentAction(workspace)).toBeEnabled();
  await settleRender(page);
  const before = await canvasArtifact(
    page,
    testInfo,
    'agent-resource-revert-before',
  );
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  const afterMutation = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      redo: state.history.redoStack.length,
      revision: state.document?.revision,
      undo: state.history.undoStack.length,
    };
  });
  expect(afterMutation).toEqual({ redo: 0, revision: 2, undo: 1 });
  await settleRender(page);
  const after = await canvasArtifact(
    page,
    testInfo,
    'agent-resource-revert-after',
  );
  // The stable whole-image policy fixture is a blank single raster. Adaptive
  // equalize still creates a resource-backed revision/receipt, while its
  // uniform pixels are intentionally visually unchanged; exact restoration is
  // asserted after the resource revert below.
  expect(sha256(after.pixels)).toBe(sha256(before.pixels));

  // A resource restore intentionally publishes an undo as a new document
  // revision. Stop synchronously at that publication so the implementation's
  // deterministic local-only final-review path is exercised without a turn 3.
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    let stopped = false;
    const unsubscribe = editor.useEditorStore.subscribe((state) => {
      if (
        stopped ||
        state.document?.revision !== 3 ||
        state.history.undoStack.length !== 0 ||
        state.history.redoStack.length !== 1
      )
        return;
      stopped = true;
      unsubscribe();
      const stop = Array.from(
        document.querySelectorAll<HTMLButtonElement>('button'),
      ).find(
        (candidate) =>
          candidate.textContent?.trim() === 'Stop' &&
          candidate.offsetParent !== null,
      );
      if (!stop)
        throw new Error(
          'Visible Agent Run Stop control unavailable at resource restore.',
        );
      stop.click();
    });
  });
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(
    workspace.locator('[data-agent-run-stage="stopped"]'),
  ).toBeVisible();
  await expect(workspace).toContainText(
    AGENT_RUN_LOCAL_FINAL_REVIEW_COPY,
  );
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).toHaveCount(0);
  const ledger = await openAgentRunLedger(page);
  await expect(
    ledger.getByRole('button', { name: 'Copy Run Receipt' }),
  ).toBeVisible();
  await expect(
    ledger.getByRole('button', { name: 'Download Run Receipt' }),
  ).toBeVisible();
  const journal = ledger.getByRole('list', {
    name: 'Full bounded Agent Run journal',
  });
  await expect(journal).toContainText('ok · mutation · revision 1 → 2');
  await expect(journal).toContainText('ok · mutation · revision 2 → 3');
  expect(requestCount()).toBe(2);
  expect(providerRequests.map((request) => request.turn)).toEqual([1, 2]);

  const restored = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      redo: state.history.redoStack.length,
      revision: state.document?.revision,
      undo: state.history.undoStack.length,
    };
  });
  expect(restored).toEqual({ redo: 1, revision: 3, undo: 0 });
  await closeAgentRunLedger(page);
  await settleRender(page);
  const reverted = await canvasArtifact(
    page,
    testInfo,
    'agent-resource-revert-restored',
  );
  expectCanvasArtifactsEqual(reverted, before, {
    maxChannelDelta: 2,
    maxChangedPixelRatio: 0.001,
  });
  browserErrors.assertClean();
});

test('invalidates the Agent revert checkpoint when a human edit intervenes', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) =>
    turn === 1
      ? {
          args: {
            action: 'add',
            op: 'brightness-contrast',
            params: { contrast: 0.2 },
            target: 'document',
          },
          kind: 'tool-call',
          tool: 'gimpshop.add_adjustment',
        }
      : {
          args: {},
          kind: 'tool-call',
          tool: 'gimpshop.revert_last_agent_change',
        },
  );
  await openAgentRun(page, 'Agent Run intervening edit proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2, then revert the last agent change.',
  );
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    if (!state.document?.activeLayerId)
      throw new Error('Active layer unavailable for human edit.');
    state.setLayerOpacity(state.document.activeLayerId, 0.7);
  });

  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).toHaveCount(0);
  await expectFreshPreviewRecapture(workspace);
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      redo: current.history.redoStack.length,
      undo: current.history.undoStack.length,
    };
  });
  expect(state.undo).toBe(2);
  expect(state.redo).toBe(0);
  browserErrors.assertClean();
});

test('stops a queued provider proposal before it can commit local work', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let releaseProposal: (() => void) | null = null;
  let markProposalReceived: (() => void) | null = null;
  const proposalReceived = new Promise<void>((resolve) => {
    markProposalReceived = resolve;
  });
  const requestCount = await installReadyCompanion(page, async () => {
    markProposalReceived?.();
    await new Promise<void>((resolve) => {
      releaseProposal = resolve;
    });
    return {
      args: {
        action: 'add',
        op: 'brightness-contrast',
        params: { contrast: 0.2 },
        target: 'document',
      },
      kind: 'tool-call',
      tool: 'gimpshop.add_adjustment',
    };
  });
  await openAgentRun(page, 'Agent Run stop-before-commit proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await proposalReceived;
  // The transport is still pending, so no conversation card nor local edit
  // exists for Stop to approve.
  await expect(
    workspace.getByRole('region', {
      exact: true,
      name: 'Agent Run Conversation',
    }),
  ).toHaveCount(0);
  await workspace.getByRole('button', { name: 'Stop' }).click();
  (releaseProposal as (() => void) | null)?.();

  await expect(
    workspace.locator('[data-agent-run-stage="stopped"]'),
  ).toBeVisible();
  expect(requestCount()).toBe(1);
  const history = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().history.undoStack.length;
  });
  expect(history).toBe(0);
  browserErrors.assertClean();
});

test('clears stale authority when the document changes during provider transport', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let releaseProposal: (() => void) | null = null;
  let markProposalReceived: (() => void) | null = null;
  const proposalReceived = new Promise<void>((resolve) => {
    markProposalReceived = resolve;
  });
  const requestCount = await installReadyCompanion(page, async () => {
    markProposalReceived?.();
    await new Promise<void>((resolve) => {
      releaseProposal = resolve;
    });
    return {
      args: {
        action: 'add',
        op: 'brightness-contrast',
        params: { contrast: 0.2 },
        target: 'document',
      },
      kind: 'tool-call',
      tool: 'gimpshop.add_adjustment',
    };
  });
  await openAgentRun(page, 'Agent Run provider document-switch proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await proposalReceived;

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['active-document-switched'],
  );
  await expect(
    workspace.getByRole('region', {
      exact: true,
      name: 'Agent Run Conversation',
    }),
  ).toHaveCount(0);
  await expectFreshPreviewRecapture(workspace);
  (releaseProposal as (() => void) | null)?.();
  await expect(
    workspace.getByRole('region', {
      exact: true,
      name: 'Agent Run Conversation',
    }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      revision: current.document?.revision,
      undo: current.history.undoStack.length,
    };
  });
  expect(state).toEqual({ revision: 1, undo: 0 });
  browserErrors.assertClean();
});

test('removes an exact proposal when the document changes during local review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await openAgentRun(page, 'Agent Run proposal document-switch proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(
    conversation.getByRole('button', { name: 'Approve' }),
  ).toBeVisible();

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['active-document-switched'],
  );
  await expect(conversation).toHaveCount(0);
  await expect(
    workspace.getByRole('region', { name: 'Exact proposal review details' }),
  ).toHaveCount(0);
  await expectFreshPreviewRecapture(workspace);
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      revision: current.document?.revision,
      undo: current.history.undoStack.length,
    };
  });
  expect(state).toEqual({ revision: 1, undo: 0 });
  browserErrors.assertClean();
});

test('aborts a queued local mutation when the exact document object changes', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await openAgentRun(page, 'Agent Run queued document-switch proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });

  await page.evaluate(() => {
    const scope = window as Window & {
      agentRunTestLockHeld?: boolean;
      releaseAgentRunTestLock?: () => void;
    };
    void navigator.locks.request(
      'gimpshop-automation-execution',
      { mode: 'exclusive' },
      async () => {
        scope.agentRunTestLockHeld = true;
        await new Promise<void>((resolve) => {
          scope.releaseAgentRunTestLock = resolve;
        });
      },
    );
  });
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          (window as Window & { agentRunTestLockHeld?: boolean })
            .agentRunTestLockHeld,
        ),
      ),
    )
    .toBe(true);

  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['active-document-switched'],
  );
  await expect(
    workspace.getByRole('region', {
      exact: true,
      name: 'Agent Run Conversation',
    }),
  ).toHaveCount(0);

  await page.evaluate(() => {
    (
      window as Window & { releaseAgentRunTestLock?: () => void }
    ).releaseAgentRunTestLock?.();
  });
  await expectFreshPreviewRecapture(workspace);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      effects: current.document?.layers.flatMap((layer) => layer.effects)
        .length,
      revision: current.document?.revision,
      undo: current.history.undoStack.length,
    };
  });
  expect(state).toEqual({ effects: 0, revision: 1, undo: 0 });
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('keeps a mutating proposal inert until one approval and makes Revise require fresh evidence', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await openAgentRun(page, 'Agent Run revise freshness proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();

  const beforeReview = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
    };
  });
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  await expect(conversation).toBeVisible();
  await expect(
    conversation.getByRole('button', { name: 'Approve' }),
  ).toBeVisible();
  await conversation.getByRole('button', { name: 'Start Over' }).click();
  await expect(conversation).toHaveCount(0);
  const afterRevise = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
    };
  });
  expect(afterRevise).toEqual(beforeReview);
  // Revise removes the transient proposal and its reviewed segment, but keeps
  // the editable goal draft so the operator can refine it. The main run button
  // may itself use an “Approve …” label, so scope this assertion to the
  // disappeared proposal card rather than a broad accessible-name match.
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('textbox', { name: 'Agent Run goal' }),
  ).toHaveValue(
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
  );
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('keeps an in-flight post-commit capture as an exact local-only Stop review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      action: 'add',
      op: 'brightness-contrast',
      params: { contrast: 0.2 },
      target: 'document',
    },
    kind: 'tool-call',
    tool: 'gimpshop.add_adjustment',
  }));
  await openAgentRun(page, 'Agent Run stopped post-commit preview proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    );
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await page.evaluate(() => {
    const original = OffscreenCanvas.prototype.convertToBlob;
    // ADR 0033 multi-part capture can encode more than one PNG per review
    // (current + pre-edit + diff parts), so hold and release EVERY pending
    // encode — a single-slot release would strand the later encodes and the
    // local-only Stop review would never finish assembling.
    const releases: Array<() => void> = [];
    OffscreenCanvas.prototype.convertToBlob = function holdPostCommitEncode(
      options?: ImageEncodeOptions,
    ): Promise<Blob> {
      const encoded = original.call(this, options);
      if (options?.type !== 'image/png') return encoded;
      return new Promise<Blob>((resolve, reject) => {
        releases.push(() => void encoded.then(resolve, reject));
        (
          window as Window & { postCommitEncodeStarted?: boolean }
        ).postCommitEncodeStarted = true;
      });
    };
    (
      window as Window & { releasePostCommitEncode?: () => void }
    ).releasePostCommitEncode = () => {
      // Restore the original first: a release can trigger follow-up captures,
      // and those must encode normally rather than re-arm the hold.
      OffscreenCanvas.prototype.convertToBlob = original;
      for (const release of releases.splice(0)) release();
    };
  });
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          (window as Window & { postCommitEncodeStarted?: boolean })
            .postCommitEncodeStarted,
        ),
      ),
    )
    .toBe(true);
  await workspace.getByRole('button', { name: 'Stop' }).click();
  await page.evaluate(() =>
    (
      window as Window & { releasePostCommitEncode?: () => void }
    ).releasePostCommitEncode?.(),
  );
  await expect(
    workspace.locator('[data-agent-run-stage="stopped"]'),
  ).toBeVisible();
  await expect(workspace).toContainText('Local-only final review');
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      effects: current.document?.layers.flatMap((layer) => layer.effects)
        .length,
      revision: current.document?.revision,
      undo: current.history.undoStack.length,
    };
  });
  expect(state).toEqual({ effects: 1, revision: 2, undo: 1 });
  await expect(
    ledger.getByRole('list', { name: 'Full bounded Agent Run journal' }),
  ).toContainText('visual-observation · revision 2 → 2 · review-required');
  await workspace.getByRole('button', { name: 'Clear Run & Receipts' }).click();
  await expect(workspace).toContainText('Run cleared.');
  await expect(
    workspace.getByRole('region', { name: 'Agent Run Conversation' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'Before local edit' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'After local edit' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { name: 'Keep Result' }),
  ).toHaveCount(0);
  await expect(workspace.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  // The cleared run holds no lease: a step list can be opened again.
  await expect(
    workspace.locator('[data-agent-intake-affordance="steps"]'),
  ).toBeEnabled();
  browserErrors.assertClean();
});

test('runs a reversible edit through fresh consent and verifies it with a new exact preview', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: {
          layer: targetHandle,
          opacityBps: 4200,
        },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    if (turn === 2)
      return { kind: 'visual-check', reasonCode: 'verify-result' };
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Agent Run browser proof', 'compact-raster');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const localLayerPreflight = await page.evaluate(async () => {
    const graphModule =
      await import('/src/lib/automation/agent/agentDocumentGraph.ts');
    const observationModule =
      await import('/src/lib/automation/agent/review/agentObservation.ts');
    const policyModule =
      await import('/src/lib/automation/agent/agentExecutionPolicy.ts');
    const protocolModule =
      await import('/src/lib/automation/agent/agentRunProtocol.ts');
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const api = (
      window as AgentAutomationWindow & {
        gimpshopAutomation?: AgentAutomationWindow['gimpshopAutomation'] & {
          getStatus: () => Record<string, unknown>;
        };
      }
    ).gimpshopAutomation;
    if (!document || !api) throw new Error('Agent Run preflight unavailable.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    const activeHandle = graph?.activeHandle ?? null;
    const status = api.getStatus() as never;
    const observation = await observationModule.buildAgentObservationV1(
      status,
      [],
      undefined,
      graph,
    );
    const call = {
      arguments: { layer: activeHandle, opacityBps: 4200 },
      name: 'gimpshop.set_layer_properties',
    };
    return {
      activeHandle,
      commandDescriptors: (
        observation.summary as typeof observation.summary & {
          readonly commands?: undefined;
        }
      ).commands,
      observationParses:
        protocolModule.parseAgentObservationV1(observation) !== null,
      policy: policyModule.classifyAgentExecutionCall(call, {
        activeLayerHandle: activeHandle,
        basedOnStatus: status,
        goal: 'Set the active layer opacity to 42%.\nPreserve the overall tone.',
        status,
      }),
    };
  });
  expect(localLayerPreflight).toMatchObject({
    activeHandle: expect.stringMatching(/^layer-/),
    observationParses: true,
    policy: {
      code: 'allowed_reversible_recipe',
      disposition: 'reversible-recipe-auto-executable',
    },
  });
  targetHandle = localLayerPreflight.activeHandle!;
  const settingsSummary = workspace
    .getByTestId('agent-run-settings')
    .locator(':scope > summary');
  await settingsSummary.click();
  await expect(
    workspace.getByRole('button', { name: 'Recheck Connection' }),
  ).toBeVisible();
  await settingsSummary.click();
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  await goal.fill('Set the active layer opacity to 42%.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  const consent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await consent.check();
  await goal.fill(
    'Set the active layer opacity to 42%.\nPreserve the overall tone.',
  );
  await expect(consent).toHaveCount(0);
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  const refreshedConsent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await expect(refreshedConsent).not.toBeChecked();
  await refreshedConsent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(ledger).toContainText(
    AGENT_LAYER_PROPERTIES_MUTATION_DETAIL_COPY,
  );
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(consent).not.toBeChecked();
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(3);
  browserErrors.assertClean();
});

test('routes a multiline spatial goal into the exact human-owned local review without a Gemini turn', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.unroute('**' + STATUS_PATH);
  await page.route('**' + STATUS_PATH, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ ready: false, reason: 'unavailable' }),
      status: 200,
    });
  });
  await openAgentRun(page, 'Spatial handoff browser proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(
      'Remove all red logos or text from the background.\nPreserve the subject.',
    );
  /*
    OAS M4c (ruling 5b) — a spatial goal offers no provider transfer, no exact
    preview and no consent, and no separate "Continue in Local Region Review"
    affordance either: the region review is M2's pause, opened in place by the
    intake's Mark. Cancelling it leaves the intake exactly where it was.
  */
  await expect(
    workspace.getByRole('heading', { name: 'Continue in Local Region Review' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByText('Google Gemini Transfer', { exact: true }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('checkbox', {
      name: AGENT_CONSENT,
    }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(0);

  const mark = workspace.getByRole('button', { name: AGENT_INTAKE_MARK_COPY, exact: true });
  await mark.click();
  const dialog = page.getByRole('region', { name: 'Local Region Treatment' });
  await expect(dialog).toBeVisible();
  await expect(workspace).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close Local Treatment' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(workspace).toBeVisible();
  await expect(mark).toHaveAccessibleName(AGENT_INTAKE_MARK_COPY);
  await expect(workspace.locator('[data-agent-run-stage="paused"]')).toHaveCount(0);
  await expect(
    workspace.getByRole('textbox', { name: 'Agent Run goal' }),
  ).toHaveValue(
    'Remove all red logos or text from the background.\nPreserve the subject.',
  );
  expect(requestCount()).toBe(0);

  await mark.click();
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('heading', { name: 'Local Region Treatment' }),
  ).toBeVisible();
  await expect(dialog).toContainText('Target 1 of 1');
  await dialog.getByRole('button', { name: 'Load Source Locally' }).click();
  await dialog
    .getByText('Help Me Locate Regions With Gemini…', { exact: true })
    .click();
  await expect(
    dialog.getByRole('heading', { name: 'Optional Region Suggestions' }),
  ).toBeVisible();
  await expect(dialog.getByLabel('What should be located?')).toHaveValue(
    'Remove all red logos or text from the background.\nPreserve the subject.',
  );
  await expect(dialog).toContainText('Carried from your reviewed local goal.');
  await expect(
    dialog.getByRole('button', { name: 'Prepare Suggestion Preview' }),
  ).toBeVisible();
  browserErrors.assertClean();
});

test('pauses after the first confirmed mutation instead of dispatching an unreviewed follow-on action', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: { layer: targetHandle, opacityBps: 4200 },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    if (turn === 2) {
      return {
        args: { layer: targetHandle, visible: false },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    return {
      args: {},
      kind: 'tool-call',
      tool: 'gimpshop.get_status',
    };
  });
  await openAgentRun(page, 'Final turn review proof', 'compact-raster');

  targetHandle = await page.evaluate(async () => {
    const graphModule =
      await import('/src/lib/automation/agent/agentDocumentGraph.ts');
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    if (!document) throw new Error('Agent Run preflight unavailable.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    if (!graph?.activeHandle)
      throw new Error('Active Agent layer handle unavailable.');
    return graph.activeHandle;
  });

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 42%, then hide the active layer.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace
    .getByRole('checkbox', {
      name: AGENT_CONSENT,
    })
    .check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  expect(requestCount()).toBe(1);
  const activeLayer = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const layer = document?.layers.find(
      (candidate) => candidate.id === document.activeLayerId,
    );
    return layer ? { opacity: layer.opacity, visible: layer.visible } : null;
  });
  expect(activeLayer).toEqual({ opacity: 0.42, visible: true });
  browserErrors.assertClean();
});

test('pauses before a turn-eight visual check after a confirmed mutation', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  // Serial turn gate: identical instant read proposals swap the conversation
  // card in place with no unmount gap, which makes the one-use "Approve
  // disappears" contract unobservable. Holding every follow-on response until
  // the test releases it re-opens that observable gap — the release is a real
  // signal the test controls, never a timer.
  let releaseHeldTurn: (() => void) | null = null;
  const requestCount = await installReadyCompanion(page, async (turn) => {
    if (turn >= 2) {
      await new Promise<void>((resolve) => {
        releaseHeldTurn = resolve;
      });
    }
    if (turn === 7) {
      return {
        args: { layer: targetHandle, opacityBps: 4200 },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    }
    if (turn === 8)
      return { kind: 'visual-check', reasonCode: 'verify-result' };
    return { args: {}, kind: 'tool-call', tool: 'gimpshop.get_status' };
  });
  const releaseNextHeldTurn = async (): Promise<void> => {
    await expect.poll(() => releaseHeldTurn !== null).toBe(true);
    const release = releaseHeldTurn;
    releaseHeldTurn = null;
    release?.();
  };
  await openAgentRun(page, 'Turn eight finish review proof', 'compact-raster');
  targetHandle = await page.evaluate(async () => {
    const graphModule =
      await import('/src/lib/automation/agent/agentDocumentGraph.ts');
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    if (!document) throw new Error('Agent Run preflight unavailable.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    if (!graph?.activeHandle)
      throw new Error('Active Agent layer handle unavailable.');
    return graph.activeHandle;
  });
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 42%.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await workspace
    .getByRole('checkbox', {
      name: AGENT_CONSENT,
    })
    .check();
  await primaryAgentAction(workspace).click();
  // Approving each held turn: the follow-on dispatch parks at the gate, so
  // the Approve control genuinely unmounts between reviews and the helper's
  // one-use contract holds for every turn, reads and mutation alike.
  await approvePendingAgentProposal(page, workspace);
  for (let turn = 2; turn <= 7; turn += 1) {
    await releaseNextHeldTurn();
    await approvePendingAgentProposal(page, workspace);
  }

  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  expect(requestCount()).toBe(7);
  browserErrors.assertClean();
});

test('runs a whole-image denoise recipe with a witnessed local edit and fresh visual consent', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    if (turn === 2)
      return { kind: 'visual-check', reasonCode: 'verify-result' };
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Denoise Agent proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Reduce noise across the whole photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(consent).not.toBeChecked();
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(3);
  browserErrors.assertClean();
});

test('creates a fresh consent checkpoint immediately after the first local mutation', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (turn) => {
    if (turn === 1 || turn === 2) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Repeated denoise checkpoint proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Reduce noise across the whole photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  // The workspace's WATCH line carries one live status at a time, and this is
  // the one spec that deliberately waits for an *asynchronous* Jobs checkpoint
  // whose own status supersedes it. The requirement itself is proven twice
  // over: verbatim in the ledger's durable timeline here, and structurally by
  // the paused stage plus the unchecked consent checkbox asserted below.
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.locator(
      '[data-agent-run-status-code="proposal-execution-failed"]',
    ),
  ).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  // Let the successful asynchronous Jobs checkpoint settle. Its redacted
  // projection must never consume the in-tab raw handoff receipt.
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['checkpoint-saved'],
  );
  const receiptHandoff = ledger.getByRole('region', {
    name: 'Run receipt handoff',
  });
  const fullJournal = ledger.getByRole('list', {
    name: 'Full bounded Agent Run journal',
  });
  const receiptBeforeCheckpointIdle = await receiptHandoff.textContent();
  const journalBeforeCheckpointIdle = await fullJournal.textContent();
  expect(receiptBeforeCheckpointIdle).toContain('journal entries');
  expect(journalBeforeCheckpointIdle).toContain('revision 1 → 2');
  // The "The recovery checkpoint in Jobs now covers…" assertion above is the signal
  // that the asynchronous checkpoint write completed. What remains to prove is
  // a negative — that no later commit swaps the raw in-tab receipt for the
  // redacted projection — so sample it across real animation frames instead of
  // sleeping, and fail on the first divergent frame.
  await expectStableAcrossFrames(
    page,
    async () => ({
      journal: await fullJournal.textContent(),
      receipt: await receiptHandoff.textContent(),
    }),
    {
      message:
        'The redacted checkpoint projection consumed the in-tab raw handoff receipt or journal.',
    },
  );
  await expect(receiptHandoff).toHaveText(receiptBeforeCheckpointIdle ?? '');
  await expect(fullJournal).toHaveText(journalBeforeCheckpointIdle ?? '');
  const undoCountBeforeReview = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().history.undoStack.length;
  });
  expect(undoCountBeforeReview).toBe(1);
  expect(requestCount()).toBe(1);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['active-document-switched'],
  );
  await expect(
    ledger.getByRole('region', { name: 'Run receipt handoff' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('region', { name: 'Agent Run Conversation' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'Before local edit' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'After local edit' }),
  ).toHaveCount(0);
  await expectFreshPreviewRecapture(workspace);
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('sends exactly one numeric checkpoint diff after native commit and fresh consent', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requests: AgentRequest[] = [];
  const requestCount = await installReadyCompanion(page, (turn, request) => {
    requests.push(request);
    if (turn === 1) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  await openAgentRun(page, 'Agent Run checkpoint diff payload proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Reduce noise across the whole photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['checkpoint-saved'],
  );
  await consent.check();
  await reviewAndApproveAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(2);
  expect(requests[1]?.journal).toHaveLength(2);
  expect(requests[1]?.journal).toEqual([
    expect.objectContaining({
      kind: 'execution',
      outcome: 'ok',
      sideEffect: 'mutation',
      tool: 'gimpshop.apply_recipe',
    }),
    expect.objectContaining({
      kind: 'validation',
      outcome: 'ok',
      sideEffect: 'visual-observation',
      tool: 'gimpshop.apply_recipe',
    }),
  ]);
  expect(JSON.stringify(requests[1]?.journal)).not.toContain('settlement');
  expect(JSON.stringify(requests[1]?.journal)).not.toContain('receiptDigest');
  expect(requests[1]?.checkpointDiffResults).toHaveLength(1);
  const checkpoint = requests[1]?.checkpointDiffResults?.[0];
  expect(checkpoint?.actionId).toBe('checkpoint-2');
  expect(checkpoint?.result.algorithm).toBe('srgb8-rgba-absolute-v1');
  expect(checkpoint?.result.scope).toBe('document');
  expect(checkpoint?.result.revision).toBe(2);
  expect(checkpoint?.result.metrics).toEqual({
    'changed-pixel-coverage': expect.any(Number),
    'mean-absolute-rgba-delta': expect.any(Number),
    'max-absolute-rgba-delta': expect.any(Number),
    // IMP43 (ADR 0034 program, perception lane): checkpoint diffs also carry
    // CIEDE2000 mean/p95 delta-E as bounded basis-point integers.
    'mean-delta-e': expect.any(Number),
    'p95-delta-e': expect.any(Number),
  });
  expect(JSON.stringify(checkpoint)).not.toContain('pixels');
  expect(JSON.stringify(checkpoint)).not.toContain('data');
  browserErrors.assertClean();
});

test('prepares an exact local-only review when a provider turn fails after a confirmed edit', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(
    page,
    () => ({
      args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
      kind: 'tool-call',
      tool: 'gimpshop.apply_recipe',
    }),
    { failOnTurn: 2 },
  );
  await openAgentRun(page, 'Post-mutation provider failure proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);
  const consent = workspace.getByRole('checkbox', {
    name: AGENT_CONSENT,
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Reduce noise across the whole photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);

  await expect(ledger).toContainText('Applied Denoise. Undo is available.');
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(workspace).toContainText(
    CHECKPOINT_STATUS_COPY['checkpoint-saved'],
  );
  await consent.check();
  await workspace.getByRole('button', { name: 'Review & Continue' }).click();
  await expect(workspace).toContainText(
    AGENT_RUN_LOCAL_FINAL_REVIEW_COPY,
  );
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-stage="stopped"]'),
  ).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-status-code="invalid-response"]'),
  ).toBeVisible();
  await expect(consent).toHaveCount(0);
  expect(requestCount()).toBe(2);
  browserErrors.assertClean();
});

for (const terminal of [
  {
    name: 'no-safe-action finish',
    proposal: { kind: 'finish', outcomeCode: 'no-safe-action' },
    finalCopy: 'Gemini found no safe next action.',
  },
  {
    name: 'capability gap',
    proposal: { kind: 'capability-gap', reasonCode: 'unsupported-command' },
    finalCopy:
      CAPABILITY_GAP_COPY['unsupported-command'],
    statusCodePrefix: 'capability-gap-',
  },
  {
    name: 'needs input',
    proposal: { kind: 'finish', outcomeCode: 'needs-user-input' },
    finalCopy: statusMessage('agent-needs-user-input'),
    continuation: true,
  },
] as const) {
  test(`requires exact post-mutation evidence before ${terminal.name}`, async ({
    page,
  }, testInfo) => {
    const browserErrors = collectBrowserErrors(page);
    const requestCount = await installReadyCompanion(page, (turn) => {
      if (turn === 1) {
        return {
          args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
          kind: 'tool-call',
          tool: 'gimpshop.apply_recipe',
        };
      }
      return terminal.proposal;
    });
    await openAgentRun(page, `Post-mutation ${terminal.name} proof`);
    const workspace = page.getByRole('region', {
      exact: true,
      name: 'Interactive Agent Run',
    });
    const ledger = await openAgentRunLedger(page);
    const consent = workspace.getByRole('checkbox', {
      name: AGENT_CONSENT,
    });
    await workspace
      .getByRole('textbox', { name: 'Agent Run goal' })
      .fill('Reduce noise across the whole photo.');
    await workspace
      .getByRole('button', { name: 'Prepare Exact Preview' })
      .click();
    await consent.check();
    await primaryAgentAction(workspace).click();
    await approvePendingAgentProposal(page, workspace);

    await expect(ledger).toContainText(
      'Applied Denoise. Undo is available.',
    );
    await expect(ledger).toContainText(
      STATUS_COPY['visual-check-required'],
    );
    await expect(
      workspace.getByRole('button', { name: 'Review & Continue' }),
    ).toBeVisible();
    expect(requestCount()).toBe(1);

    await consent.check();
    await reviewAndApproveAgentProposal(page, workspace);
    const terminalStatus =
      'statusCodePrefix' in terminal
        ? workspace.locator(
            `[data-agent-run-status-code^="${terminal.statusCodePrefix}"]`,
          )
        : workspace;
    await expect(terminalStatus).toContainText(terminal.finalCopy);
    expect(requestCount()).toBe(2);

    if ('continuation' in terminal) {
      const continuation = workspace.getByTestId('agent-run-continuation-card');
      const clear = workspace.getByRole('button', { name: 'Clear Run & Receipts' });
      await continuation.scrollIntoViewIfNeeded();
      await expect(continuation).toBeInViewport();
      await page.screenshot({
        path: testInfo.outputPath('needs-input-continuation-desktop.png'),
      });
      await clear.scrollIntoViewIfNeeded();
      await expect(clear).toBeInViewport();
      await page.screenshot({
        path: testInfo.outputPath('needs-input-clear-desktop.png'),
      });
      await page.setViewportSize({ height: 720, width: 390 });
      await continuation.scrollIntoViewIfNeeded();
      await expect(continuation).toBeInViewport();
      await page.screenshot({
        path: testInfo.outputPath('needs-input-continuation-phone.png'),
      });
      await clear.scrollIntoViewIfNeeded();
      await expect(clear).toBeInViewport();
      await page.screenshot({
        path: testInfo.outputPath('needs-input-clear-phone.png'),
      });
      const beforeContinuation = await page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        return {
          revision: state.document?.revision,
          undo: state.history.undoStack.length,
        };
      });
      expect(beforeContinuation).toEqual({ revision: 2, undo: 1 });

      const continueButton = workspace.getByRole('button', { name: 'Continue in a New Run' });
      await continueButton.focus();
      await page.keyboard.press('Space');
      const continuedGoal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
      await expect(continuedGoal).toHaveValue('Reduce noise across the whole photo.');
      await expect(continuedGoal).toBeFocused();
      await expect(continuedGoal).toBeInViewport();
      await expect(
        workspace.getByRole('button', { name: 'Prepare Exact Preview' }),
      ).toBeVisible();
      expect(requestCount()).toBe(2);
      expect(await page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        return {
          revision: state.document?.revision,
          undo: state.history.undoStack.length,
        };
      })).toEqual(beforeContinuation);
    }
    browserErrors.assertClean();
  });
}
