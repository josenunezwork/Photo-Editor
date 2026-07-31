import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  collectBrowserErrors,
  dropImagePngsOnto,
  expectProjectHub,
  libraryApi,
  mainCanvas,
  openFreshEditor,
  type LibraryDocumentSummary,
} from './helpers';

// IMP9 "PM as the moat" — end-to-end coverage of the six project-management
// pillars that make the Library, not a document tab, the primary workflow:
// keyboard-first culling, the cull overlay (a real pointer-capture regression
// check for an overlay INSIDE #canvas-workspace), per-document version history,
// hub-wide search, tab-free bulk ingest, and portable `.gimpshoproj` roundtrips.
//
// FILE NAME: like `projects-browser.home-library.spec.ts`, this rides the
// `chromium-desktop` project's testMatch regex
//   /(?:editor-canary|home-library|ux-intuitiveness)\.spec\.ts/
// by ending in `home-library.spec.ts`, inheriting the 1440×1000 viewport and the
// non-hosted (port 4179) baseURL WITHOUT editing the shared config. A bare
// `projects-culling.spec.ts` would match NO project and silently never run
// (IMP7 learning) — verify against playwright.config.ts before renaming.

// --- Shared navigation + seeding helpers ---------------------------------

/** Open the Projects section from the hub rail and assert the grid is present. */
async function gotoProjects(page: Page): Promise<void> {
  await page.locator('[data-hub-nav="projects"]').click();
  await expect(page.locator('[data-hub-section="projects"]')).toBeVisible();
}

/**
 * Content-swap the Projects pane to a project's detail view. `hubProjectId` is
 * sticky store state, so re-opening the hub can already land on the detail — in
 * which case there is no card to click. Handle both: click the card only when the
 * grid (not the detail) is showing.
 */
async function openProjectDetail(page: Page, projectId: string): Promise<Locator> {
  const detail = page.locator(`[data-project-detail="${projectId}"]`);
  if (!(await detail.isVisible())) {
    await page.locator('[data-hub-section="projects"]').locator(`[data-project-card="${projectId}"]`).click();
  }
  await expect(detail).toBeVisible();
  return detail;
}

/**
 * Seed `names.length` snapshot documents into an OPEN project detail via a real
 * bulk-ingest drop, then wait for the grid to render every tile. Returns the
 * fresh, ingest-ordered document summaries (order = drop order = grid `added`
 * sort) so a caller can address tiles by their stable ref id.
 */
async function seedDocumentsByDrop(
  page: Page,
  projectId: string,
  names: readonly string[],
): Promise<LibraryDocumentSummary[]> {
  const detail = page.locator(`[data-project-detail="${projectId}"]`);
  await dropImagePngsOnto(page, detail, names);
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(names.length);
  const api = libraryApi(page);
  const project = (await api.listProjects()).find((candidate) => candidate.id === projectId);
  if (!project) {
    throw new Error(`Seeded project ${projectId} was not found in the library.`);
  }
  return project.documents;
}

// -------------------------------------------------------------------------
// Journey 1 — CULLING: rate/flag by real clicks, filter, export picks, persist.
// -------------------------------------------------------------------------

test('rates and flags documents by real click, filters to picks, exports them, and persists across a reload', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const api = libraryApi(page);

  const project = await api.createProject('Cull Session');
  await gotoProjects(page);
  await openProjectDetail(page, project.id);
  const docs = await seedDocumentsByDrop(page, project.id, ['alpha.png', 'bravo.png', 'charlie.png']);

  const tile = (id: string) => page.locator(`[data-project-doc-tile="${id}"]`);

  // REAL mouse clicks only — synthetic .click() cannot detect pointer-capture
  // swallowing (IMP8 bugs b876710/e9a84cd). Playwright's locator.click() drives
  // trusted browser input, so these both set state AND exercise the seal.
  await tile(docs[0].id).locator('[data-project-doc-rating-star="4"]').click();
  await expect(tile(docs[0].id)).toHaveAttribute('data-project-doc-rating', '4');

  // The flag toggle cycles none → pick → reject → none; one click lands on pick.
  await tile(docs[1].id).locator('[data-project-doc-flag-toggle]').click();
  await expect(tile(docs[1].id)).toHaveAttribute('data-project-doc-flag', 'pick');

  // Filter to Picks: the batch bar (and "Export picks") appears only once a
  // filter narrows the grid.
  await page.locator('[data-doc-cull-filter] [data-doc-cull-filter-value="picks"]').click();
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(1);
  await expect(page.locator('[data-doc-batch-bar]')).toBeVisible();

  // Export picks → assert the download fires (runProjectExport downloads each
  // filtered doc through the same anchor-download path as per-document export).
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-doc-batch-export]').click(),
  ]);
  expect(download.suggestedFilename().length).toBeGreaterThan(0);

  // Reload (localStorage cleared by the init script; IndexedDB — and the rating /
  // flag — persist) → both editorial decisions survive.
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => Boolean(window.gimpshopAutomation)))
    .toBe(true);
  await gotoProjects(page);
  await openProjectDetail(page, project.id);
  await expect(tile(docs[0].id)).toHaveAttribute('data-project-doc-rating', '4');
  await expect(tile(docs[1].id)).toHaveAttribute('data-project-doc-flag', 'pick');

  browserErrors.assertClean();
});

