import { expect, test, type Page } from '@playwright/test';
import { PROJECT_FOOTER_COPY as FOOTER_COPY } from '@/ui/projects/projectDetailCopy';

import {
  clickStartMoreOption,
  collectBrowserErrors,
  expectProjectHub,
  getStatus,
  libraryApi,
  mainCanvas,
} from './helpers';

// IMP8 PM-first shell — the Projects section of the Project Hub, e2e coverage.
//
// FILE NAME: this spec must run under the DEFAULT (hosted-disabled, port 4179)
// projects — the Projects surface is free in both editions and renders no cloud
// UI on a standalone build. playwright.config.ts routes projects purely by a
// `testMatch` regex on the file path, and the `chromium-desktop` project matches
//   /(?:editor-canary|home-library|ux-intuitiveness)\.spec\.ts/
// (a substring match whose token must be the final path segment before
// `.spec.ts`). Naming this file `projects-browser.home-library.spec.ts` makes it
// end in `home-library.spec.ts`, so it inherits the desktop project's 1440×1000
// viewport and non-hosted baseURL WITHOUT editing the shared config, and it never
// matches the `hosted-access.spec.ts` regex. (A bare `projects-browser.spec.ts`
// would match no project at all and silently never run.)

const PROJECT_HUB_COMMAND = 'editor.window.project-hub';

// Boot a fresh Essentials hub with cleared localStorage. IndexedDB is left
// untouched — each Playwright test gets its own browser context, so the library
// store starts empty here but survives an in-test reload (scenario 2). Mirrors
// helpers.ts `openFreshEditor`: every boot lands on the Project Hub, a full-bleed
// sibling layer inside the always-mounted #canvas-workspace.
async function bootFreshHub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.clear();
  });
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');
  await expectProjectHub(page);
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
}

// Wait for the bridge to re-attach after a reload (localStorage is re-cleared by
// the persisted init script; IndexedDB — and therefore any created project — is
// preserved).
async function waitForBridge(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
}

test('keeps adaptive empty-profile focus on the active hub section', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootFreshHub(page);

  const activeSection = page.locator('nav[aria-label="Project Hub sections"] button[aria-current="page"]');
  await expect(activeSection).toHaveText('Start');
  await expect(activeSection).toBeFocused();
  browserErrors.assertClean();
});

test('surfaces the Projects section from the hub and the Project Hub command returns to it after a document visit', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootFreshHub(page);
  const api = libraryApi(page);

  // Enter the editor via Quick canvas so a live document exists — that is what
  // lets us later leave the hub again (`setHubOpen(false)` is a guarded no-op with
  // no live document). The Start section is the fresh-boot adaptive landing (empty
  // library), so the Quick canvas tile is zero-click reachable.
  await expect(page.locator('[data-hub-section="start"]')).toBeVisible();
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(1600);
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect(mainCanvas(page)).toBeVisible();

  // A durable project so the Projects grid (not the empty state) renders.
  await api.createProject('Reachable Project');

  // Leave the editor for the hub through the Window-menu command (bridge-driven,
  // no route, no unmount of the canvas beneath it). The hub reopens on its sticky
  // Start section.
  await api.runEditorCommand(PROJECT_HUB_COMMAND);
  await expectProjectHub(page);

  // The Projects section is reachable from the left nav rail and shows the durable
  // card grid — the replacement for the retired #projects-browser overlay.
  await page.locator('[data-hub-nav="projects"]').click();
  await expect(page.locator('[data-hub-section="projects"]')).toBeVisible();
  await expect(page.locator('[data-project-grid]')).toBeVisible();

  // Esc inside the hub with no detail open and a live document returns to the
  // editor without changing the section, then the Project Hub command must land
  // back on the still-sticky Projects section — proving the section survives an
  // editor round trip.
  await page.keyboard.press('Escape');
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect(mainCanvas(page)).toBeVisible();

  await api.runEditorCommand(PROJECT_HUB_COMMAND);
  await expectProjectHub(page);
  await expect(page.locator('[data-hub-section="projects"]')).toBeVisible();
  await expect(page.locator('[data-project-grid]')).toBeVisible();
  browserErrors.assertClean();
});

