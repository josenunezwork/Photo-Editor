import { copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { expect, test, type Page, type Request } from '@playwright/test';

import {
  canonicalScreenshotNames,
  type CanonicalScreenshotName,
} from '../../scripts/docs-screenshot-manifest';

import {
  assertNoViewportOverflow,
  collectBrowserErrors,
  getStatus,
  libraryApi,
  openFreshEditor,
  openLayeredSample,
  settleRender,
} from './helpers';

const screenshotDirectory = resolve('docs/screenshots');
async function capture(page: Page, directory: string, name: CanonicalScreenshotName): Promise<void> {
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0, { timeout: 3_000 });
  await settleRender(page);
  await page.screenshot({
    animations: 'disabled',
    caret: 'hide',
    fullPage: false,
    path: resolve(directory, name),
    quality: 90,
    type: 'jpeg',
  });
}

async function promoteCaptures(directory: string): Promise<void> {
  await mkdir(screenshotDirectory, { recursive: true });

  // Canonical files remain untouched until every browser assertion and every
  // staged capture has succeeded. A late scenario failure can therefore never
  // leave a half-refreshed documentation set in the worktree.
  for (const name of canonicalScreenshotNames) {
    await copyFile(resolve(directory, name), resolve(screenshotDirectory, name));
  }
}

async function setCanvasZoom(page: Page, percent: number): Promise<void> {
  const input = page.getByRole('textbox', { name: 'Canvas zoom percentage' });
  await input.fill(percent.toString());
  await input.press('Enter');
  await expect(input).toHaveValue(percent.toString());
  await settleRender(page);
}