// -------------------------------------------------------------------------
// Journey 2 — CULL OVERLAY: real-click close (pointer-capture regression) + the
// pure keyboard model. A live document is mounted first so the canvas pointer-
// capture path is ACTUALLY active beneath the overlay — otherwise the seal would
// pass vacuously.
// -------------------------------------------------------------------------

test('opens the cull overlay over a live document, closes it by real click, and drives the keyboard model', async ({ page }) => {
  await openFreshEditor(page);
  const api = libraryApi(page);

  // A live blank document makes #canvas-workspace's pointer handlers run, so the
  // overlay's root onPointerDown stopPropagation seal is genuinely under test.
  await api.createBlankDocument(640, 480, 'Live Canvas');

  const project = await api.createProject('Cull Overlay');
  await gotoProjects(page);
  await openProjectDetail(page, project.id);
  const docs = await seedDocumentsByDrop(page, project.id, ['one.png', 'two.png', 'three.png']);

  // Open the overlay — a full-pane sibling inside #canvas-workspace (NOT a Radix
  // Dialog).
  await page.locator('[data-cull-open]').click();
  const overlay = page.locator('[data-cull-mode]');
  await expect(overlay).toBeVisible();
  await expect(page.locator('[data-cull-counter]')).toContainText('1 of 3');

  // FULL-BLEED regression guard (IMP10): the overlay is now an `absolute inset-0`
  // sibling of ProjectHub directly under #canvas-workspace, NOT a child of
  // ProjectDetail's scroll pane. Assert its box covers the workspace on every edge
  // — the old in-detail mount could never satisfy this.
  const overlayBox = await overlay.boundingBox();
  const workspaceBox = await page.locator('#canvas-workspace').boundingBox();
  expect(overlayBox).not.toBeNull();
  expect(workspaceBox).not.toBeNull();
  if (overlayBox && workspaceBox) {
    expect(overlayBox.x).toBeLessThanOrEqual(workspaceBox.x + 1);
    expect(overlayBox.y).toBeLessThanOrEqual(workspaceBox.y + 1);
    expect(overlayBox.x + overlayBox.width).toBeGreaterThanOrEqual(workspaceBox.x + workspaceBox.width - 1);
    expect(overlayBox.y + overlayBox.height).toBeGreaterThanOrEqual(workspaceBox.y + workspaceBox.height - 1);
  }

  // MANDATORY pointer-capture regression check: a REAL click on a button inside
  // the canvas section. If the seal regressed, the canvas would swallow this and
  // the overlay would stay open.
  await page.locator('[data-cull-close]').click();
  await expect(overlay).toBeHidden();

  // Reopen and drive the pure key mapper: ArrowRight navigates; digits rate then
  // auto-advance; p/x flag then auto-advance; 0 clears rating (no advance); Esc
  // closes. Each mutating key is followed by an assertion on its observable effect
  // (the underlying grid tile, addressable behind the overlay) BEFORE the next
  // key — the overlay re-binds its scoped key listener on each render, so a burst
  // of un-paced presses could otherwise read a stale "current" document.
  const tile = (id: string) => page.locator(`[data-project-doc-tile="${id}"]`);
  await page.locator('[data-cull-open]').click();
  await expect(overlay).toBeVisible();
  await expect(page.locator('[data-cull-counter]')).toContainText('1 of 3');

  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-cull-counter]')).toContainText('2 of 3');

  await page.keyboard.press('3'); // rate doc 2 = ★3, then advance to doc 3
  await expect(tile(docs[1].id)).toHaveAttribute('data-project-doc-rating', '3');
  await expect(page.locator('[data-cull-counter]')).toContainText('3 of 3');

  await page.keyboard.press('p'); // pick doc 3, advance (clamped at the last item)
  await expect(tile(docs[2].id)).toHaveAttribute('data-project-doc-flag', 'pick');

  await page.keyboard.press('x'); // reject doc 3 (replaces pick), advance (clamped)
  await expect(tile(docs[2].id)).toHaveAttribute('data-project-doc-flag', 'reject');

  await page.keyboard.press('0'); // clear doc 3's rating (already unrated), NO advance
  await page.keyboard.press('Escape');
  await expect(overlay).toBeHidden();

  // The underlying grid reflects every keyboard mutation.
  await expect(tile(docs[1].id)).toHaveAttribute('data-project-doc-rating', '3');
  await expect(tile(docs[2].id)).toHaveAttribute('data-project-doc-flag', 'reject');
  await expect(tile(docs[2].id)).toHaveAttribute('data-project-doc-rating', '0');
});

