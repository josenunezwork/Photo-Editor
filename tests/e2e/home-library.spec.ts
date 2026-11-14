import { CLOSE_DOCUMENT_DIALOG_COPY } from '@/ui/dialogs/CloseDocumentDialog.copy';
import { expect, test, type Page } from '@playwright/test';

import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { RECOVERY_REVIEW_COPY, RECOVERY_SELECTED_DELETE_COPY, RECOVERY_STARTUP_NOTICE_COPY } from '@/ui/canvas/recoverySessionCopy';

import { clickStartMoreOption, collectBrowserErrors, expectProjectHub, getStatus, mainCanvas } from './helpers';

const EXPERIENCE_MODE_STORAGE_KEY = 'gimpshop:experienceMode';

// The additive, document-agnostic library surface the automation bridge exposes.
// Declared locally so the spec does not have to import app source into the test
// build; the shapes mirror src/automationRuntime/AutomationBridge.tsx.
interface LibraryProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  documents: unknown[];
}

interface LibraryAutomationApi {
  createProject: (name: string) => Promise<LibraryProjectSummary>;
  listProjects: () => Promise<LibraryProjectSummary[]>;
  runEditorCommand: (request: { id: string }) => Promise<{ outcome: string }>;
}

interface LibraryAutomationWindow {
  gimpshopAutomation?: LibraryAutomationApi;
}

test.use({ viewport: { height: 1000, width: 1440 } });

// IMP8 PM-first shell: every boot lands on the Project Hub (`hubOpen` initial
// true), a full-bleed sibling layer inside the always-mounted #canvas-workspace.
// This mirrors helpers.ts `openFreshEditor` semantics without importing it, so the
// spec's private boot stays independent of the shared helper module.
async function bootEssentialsHub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.clear();
  });
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Boolean((window as LibraryAutomationWindow).gimpshopAutomation)))
    .toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');
  await expectProjectHub(page);
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
}

// Pro tests need experienceMode='pro' seeded before boot AND kept across reloads.
// addInitScript re-runs on every navigation (including reload), so it clears
// localStorage and re-seeds the mode each time; IndexedDB (the library store) is
// untouched, which is exactly what lets a created project survive the reload.
async function bootProHub(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    window.localStorage.clear();
    window.localStorage.setItem(key, 'pro');
  }, EXPERIENCE_MODE_STORAGE_KEY);
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => Boolean((window as LibraryAutomationWindow).gimpshopAutomation)))
    .toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
}

// Enter the editor from the hub via the Start section's Quick canvas tile. The
// PanelDock (which hosts the Pro `#project-panel`) is hidden while the hub is open,
// so a document must be opened first to reach it. Navigating to Start is idempotent
// on a fresh boot and required after a reload once a project exists (the adaptive
// landing then becomes the Projects section).
async function enterEditorViaQuickCanvas(page: Page): Promise<void> {
  await page.locator('[data-hub-nav="start"]').click();
  await clickStartMoreOption(page);
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
}

// Every accessor re-derives the bridge from `window` INSIDE page.evaluate: the
// callback is serialized and run in the browser, so it cannot close over any
// Node-scope helper. The throw makes a missing bridge a clear failure.
function libraryApi(page: Page) {
  return {
    createProject: (name: string) =>
      page.evaluate((projectName) => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.createProject(projectName);
      }, name),
    listProjects: () =>
      page.evaluate(() => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.listProjects();
      }),
    runEditorCommand: (id: string) =>
      page.evaluate((commandId) => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.runEditorCommand({ id: commandId });
      }, id),
  };
}

test('Project Hub renders with zero documents and yields to the canvas on Quick canvas', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootEssentialsHub(page);

  // Boot with no document → the Project Hub is the landing surface inside the
  // always-mounted workspace. The pixel-canary canvas stays mounted in both states
  // (that is the whole point of keeping #canvas-workspace unconditional), so
  // document presence — not the canvas count — is what separates hub from editor.
  // A fresh context has an empty IndexedDB, so the adaptive landing is the Start
  // section, where Quick canvas is zero-click reachable.
  await expectProjectHub(page);
  await expect(page.locator('[data-hub-section="start"]')).toBeVisible();
  expect((await getStatus(page)).document).toBeNull();

  // Creating a document leaves the hub (`hubOpen` → false): the hub layer hides
  // and the effect-comparison canary canvas is the visible surface, with the
  // editor chrome restored (`data-hub-open="false"`).
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(1600);
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect(mainCanvas(page)).toBeVisible();
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');

  // Closing the last tab returns to zero documents → the hub comes back
  // automatically. A fresh Quick canvas is dirty, so the themed Radix
  // close-confirm dialog gates the close. The destructive button is activated by
  // keyboard: Radix swallows the first synthetic pointer event that lands while
  // the dialog is still animating in, so focus + Enter is the deterministic way
  // to confirm.
  await page.getByRole('button', { name: 'Close Untitled, unsaved changes' }).click();
  const closeDialog = page.getByRole('alertdialog', { name: 'Close Document' });
  await expect(closeDialog).toBeVisible();
  await expect(closeDialog.getByRole('button', { name: CLOSE_DOCUMENT_DIALOG_COPY.saveCopy, exact: true })).toBeVisible();
  const discardButton = closeDialog.getByRole('button', { name: 'Close without saving' });
  await discardButton.focus();
  await page.keyboard.press('Enter');
  await expect(closeDialog).toBeHidden();

  await expect.poll(async () => (await getStatus(page)).document).toBeNull();
  await expectProjectHub(page);
  // `hubSection` is sticky across enter/leave within a session, so the hub returns
  // to the Start section it was on when the document was created.
  await expect(page.locator('[data-hub-section="start"]')).toBeVisible();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
  browserErrors.assertClean();
});

