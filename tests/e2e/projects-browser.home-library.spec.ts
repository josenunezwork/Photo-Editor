import { expect, test, type Page } from '@playwright/test';

import {
  collectBrowserErrors,
  expectHomeDashboard,
  libraryApi,
} from './helpers';

// IMP7-14 — the Projects browser e2e coverage.
//
// FILE NAME: this spec must run under the DEFAULT (hosted-disabled, port 4179)
// projects — the browser is free in both editions and renders no cloud UI on a
// standalone build. playwright.config.ts routes projects purely by a `testMatch`
// regex on the file path, and the `chromium-desktop` project matches
//   /(?:editor-canary|home-library|ux-intuitiveness)\.spec\.ts/
// (a substring match whose token must be the final path segment before
// `.spec.ts`). Naming this file `projects-browser.home-library.spec.ts` makes it
// end in `home-library.spec.ts`, so it inherits the desktop project's 1440×1000
// viewport and non-hosted baseURL WITHOUT editing the shared config, and it never
// matches the `hosted-access.spec.ts` regex. (A bare `projects-browser.spec.ts`
// would match no project at all and silently never run.)

const PROJECTS_BROWSER_COMMAND = 'editor.window.projects-browser';

// Boot a fresh Essentials editor with cleared localStorage. IndexedDB is left
// untouched — each Playwright test gets its own browser context, so the library
// store starts empty here but survives an in-test reload (scenario 2).
async function bootFreshEditor(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.clear();
  });
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');
}

// Wait for the bridge to re-attach after a reload (localStorage is re-cleared by
// the persisted init script; IndexedDB — and therefore any created project — is
// preserved).
async function waitForBridge(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
}

test('opens the Projects browser to its empty state and closes on Esc without losing Home', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootFreshEditor(page);
  const api = libraryApi(page);

  // The Home dashboard advertises the browser through a dedicated tile.
  await expectHomeDashboard(page);
  await expect(page.getByRole('button', { name: 'Browse your projects' })).toBeVisible();

  // The Window-menu command opens the always-mounted overlay (no route, no
  // unmount of the canvas / Home tree beneath it).
  await api.runEditorCommand(PROJECTS_BROWSER_COMMAND);
  const overlay = page.locator('#projects-browser');
  await expect(overlay).toBeVisible();
  await expect(overlay.locator('[data-projects-empty]')).toBeVisible();

  // Esc dismisses the overlay and reveals the still-mounted Home dashboard.
  await page.keyboard.press('Escape');
  await expect(overlay).toBeHidden();
  await expectHomeDashboard(page);
  browserErrors.assertClean();
});

test('shows a created project card, opens its detail, and persists notes across a reload', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootFreshEditor(page);
  const api = libraryApi(page);

  const created = await api.createProject('Reload Survivor');

  await api.runEditorCommand(PROJECTS_BROWSER_COMMAND);
  const overlay = page.locator('#projects-browser');
  await expect(overlay).toBeVisible();

  const card = overlay.locator(`[data-project-card="${created.id}"]`);
  await expect(card).toBeVisible();

  // Clicking the card content-swaps the overlay to the detail view.
  await card.click();
  const detail = overlay.locator(`[data-project-detail="${created.id}"]`);
  await expect(detail).toBeVisible();

  // Type notes and flush the debounced autosave via blur (onBlur → flushNotes).
  const notes = detail.locator('[data-project-notes]');
  const notesText = 'Autosaved from the Projects browser e2e.';
  await notes.fill(notesText);
  await notes.blur();
  await expect(notes).toHaveValue(notesText);

  // Reload: localStorage is re-cleared by the init script, IndexedDB is not — so
  // the durable notes must reappear once the browser is re-opened and the project
  // re-selected.
  await page.reload();
  await waitForBridge(page);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');

  const apiAfterReload = libraryApi(page);
  await apiAfterReload.runEditorCommand(PROJECTS_BROWSER_COMMAND);
  const reopened = page.locator('#projects-browser');
  await expect(reopened).toBeVisible();
  await reopened.locator(`[data-project-card="${created.id}"]`).click();
  await expect(
    reopened.locator(`[data-project-detail="${created.id}"] [data-project-notes]`),
  ).toHaveValue(notesText);
  browserErrors.assertClean();
});

test('reflects updated notes and color and renders honest baseline analytics', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootFreshEditor(page);
  const api = libraryApi(page);

  const created = await api.createProject('Metadata Subject');

  // Set metadata through the bridge BEFORE opening the detail view: the notes
  // textarea seeds its draft on project-id change, so mutating an already-open
  // detail would not re-seed the field.
  const notesText = 'Brand exploration — round two.';
  await api.updateProjectMetadata(created.id, { colorTag: 'blue', notes: notesText });

  // Baseline analytics are honest and local: a project with no documents reports
  // zero across the board.
  const analytics = await api.getProjectAnalytics(created.id);
  expect(analytics.documentCount).toBe(0);
  expect(analytics.layerCount).toBe(0);
  expect(analytics.totalPixels).toBe(0);

  await api.runEditorCommand(PROJECTS_BROWSER_COMMAND);
  const overlay = page.locator('#projects-browser');
  await expect(overlay).toBeVisible();
  await overlay.locator(`[data-project-card="${created.id}"]`).click();

  const detail = overlay.locator(`[data-project-detail="${created.id}"]`);
  await expect(detail).toBeVisible();

  // Both metadata edits are reflected: the notes value and the pressed color swatch.
  await expect(detail.locator('[data-project-notes]')).toHaveValue(notesText);
  await expect(detail.locator('[data-project-color="blue"]')).toHaveAttribute('aria-pressed', 'true');

  // The analytics strip renders with the zero-document baseline visible.
  const analyticsStrip = detail.locator('[data-project-analytics]');
  await expect(analyticsStrip).toBeVisible();
  await expect(analyticsStrip).toContainText('Documents');
  browserErrors.assertClean();
});