// -------------------------------------------------------------------------
// Journey 3 — VERSIONS: save a version from the Pro ProjectPanel, view it in the
// detail popover, open a non-destructive copy, and restore (asserting the head
// swap through the bridge's updatedAt bump).
// -------------------------------------------------------------------------

test('saves a document version from the Project panel, then opens a copy and restores it from the detail popover', async ({ page }) => {
  await openFreshEditor(page);
  const api = libraryApi(page);

  // Save version lives in the Pro-only ProjectPanel; switch workspaces via the
  // registered View-menu command.
  await api.runEditorCommand('editor.view.use-pro-workspace');
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');

  const project = await api.createProject('Versioned');
  // A live document + its project linkage is what lights up "Save version". The
  // ProjectPanel "Add current document" records that linkage as it snapshots.
  await api.createBlankDocument(320, 240, 'Draft');

  // Leave the hub for the editor (a live document exists, so Esc closes it) to
  // reach the Pro dock.
  await page.keyboard.press('Escape');
  await expect(page.locator('#project-hub')).toBeHidden();

  // Expand the collapsed Project panel (default-collapsed in the Pro dock).
  await page.getByRole('button', { name: /Expand Project panel/ }).click();
  const addDocument = page.locator(`[data-project-add-document="${project.id}"]`);
  await expect(addDocument).toBeVisible();
  await addDocument.click();

  // Once the live document is linked to a snapshot ref, "Save version" appears.
  const saveVersion = page.locator(`[data-project-save-version="${project.id}"]`);
  await expect(saveVersion).toBeVisible();
  await saveVersion.click();
  // The button re-enables once the async snapshot + pushDocumentVersion settles.
  await expect(saveVersion).toBeEnabled();

  // Reopen the hub and land on the project detail; its head document now reports
  // one saved version.
  await api.runEditorCommand('editor.window.project-hub');
  await expectProjectHub(page);
  await gotoProjects(page);
  const detail = await openProjectDetail(page, project.id);

  const versionsButton = detail.locator('[data-doc-versions]');
  await expect(versionsButton).toHaveAttribute('aria-label', /\(1\)/);

  // Open a non-destructive copy in a new tab (leaves the hub for the editor). The
  // versions popover is a Radix Popover.Portal — its content mounts on `body`,
  // OUTSIDE the detail subtree — so it is addressed page-wide, not under `detail`.
  await versionsButton.click();
  await expect(page.locator('[data-doc-versions-popover]')).toBeVisible();
  await page.locator('[data-doc-version-open]').first().click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect(mainCanvas(page)).toBeVisible();

  // Restore: the head↔version swap bumps the project's updatedAt, observable
  // through the bridge.
  const beforeRestore = (await api.listProjects()).find((candidate) => candidate.id === project.id);
  await api.runEditorCommand('editor.window.project-hub');
  await expectProjectHub(page);
  await gotoProjects(page);
  const detailAgain = await openProjectDetail(page, project.id);
  await detailAgain.locator('[data-doc-versions]').click();
  await expect(page.locator('[data-doc-versions-popover]')).toBeVisible();
  await page.locator('[data-doc-version-restore]').first().click();
  await page.getByRole('button', { name: 'Restore Version' }).click();

  await expect
    .poll(async () => {
      const after = (await api.listProjects()).find((candidate) => candidate.id === project.id);
      return (after?.updatedAt ?? 0) > (beforeRestore?.updatedAt ?? 0);
    })
    .toBe(true);
});

// -------------------------------------------------------------------------
// Journey 4 — SEARCH: hub-wide search over names, notes (snippet), and document
// titles; grouped, highlighted results; Enter jumps to the project detail.
// -------------------------------------------------------------------------

