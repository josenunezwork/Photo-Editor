import { expect, test } from '@playwright/test';
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_CAPABILITY_CATALOG_SUMMARY_V1,
} from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import {
  AGENT_CAPABILITY_STARTERS_V1,
} from '@/lib/automation/agent/capability/agentCapabilityStarters';
import {
  AGENT_COMPLETED_STATUS_COPY,
  AGENT_LOCAL_REGION_STARTER_GOAL_COPY,
  AGENT_PROJECT_L_EXECUTION_ROUTE_COPY,
  CHECKPOINT_STATUS_COPY,
  receiptHeading,
  STATUS_COPY,
} from '@/ui/automation/agentRun/workspace/copy';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { AGENT_INTAKE_REVIEWED_INTRO_COPY } from '@/ui/automation/agentRun/workspace/agentIntakePresentationCopy';
import { AGENT_INTAKE_MARK_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import { AGENT_RUN_STREAM_COPY } from '@/ui/automation/agentRun/run/agentRunStreamCopy';
import {
  askEntryButton,
  canvasArtifact,
  collectBrowserErrors,
  endAskAndOpenLegacyAgentRun,
  expectAskReady,
  expectCanvasArtifactsEqual,
  openFreshEditor,
  openLayeredSample,
  openLegacyAgentRunWorkspace,
  settleRender,
  sha256,
} from './helpers';
import { scoreLiveAgentReceipt } from './agent-run-live-score';
import {
  type AgentRequest,
  type AgentAutomationWindow,
  installReadyCompanion,
  prepareAgentRunEditor,
  openAgentRun,
  openAgentRunLedger,
  closeAgentRunLedger,
  primaryAgentAction,
  openSteps,
  expectFreshPreviewRecapture,
  AGENT_CONSENT,
  ACTIVE_DOCUMENT_SWITCHED_PREFIX,
  approvePendingAgentProposal,
  prepareAndRunProviderGoal,
  reviewedProcedureJson,
  editorMutationState,
} from './agent-run-support';

test('keeps a cold first Agent Run open honest and focusable while its lazy chunk loads', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.setViewportSize({ height: 900, width: 720 });
  await prepareAgentRunEditor(page, 'Agent Run cold-loading proof');

  const shellRequest = /\/src\/ui\/automation\/agentRun\/workspace\/AgentWorkspaceShell\.tsx(?:\?|$)/;
  let intercepted = false;
  let releaseRequest: (value: void | PromiseLike<void>) => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });
  await page.route(shellRequest, async (route) => {
    intercepted = true;
    await held;
    await route.continue();
  });

  const opener = askEntryButton(page);
  await opener.click();

  try {
    await expect.poll(() => intercepted).toBe(true);
    const loading = page.locator('[data-agent-workspace-loading="true"]');
    const frame = page.locator('[data-agent-workspace-modal-frame="open"]');
    await expect(loading).toBeVisible();
    await expect(frame).toHaveAttribute('data-agent-workspace-sheet', 'open');
    await expect(loading).toHaveAttribute('aria-busy', 'true');
    // ASK6: the opener is Ask, so the shared loading sheet names Ask (the older workspace still says Agent Run).
    await expect(loading).toContainText('Loading Ask…');
    expect(
      await page.locator('#canvas-workspace').evaluate((element) =>
        Boolean(element.closest('[inert]')),
      ),
    ).toBe(true);
    const cancel = loading.getByRole('button', {
      name: 'Cancel opening Ask',
    });
    await expect(cancel).toBeFocused();
    await frame.evaluate((element) => {
      (window as Window & { __agentLoadingFrame?: Element }).__agentLoadingFrame = element;
    });
    expect(
      await cancel.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.height >= 44 && rect.width >= 44;
      }),
    ).toBe(true);

    releaseRequest();
    // The held chunk is the shell's, and the shell is what the entry opens.
    // CP17 made Ask the entry's destination, so the resolved shell displays
    // Ask; the specialized legacy workspace this file exercises is one
    // explicit `End Ask & Open Agent Run` exit further on. The subject here —
    // the cold lazy-load boundary is honest, inert-scoped and focusable —
    // belongs to the shell either way.
    const ask = await expectAskReady(page);
    expect(await frame.evaluate((element) =>
      (window as Window & { __agentLoadingFrame?: Element }).__agentLoadingFrame === element,
    )).toBe(true);
    await expect(ask.locator('[data-ask-composer="true"]')).toBeFocused();
    const workspace = await endAskAndOpenLegacyAgentRun(page);
    const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
    await expect(goal).toBeFocused();
    expect(await frame.evaluate((element) =>
      (window as Window & { __agentLoadingFrame?: Element }).__agentLoadingFrame === element,
    )).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
    await expect(opener).toBeFocused();
  } finally {
    releaseRequest();
    await page.unroute(shellRequest);
  }
  browserErrors.assertClean();
});

test('keeps Agent Run contained in a real modal focus scope at a 720 CSS-pixel viewport', async ({
  page,
}) => {
  // IMP30: below 900 px there is no canvas left to stage beside a column, so
  // the workspace presents as a full-height modal sheet over the canvas. The
  // containment property this test guards is unchanged — the surface must not
  // widen the document or scroll horizontally at narrow widths — only the
  // container moved from the Pro dock to the sheet.
  const browserErrors = collectBrowserErrors(page);
  await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.setViewportSize({ height: 900, width: 720 });
  await openAgentRun(page, 'Agent Run narrow-sheet proof');

  const sheet = page.getByRole('dialog', { name: 'Agent Run' });
  const opener = askEntryButton(page);
  const goal = sheet.getByRole('textbox', { name: 'Agent Run goal' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute('aria-modal', 'true');
  await expect(goal).toBeFocused();

  const metrics = await page.evaluate(() => {
    const sheetElement = document.querySelector<HTMLElement>(
      '[data-agent-workspace-sheet="open"]',
    );
    const workspace = document.querySelector<HTMLElement>(
      'section[aria-label="Interactive Agent Run"]',
    );
    if (!sheetElement || !workspace)
      throw new Error('Agent Run sheet metrics unavailable.');
    const sheetRect = sheetElement.getBoundingClientRect();
    return {
      documentClientWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      sheetLeft: sheetRect.left,
      sheetRight: sheetRect.right,
      workspaceClientWidth: workspace.clientWidth,
      workspaceScrollWidth: workspace.scrollWidth,
    };
  });

  expect(metrics.documentClientWidth).toBe(720);
  expect(metrics.documentScrollWidth).toBeLessThanOrEqual(
    metrics.documentClientWidth,
  );
  expect(metrics.sheetLeft).toBeGreaterThanOrEqual(0);
  expect(metrics.sheetRight).toBeLessThanOrEqual(
    metrics.documentClientWidth + 1,
  );
  expect(metrics.workspaceScrollWidth).toBeLessThanOrEqual(
    metrics.workspaceClientWidth + 1,
  );

  // The dialog claim is functional: background branches are inert, an
  // explicit outside-focus attempt stays contained, and both Tab directions
  // wrap across the sheet's real header/body boundary.
  expect(
    await page.locator('#canvas-workspace').evaluate((element) =>
      Boolean(element.closest('[inert]')),
    ),
  ).toBe(true);
  await opener.evaluate((element) => (element as HTMLElement).focus());
  await expect
    .poll(() =>
      sheet.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);

  const tabBoundary = await sheet.evaluate((element) => {
    const focusable = Array.from(
      element.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), summary, textarea:not(:disabled), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (candidate) =>
        !candidate.closest('[inert], [aria-hidden="true"]') &&
        candidate.getClientRects().length > 0,
    );
    if (focusable.length === 0)
      throw new Error('Agent Run focus boundary unavailable.');
    return { count: focusable.length };
  });
  expect(tabBoundary.count).toBeGreaterThan(2);
  await goal.focus();
  for (let index = 0; index < tabBoundary.count + 2; index += 1) {
    await page.keyboard.press('Tab');
    expect(
      await sheet.evaluate((element) => element.contains(document.activeElement)),
    ).toBe(true);
  }
  for (let index = 0; index < tabBoundary.count + 2; index += 1) {
    await page.keyboard.press('Shift+Tab');
    expect(
      await sheet.evaluate((element) => element.contains(document.activeElement)),
    ).toBe(true);
  }

  // Closed details content can report client rects in Chrome even though the
  // browser will not Tab into it. Put one after the real final control and
  // prove the frame's forward and reverse boundaries use browser visibility.
  await sheet.evaluate((element) => {
    const visible = Array.from(element.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), summary, textarea:not(:disabled), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
    )).filter((candidate) =>
      !candidate.closest('[hidden], [inert], [aria-hidden="true"]') &&
      candidate.getClientRects().length > 0 &&
      (typeof candidate.checkVisibility !== 'function' || candidate.checkVisibility()),
    );
    const first = visible[0];
    if (!first) throw new Error('Agent Run first focus target unavailable.');
    first.dataset.agentModalTestFirst = 'true';
    const details = document.createElement('details');
    details.innerHTML = '<summary data-agent-modal-test-summary="true">Test disclosure</summary><button type="button">Hidden test action</button>';
    element.append(details);
  });
  const firstVisible = sheet.locator('[data-agent-modal-test-first="true"]');
  const closedSummary = sheet.locator('[data-agent-modal-test-summary="true"]');
  await closedSummary.focus();
  await page.keyboard.press('Tab');
  await expect(firstVisible).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(closedSummary).toBeFocused();

  const close = sheet.getByRole('button', {
    name: 'Close the Agent workspace',
  });
  expect(
    await close.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.height >= 44 && rect.width >= 44;
    }),
  ).toBe(true);

  // A portalled child owns focus and Escape. One key closes only that child;
  // the parent sheet stays open and restores the exact trigger.
  const capabilityHeading = `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()} Capabilities`;
  const capabilityTrigger = sheet.getByRole('button', {
    exact: false,
    name: capabilityHeading,
  });
  await capabilityTrigger.click();
  const capabilityDialog = page.getByRole('dialog', {
    name: 'Browse Agent Capabilities',
  });
  await expect(capabilityDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(capabilityDialog).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(capabilityTrigger).toBeFocused();

  // An allowUi editor command opens a bespoke Radix portal, not the shared
  // Agent dialog primitive. It still owns focus above the sheet and one
  // Escape closes only that child.
  const commandResult = await page.evaluate(async () => {
    const api = (
      window as Window & {
        gimpshopAutomation?: {
          runEditorCommand: (request: {
            allowUi: boolean;
            id: string;
          }) => Promise<{ outcome: string }>;
        };
      }
    ).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.runEditorCommand({
      allowUi: true,
      id: 'editor.edit.command-palette',
    });
  });
  expect(commandResult.outcome).toBe('opened-ui');
  // CP17 renamed the command centre to `Search Commands`; the dialog's
  // accessible name comes from `ASK_ENTRY_COPY.searchTitle`, so read it from
  // the copy module rather than matching a sentence this suite invented.
  const commandDialog = page.getByRole('dialog', {
    exact: true,
    name: ASK_ENTRY_COPY.searchTitle,
  });
  await expect(commandDialog).toBeVisible();
  await expect
    .poll(() =>
      commandDialog.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(commandDialog).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect
    .poll(() =>
      sheet.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);

  // The run had no inner Escape action left to consume. The parent modal owns
  // that otherwise-unhandled Escape and restores its exact launcher.
  await goal.focus();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(opener).toBeFocused();
  browserErrors.assertClean();
});

