import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  agentProposalParameterLabel,
  agentProposalScalarValue,
} from '@/ui/automation/agentRun/agentProposalHumanization';
import { PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1 } from '@/ui/automation/agentRun/proposal/proposalConfidence';
import { AGENT_RUN_STREAM_COPY } from '@/ui/automation/agentRun/run/agentRunStreamCopy';
import {
  AGENT_CANVAS_REPLY_RESHOW_COPY,
  AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
  AGENT_LOOK_MARKS_PEEK_SUMMARY_COPY,
} from '@/ui/automation/agentRun/workspace/copy';
import {
  collectBrowserErrors,
  getStatus,
  openFreshEditor,
  openLayeredSample,
  openLegacyAgentRunWorkspace,
} from './helpers';
import {
  approvePendingAgentProposal,
  installReadyCompanion,
  primaryAgentAction,
} from './agent-run-support';

async function chooseLocalPlanner(workspace: Locator): Promise<void> {
  const source = workspace.getByTestId('agent-run-source-disclosure');
  await expect(source.locator("summary[aria-label^='Run source — ']")).toBeVisible();
  await source.locator("summary[aria-label^='Run source — ']").click();
  const localPlanner = workspace.getByTestId('agent-run-source-local-planner');
  await expect(localPlanner).toBeEnabled();
  await localPlanner.check();
  await expect(localPlanner).toBeChecked();
}

async function activeLayerState(page: Page): Promise<{
  activeLayerId: string | null;
  documentId: string | null;
  redo: number;
  revision: number | null;
  undo: number;
  visible: boolean | null;
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const active = state.document?.layers.find(
      (layer) => layer.id === state.document?.activeLayerId,
    );
    return {
      activeLayerId: state.document?.activeLayerId ?? null,
      documentId: state.document?.id ?? null,
      redo: state.history.redoStack.length,
      revision: state.document?.revision ?? null,
      undo: state.history.undoStack.length,
      visible: active?.visible ?? null,
    };
  });
}