test('searches the hub across notes snippets and document titles, then jumps to the project detail on Enter', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const api = libraryApi(page);

  const project = await api.createProject('Yosemite');
  await api.updateProjectMetadata(project.id, {
    notes: 'golden hour sunset reference plates gathered along the valley ridge',
  });
  await gotoProjects(page);
  await openProjectDetail(page, project.id);
  await seedDocumentsByDrop(page, project.id, ['sunrise-ridge.png', 'valley-floor.png']);

  const search = page.locator('[data-hub-search]');
  const results = page.locator('[data-hub-search-results]');

  // A notes-only term surfaces a project result carrying a highlighted snippet.
  await search.fill('sunset');
  await expect(results).toBeVisible();
  await expect(page.locator('[data-hub-search-result]').first()).toBeVisible();
  await expect(results.locator('mark').first()).toBeVisible();
  await expect(results).toContainText('sunset');

  // A document-title term surfaces the matching document row (grouped separately).
  await search.fill('sunrise');
  await expect(page.locator('[data-hub-search-result]')).toContainText('sunrise-ridge');

  // Enter activates the top result and lands on the owning project's detail view.
  await search.press('Enter');
  await expect(page.locator(`[data-project-detail="${project.id}"]`)).toBeVisible();
  await expect(page.locator(`[data-project-detail="${project.id}"] [data-project-detail-title]`)).toBeFocused();

  browserErrors.assertClean();
});

// -------------------------------------------------------------------------
// Journey 5 — INGEST: a real PNG drop adds a document tile WITHOUT opening a tab
// and without leaving the hub, surfacing the transient progress line.
// -------------------------------------------------------------------------

test('adds a dropped PNG as a project document with a progress line, no new tab, and never leaving the hub', async ({ page }) => {
  await openFreshEditor(page);
  const api = libraryApi(page);

  const project = await api.createProject('Ingest Target');
  await gotoProjects(page);
  const detail = await openProjectDetail(page, project.id);

  // Watch for the transient `data-ingest-progress` line, which flashes for the
  // duration of the batch and would be racy to catch with a single poll.
  await page.evaluate(() => {
    const flag = { seen: false };
    (window as unknown as { __ingestProgressSeen: { seen: boolean } }).__ingestProgressSeen = flag;
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-ingest-progress]')) {
        flag.seen = true;
      }
    });
    observer.observe(document.body, { attributes: true, childList: true, subtree: true });
  });

  await dropImagePngsOnto(page, detail, ['dropped-1.png', 'dropped-2.png', 'dropped-3.png']);

  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(3);
  // The progress line was rendered at some point during the batch.
  expect(
    await page.evaluate(() => (window as unknown as { __ingestProgressSeen: { seen: boolean } }).__ingestProgressSeen.seen),
  ).toBe(true);

  // Ingest never opens a document tab and never leaves the hub.
  await expectProjectHub(page);
  await expect(detail).toBeVisible();
  expect(await api.getProjectAnalytics(project.id)).toMatchObject({ documentCount: 3 });
});

// -------------------------------------------------------------------------
// Journey 6 — PORTABLE: export a `.gimpshoproj`, re-import it via the file input,
// and assert a de-collided " (2)" project with the same doc count and preserved
// ratings — a superset of cloud backup, no account required.
// -------------------------------------------------------------------------

test('exports a project as a portable .gimpshoproj and re-imports it with a deduped name and preserved ratings', async ({ page }, testInfo) => {
  await openFreshEditor(page);
  const api = libraryApi(page);

  const project = await api.createProject('Portable Trip');
  await gotoProjects(page);
  await openProjectDetail(page, project.id);
  const docs = await seedDocumentsByDrop(page, project.id, ['keeper.png', 'maybe.png']);

  // Rate a document so the roundtrip can prove editorial metadata survives.
  await page.locator(`[data-project-doc-tile="${docs[0].id}"] [data-project-doc-rating-star="4"]`).click();
  await expect(page.locator(`[data-project-doc-tile="${docs[0].id}"]`)).toHaveAttribute('data-project-doc-rating', '4');

  // Export → capture the download and stage it for the import file input.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-project-export-archive]').click(),
  ]);
  expect(download.suggestedFilename()).toContain('.gimpshoproj');
  const archivePath = join(tmpdir(), `imp9-roundtrip-${testInfo.workerIndex.toString()}-${Date.now().toString()}.gimpshoproj`);
  await download.saveAs(archivePath);

  // Re-import through the editor's hidden multi-file input (the only file input
  // whose accept list includes `.gimpshoproj`). Routing is
  // openPickedFiles → openFileByMode → importProjectArchiveFile.
  await page.locator('input[accept*=".gimpshoproj"]').setInputFiles(archivePath);

  // The import lands the hub on the freshly-minted, de-collided project.
  const importedDetailTitle = page.locator('[data-project-detail-title]');
  await expect(importedDetailTitle).toHaveValue('Portable Trip (2)');

  await expect
    .poll(async () => {
      const imported = (await api.listProjects()).find((candidate) => candidate.name === 'Portable Trip (2)');
      return imported?.documents.length ?? 0;
    })
    .toBe(2);

  // The rating rode along in the manifest and re-materialized on the imported doc.
  await expect(page.locator('[data-project-doc-tile][data-project-doc-rating="4"]')).toHaveCount(1);
});