test('preserves the exact Agent Run draft and focus across the 900 to 899 sheet breakpoint', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.setViewportSize({ height: 820, width: 900 });
  await openAgentRun(page, 'Agent Run breakpoint focus proof');

  const goal = page.getByRole('textbox', { name: 'Agent Run goal' });
  await goal.fill('Keep this exact draft and focus across the breakpoint.');
  await goal.focus();
  await page.evaluate(() => {
    const goalNode = document.querySelector('#agent-run-goal');
    if (!goalNode) throw new Error('Agent Run goal node unavailable.');
    (window as Window & { __agentBreakpointGoal?: Element }).__agentBreakpointGoal =
      goalNode;
  });

  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toHaveCount(0);
  expect(
    await page.locator('#canvas-workspace').evaluate((element) =>
      Boolean(element.closest('[inert]')),
    ),
  ).toBe(false);

  await page.setViewportSize({ height: 820, width: 899 });
  const sheet = page.getByRole('dialog', { name: 'Agent Run' });
  await expect(sheet).toBeVisible();
  await expect(goal).toHaveValue(
    'Keep this exact draft and focus across the breakpoint.',
  );
  await expect(goal).toBeFocused();
  expect(
    await page.evaluate(() => {
      const saved = (window as Window & { __agentBreakpointGoal?: Element })
        .__agentBreakpointGoal;
      return saved === document.querySelector('#agent-run-goal');
    }),
  ).toBe(true);
  expect(
    await page.locator('#canvas-workspace').evaluate((element) =>
      Boolean(element.closest('[inert]')),
    ),
  ).toBe(true);

  // Zen temporarily owns the stage without unmounting the live run. The
  // hidden sheet must release modality, then reclaim it with the same draft
  // node when Zen exits.
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setZenMode(true);
  });
  await expect(sheet).toHaveCount(0);
  expect(
    await page.locator('#canvas-workspace').evaluate((element) =>
      Boolean(element.closest('[inert]')),
    ),
  ).toBe(false);
  expect(
    await page.evaluate(() => {
      const saved = (window as Window & { __agentBreakpointGoal?: Element })
        .__agentBreakpointGoal;
      return saved === document.querySelector('#agent-run-goal');
    }),
  ).toBe(true);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setZenMode(false);
  });
  await expect(sheet).toBeVisible();
  await expect(goal).toBeFocused();
  await expect(goal).toHaveValue(
    'Keep this exact draft and focus across the breakpoint.',
  );

  const ledger = page.getByRole('button', { exact: true, name: 'Ledger' });
  await ledger.focus();
  await expect(ledger).toBeFocused();
  await page.evaluate(() => {
    const ledgerNode = document.querySelector(
      '[data-agent-workspace-ledger-toggle="true"]',
    );
    if (!ledgerNode) throw new Error('Agent Run ledger control unavailable.');
    (
      window as Window & { __agentBreakpointControl?: Element }
    ).__agentBreakpointControl = ledgerNode;
  });

  await page.setViewportSize({ height: 820, width: 900 });
  await expect(sheet).toHaveCount(0);
  await expect(goal).toHaveValue(
    'Keep this exact draft and focus across the breakpoint.',
  );
  expect(
    await page.evaluate(() => {
      const saved = (window as Window & { __agentBreakpointGoal?: Element })
        .__agentBreakpointGoal;
      return saved === document.querySelector('#agent-run-goal');
    }),
  ).toBe(true);
  await expect(ledger).toBeFocused();
  expect(
    await page.evaluate(() => {
      const saved = (
        window as Window & { __agentBreakpointControl?: Element }
      ).__agentBreakpointControl;
      return (
        saved ===
        document.querySelector('[data-agent-workspace-ledger-toggle="true"]')
      );
    }),
  ).toBe(true);

  await page.setViewportSize({ height: 820, width: 899 });
  await expect(sheet).toBeVisible();
  await expect(ledger).toBeFocused();
  expect(
    await page.evaluate(() => {
      const saved = (
        window as Window & { __agentBreakpointControl?: Element }
      ).__agentBreakpointControl;
      return (
        saved ===
        document.querySelector('[data-agent-workspace-ledger-toggle="true"]')
      );
    }),
  ).toBe(true);

  await page.setViewportSize({ height: 820, width: 900 });
  await expect(sheet).toHaveCount(0);
  const canvas = page.locator('#canvas-workspace');

  // A marked Radix portal keeps ownership while the live column crosses into
  // the sheet. The eager frame must not claim focus behind it on that frame.
  const commandResult = await page.evaluate(async () => {
    const api = (window as Window & {
      gimpshopAutomation?: {
        runEditorCommand: (request: { allowUi: boolean; id: string }) => Promise<{ outcome: string }>;
      };
    }).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.runEditorCommand({ allowUi: true, id: 'editor.edit.command-palette' });
  });
  expect(commandResult.outcome).toBe('opened-ui');
  const commandDialog = page.getByRole('dialog', {
    exact: true,
    name: ASK_ENTRY_COPY.searchTitle,
  });
  await expect(commandDialog).toBeVisible();
  await expect.poll(() =>
    commandDialog.evaluate((element) => element.contains(document.activeElement)),
  ).toBe(true);
  await page.setViewportSize({ height: 820, width: 899 });
  await expect(sheet).toBeVisible();
  await expect(commandDialog).toBeVisible();
  await expect.poll(() =>
    commandDialog.evaluate((element) => element.contains(document.activeElement)),
  ).toBe(true);
  await page.keyboard.press('Escape');
  await expect(commandDialog).toHaveCount(0);
  await expect.poll(() =>
    sheet.evaluate((element) => element.contains(document.activeElement)),
  ).toBe(true);

  // Leaving modal presentation clears its return claim. Closing the preserved
  // frame from the column must leave the current canvas focus in place.
  await page.setViewportSize({ height: 820, width: 900 });
  await expect(sheet).toHaveCount(0);
  await canvas.focus();
  await expect(canvas).toBeFocused();
  expect(
    await canvas.evaluate((element) => Boolean(element.closest('[inert]'))),
  ).toBe(false);
  await page.evaluate(async () => {
    const layout = await import('/src/lib/shell/agentWorkspaceLayout.ts');
    layout.useAgentWorkspaceStore.getState().closeWorkspace();
  });
  await expect(canvas).toBeFocused();
  browserErrors.assertClean();
});

