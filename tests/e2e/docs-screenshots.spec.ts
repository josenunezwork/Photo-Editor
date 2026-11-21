import { EXPORT_IMAGE_COPY } from '@/lib/shell/exportImageCopy';
import { EXPORT_WORKSPACE_COPY } from '@/ui/dialogs/exportWorkspaceCopy';
import { access, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

import { expect, test, type Page, type Request } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { contextualActionBarMoreActionsMeta } from '@/lib/shell/contextualActionBar';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { ASK_COPY, ASK_STARTERS } from '@/ui/automation/agentRun/creative/partner/askCopy';

import { canonicalScreenshotNames, type CanonicalScreenshotName } from '../../scripts/docs-screenshot-manifest';

import {
  openProjectPhotoDetails, assertNoViewportOverflow, canvasArtifact, collectBrowserErrors, expectCanvasArtifactsEqual, getStatus, libraryApi, openFreshEditor, openLayeredSample, settleRender } from './helpers';

const screenshotDirectory = resolve('docs/screenshots');
const moreActionsLabelPattern = new RegExp(
  '^' + contextualActionBarMoreActionsMeta(0, '').ariaLabel.split(',')[0] + ',',
  'u',
);
async function capture(page: Page, directory: string, name: CanonicalScreenshotName, ready: () => Promise<boolean> = async () => true): Promise<void> {
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0, { timeout: 3_000 });
  await settleRender(page);
  const screenshotOptions = {
    animations: 'disabled' as const,
    caret: 'hide' as const,
    fullPage: false,
    quality: 90,
    type: 'jpeg' as const,
  };
  const hash = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
  const deadline = Date.now() + 10_000;
  let previous: Buffer | null = null;
  let identicalRuns = 0;

  // DOM/fonts/animation quiet does not prove that the newest WebGL frame has
  // reached the page compositor. Promote only after consecutive whole-window
  // captures are byte-identical, so a slow GPU cannot leave a stale canvas in
  // an otherwise current dialog or panel screenshot.
  while (identicalRuns < 2) {
    if (Date.now() > deadline) {
      throw new Error(`The page never stopped changing while capturing ${name}.`);
    }

    await page.evaluate(() => new Promise<void>((done) => {
      requestAnimationFrame(() => requestAnimationFrame(() => done()));
    }));
    await expect.poll(ready).toBe(true);
    const current = await page.screenshot(screenshotOptions);
    // An encoder can restart after the earlier ready assertion. A stable busy
    // frame is still unfinished, so both sides of each capture must be ready.
    if (!await ready()) { previous = null; identicalRuns = 0; continue; }
    identicalRuns = previous && hash(current) === hash(previous) ? identicalRuns + 1 : 0;
    previous = current;
  }

  await mkdir(directory, { recursive: true });
  if (!previous) throw new Error(`No ready frame was captured for ${name}.`);
  await writeFile(resolve(directory, name), previous);
}

