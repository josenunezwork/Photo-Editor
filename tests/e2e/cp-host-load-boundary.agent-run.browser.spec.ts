import { expect, test } from '@playwright/test';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { ASK_WORKSPACE_LOAD_COPY } from '@/ui/layout/askWorkspaceLoadCopy';
import { attachCpEvidence, openCpFixtureAsDocument } from './cp-acceptance-fixtures';
import { readCcDocument } from './cc-fixtures';
import { openFreshEditor } from './helpers';

/* -------------------------------------------------------------------------- *
 * CP17 — the optional Ask chunk is allowed to be unavailable.
 *
 * The viewport is deliberately 860 px: below the 899 px Agent boundary, so the
 * workspace presents as a modal sheet over the canvas (the presentation that
 * isolates the editor and therefore has the most to lose), and above the 699 px
 * panel-dock boundary, so the Layers panel stays available as a real editor
 * text surface. A wider viewport would prove the dock case, where the editor is
 * never isolated in the first place.
 * -------------------------------------------------------------------------- */
test.use({ viewport: { height: 1000, width: 860 } });

/** The dev server resolves this lazy module by source path; only it is blocked. */
const ASK_WORKSPACE_MODULE = '**/AgentWorkspaceShell.tsx*';

test('CP17 public Ask: a failed optional chunk leaves the editor, its words and its focus intact', async ({ page }, testInfo) => {
  /** The sheet presentation hides the dock, so the words are read from the editor itself. */
  const layerNames = () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    return useEditorStore.getState().document?.layers.map(layer => layer.name) ?? [];
  });
  const blocked: string[] = [];
  const consoleErrors: string[] = [];
  let failRequest: () => void = () => undefined;
  const heldRequest = new Promise<void>((resolve) => { failRequest = resolve; });
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });

  await openFreshEditor(page);
  const opened = await openCpFixtureAsDocument(page, 'cp-host-load-boundary');
  expect(opened.undo).toBe(0);

  // Real editor work, typed into a real text field, that a forced reload would lose.
  const row = page.locator('[data-layer-id]').first();
  const originalName = await row.getAttribute('data-layer-name');
  expect(originalName).toBeTruthy();
  await page.getByRole('button', { name: `Rename ${originalName!}`, exact: true }).click();
  const rename = row.getByRole('textbox');
  await expect(rename).toBeVisible();
  await rename.fill('Evening balance pass');
  await rename.press('Enter');
  await expect(row).toHaveAttribute('data-layer-name', 'Evening balance pass');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  expect(await layerNames()).toEqual(['Evening balance pass']);

  // A marker no reload can survive, planted before the failure.
  await page.evaluate(() => { (window as unknown as { __cpLoadBoundaryMarker?: string }).__cpLoadBoundaryMarker = 'same-document'; });

  await page.route(ASK_WORKSPACE_MODULE, async route => {
    blocked.push(new URL(route.request().url()).pathname);
    await heldRequest;
    return route.abort('failed');
  });

  const opener = page.locator('[data-agent-run-topbar-shortcut]');
  await expect(opener).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await opener.click();

  const loading = page.locator('[data-agent-workspace-loading="true"]');
  const stableFrame = page.locator('[data-agent-workspace-modal-frame="open"]');
  await expect(loading).toBeVisible();
  // ASK6: the loading sheet names the surface that is opening, and that is Ask.
  await expect(loading.getByRole('button', { name: 'Cancel opening Ask' })).toBeFocused();
  await stableFrame.evaluate((element) => {
    (window as Window & { __cpLoadingFrame?: Element }).__cpLoadingFrame = element;
  });
  await opener.evaluate((element) => (element as HTMLElement).focus());
  await expect.poll(() =>
    stableFrame.evaluate((element) => element.contains(document.activeElement)),
  ).toBe(true);
  failRequest();

  const recovery = page.getByRole('dialog', { name: ASK_WORKSPACE_LOAD_COPY.title });
  await expect(recovery).toBeVisible();
  await expect(recovery).toHaveAttribute('aria-modal', 'true');
  await expect(recovery).toHaveAttribute('data-agent-workspace-modal-frame', 'open');
  await expect(recovery).toHaveAttribute('data-agent-workspace-sheet', 'open');
  expect(await recovery.evaluate((element) =>
    (window as Window & { __cpLoadingFrame?: Element }).__cpLoadingFrame === element,
  )).toBe(true);
  await expect(recovery).toContainText(ASK_WORKSPACE_LOAD_COPY.message);
  expect(blocked.length).toBeGreaterThan(0);
  // A module-scope React.lazy caches its rejection: a Retry that cannot retry, or a
  // reload that discards the rename above, would both be lies.
  await expect(recovery.getByRole('button', { name: /reload|retry|try again/iu })).toHaveCount(0);
  await expect(page.locator('[data-creative-partner-host="true"]')).toHaveCount(0);

  // The editor is outside the boundary: still mounted, still holding the words. The sheet
  // presentation legitimately hides the dock while it is up, so the words are read from the
  // editor state rather than from a row this presentation does not render.
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  expect(await layerNames()).toEqual(['Evening balance pass']);
  expect((await readCcDocument(page))?.undo).toBe(1);

  const back = recovery.getByRole('button', { name: ASK_WORKSPACE_LOAD_COPY.returnToEditor, exact: true });
  await expect(back).toBeFocused();

  // The production boundary accepts a second recovery action when its caller
  // supplies one. This AppShell route intentionally supplies only Back to
  // Editor, so add a test-only second action to the real stable frame and
  // exercise the same two-control browser Tab order without widening product
  // navigation or introducing a retry that cannot work.
  await recovery.evaluate((element) => {
    const actions = element.querySelector('section > div:last-child');
    if (!actions) throw new Error('Ask recovery action row unavailable.');
    const alternate = document.createElement('button');
    alternate.dataset.askRecoveryTestAlternate = 'true';
    alternate.textContent = 'Alternate recovery action';
    alternate.type = 'button';
    actions.append(alternate);
  });
  const alternate = recovery.locator('[data-ask-recovery-test-alternate="true"]');
  await back.press('Tab');
  await expect(alternate).toBeFocused();
  await alternate.press('Tab');
  await expect(back).toBeFocused();
  await back.press('Shift+Tab');
  await expect(alternate).toBeFocused();
  await alternate.press('Escape');

  await expect(recovery).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(row).toHaveAttribute('data-layer-name', 'Evening balance pass');
  expect((await readCcDocument(page))?.undo).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { __cpLoadBoundaryMarker?: string }).__cpLoadBoundaryMarker)).toBe('same-document');
  expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1);

  await attachCpEvidence(testInfo, 'cp-host-load-boundary.json',
    JSON.stringify({ blocked, consoleErrors, layerName: 'Evening balance pass', undo: 1 }, null, 2), 'application/json');
});
