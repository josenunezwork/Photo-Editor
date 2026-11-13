import { access, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

import { expect, test, type Page, type Request } from '@playwright/test';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { contextualActionBarMoreActionsMeta } from '@/lib/shell/contextualActionBar';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';

import {
  canonicalScreenshotNames,
  type CanonicalScreenshotName,
} from '../../scripts/docs-screenshot-manifest';

import {
  assertNoViewportOverflow,
  canvasArtifact,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  getStatus,
  libraryApi,
  openFreshEditor,
  openLayeredSample,
  selectAgentIntakePace,
  settleRender,
} from './helpers';

const screenshotDirectory = resolve('docs/screenshots');
const moreActionsLabelPattern = new RegExp(
  '^' + contextualActionBarMoreActionsMeta(0, '').ariaLabel.split(',')[0] + ',',
  'u',
);

/**
 * Ask is the public general entry now. This documented journey is the
 * specialized legacy Agent Run workflow, so it takes Ask's own explicit exit
 * rather than assuming a top-bar control that opens the legacy workspace.
 */
async function openLegacyAgentRunThroughAsk(page: Page): Promise<void> {
  const entry = page.locator('[data-agent-run-topbar-shortcut]');
  await expect(entry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await entry.click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host).toBeVisible();
  const legacy = host.getByRole('button', {
    name: CREATIVE_PARTNER_HOST_COPY.legacy,
    exact: true,
  });
  // A live session keeps the exit inside Ask's one More Options disclosure
  // (ASK6 folded Advanced Details into it), whose closed <details> hides it
  // from the accessibility tree entirely; the host's own loading/failure state
  // offers the same exit directly.
  const advanced = host.getByText(ASK_COPY.moreOptions, { exact: true });
  await expect
    .poll(async () => (await advanced.count()) + (await legacy.count()))
    .toBeGreaterThan(0);
  // `<details open>` is DOM state, not React state: a live session's own
  // re-render remounts the disclosure and closes it again, which detached the
  // exit between `toBeEnabled` and `click` and hung the whole atlas refresh.
  // Reopen and retry rather than assume one click sticks; the outcome asserted
  // is unchanged — Ask is no longer displayed and the legacy workspace is.
  await expect
    .poll(async () => {
      if (await legacy.isVisible().catch(() => false)) {
        await legacy.click({ timeout: 2_000 }).catch(() => undefined);
      } else if (await advanced.isVisible().catch(() => false)) {
        await advanced.click({ timeout: 2_000 }).catch(() => undefined);
      }
      return host.isHidden();
    }, { timeout: 20_000 })
    .toBe(true);
  await expect(host).toBeHidden();
}
async function capture(page: Page, directory: string, name: CanonicalScreenshotName): Promise<void> {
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
  let previous = await page.screenshot(screenshotOptions);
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
    const current = await page.screenshot(screenshotOptions);
    identicalRuns = hash(current) === hash(previous) ? identicalRuns + 1 : 0;
    previous = current;
  }

  await mkdir(directory, { recursive: true });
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
  await openFreshEditor(page);
  await expect.poll(async () => (await getStatus(page)).experienceMode).toBe('essentials');
  await expect(page.locator('[data-hub-section="start"]')).toBeVisible();
  await expect(page.getByRole('button', {
    name: 'Open New Document setup to choose canvas size, DPI, and fill',
    exact: true,
  })).toBeVisible();
  await expect(page.getByRole('button', {
    name: 'Open an image or GIMPshop project from disk',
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
  await expect(preferencesDialog.getByRole('button', { name: 'dark', exact: true })).toHaveAttribute('aria-pressed', 'true');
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
  await page.getByRole('menuitem', { name: /^Export for Web…/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Export for Web', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Layer', exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: 'Export format', exact: true })).toHaveText('PNG');
  await expect(dialog.getByRole('radio', { name: 'Grid', exact: true })).toBeChecked();
  await expect(dialog).toContainText('474 × 152');
  await expect(dialog).toContainText('Output is cropped to the selected layer bounds on transparency.');
  await expect(dialog).not.toContainText('Rendering preview…');
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(expectedReadOnlyRevision);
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
  await openLegacyAgentRunThroughAsk(page);
  const agentWorkspace = page.getByRole('region', { name: 'Interactive Agent Run', exact: true });
  await expect(agentWorkspace).toBeVisible();
  const agentResizeHandle = page.getByRole('separator', {
    name: /Resize the Agent workspace, \d+ px wide/,
  });
  await agentResizeHandle.press('End');
  await expect(agentResizeHandle).toHaveAttribute('aria-valuenow', '640');
  const agentWorkspaceColumn = page.locator('[data-agent-workspace-column="column"]');
  await expect(agentWorkspaceColumn).toBeVisible();
  await expect.poll(async () => Math.round((await agentWorkspaceColumn.boundingBox())?.width ?? -1)).toBe(640);
  const runSource = agentWorkspace.getByTestId('agent-run-source-disclosure');
  await runSource.locator("summary[aria-label^='Run source — ']").click();
  const localPlanner = agentWorkspace.getByTestId('agent-run-source-local-planner');
  await expect(localPlanner).toBeEnabled();
  await localPlanner.check();
  await agentWorkspace.getByRole('textbox', { name: 'Agent Run goal', exact: true })
    .fill('Add a brightness contrast adjustment to the whole image with brightness 0.1 and contrast 0.1.');
  // The workspace opens on the Don't stop pace; Review each edit is the pace that prepares an exact
  // preview and stops for review, which is the state these two frames document.
  await selectAgentIntakePace(agentWorkspace, 'review');
  await agentWorkspace.getByRole('button', { name: 'Prepare Exact Preview', exact: true }).click();
  const exactRunPreview = agentWorkspace.getByRole('img', {
    name: 'Exact reviewed Agent Run preview',
    exact: true,
  });
  await expect(exactRunPreview).toBeVisible({ timeout: 30_000 });
  const localConsent = agentWorkspace.getByTestId('agent-run-interactive-s-consent');
  await expect(localConsent).toBeVisible();
  await expect(localConsent).not.toBeChecked();
  await expect(localConsent).toHaveAccessibleName(/Nothing leaves the browser/);
  await expect(agentWorkspace.getByText(/Interactive S sends Google Gemini/)).toHaveCount(0);
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(expectedReadOnlyRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await assertNoViewportOverflow(page);
  await exactRunPreview.evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await localConsent.evaluate((element) => element.focus({ preventScroll: true }));
  await expect(exactRunPreview).toBeInViewport();
  await expect(localConsent).toBeInViewport();
  await capture(page, stagedScreenshotDirectory, 'agent-run-local-preview.jpg');

  // Continue through the shipped local planner only as far as exact proposal
  // review. The proposal remains unapplied; the same request observer proves
  // this second Agent Run evidence state is credential-free and local.
  await localConsent.check();
  const agentPrimaryAction = agentWorkspace.locator('[data-agent-run-primary-action]');
  await expect(agentPrimaryAction).toHaveAccessibleName('Ask Local Planner For A Proposal');
  await agentPrimaryAction.click();
  const agentConversation = agentWorkspace.getByRole('region', {
    name: 'Agent Run Conversation',
    exact: true,
  });
  const approveProposal = agentConversation.getByRole('button', { name: 'Approve', exact: true });
  await expect(agentConversation).toBeVisible();
  await expect(approveProposal).toBeVisible();
  await expect(agentConversation.getByRole('button', { name: 'Start Over', exact: true })).toBeVisible();
  await approveProposal.click();
  await expect(agentWorkspace.getByTestId('agent-run-local-planner-intent'))
    .toContainText('proposing the one bounded edit');
  await expect(approveProposal).toBeVisible();
  const exactProposalDetails = agentWorkspace.getByRole('region', {
    name: 'Exact proposal review details',
    exact: true,
  });
  await expect(exactProposalDetails).toContainText('Add Brightness Contrast Adjustment');
  await expect(exactProposalDetails).toContainText(/brightness:\s*0\.1/i);
  await expect(exactProposalDetails).toContainText(/contrast:\s*0\.1/i);
  await approveProposal.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await getStatus(page)).document?.revision).toBe(expectedReadOnlyRevision);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await page.mouse.move(600, 640);
  await approveProposal.evaluate((element) => element.focus({ preventScroll: true }));
  await expect(approveProposal).toBeInViewport();
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'agent-run-local-proposal-review.jpg');
  expect(agentRunExternalRequests, 'keyless local Agent Run must not contact a non-app origin').toEqual([]);
  page.off('request', observeAgentRunRequest);
  await page.getByRole('button', { name: 'Close the Agent workspace', exact: true }).click();
  const closeAgentWorkspaceDialog = page.getByRole('alertdialog', {
    name: 'Close the Agent Workspace?',
    exact: true,
  });
  await expect(closeAgentWorkspaceDialog).toBeVisible();
  await closeAgentWorkspaceDialog
    .getByRole('button', { name: 'Close & Discard Run', exact: true })
    .click();
  await expect(closeAgentWorkspaceDialog).toBeHidden();
  await expect(agentWorkspace).toBeHidden();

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
  await firstTile.locator('[data-project-doc-rating-star="4"]').click();
  await expect(firstTile).toHaveAttribute('data-project-doc-rating', '4');
  await secondTile.locator('[data-project-doc-flag-toggle]').click();
  await expect(secondTile).toHaveAttribute('data-project-doc-flag', 'pick');
  await thirdTile.locator('[data-project-doc-flag-toggle]').click();
  await thirdTile.locator('[data-project-doc-flag-toggle]').click();
  await expect(thirdTile).toHaveAttribute('data-project-doc-flag', 'reject');
  const notes = projectDetail.getByRole('textbox', { name: 'Project notes', exact: true });
  await expect(notes).toHaveValue('Review contrast, color balance, and overlay options before delivery.');
  // `4595648b` added the Continue This Project band between the header and the
  // documents grid, and the panel is now taller than this capture viewport: the
  // Notes textarea sits below the fold, and the unchanged `toBeInViewport()` on it
  // stopped the whole atlas from refreshing. Two scroll positions were measured in
  // this lane's evidence and neither holds both ends, so the chapter's own claim
  // decides the frame — this view reads top to bottom with the documents leading.
  // Anchor it there explicitly (rating and flag clicks scroll the panel on their
  // own), and keep the notes proven by their open disclosure and saved value
  // rather than by pixels.
  const blueTag = projectDetail.getByRole('button', { name: 'Set project color blue', exact: true });
  await blueTag.scrollIntoViewIfNeeded();
  await expect(projectDetail.locator('[data-project-notes-toggle="true"]'))
    .toHaveAttribute('aria-expanded', 'true');
  await expect(blueTag).toHaveAttribute('aria-pressed', 'true');
  await expect(blueTag).toBeInViewport();
  for (const tile of [firstTile, secondTile, thirdTile]) {
    await expect(tile).toBeInViewport();
  }
  await expect(page.getByText(/^Added 3/)).toBeHidden({ timeout: 8_000 });
  await page.mouse.move(600, 640);
  await assertNoViewportOverflow(page);
  await capture(page, stagedScreenshotDirectory, 'project-detail.jpg');

  // The Ask chapter's own state, taken through Ask's public entry and its real
  // composer. Ask binds to a bundled sample photo opened through the ordinary
  // Open input rather than to the layered sample project: the assignment
  // compiler admits a one- or two-layer identity raster stack
  // (`classifyCreativePartnerExistingGraphV1`), so the sample project's seven
  // layers and editable text layer are refused by contract, not by accident.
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
  await askComposer.fill('Make it warmer');
  const askSubmit = askHost.locator('form button[type="submit"]');
  await expect(askSubmit).toBeEnabled();
  await askSubmit.click();
  // Interpreting, drafting and checking are one uninterrupted stretch of GPU and
  // main-thread work; the suite's shared expect timeout is scoped to a settled UI.
  const askKeep = askHost.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(askKeep).toBeEnabled({ timeout: 45_000 });
  await expect(askHost.getByText(ASK_COPY.checkedDraft, { exact: true })).toBeVisible();
  await expect(askHost.getByText(ASK_COPY.interpretation, { exact: true })).toBeVisible();
  await expect(askHost.getByText(ASK_COPY.keepDetail, { exact: true })).toBeVisible();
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