test('runs an imported reviewed procedure locally with an exact review between native edits', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Reviewed procedure proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  // A goal beside the steps, so the intake's own action is something the
  // procedure's lease can be seen to hold and release.
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Inspect the active layer without changing pixels.');
  await expect(primaryAgentAction(workspace)).toBeEnabled();
  await openSteps(workspace);
  const procedure = workspace.getByRole('region', {
    name: 'Reviewed Procedure',
  });
  const initial = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const active = state.document?.layers.find(
      (layer) => layer.id === state.document?.activeLayerId,
    );
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? 0,
      visible: active?.visible ?? null,
    };
  });
  expect(initial).toEqual({ history: 0, revision: 1, visible: true });

  const imported = reviewedProcedureJson([
    {
      id: 'status',
      title: 'Check document',
      tool: 'gimpshop.get_status',
      args: {},
    },
    {
      id: 'hide',
      title: 'Hide active layer',
      tool: 'gimpshop.set_layer_properties',
      target: 'active-layer',
      args: { visible: false },
    },
    {
      id: 'show',
      title: 'Show active layer',
      tool: 'gimpshop.set_layer_properties',
      target: 'active-layer',
      args: { visible: true },
    },
  ]);
  await procedure
    .getByRole('textbox', { name: 'Reviewed procedure JSON' })
    .fill(imported);
  await procedure
    .getByRole('button', { name: 'Review Imported Procedure' })
    .click();
  await expect(procedure).toContainText(
    'Two checked layer edits · 2/4 edits · provider contacted: no · in-tab only',
  );
  await procedure
    .getByRole('checkbox', {
      name: 'I acknowledge that mutations are local, review-gated, and undoable.',
    })
    .check();
  await procedure
    .getByRole('button', { name: 'Prepare Local Preview' })
    .click();
  await expect(
    procedure.getByRole('img', { name: 'Exact local procedure preview' }),
  ).toBeVisible();

  await procedure
    .getByRole('button', { name: 'Run Until Next Review' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-local-outcome',
    'committed',
  );
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-result-code',
    'review-required',
  );
  await expect(procedure).toHaveAttribute('data-agent-procedure-step', '2');
  await expect(procedure).toContainText('Step hide: revision 1 → 2');
  // The shared execution lease: while the procedure holds it, the intake's
  // own action is unavailable (what the retired mode tab used to show).
  await expect(primaryAgentAction(workspace)).toBeDisabled();
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        const active = state.document?.layers.find(
          (layer) => layer.id === state.document?.activeLayerId,
        );
        return {
          history: state.history.undoStack.length,
          revision: state.document?.revision ?? 0,
          visible: active?.visible ?? null,
        };
      }),
    )
    .toEqual({ history: 1, revision: 2, visible: false });
  expect(requestCount()).toBe(0);

  await procedure
    .getByRole('button', { name: 'Keep Result & Continue Procedure' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-result-code',
    'review-required',
  );
  await expect(procedure).toHaveAttribute('data-agent-procedure-step', '3');
  await expect(procedure).toContainText('Step show: revision 2 → 3');
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        const active = state.document?.layers.find(
          (layer) => layer.id === state.document?.activeLayerId,
        );
        return {
          history: state.history.undoStack.length,
          revision: state.document?.revision ?? 0,
          visible: active?.visible ?? null,
        };
      }),
    )
    .toEqual({ history: 2, revision: 3, visible: true });
  expect(requestCount()).toBe(0);

  await procedure
    .getByRole('button', { name: 'Keep Result & Continue Procedure' })
    .click();
  await expect(procedure).toHaveAttribute(
    'data-agent-procedure-status',
    'complete',
  );
  await expect(procedure).toContainText(
    'Procedure complete. All local steps finished.',
  );
  await expect(primaryAgentAction(workspace)).toBeEnabled();

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
  });
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        const active = state.document?.layers.find(
          (layer) => layer.id === state.document?.activeLayerId,
        );
        return {
          redo: state.history.redoStack.length,
          undo: state.history.undoStack.length,
          visible: active?.visible ?? null,
        };
      }),
    )
    .toEqual({ redo: 1, undo: 1, visible: false });
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().redo();
  });
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const editor = await import('/src/state/editorStore.ts');
        const state = editor.useEditorStore.getState();
        const active = state.document?.layers.find(
          (layer) => layer.id === state.document?.activeLayerId,
        );
        return {
          redo: state.history.redoStack.length,
          undo: state.history.undoStack.length,
          visible: active?.visible ?? null,
        };
      }),
    )
    .toEqual({ redo: 0, undo: 2, visible: true });
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('recaptures consent on authority-profile changes and returns focus from Project L Jobs', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Authority profile UX proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  const goalText = 'Inspect the active layer without changing pixels.';
  await goal.fill(goalText);
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(consent).toHaveAccessibleName(AGENT_CONSENT);
  await consent.check();

  // OAS M4c (ruling 5c): opening a step list beside the prompt is not a
  // profile change — the consent stands. The profile change a person can
  // still make is Project L, and that is what recaptures.
  await openSteps(workspace);
  await expect(consent).toHaveCount(1);
  const recaptureStatus = workspace.locator(
    '[data-agent-run-status-code="profile-changed-recapture-required"]',
  );
  await expect(recaptureStatus).toHaveCount(0);

  await workspace
    .getByTestId('agent-run-settings')
    .locator(':scope > summary')
    .click();
  const projectL = workspace.getByRole('button', { name: /Project L/u });
  await projectL.click();
  await expect(consent).toHaveCount(0);
  // IMP30 status panel: the container carries the closed state label
  // ("Waiting for you") beside the status sentence, so assert the exact
  // sentence by containment rather than whole-node text.
  await expect(recaptureStatus).toContainText(
    STATUS_COPY['profile-changed-recapture-required'],
  );
  await expect(recaptureStatus).toBeVisible();
  await expect(recaptureStatus).toHaveCount(1);
  await expect(workspace).toContainText(
    AGENT_PROJECT_L_EXECUTION_ROUTE_COPY,
  );
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  await jobs.getByRole('button', { name: 'Close automation jobs' }).click();
  await expect(projectL).toBeFocused();
  const globalJobs = page.getByRole('button', {
    name: /Open automation jobs/u,
  });
  await expect(globalJobs).toBeVisible();
  await globalJobs.click();
  await expect(jobs).toBeVisible();
  await jobs.getByRole('button', { name: 'Close automation jobs' }).click();
  await expect(globalJobs).toBeFocused();
  await expect(
    workspace.getByTestId('agent-run-interactive-s-consent'),
  ).toHaveCount(0);
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('keeps the Agent Run goal and current next action together on the first screen', async ({
  page,
}) => {
  await page.setViewportSize({ height: 720, width: 390 });
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Agent Run first-screen hierarchy proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  const action = primaryAgentAction(workspace);
  const settings = workspace.getByTestId('agent-run-settings');
  const narrowDrawer = page.getByRole('dialog', { name: 'Agent Run' });

  await expect(narrowDrawer).toBeVisible();
  await expect(narrowDrawer).toContainText(
    AGENT_INTAKE_REVIEWED_INTRO_COPY,
  );
  await expect(
    narrowDrawer.getByRole('button', { name: 'Close the Agent workspace' }),
  ).toBeVisible();
  await expect(goal).toBeVisible();
  await expect(goal).toBeFocused();
  expect(
    await narrowDrawer
      .getByRole('button', { name: 'Close the Agent workspace' })
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.height >= 44 && rect.width >= 44;
      }),
  ).toBe(true);
  await expect(action).toHaveAccessibleName('Prepare Exact Preview');
  await expect(action).toBeVisible();
  await expect(settings).not.toHaveAttribute('open');
  await expect(
    workspace.locator('[data-agent-run-primary-action]'),
  ).toHaveCount(1);
  await expect(
    workspace.getByRole('button', { name: 'Ask Gemini For A Proposal' }),
  ).toHaveCount(0);
  await expect(workspace.getByRole('button', { name: 'Pause' })).toHaveCount(0);
  expect(
    await action.evaluate((element) => {
      let scrollAncestor = element.parentElement;
      while (scrollAncestor) {
        const overflowY = getComputedStyle(scrollAncestor).overflowY;
        if (
          (overflowY === 'auto' || overflowY === 'scroll') &&
          scrollAncestor.scrollHeight > scrollAncestor.clientHeight
        ) {
          break;
        }
        scrollAncestor = scrollAncestor.parentElement;
      }
      const drawer = element.closest('[role="dialog"]');
      if (!scrollAncestor || !drawer) return false;
      const actionRect = element.getBoundingClientRect();
      const scrollRect = scrollAncestor.getBoundingClientRect();
      const drawerRect = drawer.getBoundingClientRect();
      return (
        actionRect.top >= scrollRect.top &&
        actionRect.bottom <= scrollRect.bottom &&
        actionRect.left >= drawerRect.left &&
        actionRect.right <= drawerRect.right &&
        scrollAncestor.scrollTop === 0
      );
    }),
  ).toBe(true);
  expect(
    await goal.evaluate((element, settingsTestId) => {
      const settingsElement = document.querySelector(
        `[data-testid="${settingsTestId}"]`,
      );
      const actionElement = document.querySelector(
        '[data-agent-run-primary-action]',
      );
      // OAS M6 — the Plan Mode checkbox is a position of the pace now (inside
      // the composer, above the action); the run source is the first optional
      // setup control after the action.
      const runSourceElement = document.querySelector(
        '[data-testid="agent-run-source-selector"]',
      );
      if (!actionElement || !runSourceElement || !settingsElement) return false;
      const goalBeforeAction = Boolean(
        element.compareDocumentPosition(actionElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      const actionBeforeRunSource = Boolean(
        actionElement.compareDocumentPosition(runSourceElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      const runSourceBeforeSettings = Boolean(
        runSourceElement.compareDocumentPosition(settingsElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      return goalBeforeAction && actionBeforeRunSource && runSourceBeforeSettings;
    }, 'agent-run-settings'),
  ).toBe(true);

  // Derived from the catalog the UI itself renders from, so a capability
  // added by a future round moves this spec automatically instead of
  // stranding a stale literal.
  const capabilityHeading = `Explore ${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()} Capabilities`;
  await expect(narrowDrawer.getByText(capabilityHeading)).toBeVisible();
  await expect(
    narrowDrawer.getByText(
      `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun.toString()} ready · ${AGENT_CAPABILITY_STARTERS_V1.length.toString()} guided starters`,
    ),
  ).toBeVisible();
  const capabilityTrigger = narrowDrawer.getByRole('button', {
    name: capabilityHeading,
    exact: false,
  });
  await capabilityTrigger.click();
  const capabilityDialog = page.getByRole('dialog', {
    name: 'Browse Agent Capabilities',
  });
  await expect(capabilityDialog).toBeVisible();
  const guidedSearch = capabilityDialog.getByRole('searchbox', {
    name: 'Search guided starters',
  });
  await expect(guidedSearch).toBeFocused();
  await expect(
    capabilityDialog.getByRole('button', {
      name: `Guided Starters (${AGENT_CAPABILITY_STARTERS_V1.length.toString()})`,
    }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(capabilityDialog).toContainText(
    `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()} capability families`,
  );
  await expect(capabilityDialog).toContainText(
    `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.agentRun.toString()} ready in Agent Run`,
  );
  await expect(capabilityDialog).toContainText(
    `${AGENT_CAPABILITY_STARTERS_V1.length.toString()} guided starters`,
  );
  expect(
    await capabilityDialog.evaluate(
      (dialog) =>
        Array.from(dialog.querySelectorAll<HTMLElement>('*')).filter(
          (element) => {
            const overflowY = getComputedStyle(element).overflowY;
            return (
              (overflowY === 'auto' || overflowY === 'scroll') &&
              element.scrollHeight > element.clientHeight
            );
          },
        ).length,
    ),
  ).toBeLessThanOrEqual(1);
  const closeCapabilities = capabilityDialog.getByRole('button', {
    name: 'Close Browse Agent Capabilities dialog',
  });
  await expect
    .poll(() =>
      closeCapabilities.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return rect.height >= 44 && rect.width >= 44;
      }),
    )
    .toBe(true);
  await capabilityDialog
    .getByRole('button', {
      name: `All Capabilities (${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()})`,
    })
    .click();
  await expect(
    capabilityDialog.getByRole('button', {
      name: `All (${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()})`,
    }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    capabilityDialog.getByText(
      `${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()} results shown.`,
    ),
  ).toBeAttached();
  const capabilitySearch = capabilityDialog.getByRole('searchbox', {
    name: 'Search agent capabilities',
  });
  await capabilitySearch.fill('text creation');
  const textCapability = capabilityDialog.locator(
    '[data-agent-capability="text-creation"]',
  );
  const useExample = textCapability.getByRole('button', {
    name: /^Use Example /u,
  });
  await expect(useExample).toBeEnabled();
  await expect
    .poll(() =>
      useExample.evaluate(
        (element) => element.getBoundingClientRect().height >= 44,
      ),
    )
    .toBe(true);
  await useExample.click();
  await expect(capabilityDialog).toHaveCount(0);
  await expect(goal).toHaveValue(
    'Add a text layer “Fresh” in white at font size 48.',
  );
  await expect(goal).toBeFocused();
  await expect(action).toBeVisible();
  expect(requestCount()).toBe(0);

  await capabilityTrigger.click();
  await expect(capabilityDialog).toBeVisible();
  await capabilityDialog
    .getByRole('button', {
      name: `All Capabilities (${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.total.toString()})`,
    })
    .click();
  await capabilityDialog
    .getByRole('button', {
      name: `Local Review (${AGENT_CAPABILITY_CATALOG_SUMMARY_V1.reviewedLocal.toString()})`,
    })
    .click();
  await capabilitySearch.fill('export');
  await expect(capabilitySearch).toHaveValue('export');
  await expect(capabilityDialog).toContainText('Local Review Required');
  await page.keyboard.press('Escape');
  await expect(capabilityDialog).toHaveCount(0);
  await expect(capabilityTrigger).toBeFocused();

  await capabilityTrigger.click();
  await expect(capabilityDialog).toBeVisible();
  const reopenedGuidedSearch = capabilityDialog.getByRole('searchbox', {
    name: 'Search guided starters',
  });
  await expect(reopenedGuidedSearch).toBeFocused();
  await reopenedGuidedSearch.fill('jobs');
  const jobsStarter = capabilityDialog.getByTestId(
    'agent-capability-starter-review-agent-jobs',
  );
  await jobsStarter.getByRole('button', { name: /^Open Local Handoff /u }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  await jobs.getByRole('button', { name: 'Close automation jobs' }).click();
  await expect(goal).toBeFocused();

  await capabilityTrigger.click();
  await expect(capabilityDialog).toBeVisible();
  const candidateStarter = capabilityDialog.getByTestId(
    'agent-capability-starter-compare-active-layer-opacity',
  );
  await candidateStarter
    .getByRole('button', { name: /^Use This Capability /u })
    .click();
  const generateCandidates = workspace.getByRole('button', {
    name: 'Generate Candidates',
  });
  await expect(generateCandidates).toBeVisible();
  await expect(generateCandidates).toBeFocused();
  expect(
    await generateCandidates.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.height >= 44 &&
        rect.bottom > 0 &&
        rect.top < window.innerHeight &&
        rect.right > 0 &&
        rect.left < window.innerWidth
      );
    }),
  ).toBe(true);
  expect(requestCount()).toBe(0);

  await capabilityTrigger.click();
  await expect(capabilityDialog).toBeVisible();
  await capabilityDialog
    .getByRole('searchbox', { name: 'Search guided starters' })
    .fill('approved background');
  const backgroundStarter = capabilityDialog.getByTestId(
    'agent-capability-starter-blur-approved-background',
  );
  await backgroundStarter
    .getByRole('button', { name: /^Open Local Handoff /u })
    .click();
  await expect(goal).toHaveValue(
    AGENT_LOCAL_REGION_STARTER_GOAL_COPY,
  );
  /*
    OAS M4c (ruling 5b) — no separate "Continue in Local Region Review"
    affordance: the starter's spatial goal is announced beside the prompt, and
    the region review is M2's pause, opened in place by the intake's Mark.
    Cancelling it puts the intake back exactly where it was, goal intact, with
    nothing sent.
  */
  await expect(
    workspace.getByRole('heading', { name: 'Continue in Local Region Review' }),
  ).toHaveCount(0);
  await workspace.getByRole('button', { name: AGENT_INTAKE_MARK_COPY, exact: true }).click();
  const regionPause = page.getByRole('region', { name: 'Local Region Treatment' });
  await expect(regionPause).toBeVisible();
  await expect(workspace).toHaveCount(0);
  await regionPause.getByRole('button', { name: 'Close Local Treatment' }).click();
  await expect(regionPause).toHaveCount(0);
  await expect(workspace).toBeVisible();
  await expect(goal).toHaveValue(AGENT_LOCAL_REGION_STARTER_GOAL_COPY);
  await expect(workspace.locator('[data-agent-run-stage="paused"]')).toHaveCount(0);
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('keeps a matching local outcome-memory note inert and reachable at 390px', async ({
  page,
}) => {
  await page.setViewportSize({ height: 720, width: 390 });
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, (_turn, request) => {
    const activeHandle = request.observation.documentGraph?.activeHandle;
    if (!activeHandle) throw new Error('Active layer handle unavailable.');
    return {
      args: { layer: activeHandle, opacityBps: 5_000 },
      kind: 'tool-call',
      tool: 'gimpshop.set_layer_properties',
    };
  });
  await openAgentRun(page, 'Agent Run outcome-memory proof', 'compact-raster');
  expect(
    await page.evaluate(async () => {
      const memory = await import('/src/lib/automation/project/memory/index.ts');
      const database = new memory.AutomationMemoryDatabase();
      const result = await database.recordInteractiveRunOutcome({
        capabilityId: 'layer-properties',
        action: 'layer-properties',
        taskProfile: {
          taskPack: 'general-layer-polish',
          assetClass: 'graphic',
          effects: ['layer-properties'],
          complexity: 'simple',
        },
        parameters: [{ key: 'opacity-bps', value: 5_000 }],
        result: {
          status: 'accepted',
          mutationBand: '1',
          assertionsPassed: 1,
          milestoneReviews: 1,
          recoveryCount: 0,
        },
        completion: 'complete',
        mutationSettlement: 'proven',
        humanReview: 'accepted',
      });
      return result.status;
    }),
  ).toBe('created');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Set the active layer opacity to 50%.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();

  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  const proposalHeading = workspace.getByRole('heading', {
    name: 'Change Layer Properties',
  });
  await expect(proposalHeading).toBeVisible();
  await expect(proposalHeading).toBeFocused();
  const note = workspace.getByRole('note');
  await expect(note).toContainText('Kept before on this device');
  await expect(note).toContainText(
    'This example does not approve, alter, or run the current proposal.',
  );
  await expect(note.locator('button, input, [tabindex]')).toHaveCount(0);
  await note.scrollIntoViewIfNeeded();
  await expect(proposalHeading).toBeFocused();

  for (const surface of [workspace, note, page.locator('html')]) {
    const dimensions = await surface.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  }
  const beforeApproval = await editorMutationState(page);
  await expect(conversation.getByRole('button', { name: 'Approve' })).toBeVisible();
  expect(requestCount()).toBe(1);
  await approvePendingAgentProposal(page, workspace);
  await expect(
    workspace.getByRole('heading', { name: 'Applied — Review Result' }),
  ).toBeVisible();
  const afterApproval = await editorMutationState(page);
  expect(afterApproval.revision).toBe(beforeApproval.revision! + 1);
  expect(afterApproval.undo).toBe(beforeApproval.undo + 1);
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

for (const viewport of [
  { height: 720, width: 1280 },
  { height: 720, width: 390 },
] as const) {
  test(`shows Decide when needed and restores focus after its final review at ${viewport.width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    const browserErrors = collectBrowserErrors(page);
    const requestCount = await installReadyCompanion(page, (_turn, request) => {
      const activeHandle = request.observation.documentGraph?.activeHandle;
      if (!activeHandle) throw new Error('Active layer handle unavailable.');
      return {
        args: { layer: activeHandle, opacityBps: 5_000 },
        kind: 'tool-call',
        tool: 'gimpshop.set_layer_properties',
      };
    });
    await openAgentRun(page, `UX18 Decision region ${viewport.width}px`, 'compact-raster');

    const workspace = page.getByRole('region', {
      exact: true,
      name: 'Interactive Agent Run',
    });
    const decision = workspace.locator('[data-agent-run-region="decision"]');
    const streamHeading = page.getByRole('heading', {
      exact: true,
      name: 'Watch',
    });
    await expect(decision).toHaveCount(0);
    await expect(streamHeading).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`ux18-${viewport.width}-initial.png`),
      fullPage: true,
    });

    const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
    const goalText = 'Set the active layer opacity to 50%.';
    await goal.fill(goalText);
    await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
    await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
    await primaryAgentAction(workspace).click();

    const proposalDetails = workspace.locator(
      '[aria-label="Exact proposal review details"]',
    );
    const proposalHeading = proposalDetails.getByRole('heading');
    await expect(proposalDetails).toBeVisible();
    await expect(proposalHeading).toBeFocused();
    await expect(decision).toBeVisible();
    const reviewStatus = workspace.locator(
      '[data-agent-run-status-code="proposal-review-ready"]',
    );
    await expect(reviewStatus).toBeVisible();
    await expect(reviewStatus).toHaveAttribute('data-agent-run-stage', 'paused');
    await expect(reviewStatus).toContainText(STATUS_COPY['proposal-review-ready']);
    await expect(reviewStatus).not.toContainText(STATUS_COPY['provider-turn-requested']);
    await expect(workspace.locator('#agent-run-run-detail')).toHaveText(
      AGENT_RUN_STREAM_COPY.proposalReviewWayfinder,
    );
    await page.screenshot({
      path: testInfo.outputPath(`ux20-${viewport.width}-guidance.png`),
      fullPage: true,
    });
    const beforeNavigation = await editorMutationState(page);
    const requestsBeforeNavigation = requestCount();
    const wayfinder = primaryAgentAction(workspace);
    await expect(wayfinder).toHaveAccessibleName('Go to Proposal Review ↓');
    await expect(wayfinder).toHaveAttribute('aria-describedby', 'agent-run-run-detail');
    await streamHeading.focus();
    await wayfinder.click();
    await expect(proposalHeading).toBeFocused();
    await expect(proposalHeading).toBeInViewport();
    await expect(decision.getByRole('button', { exact: true, name: 'Approve' })).toBeVisible();
    await expect(decision.getByRole('button', { exact: true, name: 'Start Over' })).toBeVisible();
    expect(requestCount()).toBe(requestsBeforeNavigation);
    expect(await editorMutationState(page)).toEqual(beforeNavigation);
    await page.screenshot({
      path: testInfo.outputPath(`ux18-${viewport.width}-review.png`),
      fullPage: true,
    });

    const prepare = workspace.getByRole('button', { name: 'Prepare Exact Preview' });
    const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
    for (const gesture of ['pointer', 'keyboard'] as const) {
      if (gesture === 'keyboard') {
        await prepare.click();
        await expect(consent).toBeVisible();
        await expect(consent).not.toBeChecked();
        await consent.check();
        await primaryAgentAction(workspace).click();
        await expect(proposalHeading).toBeFocused();
      }
      const beforeStartOver = await editorMutationState(page);
      const requestsBeforeStartOver = requestCount();
      if (gesture === 'pointer') {
        await decision.getByRole('button', { exact: true, name: 'Start Over' }).click();
      } else {
        await page.keyboard.press('Alt+R');
      }
      await expect(decision).toHaveCount(0);
      await expect(goal).toHaveValue(goalText);
      await expect(goal).toBeEditable();
      await expect(goal).toBeFocused();
      await expect(goal).toBeInViewport({ ratio: 1 });
      await expect(workspace.locator('label[for="agent-run-goal"]')).toBeInViewport({ ratio: 1 });
      await expect(prepare).toBeVisible();
      await expect(prepare).toBeEnabled();
      await expect(prepare).toBeInViewport({ ratio: 1 });
      expect(await workspace.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await expect(consent).toHaveCount(0);
      expect(requestCount()).toBe(requestsBeforeStartOver);
      expect(await editorMutationState(page)).toEqual(beforeStartOver);
      await page.screenshot({
        path: testInfo.outputPath(`ux21-${viewport.width}-${gesture}-start-over.png`),
        fullPage: true,
      });
    }

    // A reviewed segment ends at the first applied result. Start a fresh
    // segment to prove that the terminal receipt keeps Decide mounted, using
    // the real shell ledger because its receipt list is portalled there.
    await prepare.click();
    await expect(consent).not.toBeChecked();
    await consent.check();
    await primaryAgentAction(workspace).click();
    await expect(proposalDetails).toBeVisible();
    await expect(proposalHeading).toBeFocused();
    await approvePendingAgentProposal(page, workspace);
    await expect(
      workspace.getByRole('heading', {
        name: receiptHeading({ code: 'local-mutation-applied', outcome: 'ok', turn: 1 }),
      }),
    ).toBeVisible();
    const ledger = await openAgentRunLedger(page);
    await expect(
      ledger.getByRole('list', { name: 'Agent Run receipts' }),
    ).toBeVisible();
    await expect(
      ledger.getByRole('list', { name: 'Agent Run receipts' }).getByRole('listitem').filter({
        hasText: receiptHeading({ code: 'local-mutation-applied', outcome: 'ok', turn: 1 }),
      }),
    ).toHaveCount(1);
    await page.screenshot({
      path: testInfo.outputPath(`ux18-${viewport.width}-terminal-receipt.png`),
      fullPage: true,
    });
    await closeAgentRunLedger(page);
    await expect(decision).toBeVisible();
    expect(requestCount()).toBe(3);
    browserErrors.assertClean();
  });
}

test('keeps the settled profile recapture status visible at 390px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Compact procedure profile status');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  // OAS M4c (ruling 5c): the profile change a person can make is Project L
  // (the Procedure M choice is declared by a step list, not picked here).
  await workspace
    .getByTestId('agent-run-settings')
    .locator(':scope > summary')
    .click();
  await workspace.getByRole('button', { name: /Project L/u }).click();
  await expect(
    workspace.locator(
      '[data-agent-run-status-code="profile-changed-recapture-required"]',
    ),
  ).toContainText(
    STATUS_COPY['profile-changed-recapture-required'],
  );
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('revokes an imported procedure preview on exact-object replacement and does not resume it after reload', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Reviewed procedure replacement proof');

  let workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await openSteps(workspace);
  let procedure = workspace.getByRole('region', { name: 'Reviewed Procedure' });
  await procedure
    .getByRole('textbox', { name: 'Reviewed procedure JSON' })
    .fill(
      reviewedProcedureJson([
        {
          id: 'hide',
          title: 'Hide active layer',
          tool: 'gimpshop.set_layer_properties',
          target: 'active-layer',
          args: { visible: false },
        },
      ]),
    );
  await procedure
    .getByRole('button', { name: 'Review Imported Procedure' })
    .click();
  await procedure
    .getByRole('checkbox', {
      name: 'I acknowledge that mutations are local, review-gated, and undoable.',
    })
    .check();
  await procedure
    .getByRole('button', { name: 'Prepare Local Preview' })
    .click();
  await expect(
    procedure.getByRole('img', { name: 'Exact local procedure preview' }),
  ).toBeVisible();

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Reviewed procedure document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  await expect(
    procedure.getByRole('img', { name: 'Exact local procedure preview' }),
  ).toHaveCount(0);
  await expect(
    procedure.getByRole('button', { name: 'Run Until Next Review' }),
  ).toBeDisabled();
  await expect(procedure).toContainText(
    'The exact local preview is stale because the document object or revision changed.',
  );
  expect(requestCount()).toBe(0);

  await page.reload();
  await openAgentRun(page, 'Reviewed procedure reload proof');
  workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await openSteps(workspace);
  procedure = workspace.getByRole('region', { name: 'Reviewed Procedure' });
  await expect(
    procedure.getByRole('textbox', { name: 'Reviewed procedure JSON' }),
  ).toHaveValue('');
  await expect(procedure).toContainText(
    'Paste a reviewed procedure JSON. No data is sent to Gemini or saved to Jobs.',
  );
  await expect(
    procedure.getByRole('button', { name: 'Run Until Next Review' }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('delivers Show and Focus Automation Panel commands through a closed narrow Inspector drawer', async ({
  page,
}) => {
  // Regression spec for an IMP47-found dead handoff (IMP30 fallout): the
  // dock's `focus` handler hunted `#agent-run-goal`, which since IMP30 mounts
  // only inside the separate Agent workspace, so
  // `editor.window.focus-automation-panel` promised a focus it could no
  // longer deliver. Fixed: `dispatchAutomationPanelCommand("focus")` opens
  // the Agent workspace (`openAgentWorkspace`), and the workspace's own
  // opening-focus handoff claims the goal field — at this width as the
  // agent's OWN sheet, never the Inspector drawer. "show" still names the
  // Automation panel and keeps its drawer behavior.
  const browserErrors = collectBrowserErrors(page);
  await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await page.setViewportSize({ height: 900, width: 699 });
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
    const api = (window as AgentAutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.createBlankDocument({
      height: 96,
      name: 'Narrow Automation command proof',
      width: 128,
    });
  });
  const restore = page.getByRole('dialog', { name: 'Restore previous tabs?' });
  if (await restore.isVisible())
    await restore.getByRole('button', { name: 'Discard' }).click();
  await page
    .getByText('Narrow Automation command proof', { exact: true })
    .click();

  const sheet = page.locator('[data-narrow-panel-sheet="open"]');
  const trigger = page.getByRole('button', { name: 'Open Inspector drawer' });
  await expect(sheet).toHaveCount(0);

  await page.evaluate(async () => {
    const panelDock = await import('/src/lib/shell/panelDock.ts');
    panelDock.dispatchAutomationPanelCommand('show');
  });
  await expect(sheet).toBeVisible();
  await expect(
    sheet.getByRole('button', { name: /^Collapse Automation panel\./ }),
  ).toHaveAttribute('aria-expanded', 'true');

  await sheet.getByRole('button', { name: 'Close Automation drawer' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await page.evaluate(async () => {
    const panelDock = await import('/src/lib/shell/panelDock.ts');
    panelDock.dispatchAutomationPanelCommand('focus');
  });
  // "focus" opens the dedicated Agent workspace — at 699 px its own sheet —
  // and hands focus to the goal field. The Inspector drawer stays closed:
  // the dock no longer hosts the field this command promises.
  const agentSheet = page.locator('[data-agent-workspace-sheet="open"]');
  await expect(agentSheet).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(agentSheet.getByLabel('Agent Run goal')).toBeFocused();
  browserErrors.assertClean();
});

test('guards a live paused Agent Run behind a confirmed, cost-stating close', async ({
  page,
}) => {
  // Regression spec for an IMP47-found honesty gap (IMP30 fallout): the
  // IMP30 shell unmounts `AgentRunWorkspace` when the workspace closes, so
  // one un-confirmed click on "Close the Agent workspace" silently discarded
  // a live paused run and its receipts — while "Clear Run & Receipts" states
  // that cost before taking it. Fixed: throughout every nonterminal stage the
  // Close control raises a confirm that states the cost ("discards this run,
  // its receipts, and its journal … applied edits … stay
  // undoable"); Keep Working preserves everything, Close & Discard Run takes
  // the stated cost, and a plain close with no live run stays one click.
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
  await page.setViewportSize({ height: 900, width: 699 });
  await openAgentRun(page, 'Narrow Agent Run preservation proof');

  // IMP30: at 699 px Agent Run presents as its own modal sheet, not the
  // narrow Inspector drawer.
  const sheet = page.locator('[data-agent-workspace-sheet="open"]');
  const workspace = sheet.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
  );
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  // IMP30 portals receipts out of the workspace region and into the shell's
  // Ledger drawer. Open that real destination before proving close preserves
  // it; a workspace-scoped locator cannot cross the portal's DOM boundary.
  const ledger = sheet.getByRole('region', { name: 'Run ledger' });
  const ledgerToggle = sheet.getByRole('button', { name: 'Ledger' });
  if ((await ledgerToggle.getAttribute('aria-expanded')) !== 'true')
    await ledgerToggle.click();
  await expect(ledger).toHaveAttribute('data-agent-workspace-ledger', 'open');
  await expect(
    ledger.getByRole('list', { name: 'Agent Run receipts' }),
  ).toBeVisible();

  const stateBeforeClose = await sheet.evaluate((element) => ({
    goal:
      element.querySelector<HTMLTextAreaElement>('#agent-run-goal')?.value ??
      null,
    receipts: element.querySelectorAll('[aria-label="Agent Run receipts"] li')
      .length,
    stage:
      element.querySelector<HTMLElement>('[data-agent-run-stage]')?.dataset
        .agentRunStage ?? null,
    turns: element.textContent?.match(/Turns \d+\/\d+/)?.[0] ?? null,
  }));
  expect(stateBeforeClose).toMatchObject({
    goal: 'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
    stage: 'paused',
    turns: `Turns 1/${AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns.toString()}`,
  });
  expect(stateBeforeClose.receipts).toBeGreaterThan(0);

  // The focused Close control opens a Radix tooltip. Its highest-layer Escape
  // ownership dismisses that help first and preserves the live run. Once the
  // tooltip is observably absent, a second Escape reaches the lazy live-run
  // guard, raises the cost-stating confirm, and discards nothing.
  const closeButton = sheet.getByRole('button', {
    name: 'Close the Agent workspace',
  });
  await closeButton.focus();
  const closeTooltip = page.getByRole('tooltip', {
    name: 'Close the Agent workspace',
  });
  await expect(closeTooltip).toBeVisible();
  await page.keyboard.press('Escape');
  const confirm = page.getByRole('alertdialog', {
    name: 'Close the Agent Workspace?',
  });
  await expect(closeTooltip).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  expect(
    await sheet.evaluate(
      (element) =>
        element.querySelectorAll('[aria-label="Agent Run receipts"] li').length,
    ),
  ).toBe(stateBeforeClose.receipts);

  await page.keyboard.press('Escape');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(
    'discards this run, its receipts, and its journal',
  );
  await expect(confirm).toContainText('stay undoable in History');
  await confirm.getByRole('button', { name: 'Keep Working' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    ledger.getByRole('list', { name: 'Agent Run receipts' }),
  ).toBeVisible();
  expect(
    await sheet.evaluate(
      (element) =>
        element.querySelectorAll('[aria-label="Agent Run receipts"] li').length,
    ),
  ).toBe(stateBeforeClose.receipts);

  // Confirming takes exactly the stated cost: the run is discarded, while
  // the applied edit stays committed and undoable in History.
  await closeButton.click();
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Close & Discard Run' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(
    page.getByRole('region', { exact: true, name: 'Interactive Agent Run' }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(async () => {
      const editor = await import('/src/state/editorStore.ts');
      const state = editor.useEditorStore.getState();
      return {
        effectTypes: state.document?.layers.flatMap((layer) =>
          layer.effects.map((effect) => effect.type),
        ),
        undoLabels: state.history.undoStack.map((command) => command.label),
      };
    }),
  ).toMatchObject({
    effectTypes: expect.arrayContaining(['brightness-contrast']),
    undoLabels: expect.arrayContaining([expect.stringMatching(/agent/i)]),
  });

  const canvas = page.locator('#canvas-workspace');
  await canvas.focus();
  await expect(canvas).toBeFocused();
  await canvas.hover();

  // A plain close with no live run stays one click: the reopened workspace
  // is idle, so Close needs no confirmation.
  await openLegacyAgentRunWorkspace(page);
  await expect(sheet).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Agent Run' })).toBeVisible();
  await sheet
    .getByRole('button', { name: 'Close the Agent workspace' })
    .click();
  await expect(confirm).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();

  // AX9 — the third door, end to end. Drive a fresh run to the consent
  // checkpoint after an applied edit — the boundary the safe-boundary
  // auto-save provably covers (see the "creates a fresh consent checkpoint"
  // spec below) and therefore the boundary where the shared writer predicate
  // lets Park be offered. Park it from the same confirm, find it waiting in
  // Jobs, continue it, and get exactly the goal sentence back as a draft:
  // idle posture, no preview, no consent. (At the applied-result and
  // proposal-review pauses the live turn still owns the run, so the writer
  // refuses and Park is honestly not offered there.)
  await installReadyCompanion(page, (turn) => {
    if (turn === 1 || turn === 2) {
      return {
        args: { steps: [{ action: 'denoise', type: 'apply-photo-action' }] },
        kind: 'tool-call',
        tool: 'gimpshop.apply_recipe',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  const parkedGoal = 'Reduce noise across the whole photo.';
  await openAgentRun(page, 'AX9 park and resume proof');
  const parkedSheet = page.locator('[data-agent-workspace-sheet="open"]');
  const parkedWorkspace = parkedSheet.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await parkedWorkspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill(parkedGoal);
  await parkedWorkspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await parkedWorkspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(parkedWorkspace).click();
  await approvePendingAgentProposal(page, parkedWorkspace);
  await expect(
    parkedWorkspace.getByRole('button', { name: 'Review & Continue' }),
  ).toBeVisible();
  // The auto-save signal: this pause is a real safe boundary, so Park can be.
  await expect(parkedWorkspace).toContainText(
    CHECKPOINT_STATUS_COPY['checkpoint-saved'],
  );

  await parkedSheet
    .getByRole('button', { name: 'Close the Agent workspace' })
    .click();
  await expect(confirm).toBeVisible();
  // The two pinned cost clauses survive on the three-door body verbatim.
  await expect(confirm).toContainText(
    'discards this run, its receipts, and its journal',
  );
  await expect(confirm).toContainText('stay undoable in History');
  await confirm.getByRole('button', { name: 'Park Run & Close' }).click();
  await expect(parkedSheet).toHaveCount(0);

  // The parked run waits in Jobs under waiting-on-you words, newest first.
  await page.setViewportSize({ height: 900, width: 1280 });
  await page.getByRole('button', { name: /Open automation jobs/u }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  await expect(
    jobs.getByText(/Waiting on you\. This run stopped at a safe point/).first(),
  ).toBeVisible();
  const continueParked = jobs
    .getByRole('button', { name: 'Open Recovery in Agent Run' })
    .first();
  await expect(continueParked).toBeVisible();
  await continueParked.click();
  await expect(jobs).toHaveCount(0);

  // Mounting the workspace drains the recovery locator: the parked goal
  // comes back as a draft and nothing else does.
  await openLegacyAgentRunWorkspace(page);
  const reopened = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await expect(reopened).toBeVisible();
  await expect(
    reopened.getByRole('textbox', { name: 'Agent Run goal' }),
  ).toHaveValue(parkedGoal);
  await expect(reopened).toContainText(
    'Only your own goal text, saved on this device',
  );
  // Idle posture, stated twice: no nonterminal stage attribute anywhere (the
  // idle status panel may legitimately be hidden once the companion probe
  // settles), and the primary action is back to square one.
  await expect(
    reopened.locator('[data-agent-run-stage]:not([data-agent-run-stage="idle"])'),
  ).toHaveCount(0);
  await expect(primaryAgentAction(reopened)).toHaveAccessibleName(
    'Prepare Exact Preview',
  );
  await expect(
    reopened.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toHaveCount(0);
  await expect(
    reopened.getByTestId('agent-run-interactive-s-consent'),
  ).toHaveCount(0);
  browserErrors.assertClean();
});

test('rejects a same-ID same-revision document replacement after exact preview review', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Agent Run exact-object proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Inspect the active photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error('Agent Run document unavailable.');
    editor.useEditorStore.setState({ document: { ...current } });
  });
  // Replacing the exact Document object invalidates the reviewed preview. The
  // inspector stays mounted, but the stale consent and dispatch authority are
  // gone before an old request could be sent.
  await expect(consent).toHaveCount(0);
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toHaveCount(0);
  await expect(primaryAgentAction(workspace)).toHaveAccessibleName(
    'Prepare Exact Preview',
  );
  await expect(primaryAgentAction(workspace)).toBeEnabled();
  await expect(
    workspace.getByRole('button', { name: 'Ask Gemini For A Proposal' }),
  ).toHaveCount(0);
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});

test('revokes checked preview consent synchronously while a replacement capture is deferred', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openAgentRun(page, 'Agent Run deferred preview proof');

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await goal.fill('Inspect the active photo.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await consent.check();

  await page.evaluate(() => {
    const original = OffscreenCanvas.prototype.convertToBlob;
    let holdNextPng = true;
    let release: (() => void) | null = null;
    OffscreenCanvas.prototype.convertToBlob =
      function deferredAgentPreviewEncode(
        options?: ImageEncodeOptions,
      ): Promise<Blob> {
        const encoded = original.call(this, options);
        if (!holdNextPng || options?.type !== 'image/png') return encoded;
        holdNextPng = false;
        return new Promise<Blob>((resolve, reject) => {
          release = () => {
            void encoded.then(resolve, reject);
          };
        });
      };
    (
      window as Window & { releaseDeferredAgentPreview?: () => void }
    ).releaseDeferredAgentPreview = () => release?.();
  });

  await workspace
    .getByRole('button', { name: 'Refresh Exact Preview' })
    .click();
  await expect(consent).toHaveCount(0);
  await expect(primaryAgentAction(workspace)).toBeDisabled();
  expect(requestCount()).toBe(0);

  await page.evaluate(() =>
    (
      window as Window & { releaseDeferredAgentPreview?: () => void }
    ).releaseDeferredAgentPreview?.(),
  );
  const freshConsent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(freshConsent).toBeVisible();
  await freshConsent.check();
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('returns latest-first bounded numeric inspection receipts to the next Gemini turns without mutating', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const receivedReads: AgentRequest['readResults'][] = [];
  // Serial turn gate (see "pauses before a turn-eight visual check"): instant
  // consecutive read cards swap in place with no unmount gap, so hold every
  // follow-on response until the test releases it — a real signal — to keep
  // the one-use disappearing-Approve contract observable.
  let releaseHeldTurn: (() => void) | null = null;
  const requestCount = await installReadyCompanion(page, async (turn, request) => {
    receivedReads.push(request.readResults);
    if (turn >= 2) {
      await new Promise<void>((resolve) => {
        releaseHeldTurn = resolve;
      });
    }
    if (turn === 1 || turn === 2) {
      return {
        args: { metrics: ['contrast'], scope: 'document' },
        kind: 'tool-call',
        tool: 'gimpshop.inspect_image',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  const releaseNextHeldTurn = async (): Promise<void> => {
    await expect.poll(() => releaseHeldTurn !== null).toBe(true);
    const release = releaseHeldTurn;
    releaseHeldTurn = null;
    release?.();
  };
  await openAgentRun(page, 'Agent Run bounded inspection proof', 'compact-raster');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });

  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Inspect the overall image contrast before deciding whether any adjustment is needed.',
  );
  await releaseNextHeldTurn();
  await approvePendingAgentProposal(page, workspace);
  await releaseNextHeldTurn();
  await approvePendingAgentProposal(page, workspace);

  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(3);
  expect(receivedReads[0]).toEqual([]);
  expect(receivedReads[1]).toHaveLength(1);
  expect(receivedReads[2]).toHaveLength(2);
  expect(receivedReads[2]?.map((entry) => entry.actionId)).toEqual([
    'browser-action-2',
    'browser-action-1',
  ]);
  for (const entry of receivedReads[2] ?? []) {
    expect(entry.documentRevision).toBe(1);
    expect(entry.observationDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(entry.result.scope).toBe('document');
    expect(entry.result.metrics).toHaveProperty('contrast');
    expect(JSON.stringify(entry)).not.toContain('data');
  }
  const history = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().history.undoStack.length;
  });
  expect(history).toBe(0);
  browserErrors.assertClean();
});

test('reads a bounded rect through the mounted Canvas and preserves document history', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requests: AgentRequest[] = [];
  // Serial turn gate (see "pauses before a turn-eight visual check"): the
  // follow-on finish card otherwise swaps in place of the read card with no
  // unmount gap, racing the one-use disappearing-Approve contract.
  let releaseHeldTurn: (() => void) | null = null;
  const requestCount = await installReadyCompanion(page, async (turn, request) => {
    requests.push(request);
    if (turn >= 2) {
      await new Promise<void>((resolve) => {
        releaseHeldTurn = resolve;
      });
    }
    if (turn === 1) {
      return {
        args: {
          metrics: ['channel-means', 'contrast'],
          rect: { height: 24, width: 32, x: 8, y: 8 },
          scope: 'rect',
        },
        kind: 'tool-call',
        tool: 'gimpshop.inspect_rect',
      };
    }
    return { kind: 'finish', outcomeCode: 'completed' };
  });
  const releaseNextHeldTurn = async (): Promise<void> => {
    await expect.poll(() => releaseHeldTurn !== null).toBe(true);
    const release = releaseHeldTurn;
    releaseHeldTurn = null;
    release?.();
  };
  await openAgentRun(page, 'Agent Run mounted rect inspection proof', 'compact-raster');
  const before = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Inspect the bounded rectangle at x 8 y 8 with width 32 and height 24 before deciding whether any edit is needed.',
  );
  await releaseNextHeldTurn();
  await approvePendingAgentProposal(page, workspace);
  await expect(workspace).toContainText(
    AGENT_COMPLETED_STATUS_COPY,
  );
  expect(requestCount()).toBe(2);
  expect(requests[1]?.readResults).toHaveLength(1);
  const read = requests[1]?.readResults?.[0];
  expect(read?.result.scope).toBe('rect');
  expect(read?.result.metrics).toHaveProperty('channel-means');
  expect(read?.result.metrics).toHaveProperty('contrast');
  expect(JSON.stringify(read)).not.toContain('data');
  const after = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  expect(after).toEqual(before);
  browserErrors.assertClean();
});

test('routes a provider rectangle selection to Local Region Review without mutating selection', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: {
      disposition: 'local-region-review-required',
      rect: { height: 24, width: 32, x: 8, y: 8 },
      version: 'agent-select-rect-v2',
    },
    kind: 'tool-call',
    tool: 'gimpshop.select_rect',
  }));
  await openAgentRun(page, 'Agent Run spatial selection review proof', 'compact-raster');
  const before = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Select the rectangle at x 8 y 8 with width 32 and height 24 for a local region review.',
  );
  /*
    OAS M4c (ruling 5b) — the reviewed run does not stop at a "Continue in
    Local Region Review" affordance: it pauses in place into M2's region pause,
    the same way a task run does, with the provider's rectangle riding along
    as display-only advice. The run is not settled and nothing else is sent.
  */
  const local = page.getByRole('region', { name: 'Local Region Treatment' });
  await expect(local).toBeVisible();
  await expect(workspace).toHaveCount(0);
  await expect(local).toContainText('Target 1 of 1');
  expect(requestCount()).toBe(1);
  const after = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  expect(after).toEqual(before);
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expect(local.getByLabel('Agent Suggested Region')).toContainText(
    'Agent suggestion: x 8, y 8, width 32, height 24.',
  );
  await expect(local.getByLabel('Agent Suggested Region')).toContainText(
    'display-only advice, not a selection, mask, treatment, approval, or execution authority.',
  );
  const beforeAdd = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  await expect(
    local.getByRole('heading', { name: 'Regions (0/8)' }),
  ).toBeVisible();
  await local.getByRole('button', { name: 'Add Suggested Region' }).click();
  await expect(
    local.getByRole('heading', { name: 'Regions (1/8)' }),
  ).toBeVisible();
  const afterAdd = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  expect(afterAdd).toEqual(beforeAdd);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    local.getByRole('button', { name: 'Add Suggested Region' }),
  ).toHaveCount(0);
  await expect(
    local.getByRole('radio', { name: /Regional Blur/ }),
  ).toBeVisible();
  expect(
    await page
      .locator('html')
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await local.getByRole('radio', { name: /Regional Blur/ }).check();
  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expect(
    local.getByAltText('Reviewed local treatment result'),
  ).toBeVisible();
  await local.getByRole('button', { name: 'Approve Result' }).click();
  await expect(local).toContainText(
    'Result approved. Download the reviewed copy when ready.',
  );
  const approvedState = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  const undoneState = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision ?? null,
      selection: state.document?.selection ?? null,
    };
  });
  expect(undoneState).toEqual(approvedState);
  await expect(local).not.toContainText('Automation Jobs');
  // Finish the lane (the one target is skipped after its review), then settle
  // the pause: it returns to the same run, still paused where the rectangle
  // left it, and no turn was spent by the pause.
  await local.getByRole('button', { name: 'Skip Target', exact: true }).click();
  const skipConfirm = page.getByRole('alertdialog', { name: 'Skip This Target?' });
  await expect(skipConfirm).toBeVisible();
  await skipConfirm.getByRole('button', { name: 'Skip Target', exact: true }).click();
  await expect(page.getByText(/Local review complete/u)).toBeVisible();
  await page.getByRole('button', { name: 'Return to This Run', exact: true }).click();
  await expect(page.getByText(/Local review complete/u)).toHaveCount(0);
  await expect(workspace).toBeVisible();
  await expect(workspace).toContainText(
    STATUS_COPY['local-region-review-settled'],
  );
  expect(requestCount()).toBe(1);
  browserErrors.assertClean();
});

test('adds one explicit non-destructive adjustment and pauses on an unchecked fresh preview', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const providerRequests: AgentRequest[] = [];
  const requestCount = await installReadyCompanion(page, (_turn, request) => {
    providerRequests.push(request);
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
  await openAgentRun(page, 'Agent Run adjustment checkpoint proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);

  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Apply a brightness contrast adjustment to the overall photo with contrast 0.2.',
  );

  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  expect(requestCount()).toBe(1);
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    return {
      history: editor.useEditorStore.getState().history.undoStack.length,
      revision: document?.revision,
      effects:
        document?.layers.flatMap((layer) =>
          layer.effects.map((effect) => effect.type),
        ) ?? [],
    };
  });
  expect(state.history).toBe(1);
  expect(state.revision).toBe(2);
  expect(state.effects).toContain('brightness-contrast');

  await workspace.getByRole('button', { name: 'Undo' }).click();
  await expect(workspace).toContainText(
    STATUS_COPY['result-undone'],
  );
  // A prefix, not the whole sentence: a negative assertion gets weaker the
  // longer its needle, so this stays the shortest fragment unique to the
  // document-switch teardown.
  await expect(workspace).not.toContainText(
    ACTIVE_DOCUMENT_SWITCHED_PREFIX,
  );
  const revertedState = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const current = editor.useEditorStore.getState();
    return {
      effects:
        current.document?.layers.flatMap((layer) =>
          layer.effects.map((effect) => effect.type),
        ) ?? [],
      history: current.history.undoStack.length,
      revision: current.document?.revision,
    };
  });
  expect(revertedState).toEqual({ effects: [], history: 0, revision: 1 });
  await expect(
    workspace.locator(
      '[data-agent-run-stage="stopped"][data-agent-run-status-code="result-undone"]',
    ),
  ).toBeVisible();
  await expect(
    ledger.getByRole('list', { name: 'Full bounded Agent Run journal' }),
  ).toBeVisible();
  expect(requestCount()).toBe(1);

  await expectFreshPreviewRecapture(workspace);
  await primaryAgentAction(workspace).click();
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  await workspace.getByRole('checkbox', { name: AGENT_CONSENT }).check();
  await primaryAgentAction(workspace).click();
  await expect(
    workspace
      .getByRole('region', {
        exact: true,
        name: 'Agent Run Conversation',
      })
      .getByRole('button', { name: 'Approve' }),
  ).toBeVisible();

  expect(requestCount()).toBe(2);
  expect(providerRequests).toHaveLength(2);
  expect(providerRequests[1]?.runId).not.toBe(providerRequests[0]?.runId);
  expect(providerRequests[1]?.turn).toBe(1);
  expect(providerRequests[1]?.journal).toEqual([]);
  expect(providerRequests[1]?.readResults ?? []).toEqual([]);
  expect(providerRequests[1]?.checkpointDiffResults ?? []).toEqual([]);
  browserErrors.assertClean();
});