test('reviews and commits a local active-layer visibility change on a phone before native Undo restores it', async ({
  page,
}, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  const requestCount = await installReadyCompanion(page, () => ({
    kind: 'finish',
    outcomeCode: 'completed',
  }));
  await openFreshEditor(page);
  await openLayeredSample(page);
  // The phone sheet covers the Layers tree, so establish the visible, unlocked
  // target in the desktop column before changing to the responsive seat.
  await page
    .getByRole('treegrid', { name: 'Layers' })
    .getByRole('row', { exact: true, name: 'Base gradient plate' })
    .click();
  await expect.poll(async () => (await getStatus(page)).activeLayer?.name).toBe(
    'Base gradient plate',
  );
  await page.setViewportSize({ height: 720, width: 390 });

  const before = await activeLayerState(page);
  expect(before.visible).toBe(true);

  await openLegacyAgentRunWorkspace(page);
  const workspace = page.getByRole('region', {
    exact: true,
    name: 'Interactive Agent Run',
  });
  await chooseLocalPlanner(workspace);
  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Turn the active layer off.');
  await expect(
    workspace
      .getByTestId('agent-run-goal-preflight')
      .locator('[data-preflight-verdict="likely-supported"]'),
  ).toBeVisible();
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await workspace.getByTestId('agent-run-interactive-s-consent').check();
  await primaryAgentAction(workspace).click();

  const peekSheet = page.locator('[data-agent-workspace-sheet="peek"]');
  await expect(peekSheet).toHaveCount(1);
  await page.locator('[data-agent-canvas-reply-back="true"]').click();
  await expect(peekSheet).toHaveCount(0);
  const details = workspace.getByRole('region', {
    name: 'Exact proposal review details',
  });
  await expect(details).toBeVisible();
  await expect(
    details.getByRole('heading', { name: 'Change Layer Properties' }),
  ).toBeFocused();
  const approve = workspace
    .getByRole('region', { exact: true, name: 'Agent Run Conversation' })
    .getByRole('button', { name: 'Approve' });
  await expect(approve).toBeInViewport();
  await expect(details).toContainText(
    `${agentProposalParameterLabel('visible')}: ${agentProposalScalarValue('visible', false)}`,
  );
  await details.scrollIntoViewIfNeeded();
  await expect(details).toBeInViewport();
  await expect(
    details.getByRole('heading', { name: 'Change Layer Properties' }),
  ).toBeInViewport();
  const confidence = workspace.getByTestId('agent-run-proposal-confidence');
  await expect(confidence).toHaveAttribute('data-band', 'mixed');
  await expect(confidence).toContainText(
    PROPOSAL_CONFIDENCE_EXACT_LOCAL_VISIBILITY_OUTCOME_COPY_V1,
  );
  // Visibility is a binary exact preview. It keeps the canvas hand-off and
  // review authority, but no continuous strength or fixed comparison controls.
  await expect(page.locator('[data-agent-proposal-strength-rail="true"]')).toHaveCount(0);
  await expect(page.locator('[data-agent-proposal-strength-notice="true"]')).toHaveCount(0);
  await expect(workspace.getByRole('button', { name: 'Compare Options' })).toHaveCount(0);
  await expect(workspace.getByRole('region', { name: 'Local proposal preview' })).toHaveCount(0);
  const canvasReplyControls = page.locator('[data-agent-canvas-reply-controls="true"]');
  await expect(canvasReplyControls).toHaveCount(1);
  await expect(canvasReplyControls.locator('[data-agent-canvas-reply-trigger="true"]'))
    .toHaveText(AGENT_CANVAS_REPLY_RESHOW_COPY);
  await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath('local-layer-visibility-review-phone.png'),
  });

  expect(await activeLayerState(page)).toEqual(before);
  expect(requestCount()).toBe(0);

  await approvePendingAgentProposal(page, workspace);
  await expect
    .poll(() => activeLayerState(page))
    .toEqual({
      activeLayerId: before.activeLayerId,
      documentId: before.documentId,
      redo: 0,
      revision: (before.revision ?? 0) + 1,
      undo: before.undo + 1,
      visible: false,
    });
  await expect(peekSheet).toHaveCount(1);
  const appliedControls = page.getByRole('region', {
    exact: true,
    name: 'Agent Preview Controls',
  });
  await expect(appliedControls).toContainText(AGENT_LOOK_MARKS_PEEK_SUMMARY_COPY);
  await appliedControls
    .getByRole('button', { exact: true, name: AGENT_CANVAS_REPLY_VERB_KEEP_COPY })
    .click();
  await expect(peekSheet).toHaveCount(0);
  expect(await activeLayerState(page)).toEqual({
    activeLayerId: before.activeLayerId,
    documentId: before.documentId,
    redo: 0,
    revision: (before.revision ?? 0) + 1,
    undo: before.undo + 1,
    visible: false,
  });
  const resultHeading = workspace.getByRole('heading', {
    name: AGENT_RUN_STREAM_COPY.reviewResult,
  });
  await expect(resultHeading).toBeVisible();
  await resultHeading.scrollIntoViewIfNeeded();
  await expect(resultHeading).toBeInViewport();
  await page.screenshot({
    fullPage: true,
    path: testInfo.outputPath('local-layer-visibility-result-phone.png'),
  });
  await workspace.getByRole('button', { name: 'Stop' }).click();
  await expect(workspace.locator('[data-agent-run-stage="stopped"]')).toBeVisible();
  expect(await activeLayerState(page)).toEqual({
    activeLayerId: before.activeLayerId,
    documentId: before.documentId,
    redo: 0,
    revision: (before.revision ?? 0) + 1,
    undo: before.undo + 1,
    visible: false,
  });
  const restored = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
    const state = editor.useEditorStore.getState();
    const active = state.document?.layers.find(
      (layer) => layer.id === state.document?.activeLayerId,
    );
    return {
      activeLayerId: state.document?.activeLayerId ?? null,
      documentId: state.document?.id ?? null,
      redo: state.history.redoStack.length,
      revision: state.document?.revision ?? null,
      undo: state.history.undoStack.length,
      visible: active?.visible ?? null,
    };
  });
  expect(restored).toEqual({
    activeLayerId: before.activeLayerId,
    documentId: before.documentId,
    redo: before.redo + 1,
    revision: before.revision,
    undo: before.undo,
    visible: true,
  });
  expect(requestCount()).toBe(0);
  browserErrors.assertClean();
});