test('refresh the canonical documentation screenshots', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  const stagedScreenshotDirectory = testInfo.outputPath('canonical-screenshots');
  await mkdir(stagedScreenshotDirectory, { recursive: true });
  await openFreshEditor(page);
  await expect(page.locator('[data-hub-section="start"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open the layered sample document' })).toBeVisible();
  await settleRender(page);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'project-hub.jpg');

  await openLayeredSample(page);
  await setCanvasZoom(page, 47);
  await expect(page.getByText('Opened layered sample project', { exact: true })).toBeHidden({ timeout: 8_000 });
  await expect.poll(async () => (await getStatus(page)).activeLayer?.name).toBe('Editable headline text');
  const baselineRevision = (await getStatus(page)).document?.revision;
  expect(baselineRevision).toBeGreaterThanOrEqual(0);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await expect(page.locator('[data-essential-focus-dock="true"]')).toBeVisible();
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'essentials-workspace.jpg');

  await page.getByRole('button', { name: /^Open command center,/ }).click();
  const commandCenter = page.getByRole('dialog', { name: 'What do you want to do?', exact: true });
  await expect(commandCenter).toBeVisible();
  await expect(page.locator('[data-command-center-home="true"]')).toBeVisible();
  await expect(commandCenter.getByRole('button', { name: /^Run suggested action Focus Inspector Panel\./ })).toBeVisible();
  await expect(commandCenter.getByRole('button', { name: /^Run suggested action Fit Text to Canvas\./ })).toBeVisible();
  await expect(commandCenter.getByRole('button', { name: /^Run suggested action Center Text in Canvas\./ })).toBeVisible();
  await settleRender(page);
  await capture(page, stagedScreenshotDirectory, 'command-center.jpg');
  await page.keyboard.press('Escape');
  await expect(commandCenter).toBeHidden();

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Preferences…/ }).click();
  const preferencesDialog = page.getByRole('dialog', { name: 'Preferences', exact: true });
  await expect(preferencesDialog).toBeVisible();
  await expect(preferencesDialog.getByText('Current preferences', { exact: true })).toBeVisible();
  await expect(preferencesDialog.getByRole('button', { name: 'Use Essentials workspace', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(preferencesDialog.getByRole('button', { name: 'dark', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(preferencesDialog.getByRole('checkbox', { name: 'Show rulers', exact: true })).toBeChecked();
  await expect(preferencesDialog.getByRole('checkbox', { name: /Show pixel grid/ })).not.toBeChecked();
  await assertNoViewportOverflow(page);
  await page.mouse.move(420, 700);
  await preferencesDialog.getByRole('button', { name: 'Use Essentials workspace', exact: true }).focus();
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0, { timeout: 3_000 });
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(baselineRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await capture(page, stagedScreenshotDirectory, 'preferences.jpg');
  await preferencesDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(preferencesDialog).toBeHidden();

  await page.getByRole('button', { name: 'Switch to Pro workspace. Current workspace: Essentials.', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(baselineRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await expect(page.getByText('Pro workspace enabled. Full tools, precision panels, and automation.', { exact: true })).toBeHidden({ timeout: 8_000 });
  await expect(page.getByRole('complementary', { name: 'Pro workspace panel dock', exact: true })).toBeVisible();
  const dockResizeHandle = page.getByRole('separator', { name: /Resize panel dock/ });
  const dockResizeBox = await dockResizeHandle.boundingBox();

  if (!dockResizeBox) {
    throw new Error('The panel dock resize handle is not visible.');
  }

  await page.mouse.move(dockResizeBox.x + dockResizeBox.width / 2, dockResizeBox.y + dockResizeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dockResizeBox.x - 96, dockResizeBox.y + dockResizeBox.height / 2, { steps: 6 });
  await page.mouse.up();
  const widenedDockWidth = Number(await dockResizeHandle.getAttribute('aria-valuenow'));
  expect(widenedDockWidth).toBeGreaterThanOrEqual(380);
  expect(widenedDockWidth).toBeLessThanOrEqual(390);
  const dockSplitHandle = page.getByRole('separator', { name: /Resize Pro dock groups/ });
  await dockSplitHandle.focus();
  await dockSplitHandle.press('End');
  await expect(dockSplitHandle).toHaveAttribute('aria-valuenow', '72');
  const selectedLayerRow = page
    .getByRole('treegrid', { name: 'Layers' })
    .getByRole('row', { name: 'Editable headline text', exact: true });
  await selectedLayerRow.scrollIntoViewIfNeeded();
  await expect(selectedLayerRow).toBeInViewport();
  await page.mouse.move(600, 640);
  await page.locator('#canvas-workspace').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0, { timeout: 3_000 });
  await expect(page.getByText('State: No unsaved changes', { exact: true })).toBeVisible();
  await settleRender(page);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'pro-workspace.jpg');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Export for Web', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Layer', exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: 'Export format', exact: true })).toHaveText('PNG');
  await expect(dialog.getByRole('radio', { name: 'Grid', exact: true })).toBeChecked();
  await expect(dialog).toContainText('476 × 152');
  await expect(dialog).toContainText('Output is cropped to the selected layer bounds on transparency.');
  await expect(dialog).not.toContainText('Rendering preview…');
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(baselineRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'export-for-web.jpg');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toBeHidden();

  // A read-only GPU provenance inspection: the document coordinate is derived
  // from the actual viewport transform instead of a brittle screen coordinate.
  await page.getByRole('button', { name: 'View', exact: true }).click();
  const viewMenu = page.getByRole('menu').filter({ hasText: 'Inspect Pixel Provenance…' });
  await expect(viewMenu).toBeVisible();
  await viewMenu.getByRole('menuitem', { name: /^Inspect Pixel Provenance…/ }).click();
  await expect(viewMenu).toBeHidden();
  const provenancePrompt = page.getByText('Click the image to inspect its pixel provenance.', { exact: true });
  await expect(provenancePrompt).toBeVisible();
  const inspectionStatus = await getStatus(page);
  const inspectionDocument = inspectionStatus.document;
  const canvasWorkspace = page.locator('#canvas-workspace');
  const canvasWorkspaceBox = await canvasWorkspace.boundingBox();

  if (!inspectionDocument || !canvasWorkspaceBox) {
    throw new Error('The layered sample canvas is not available for provenance inspection.');
  }

  const inspectionDocumentPoint = {
    x: Math.floor(inspectionDocument.width * 0.55),
    y: Math.floor(inspectionDocument.height * 0.48),
  };
  await canvasWorkspace.click({
    position: {
      x: inspectionStatus.viewport.panX + (inspectionDocumentPoint.x + 0.5) * inspectionStatus.viewport.zoom,
      y: inspectionStatus.viewport.panY + (inspectionDocumentPoint.y + 0.5) * inspectionStatus.viewport.zoom,
    },
  });
  const provenanceDialog = page.getByRole('dialog', { name: 'Pixel Provenance Inspector', exact: true });
  await expect(provenanceDialog).toBeVisible({ timeout: 30_000 });
  await expect(provenanceDialog.getByText(
    `Pixel ${inspectionDocumentPoint.x.toString()}, ${inspectionDocumentPoint.y.toString()}`,
    { exact: true },
  )).toBeVisible();
  await expect(provenanceDialog.getByRole('table').first()).toBeVisible();
  await expect(provenancePrompt).toBeHidden({ timeout: 8_000 });
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(baselineRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await assertNoViewportOverflow(page);
  await provenanceDialog.focus();
  await capture(page, stagedScreenshotDirectory, 'pixel-provenance.jpg');
  await provenanceDialog.getByRole('button', { name: 'Close Pixel Provenance Inspector dialog', exact: true }).click();
  await expect(provenanceDialog).toBeHidden();

  // The shipped, credential-free Agent Run path stops at the unchecked local
  // exact-preview acknowledgement. Nothing is proposed or changed in this state,
  // and every HTTP request must remain on the app origin.
  const appOrigin = new URL(page.url()).origin;
  const agentRunExternalRequests: string[] = [];
  const observeAgentRunRequest = (request: Request): void => {
    const requestUrl = new URL(request.url());
    if ((requestUrl.protocol === 'http:' || requestUrl.protocol === 'https:') && requestUrl.origin !== appOrigin) {
      agentRunExternalRequests.push(request.url());
    }
  };
  page.on('request', observeAgentRunRequest);
  await page.getByRole('button', { name: 'Open Agent Run', exact: true }).click();
  const agentWorkspace = page.getByRole('region', { name: 'Interactive Agent Run', exact: true });
  await expect(agentWorkspace).toBeVisible();
  const runSource = agentWorkspace.getByTestId('agent-run-source-disclosure');
  await runSource.locator("summary[aria-label='Run source']").click();
  const localPlanner = agentWorkspace.getByTestId('agent-run-source-local-planner');
  await expect(localPlanner).toBeEnabled();
  await localPlanner.check();
  await agentWorkspace.getByRole('textbox', { name: 'Agent Run goal', exact: true })
    .fill('Increase contrast while preserving the layered composition.');
  await agentWorkspace.getByRole('button', { name: 'Prepare Exact Preview', exact: true }).click();
  await expect(agentWorkspace.getByRole('img', { name: 'Exact reviewed Agent Run preview', exact: true }))
    .toBeVisible({ timeout: 30_000 });
  const localConsent = agentWorkspace.getByTestId('agent-run-interactive-s-consent');
  await expect(localConsent).toBeVisible();
  await expect(localConsent).not.toBeChecked();
  await expect(localConsent).toHaveAccessibleName(/Nothing leaves the browser/);
  await expect(agentWorkspace.getByText(/Interactive S sends Google Gemini/)).toHaveCount(0);
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(baselineRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await assertNoViewportOverflow(page);
  await localConsent.focus();
  await capture(page, stagedScreenshotDirectory, 'agent-run-local-preview.jpg');
  expect(agentRunExternalRequests, 'keyless local Agent Run must not contact a non-app origin').toEqual([]);
  page.off('request', observeAgentRunRequest);
  await page.getByRole('button', { name: 'Close the Agent workspace', exact: true }).click();
  await expect(agentWorkspace).toBeHidden();

  // Build a small real timeline, then hover its retained first-edit thumbnail.
  // The overlay must leave the current document/revision/history untouched.
  await libraryApi(page).runEditorCommand('editor.window.focus-layers-panel');
  const opacityValue = page.getByRole('slider', {
    name: 'Opacity for layer Editable headline text value',
    exact: true,
  });
  await expect(opacityValue).toBeVisible();
  await opacityValue.press('Home');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).activeLayer?.opacity).toBe(0);
  await settleRender(page);
  await libraryApi(page).runEditorCommand('editor.window.focus-history-panel');
  const opacityHistoryRow = page.getByRole('button', {
    name: 'Current state: Change layer opacity',
    exact: true,
  });
  await expect(opacityHistoryRow).toBeVisible();
  await expect(opacityHistoryRow.locator('img')).toBeVisible({ timeout: 10_000 });
  await libraryApi(page).runEditorCommand('editor.window.focus-layers-panel');
  await opacityValue.press('End');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(2);
  await expect.poll(async () => (await getStatus(page)).activeLayer?.opacity).toBe(1);
  await settleRender(page);
  await libraryApi(page).runEditorCommand('editor.window.focus-history-panel');
  await expect(page.getByRole('button', { name: 'Current state: Change layer opacity', exact: true })).toBeVisible();
  const retainedOpacityRow = page.getByRole('button', {
    name: 'Undo to this state: Change layer opacity',
    exact: true,
  });
  const historyRevision = (await getStatus(page)).document?.revision;
  await retainedOpacityRow.focus();
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-history-scrub-active', 'true');
  await expect(page.locator('[data-history-scrub-preview="true"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0);
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-history-scrub-active', 'true');
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(historyRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(2);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'history-scrubber.jpg');
  await page.locator('#canvas-workspace').focus();
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-history-scrub-active', 'false');

  // Finish on a populated, entirely local project using real bundled samples.
  const projectApi = libraryApi(page);
  const project = await projectApi.createProject('Scene Study');
  await projectApi.updateProjectMetadata(project.id, {
    colorTag: 'blue',
    notes: 'Review contrast, color balance, and overlay options before delivery.',
  });
  await projectApi.runEditorCommand('editor.window.project-hub');
  await expect(page.locator('#project-hub')).toBeVisible();
  await page.locator('[data-hub-nav="projects"]').click();
  await page.locator(`[data-project-card="${project.id}"]`).click();
  const projectDetail = page.locator(`[data-project-detail="${project.id}"]`);
  await expect(projectDetail).toBeVisible();
  await projectDetail.locator('input[type="file"][accept*=".png"]').setInputFiles([
    resolve('samples/scene.png'),
    resolve('samples/colorchart.png'),
    resolve('samples/overlay-light.png'),
  ]);
  await expect(projectDetail.locator('[data-project-doc-tile]')).toHaveCount(3, { timeout: 30_000 });
  const populatedProject = (await projectApi.listProjects()).find((candidate) => candidate.id === project.id);

  if (!populatedProject || populatedProject.documents.length !== 3) {
    throw new Error('The documentation project fixture did not retain all three bundled samples.');
  }

  const firstTile = projectDetail.locator(`[data-project-doc-tile="${populatedProject.documents[0].id}"]`);
  const secondTile = projectDetail.locator(`[data-project-doc-tile="${populatedProject.documents[1].id}"]`);
  const thirdTile = projectDetail.locator(`[data-project-doc-tile="${populatedProject.documents[2].id}"]`);
  await firstTile.locator('[data-project-doc-rating-star="4"]').click();
  await expect(firstTile).toHaveAttribute('data-project-doc-rating', '4');
  await secondTile.locator('[data-project-doc-flag-toggle]').click();
  await expect(secondTile).toHaveAttribute('data-project-doc-flag', 'pick');
  await thirdTile.locator('[data-project-doc-flag-toggle]').click();
  await thirdTile.locator('[data-project-doc-flag-toggle]').click();
  await expect(thirdTile).toHaveAttribute('data-project-doc-flag', 'reject');
  await expect(page.getByText(/^Added 3/)).toBeHidden({ timeout: 8_000 });
  await page.mouse.move(600, 640);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'project-detail.jpg');

  browserErrors.assertClean();
  await promoteCaptures(stagedScreenshotDirectory);
});