test('shows a created project card, opens its detail, and persists notes across a reload', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootFreshHub(page);
  const api = libraryApi(page);

  const created = await api.createProject('Reload Survivor');

  // Navigate the hub to the Projects section; the card grid is the standalone
  // surface (no cloud UI on a hosted-disabled build).
  await page.locator('[data-hub-nav="projects"]').click();
  const projectsPane = page.locator('[data-hub-section="projects"]');
  await expect(projectsPane).toBeVisible();

  const card = projectsPane.locator(`[data-project-card="${created.id}"]`);
  await expect(card).toBeVisible();

  // Clicking the card content-swaps the Projects pane to the detail view.
  await card.click();
  const detail = projectsPane.locator(`[data-project-detail="${created.id}"]`);
  await expect(detail).toBeVisible();
  await expect(detail.locator('[data-project-detail-title]')).toBeFocused();

  // Returning from detail keeps the keyboard on the card that opened it instead
  // of dropping focus back on the hub rail.
  await detail.locator('[data-project-detail-back]').click();
  await expect(card).toBeFocused();
  await card.click();
  await expect(detail.locator('[data-project-detail-title]')).toBeFocused();

  // Notes now live in a disclosure that defaults COLLAPSED on a fresh (empty-notes)
  // project (IMP10 D1: `notesDefaultOpen` is false until notes exist), so the
  // textarea is not mounted until the disclosure is expanded. Open it first.
  await detail.locator('[data-project-notes-toggle]').click();

  // Type notes and flush the debounced autosave via blur (onBlur → flushNotes).
  const notes = detail.locator('[data-project-notes]');
  const notesText = 'Autosaved from the Project Hub e2e.';
  await notes.fill(notesText);
  await notes.blur();
  await expect(notes).toHaveValue(notesText);

  // Reload: localStorage is re-cleared by the init script, IndexedDB is not — so
  // the durable notes must reappear once the Projects section is re-opened and the
  // project re-selected. `hubProjectId` is ephemeral, so the reload lands on the
  // card grid, not the detail view.
  await page.reload();
  await waitForBridge(page);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');

  await page.locator('[data-hub-nav="projects"]').click();
  const reopenedPane = page.locator('[data-hub-section="projects"]');
  await expect(reopenedPane).toBeVisible();
  await reopenedPane.locator(`[data-project-card="${created.id}"]`).click();
  await expect(
    reopenedPane.locator(`[data-project-detail="${created.id}"] [data-project-notes]`),
  ).toHaveValue(notesText);
  browserErrors.assertClean();
});

test('reflects updated notes and color and renders honest baseline analytics', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await bootFreshHub(page);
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

  await page.locator('[data-hub-nav="projects"]').click();
  const projectsPane = page.locator('[data-hub-section="projects"]');
  await expect(projectsPane).toBeVisible();
  await projectsPane.locator(`[data-project-card="${created.id}"]`).click();

  const detail = projectsPane.locator(`[data-project-detail="${created.id}"]`);
  await expect(detail).toBeVisible();

  // Both metadata edits are reflected: the notes value and the pressed color swatch.
  await expect(detail.locator('[data-project-notes]')).toHaveValue(notesText);
  // The colour label lives in Project options › Color Label.
  await detail.getByRole('button', { name: 'Project options' }).click();
  await page.getByRole('menuitem', { name: 'Color Label' }).click();
  await expect(page.locator('[data-project-color="blue"]')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(detail).toBeVisible();

  const footer = detail.getByRole('region', { name: FOOTER_COPY.region });
  const toggle = footer.getByRole('button', { name: FOOTER_COPY.details });
  const metadata = footer.locator('[data-project-metadata]');
  await expect(footer).toContainText(FOOTER_COPY.count(0, false));
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(metadata).toBeHidden();

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(metadata).toBeVisible();
  for (const label of [FOOTER_COPY.layers, FOOTER_COPY.megapixels, FOOTER_COPY.created, FOOTER_COPY.lastOpened, FOOTER_COPY.timesOpened]) {
    await expect(metadata.getByText(label, { exact: true })).toBeVisible();
  }
  browserErrors.assertClean();
});