test('flips the layered sample active raster through the checked resource bridge and restores exact resources', async ({
  page,
}, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  let targetHandle = '';
  const providerRequests: AgentRequest[] = [];
  const requestCount = await installReadyCompanion(page, (turn, request) => {
    providerRequests.push(request);
    if (turn !== 1)
      throw new Error(
        'The raster flip fixture must stop after one provider turn.',
      );
    return {
      args: { layer: targetHandle, operation: 'flip-horizontal' },
      kind: 'tool-call',
      tool: 'gimpshop.transform_raster_layer',
    };
  });

  // The sample opens with its editable headline selected. Select a real,
  // visible raster layer before mounting Agent Run so the provider observes
  // the exact active opaque handle that the Canvas resource gateway resolves.
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const document = editor.useEditorStore.getState().document;
    const layer = document?.layers.find(
      (candidate) =>
        candidate.name === 'Hero glass card' && candidate.type === 'raster',
    );
    if (!layer) throw new Error('Layered sample hero raster unavailable.');
    editor.useEditorStore.getState().setActiveLayer(layer.id);
    editor.useEditorStore.getState().setExperienceMode('pro');
  });
  await settleRender(page);
  // IMP30: the workspace opens from the top bar, not the dock accordion.
  await openLegacyAgentRunWorkspace(page);
  await expect(
    page.getByRole('region', { exact: true, name: 'Interactive Agent Run' }),
  ).toBeVisible();

  const localPreflight = await page.evaluate(async () => {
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
        gimpshopAutomation?: { getStatus: () => Record<string, unknown> };
      }
    ).gimpshopAutomation;
    if (!document || !api)
      throw new Error('Agent Run raster preflight unavailable.');
    const activeLayer = document.layers.find(
      (layer) => layer.id === document.activeLayerId,
    );
    if (!activeLayer || activeLayer.type !== 'raster')
      throw new Error('Active sample layer is not raster.');
    const graph = await graphModule.buildAgentDocumentGraphV1(document);
    if (!graph?.activeHandle)
      throw new Error('Active raster handle unavailable.');
    const status = api.getStatus() as never;
    const observation = await observationModule.buildAgentObservationV1(
      status,
      [],
      undefined,
      graph,
    );
    const call = {
      arguments: { layer: graph.activeHandle, operation: 'flip-horizontal' },
      name: 'gimpshop.transform_raster_layer',
    };
    return {
      activeHandle: graph.activeHandle,
      activeLayerType: activeLayer.type,
      observationParses:
        protocolModule.parseAgentObservationV1(observation) !== null,
      policy: policyModule.classifyAgentExecutionCall(call, {
        activeLayerHandle: graph.activeHandle,
        basedOnStatus: status,
        goal: 'Flip the active layer horizontally.',
        status,
      }),
    };
  });
  expect(localPreflight).toMatchObject({
    activeHandle: expect.stringMatching(/^layer-/),
    activeLayerType: 'raster',
    observationParses: true,
    policy: {
      code: 'allowed_raster_transform',
      disposition: 'reversible-recipe-auto-executable',
    },
  });
  targetHandle = localPreflight.activeHandle;

  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  // This spec compares canvas pixels across the run, so the drawer is opened
  // only around the ledger assertions below and closed again before the next
  // capture; see closeAgentRunLedger.
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Flip the active layer horizontally.');
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  const consent = workspace.getByRole('checkbox', { name: AGENT_CONSENT });
  await consent.check();

  await page.evaluate(async () => {
    const compositorModule = await import('/src/engine/Compositor.ts');
    const prototype = compositorModule.Compositor.prototype;
    const capture = prototype.captureLayerResourceSnapshot;
    const restore = prototype.restoreLayerResourceSnapshotChecked;
    const evidence: { captures: unknown[]; restores: unknown[] } = {
      captures: [],
      restores: [],
    };
    prototype.captureLayerResourceSnapshot =
      function captureAgentRasterEvidence(layerId, maxBytes) {
        const snapshot = capture.call(this, layerId, maxBytes);
        if (snapshot) evidence.captures.push(snapshot);
        return snapshot;
      };
    prototype.restoreLayerResourceSnapshotChecked =
      function restoreAgentRasterEvidence(snapshot, maxBytes) {
        evidence.restores.push(snapshot);
        return restore.call(this, snapshot, maxBytes);
      };
    Object.defineProperty(window, '__agentRasterEvidence', {
      configurable: true,
      value: evidence,
    });
  });

  await settleRender(page);
  const before = await canvasArtifact(page, testInfo, 'agent-raster-before');
  await primaryAgentAction(workspace).click();
  await approvePendingAgentProposal(page, workspace);
  const ledger = await openAgentRunLedger(page);

  await expect(ledger).toContainText(
    'Flipped the active raster layer horizontally. Undo is available.',
  );
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  await expect(consent).not.toBeChecked();
  expect(requestCount()).toBe(1);
  expect(providerRequests).toHaveLength(1);
  const providerGraph = providerRequests[0]?.observation.documentGraph;
  expect(providerGraph).toMatchObject({ activeHandle: targetHandle });
  for (const layer of providerGraph?.layers ?? []) {
    expect(Object.keys(layer)).not.toContain('id');
    expect(Object.keys(layer)).toContain('handle');
  }

  const committed = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      labels: state.history.undoStack.map((command) => command.label),
      redo: state.history.redoStack.length,
      revision: state.document?.revision,
    };
  });
  expect(committed).toEqual({
    history: 1,
    labels: ['Agent Flip Horizontal'],
    redo: 0,
    revision: 2,
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await ledger.getByRole('button', { name: 'Copy Run Receipt' }).click();
  const receiptValue = JSON.parse(
    await page.evaluate(() => navigator.clipboard.readText()),
  ) as unknown;
  const terminalStatus =
    receiptValue &&
    typeof receiptValue === 'object' &&
    !Array.isArray(receiptValue) &&
    'terminal' in receiptValue &&
    receiptValue.terminal &&
    typeof receiptValue.terminal === 'object' &&
    !Array.isArray(receiptValue.terminal) &&
    'status' in receiptValue.terminal &&
    typeof receiptValue.terminal.status === 'string'
      ? receiptValue.terminal.status
      : null;
  expect(terminalStatus).toBe(
    await workspace
      .locator('[data-agent-run-status-code]')
      .getAttribute('data-agent-run-status-code'),
  );
  expect(scoreLiveAgentReceipt(receiptValue)).toEqual({
    clean: true,
    mutationAuthority: 1,
    mutationCount: 1,
    visualCount: 2,
  });

  await closeAgentRunLedger(page);
  await settleRender(page);
  const after = await canvasArtifact(page, testInfo, 'agent-raster-after');
  const beforeCompositePixelHash = sha256(before.pixels);
  const afterCompositePixelHash = sha256(after.pixels);
  expect(afterCompositePixelHash).not.toBe(beforeCompositePixelHash);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
  });
  await settleRender(page);
  const undone = await canvasArtifact(page, testInfo, 'agent-raster-undo');
  expectCanvasArtifactsEqual(undone, before, {
    maxChannelDelta: 2,
    maxChangedPixelRatio: 0.001,
  });

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().redo();
  });
  await settleRender(page);
  const redone = await canvasArtifact(page, testInfo, 'agent-raster-redo');
  expectCanvasArtifactsEqual(redone, after, {
    maxChannelDelta: 2,
    maxChangedPixelRatio: 0.001,
  });

  const resourceEvidence = await page.evaluate(() => {
    const evidence = (
      window as Window & {
        __agentRasterEvidence?: { captures: unknown[]; restores: unknown[] };
      }
    ).__agentRasterEvidence;
    if (!evidence) throw new Error('Raster resource evidence unavailable.');
    const byteView = (value: unknown): Uint8Array | null => {
      if (value instanceof ArrayBuffer) return new Uint8Array(value);
      if (ArrayBuffer.isView(value))
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      return null;
    };
    const bytesEqual = (left: unknown, right: unknown): boolean => {
      const a = byteView(left);
      const b = byteView(right);
      if (!a || !b || a.byteLength !== b.byteLength) return false;
      for (let index = 0; index < a.length; index += 1)
        if (a[index] !== b[index]) return false;
      return true;
    };
    const snapshotEqual = (left: unknown, right: unknown): boolean => {
      if (
        !left ||
        !right ||
        typeof left !== 'object' ||
        typeof right !== 'object'
      )
        return false;
      const a = left as {
        source?: {
          width?: number;
          height?: number;
          storage?: string;
          data?: ArrayBufferView;
        };
        mask?: {
          width?: number;
          height?: number;
          storage?: string;
          data?: ArrayBufferView;
        } | null;
      };
      const b = right as {
        source?: {
          width?: number;
          height?: number;
          storage?: string;
          data?: ArrayBufferView;
        };
        mask?: {
          width?: number;
          height?: number;
          storage?: string;
          data?: ArrayBufferView;
        } | null;
      };
      const source = a.source;
      const expected = b.source;
      if (
        !source ||
        !expected ||
        source.width !== expected.width ||
        source.height !== expected.height ||
        source.storage !== expected.storage ||
        !source.data ||
        !expected.data
      )
        return false;
      if (!bytesEqual(source.data.buffer, expected.data.buffer)) return false;
      if (a.mask === null || b.mask === null) return a.mask === b.mask;
      return (
        !!a.mask &&
        !!b.mask &&
        a.mask.width === b.mask.width &&
        a.mask.height === b.mask.height &&
        a.mask.storage === b.mask.storage &&
        !!a.mask.data &&
        !!b.mask.data &&
        bytesEqual(a.mask.data.buffer, b.mask.data.buffer)
      );
    };
    return {
      captureCount: evidence.captures.length,
      restoreCount: evidence.restores.length,
      sourceAndAfterDiffer: !snapshotEqual(
        evidence.captures[0],
        evidence.captures[1],
      ),
      undoRestoresSource: snapshotEqual(
        evidence.restores[0],
        evidence.captures[0],
      ),
      redoRestoresAfter: snapshotEqual(
        evidence.restores[1],
        evidence.captures[1],
      ),
    };
  });
  expect(resourceEvidence.captureCount).toBeGreaterThanOrEqual(2);
  expect(resourceEvidence).toMatchObject({
    restoreCount: 2,
    sourceAndAfterDiffer: true,
    undoRestoresSource: true,
    redoRestoresAfter: true,
  });
  browserErrors.assertClean();
});