async function promoteCaptures(directory: string, backupDirectory: string): Promise<void> {
  await mkdir(screenshotDirectory, { recursive: true });
  await mkdir(backupDirectory, { recursive: true });

  // Prove that the complete staged set exists before touching any canonical
  // byte. Missing output is a capture failure, not a reason to publish a
  // subset.
  await Promise.all(canonicalScreenshotNames.map((name) => access(resolve(directory, name))));

  const existingCanonicalNames: CanonicalScreenshotName[] = [];
  for (const name of canonicalScreenshotNames) {
    try {
      await access(resolve(screenshotDirectory, name));
      await copyFile(resolve(screenshotDirectory, name), resolve(backupDirectory, name));
      existingCanonicalNames.push(name);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
  }

  // Canonical files remain untouched until every browser assertion and every
  // staged capture has succeeded. Promotion itself is rollback-safe as well:
  // an I/O failure restores every previous byte and removes any newly created
  // canonical file.
  try {
    for (const name of canonicalScreenshotNames) {
      await copyFile(resolve(directory, name), resolve(screenshotDirectory, name));
    }
  } catch (error) {
    for (const name of canonicalScreenshotNames) {
      if (existingCanonicalNames.includes(name)) {
        await copyFile(resolve(backupDirectory, name), resolve(screenshotDirectory, name));
      } else {
        await rm(resolve(screenshotDirectory, name), { force: true });
      }
    }
    throw error;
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
  await openFreshEditor(page, { showAskOnPhotoOpen: false });
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('essentials');
  await expect(page.locator('[data-hub-section="start"]')).toBeVisible();
  await expect(page.getByRole('button', {
    name: 'Open New Document setup to choose canvas size, DPI, and fill',
    exact: true,
  })).toBeVisible();
  await expect(page.getByRole('button', {
    name: 'Open File',
    exact: true,
  })).toBeVisible();
  // Folder import sits inside the closed "More starting options" disclosure; the canonical
  // Start screenshot shows that default, closed state.
  await expect(page.locator('button[aria-controls="empty-start-more-options"]')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', {
    name: /^(?:Import a folder of images|Select multiple images)$/u,
  })).toBeHidden();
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
  if (baselineRevision === undefined) {
    throw new Error('The layered sample did not expose a document revision.');
  }
  let expectedReadOnlyRevision = baselineRevision;
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('essentials');
  const essentialsFocusDock = page.locator('[data-essential-focus-dock="true"]');
  await expect(essentialsFocusDock).toBeVisible();
  await expect(essentialsFocusDock).toHaveAttribute('data-experience-mode', 'essentials');
  await expect(essentialsFocusDock).toHaveAttribute('data-essential-panel', 'layers');
  // D2-6 — the Focus Dock's visible caption row went with the duplicate header,
  // and the keyboard affordance it carried had to survive as a description
  // rather than be deleted. The tab strip is the surface a screen reader reads.
  await expect(page.getByRole('tablist', { name: 'Essentials panels' }))
    .toHaveAttribute('aria-describedby', /.+/);
  await expect(page.locator('[data-contextual-action-bar="true"]')).toBeVisible();
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'essentials-workspace.jpg');

  // The contextual bar's label carries a live command count, so pin the copy
  // module's stable prefix instead of a retired literal; CP17 also renamed the
  // palette's public identity to Search Commands.
  await page.getByRole('button', { name: moreActionsLabelPattern }).click();
  const commandCenter = page.getByRole('dialog', { name: ASK_ENTRY_COPY.searchTitle, exact: true });
  await expect(commandCenter).toBeVisible();
  await expect(page.locator('[data-command-center-home="true"]')).toBeVisible();
  await expect(commandCenter.getByRole('button', { name: /^Run suggested action Focus Inspector Panel\./ })).toBeVisible();
  await expect(commandCenter.getByRole('button', { name: /^Run suggested action Fit Text to Canvas\./ })).toBeVisible();
  await expect(commandCenter.getByRole('button', { name: /^Run suggested action Center Text in Canvas\./ })).toBeVisible();
  await settleRender(page);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'command-center.jpg');
  await page.keyboard.press('Escape');
  await expect(commandCenter).toBeHidden();

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Preferences…/ }).click();
  const preferencesDialog = page.getByRole('dialog', { name: 'Preferences', exact: true });
  await expect(preferencesDialog).toBeVisible();
  await expect(preferencesDialog.getByRole('button', { name: 'Use Essentials workspace', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(preferencesDialog.getByRole('button', { name: 'system', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(preferencesDialog.getByRole('checkbox', { name: 'Show rulers', exact: true })).toBeChecked();
  await expect(preferencesDialog.getByRole('checkbox', { name: /Show pixel grid/ })).not.toBeChecked();
  await assertNoViewportOverflow(page);
  await page.mouse.move(420, 700);
  await preferencesDialog.getByRole('button', { name: 'Use Essentials workspace', exact: true }).focus();
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0, { timeout: 3_000 });
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(expectedReadOnlyRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await capture(page, stagedScreenshotDirectory, 'preferences.jpg');
  await preferencesDialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(preferencesDialog).toBeHidden();

  await page.getByRole('button', { name: 'Switch to Pro workspace. Current workspace: Essentials.', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('pro');
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(expectedReadOnlyRevision);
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
  // The save state is a button that opens Project Save Details: its visible
  // text is the short state and its accessible name the full sentence, so the
  // two halves are asserted separately.
  const editorStatus = page.locator('footer[aria-label="Editor status"]');
  await expect(editorStatus.getByText('No unsaved changes', { exact: true })).toBeVisible();
  await expect(editorStatus).toContainText('State:');
  await expect(editorStatus.getByRole('button', { name: /^Document save state: No unsaved changes/ })).toHaveCount(1);
  await expect(page.locator('[data-pro-dock-group="stack"]')).toBeVisible();
  await expect(page.locator('[data-pro-dock-group="inspector"]')).toBeVisible();
  await settleRender(page);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'pro-workspace.jpg');

  // Make one explicit, reversible edit through the same Inspector route the
  // outcome-first manual teaches. The selected node, exact controls, revision,
  // History, and pixels must all agree that a real document change landed.
  const baselineEffectCount = (await getStatus(page)).structure.effectCount;
  const baseLayerRow = page
    .getByRole('treegrid', { name: 'Layers' })
    .getByRole('row', { name: 'Base gradient plate', exact: true });
  await baseLayerRow.click();
  await expect.poll(async () => (await getStatus(page)).activeLayer?.name).toBe('Base gradient plate');
  await dockSplitHandle.focus();
  await dockSplitHandle.press('Home');
  await expect(dockSplitHandle).toHaveAttribute('aria-valuenow', '28');
  await libraryApi(page).runEditorCommand('editor.window.focus-properties-panel');
  const effectInspector = page.locator('[data-inspector-primary="effects"]');
  await expect(effectInspector).toBeVisible();
  await page.mouse.move(600, 640);
  await page.locator('#canvas-workspace').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0, { timeout: 3_000 });
  const adjustmentBefore = await canvasArtifact(page, testInfo, 'docs-adjustment-before');
  await effectInspector.getByRole('button', { name: 'Add', exact: true }).click();
  const effectSearch = page.getByRole('textbox', { name: 'Search filters and adjustments', exact: true });
  await effectSearch.fill('Brightness-Contrast');
  await page.getByRole('button', { name: /^Add Brightness-Contrast to Base gradient plate\./ }).click();
  await expect.poll(async () => (await getStatus(page)).activeLayer?.effectCount).toBe(3);
  await expect.poll(async () => (await getStatus(page)).structure.effectCount).toBe(baselineEffectCount + 1);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  const adjustmentRevision = (await getStatus(page)).document?.revision;
  expect(adjustmentRevision).toBeGreaterThan(expectedReadOnlyRevision);
  const selectedBrightnessContrast = page
    .locator('[data-inspector-primary="effects"]')
    .getByText('Brightness-Contrast', { exact: true })
    .last();
  await expect(selectedBrightnessContrast).toBeVisible();
  const brightnessValue = page.getByRole('slider', { name: 'Brightness', exact: true });
  const contrastValue = page.getByRole('slider', { name: 'Contrast', exact: true });
  await expect(brightnessValue).toBeVisible();
  await expect(contrastValue).toBeVisible();
  await brightnessValue.press('Shift+ArrowRight');
  await expect(brightnessValue).toHaveAttribute('aria-valuenow', '0.1');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(2);
  await contrastValue.press('Shift+ArrowRight');
  await expect(contrastValue).toHaveAttribute('aria-valuenow', '0.1');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(3);
  await settleRender(page);
  const adjustmentAfter = await canvasArtifact(page, testInfo, 'docs-adjustment-after');
  expect(adjustmentAfter.hash).not.toBe(adjustmentBefore.hash);
  await page.locator('#canvas-workspace').focus();
  await page.mouse.move(600, 640);
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0, { timeout: 3_000 });
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'non-destructive-adjustment.jpg');

  // Undo/Redo is part of this teaching state even though the final screenshot
  // is taken before the keys are exercised. Reset afterward so later read-only
  // screenshots keep their zero-history baseline.
  await page.keyboard.press('Control+z');
  await expect(contrastValue).toHaveAttribute('aria-valuenow', '0');
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ redoCount: 1, undoCount: 2 });
  await page.keyboard.press('Control+Shift+z');
  await expect(contrastValue).toHaveAttribute('aria-valuenow', '0.1');
  await expect.poll(async () => (await getStatus(page)).activeLayer?.effectCount).toBe(3);
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ redoCount: 0, undoCount: 3 });
  for (let undoIndex = 0; undoIndex < 3; undoIndex += 1) {
    await page.keyboard.press('Control+z');
  }
  await expect.poll(async () => (await getStatus(page)).activeLayer?.effectCount).toBe(2);
  await expect.poll(async () => (await getStatus(page)).history).toEqual({ redoCount: 3, undoCount: 0 });
  expectCanvasArtifactsEqual(
    await canvasArtifact(page, testInfo, 'docs-adjustment-undone'),
    adjustmentBefore,
  );
  const resetRevision = (await getStatus(page)).document?.revision;
  if (resetRevision === undefined) {
    throw new Error('Undoing the documentation adjustment removed the active document.');
  }
  expectedReadOnlyRevision = resetRevision;
  await dockSplitHandle.focus();
  await dockSplitHandle.press('End');
  await expect(dockSplitHandle).toHaveAttribute('aria-valuenow', '72');
  await libraryApi(page).runEditorCommand('editor.window.focus-layers-panel');
  await expect(page.getByRole('treegrid', { name: 'Layers' })).toBeVisible();
  await selectedLayerRow.scrollIntoViewIfNeeded();
  await selectedLayerRow.click();
  await expect.poll(async () => (await getStatus(page)).activeLayer?.name).toBe('Editable headline text');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${EXPORT_IMAGE_COPY.menu}`, 'u') }).click();
  const dialog = page.getByRole('dialog', { name: EXPORT_IMAGE_COPY.title, exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: EXPORT_WORKSPACE_COPY.sourceOptions, exact: true }).click();
  await dialog.getByRole('radio', { name: 'Layer', exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: 'Export format', exact: true })).toHaveText('PNG');
  await expect(dialog.getByRole('radio', { name: 'Grid', exact: true })).toBeChecked();
  await expect(dialog).toContainText('474 × 152');
  await expect(dialog).toContainText('Output is cropped to the selected layer bounds on transparency.');
  const exportPreview = dialog.locator('[data-export-preview]');
  await expect(exportPreview).toHaveAttribute('data-export-preview', 'ready');
  await expect(exportPreview.locator('[data-export-preview-source]')).toHaveAttribute('data-export-preview-source', 'encoded');
  await expect.poll(() => exportPreview.getByRole('img').evaluate((element) =>
    element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0)).toBe(true);
  const exportTitle = dialog.getByRole('heading', { name: EXPORT_IMAGE_COPY.title, exact: true });
  await exportTitle.scrollIntoViewIfNeeded();
  await expect(exportTitle).toBeInViewport();
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(expectedReadOnlyRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await assertNoViewportOverflow(page);
  await page.mouse.move(2, 450);
  await capture(page, stagedScreenshotDirectory, 'export-for-web.jpg', async () =>
    await exportPreview.getAttribute('data-export-preview') === 'ready'
    && await exportPreview.getByRole('img').count() === 1
    && await exportPreview.getByRole('img').evaluate(element =>
      element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0));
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
  // The inspector opens on its answer; each layer's table sits in a closed
  // disclosure, so open the first one for the documentation image to show a table.
  await expect(provenanceDialog.getByText(/moved this pixel most|No evaluated stage changed/)).toBeVisible();
  await provenanceDialog.locator('details > summary').first().click();
  await expect(provenanceDialog.getByRole('table').first()).toBeVisible();
  await expect(provenancePrompt).toBeHidden({ timeout: 8_000 });
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(expectedReadOnlyRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await assertNoViewportOverflow(page);
  await provenanceDialog.focus();
  await capture(page, stagedScreenshotDirectory, 'pixel-provenance.jpg');
  await provenanceDialog.getByRole('button', { name: 'Close Pixel Provenance Inspector dialog', exact: true }).click();
  await expect(provenanceDialog).toBeHidden();

  const appOrigin = new URL(page.url()).origin;

  // Build a small real timeline, then hover its retained first-edit thumbnail.
  // The overlay must leave the current document/revision/history untouched.
  const layersTreegrid = page.getByRole('treegrid', { name: 'Layers' });
  if (!(await layersTreegrid.isVisible())) {
    await libraryApi(page).runEditorCommand('editor.window.focus-layers-panel');
  }
  // The scrub readout beside the Slider no longer publishes a second slider
  // identity: h4-3 (round 6, `3753bc80`) gave it `pointerOnly`, because the pair
  // announced one name from two adjacent tab stops. That commit followed the
  // rename through seven e2e locators and missed this one — this suite is not
  // part of the browser gate, so nothing caught it. The Slider itself is the
  // control, and `Opacity for layer <name>` is the name it publishes.
  const opacityValue = page.getByRole('slider', {
    name: 'Opacity for layer Editable headline text',
    exact: true,
  });
  await expect(opacityValue).toBeVisible();
  await opacityValue.press('Home');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).activeLayer?.opacity).toBe(0);
  await settleRender(page);
  await libraryApi(page).runEditorCommand('editor.window.focus-history-panel');
  // The History timeline is a listbox; its rows carry role="option".
  const opacityHistoryRow = page.getByRole('option', {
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
  await expect(page.getByRole('option', { name: 'Current state: Change layer opacity', exact: true })).toBeVisible();
  const retainedOpacityRow = page.getByRole('option', {
    name: 'Undo to this state: Change layer opacity',
    exact: true,
  });
  const historyRevision = (await getStatus(page)).document?.revision;
  // Roving timeline navigation (d7b73b40) made focus a navigation-only gesture
  // and left the read-only scrub preview on hover — which is the gesture this
  // block always described. Keyboard scrub is a press-and-hold that also jumps,
  // so it cannot stand in for a read-only overlay capture.
  await retainedOpacityRow.hover();
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-history-scrub-active', 'true');
  await expect(page.locator('[data-history-scrub-preview="true"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0);
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-history-scrub-active', 'true');
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(historyRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(2);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'history-scrubber.jpg');
  await page.mouse.move(4, 4);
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
  // Chromium has the File System Access picker, so Add files… never reaches the
  // hidden input; the detail pane's own drop target is the route a person uses
  // with these bundled files.
  const samples = await Promise.all(['scene.png', 'colorchart.png', 'overlay-light.png'].map(async (name) => ({
    base64: (await readFile(resolve('samples', name))).toString('base64'),
    name,
  })));
  const sampleTransfer = await page.evaluateHandle((files: { base64: string; name: string }[]) => {
    const transfer = new DataTransfer();
    for (const { base64, name } of files) {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      transfer.items.add(new File([bytes], name, { type: 'image/png' }));
    }
    return transfer;
  }, samples);
  await projectDetail.dispatchEvent('dragover', { dataTransfer: sampleTransfer });
  await projectDetail.dispatchEvent('drop', { dataTransfer: sampleTransfer });
  await sampleTransfer.dispose();
  await expect(projectDetail.locator('[data-project-doc-tile]')).toHaveCount(3, { timeout: 30_000 });
  const populatedProject = (await projectApi.listProjects()).find((candidate) => candidate.id === project.id);

  if (!populatedProject || populatedProject.documents.length !== 3) {
    throw new Error('The documentation project fixture did not retain all three bundled samples.');
  }

  const firstTile = projectDetail.locator(`[data-project-doc-tile="${populatedProject.documents[0].id}"]`);
  const secondTile = projectDetail.locator(`[data-project-doc-tile="${populatedProject.documents[1].id}"]`);
  const thirdTile = projectDetail.locator(`[data-project-doc-tile="${populatedProject.documents[2].id}"]`);
  await (await openProjectPhotoDetails(page, firstTile)).locator('[data-project-doc-rating-star="4"]').click();
  await expect(firstTile).toHaveAttribute('data-project-doc-rating', '4');
  await (await openProjectPhotoDetails(page, secondTile)).locator('[data-project-doc-flag-toggle]').click();
  await expect(secondTile).toHaveAttribute('data-project-doc-flag', 'pick');
  await (await openProjectPhotoDetails(page, thirdTile)).locator('[data-project-doc-flag-toggle]').click();
  await (await openProjectPhotoDetails(page, thirdTile)).locator('[data-project-doc-flag-toggle]').click();
  await expect(thirdTile).toHaveAttribute('data-project-doc-flag', 'reject');
  const notes = projectDetail.getByRole('textbox', { name: 'Project notes', exact: true });
  await expect(notes).toHaveValue('Review contrast, color balance, and overlay options before delivery.');
  // Colour lives in the options menu; inspect its saved state, then close the
  // menu so the capture keeps the project title and photos unobstructed.
  const projectOptions = projectDetail.getByRole('button', { name: 'Project options', exact: true });
  await projectOptions.click();
  await page.getByRole('menuitem', { name: PROJECT_CARD_COPY.colorLabel, exact: true }).hover();
  await expect(page.getByRole('menuitemradio', { name: 'Set project color blue', exact: true })).toHaveAttribute('aria-checked', 'true');
  await projectOptions.click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await projectDetail.locator('[data-project-detail-title="true"]').scrollIntoViewIfNeeded();
  await expect(projectDetail.locator('[data-project-notes-toggle="true"]'))
    .toHaveAttribute('aria-expanded', 'true');
  for (const tile of [firstTile, secondTile, thirdTile]) {
    await expect(tile).toBeInViewport();
  }
  await expect(page.getByText(/^Added 3/)).toBeHidden({ timeout: 8_000 });
  await page.mouse.move(600, 640);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'project-detail.jpg');

  // A plain sample photo keeps the local Ask example independent of the
  // layered sample's editable text and effect-stack demonstration above.
  const askExternalRequests: string[] = [];
  const observeAskRequest = (request: Request): void => {
    const requestUrl = new URL(request.url());
    if ((requestUrl.protocol === 'http:' || requestUrl.protocol === 'https:') && requestUrl.origin !== appOrigin) {
      askExternalRequests.push(request.url());
    }
  };
  page.on('request', observeAskRequest);
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]')
    .setInputFiles(resolve('samples/scene.png'));
  await expect.poll(async () => {
    const status = await getStatus(page);
    return status.document && { height: status.document.height, layers: status.structure.layerCount, width: status.document.width };
  }).toEqual({ height: 1067, layers: 1, width: 1600 });
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  // Every document-opening path leaves the hub, and the Ask entry only renders
  // once it has: assert the transition instead of letting it fail as a missing control.
  await expect(page.locator('#project-hub')).toBeHidden();
  const askBaselineRevision = (await getStatus(page)).document?.revision;

  if (askBaselineRevision === undefined) {
    throw new Error('The bundled sample photo did not open as a document for the Ask capture.');
  }

  await settleRender(page);
  const askEntry = page.locator('[data-agent-run-topbar-shortcut]');
  await expect(askEntry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await askEntry.click();
  const askHost = page.locator('[data-creative-partner-host="true"]');
  const askComposer = askHost.locator('[data-ask-composer="true"]');
  await expect(askComposer).toBeVisible();
  for (const starter of ASK_STARTERS) {
    await expect(askHost.getByRole('button', { name: starter.label, exact: true })).toBeVisible();
  }
  await expect(page.locator('[data-ask-draft-bar="true"]')).toHaveCount(0);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await settleRender(page);
  await page.screenshot({ path: testInfo.outputPath('ask-first-screen.jpg'), type: 'jpeg', quality: 90, animations: 'disabled', caret: 'hide' });
  await askComposer.fill('Make it warmer');
  const askSubmit = askHost.locator('form button[type="submit"]');
  await expect(askSubmit).toBeEnabled();
  await askSubmit.click();
  // Interpreting, drafting and checking are one uninterrupted stretch of GPU and
  // main-thread work; the suite's shared expect timeout is scoped to a settled UI.
  const draftBar = page.locator('[data-ask-draft-bar="true"]');
  const askKeep = draftBar.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(askKeep).toBeEnabled({ timeout: 45_000 });
  // The photo bar owns the review controls; the panel keeps the reply and composer.
  await expect(askHost.locator('[data-ask-reply="true"]')).toBeVisible();
  await expect(draftBar).toBeVisible();
  await expect(draftBar.getByRole('slider', { name: ASK_COPY.strength, exact: true })).toBeVisible();
  await expect(draftBar.getByRole('button', { name: ASK_COPY.holdBefore, exact: true })).toBeEnabled();
  await expect(draftBar.getByRole('button', { name: ASK_COPY.discard, exact: true })).toBeEnabled();
  // The draft is displayed, not applied: nothing is kept in this state.
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(askBaselineRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await expect.poll(async () => (await getStatus(page)).structure.effectCount).toBe(0);
  await page.mouse.move(600, 640);
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0, { timeout: 3_000 });
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'ask-checked-draft.jpg');
  expect(askExternalRequests, 'the on-device Ask draft must not contact a non-app origin').toEqual([]);
  page.off('request', observeAskRequest);

  browserErrors.assertClean();
  await promoteCaptures(stagedScreenshotDirectory, testInfo.outputPath('canonical-screenshot-backup'));
});