test('a Pro Library project renders in the Project panel and survives a reload', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootProHub(page);

  const api = libraryApi(page);
  const projectName = 'Launch Campaign';

  // Leave the hub for the editor first: the PanelDock (and with it the Pro-only
  // `#project-panel`) is hidden while the hub is open, so the panel is only
  // reachable from editor mode.
  await enterEditorViaQuickCanvas(page);

  // Expand the Pro-only Project panel (default-collapsed), then persist a project
  // through the document-agnostic bridge. Both drive the same store the panel reads.
  // This dock panel is orthogonal to the hub — `editor.window.toggle-project-panel`
  // is unchanged by the PM-first inversion.
  await api.runEditorCommand('editor.window.toggle-project-panel');
  const created = await api.createProject(projectName);
  expect(created.name).toBe(projectName);

  const panel = page.locator('#project-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator(`[data-project-row="${created.id}"]`)).toBeVisible();
  await expect(panel.locator('[data-project-name]')).toHaveText(projectName);

  // Wait for the dirty tab's real checkpoint before reload so recovery cleanup
  // always exercises durable data rather than depending on autosave timing.
  await expect
    .poll(() => page.evaluate(async () => {
      const { loadRecoverySessions } = await import('/src/lib/platform/sessionRecovery.ts');
      return (await loadRecoverySessions()).length;
    }), { message: 'the dirty quick canvas has checkpointed', timeout: 30_000 })
    .toBeGreaterThan(0);

  // Reload: localStorage is re-cleared/re-seeded (mode stays Pro), IndexedDB is
  // not, so the durable project must reappear once the panel is expanded again.
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation))).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');

  // Startup tells, it never opens the review: the one checkpoint arrives as the Hub's notice (or, when
  // the startup read still saw the previous page holding it, as the Hub's button after a re-read).
  // Restore would restore it directly, so Dismiss the notice and open the review from the Hub button.
  const recovery = page.getByRole('dialog', { name: RECOVERY_REVIEW_COPY.label });
  const notice = page.getByRole('region', { name: RECOVERY_STARTUP_NOTICE_COPY.region });
  await expect(async () => {
    if (await notice.isVisible()) await notice.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.dismiss, exact: true }).click({ timeout: 2_000 });
    await page.getByRole('button', { name: RECOVERY_REVIEW_COPY.label, exact: true }).click({ timeout: 2_000 });
    await expect(recovery).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(recovery.getByRole('list', { name: RECOVERY_REVIEW_COPY.identities }).getByRole('listitem')).toHaveCount(1);
  await recovery.getByRole('button', { name: RECOVERY_SELECTED_DELETE_COPY.openAll, exact: true }).click();
  const deletionReview = page.getByRole('dialog', { name: RECOVERY_SELECTED_DELETE_COPY.title });
  await expect(deletionReview).toBeVisible();
  await deletionReview.getByRole('button', { name: RECOVERY_SELECTED_DELETE_COPY.confirm, exact: true }).click();
  await expect(deletionReview.getByRole('status')).toHaveText(RECOVERY_SELECTED_DELETE_COPY.settled(1, 1));
  await deletionReview.getByRole('button', { name: RECOVERY_SELECTED_DELETE_COPY.back, exact: true }).click();
  await expect
    .poll(() => page.evaluate(async () => {
      const { loadRecoverySessions } = await import('/src/lib/platform/sessionRecovery.ts');
      return (await loadRecoverySessions()).length;
    }), { message: 'the reviewed quick-canvas checkpoint has been deleted' })
    .toBe(0);
  await recovery.getByRole('button', { name: dialogCloseMeta(RECOVERY_REVIEW_COPY.label).ariaLabel, exact: true }).click();
  await expect(recovery).toBeHidden();

  await expect
    .poll(async () => (await api.listProjects()).map((project) => project.name))
    .toContain(projectName);

  // Re-enter the editor to reach the PanelDock again (the reload lands on the hub).
  await enterEditorViaQuickCanvas(page);

  await api.runEditorCommand('editor.window.toggle-project-panel');
  const reloadedPanel = page.locator('#project-panel');
  await expect(reloadedPanel).toBeVisible();
  await expect(reloadedPanel.locator(`[data-project-row="${created.id}"]`)).toBeVisible();
  await expect(reloadedPanel.locator('[data-project-name]')).toHaveText(projectName);
  browserErrors.assertClean();
});