test('adds a visible text layer through the local WebGL bridge with one undoable edit', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    args: { content: 'Agent Text Proof' },
    kind: 'tool-call',
    tool: 'gimpshop.add_text_layer',
  }));
  await openAgentRun(page, 'Agent Run text layer proof');
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  const ledger = await openAgentRunLedger(page);

  await prepareAndRunProviderGoal(
    page,
    workspace,
    'Add a text layer “Agent Text Proof”.',
  );

  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await expect(ledger).toContainText(
    STATUS_COPY['visual-check-required'],
  );
  await expect(
    workspace.getByRole('checkbox', { name: AGENT_CONSENT }),
  ).not.toBeChecked();
  expect(requestCount()).toBe(1);
  const committed = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision,
      text:
        state.document?.layers
          .filter((layer) => layer.text)
          .map((layer) => ({
            content: layer.text?.content,
            visible: layer.visible,
          })) ?? [],
    };
  });
  expect(committed).toEqual({
    history: 1,
    revision: 2,
    text: [{ content: 'Agent Text Proof', visible: true }],
  });

  const restored = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
    const afterUndo = editor.useEditorStore.getState();
    const undoTextCount =
      afterUndo.document?.layers.filter((layer) => layer.text).length ?? 0;
    editor.useEditorStore.getState().redo();
    const afterRedo = editor.useEditorStore.getState();
    return {
      redoHistory: afterRedo.history.redoStack.length,
      redoText:
        afterRedo.document?.layers
          .filter((layer) => layer.text)
          .map((layer) => layer.text?.content) ?? [],
      undoHistory: afterUndo.history.undoStack.length,
      undoTextCount,
    };
  });
  expect(restored).toEqual({
    redoHistory: 0,
    redoText: ['Agent Text Proof'],
    undoHistory: 0,
    undoTextCount: 0,
  });
  browserErrors.assertClean();
});
