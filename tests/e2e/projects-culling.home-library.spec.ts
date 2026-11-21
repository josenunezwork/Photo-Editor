import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, type Locator, type Page } from '@playwright/test';

import { CULL_COMPARE, CULL_COMPARE_PIN, CULL_LOCK_ZOOM } from '@/ui/projects/cullModeCopy';
import { photoQueryCullTooltip } from '@/ui/projects/detailModel';
import { addFolderTooltip, importFolderTooltip } from '@/ui/projects/folderScanCopy';
import { BATCH_EXPORT_REVIEW_COPY } from '@/ui/projects/batch-export-review-lazy/batchExportReviewCopy';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_GRID_COPY } from '@/ui/projects/projectGridCopy';
import { PROJECT_PHOTO_QUERY_COPY, projectPhotoShownCount } from '@/ui/projects/projectPhotoQueryCopy';
import { EMPTY_PROJECT_PHOTO_QUERY } from '@/ui/projects/projectPhotoQueryModel';

import {
  openProjectPhotoDetails,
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
 * Focus `target` and wait for ITS Radix tooltip to read exactly `expected`.
 *
 * Two Radix facts make the obvious `hover()` + `getByRole('tooltip')` unreliable
 * from a test, and both were measured here rather than assumed:
 *
 * - `locator.hover()` sends exactly ONE pointer move, and Radix needs a second
 *   one. Leaving a trigger whose tooltip is open builds a grace-area polygon and
 *   marks the provider pointer-in-transit; both are retired only by a
 *   *subsequent* move outside the polygon, and until they are, the next
 *   trigger's `onPointerMove` refuses to open at all. A real mouse emits a
 *   stream of moves, so no user meets this. Hovering "Add folder…" straight
 *   after "Import folder" left Import's sentence up for a full ten-second poll
 *   and never opened Add folder's.
 * - A just-closed tooltip stays MOUNTED through its exit animation, and every
 *   mounted Radix tooltip closes itself on the document-level `tooltip.open`
 *   broadcast. So a tooltip opened while the previous one is still leaving is
 *   shut again in the same beat: the Cull trigger's second reading sat at
 *   `data-state="closed"` for ten seconds, and opened immediately once the
 *   previous content had unmounted.
 *
 * Hence: drop focus (which closes a focus-held tooltip and lets it leave), then
 * focus the target, and let `expect.poll` retry that pair — the predicate is the
 * product's own state, so the retry rides a real signal rather than a delay. The
 * tooltip is addressed through the trigger's own `aria-describedby`, the exact
 * link between this control and this sentence, so no tooltip left over from an
 * earlier control can satisfy it.
 */
async function expectTooltip(page: Page, target: Locator, expected: string): Promise<void> {
  await expect
    .poll(async () => {
      await page.evaluate(() => { (window.document.activeElement as HTMLElement | null)?.blur(); });
      await target.focus();
      const describedBy = await target.getAttribute('aria-describedby');
      if (!describedBy) {
        return null;
      }
      return (await page.locator(`[id="${describedBy}"]`).allTextContents()).join('');
    })
    .toBe(expected);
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
  await (await openProjectPhotoDetails(page, tile(docs[0].id))).locator('[data-project-doc-rating-star="4"]').click();
  await expect(tile(docs[0].id)).toHaveAttribute('data-project-doc-rating', '4');

  // The flag toggle cycles none → pick → reject → none; one click lands on pick.
  await (await openProjectPhotoDetails(page, tile(docs[1].id))).locator('[data-project-doc-flag-toggle]').click();
  await expect(tile(docs[1].id)).toHaveAttribute('data-project-doc-flag', 'pick');

  // UX4 E3-2, copy half — the Cull trigger names the set the lightbox will walk.
  // With no filter on it keeps its shipped sentence, unchanged…
  await expectTooltip(page, page.locator('[data-cull-open]'), photoQueryCullTooltip(EMPTY_PROJECT_PHOTO_QUERY, 3));

  // Filter to Picks: the batch bar (and "Export picks") appears only once a
  // filter narrows the grid.
  await page.getByRole('button', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.filters }).click();
  await page.getByRole('button', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.moreFilters }).click();
  const flagFilter = page.getByRole('group', { name: PROJECT_PHOTO_QUERY_COPY.group })
    .getByRole('combobox', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.flag });
  await flagFilter.click();
  await page.getByRole('option', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.pick }).click();
  await expect(flagFilter).toHaveText(PROJECT_PHOTO_QUERY_COPY.pick);
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(1);
  await expect(tile(docs[1].id)).toBeVisible();
  await expect(page.locator('[data-project-photo-count]')).toHaveText(projectPhotoShownCount(1, 3));
  await expect(page.locator('[data-doc-batch-bar]')).toBeVisible();

  // …and once a filter narrows the grid the trigger counts what it will actually
  // walk, because "Cull this project" is a promise the overlay no longer keeps.
  // The sentence comes from the product's own constant — never retyped here.
  await expectTooltip(page, page.locator('[data-cull-open]'), photoQueryCullTooltip({ ...EMPTY_PROJECT_PHOTO_QUERY, flag: 'pick' }, 1));

  // UX4 E3-2, behaviour half: the walk is the FILTERED set. Before round 4 this
  // same click opened "1 of 3" on the oldest photo and walked both hidden tiles.
  await page.locator('[data-cull-open]').click();
  await expect(page.locator('[data-cull-mode]')).toBeVisible();
  await expect(page.locator('[data-cull-counter]')).toContainText('1 of 1');
  await expect(page.locator('[data-cull-film-item]')).toHaveCount(1);
  // docs[1] carries the pick flag set above; docs[0] only carries a ★4 rating,
  // and the Picks filter selects on the flag alone.
  await expect(page.locator('[data-cull-film-current="true"]')).toHaveAttribute('data-cull-film-item', docs[1].id);
  await page.locator('[data-cull-close]').click();
  await expect(page.locator('[data-cull-mode]')).toBeHidden();
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(1);

  // Export picks routes through the unified batch export dialog; the settled receipt
  // and actual download must name only the shown pick.
  const downloadedNames: string[] = [];
  page.on('download', download => downloadedNames.push(download.suggestedFilename()));
  await page.getByRole('button', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.exportPicks }).click();
  const exportDialog = page.getByRole('dialog', { name: BATCH_EXPORT_REVIEW_COPY.title });
  await expect(exportDialog).toBeVisible();
  const exportScope = PROJECT_BATCH_EXPORT_COPY.photoScopeCount(PROJECT_PHOTO_QUERY_COPY.exportPicks, 1);
  await expect(exportDialog.locator('[data-batch-export-scope]')).toHaveText(exportScope);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exportDialog.getByRole('button', { exact: true, name: BATCH_EXPORT_REVIEW_COPY.confirm(1) }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('bravo.jpg');
  expect(await download.failure()).toBeNull();
  const exportStatus = page.getByRole('region', { exact: true, name: PROJECT_DOCUMENT_SELECTION_COPY.results });
  await expect(exportStatus).toContainText(exportScope);
  await expect(exportStatus).toContainText(PROJECT_BATCH_EXPORT_COPY.requestedPhotos(1));
  await expect(exportStatus.locator('details')).not.toHaveAttribute('open');
  await exportStatus.locator('summary').click();
  await expect(exportStatus).toContainText('“bravo”');
  await expect.poll(() => downloadedNames).toEqual(['bravo.jpg']);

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

  // The "rate & next" key legend stays visible and whole at both target desktop
  // sizes, and the header keeps the photo name untruncated beside the controls.
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    const legend = page.locator('[data-cull-key-legend]');
    await expect(legend).toBeVisible();
    const fit = await page.evaluate(() => {
      const measure = (selector: string) => {
        const node = document.querySelector<HTMLElement>(selector);
        return node ? { overflow: node.scrollWidth - node.clientWidth, width: node.getBoundingClientRect().width } : null;
      };
      const header = document.querySelector<HTMLElement>('[data-cull-mode] header');
      return {
        legend: measure('[data-cull-key-legend]'),
        title: measure('[data-cull-photo-title]'),
        headerOverflow: header ? header.scrollWidth - header.clientWidth : null,
      };
    });
    expect(fit.legend?.overflow, `legend truncated at ${size.width.toString()}`).toBeLessThanOrEqual(0);
    expect(fit.legend?.width ?? 0).toBeGreaterThan(0);
    expect(fit.title?.overflow, `photo name truncated at ${size.width.toString()}`).toBeLessThanOrEqual(0);
    expect(fit.headerOverflow).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });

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
  // closes. Rapid marking keys pressed while a write is saving queue in order.
  // UX4: cull walks the documents the GRID is showing, in the order the grid is
  // showing them — not the project's storage order. Rather than hard-code the
  // default "Added" sort's newest-first direction (which a same-millisecond
  // ingest tie could flip), capture the rendered order here on quiet ground,
  // while the overlay is closed and nothing is animating, and address the walk
  // by position. The set assertion keeps the seeded ids load-bearing.
  const gridOrder = await page
    .locator('[data-project-doc-tile]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-project-doc-tile') ?? ''));
  expect([...gridOrder].sort()).toEqual(docs.map((ref) => ref.id).sort());
  const walked = (position: number) => page.locator(`[data-project-doc-tile="${gridOrder[position]}"]`);
  await page.locator('[data-cull-open]').click();
  await expect(overlay).toBeVisible();
  await expect(page.locator('[data-cull-counter]')).toContainText('1 of 3');

  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-cull-counter]')).toContainText('2 of 3');

  await page.keyboard.press('3'); // persist ★3 for the 2nd walked document, then advance to the 3rd
  await expect(walked(1)).toHaveAttribute('data-project-doc-rating', '3');
  await expect(page.locator('[data-cull-counter]')).toContainText('3 of 3');

  await page.keyboard.press('p'); // pick the 3rd, then settle at the explicit final-photo boundary
  await expect(walked(2)).toHaveAttribute('data-project-doc-flag', 'pick');
  await expect(page.locator('[data-cull-complete]')).toBeVisible();

  // Native activation of the completion control restores Cull-root focus before
  // the next shortcut can deliberately change the final photo.
  await page.locator('[data-cull-reenter]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-cull-complete]')).toBeHidden();

  await page.keyboard.press('x'); // reject the 3rd (replaces pick), then return to the boundary
  await expect(walked(2)).toHaveAttribute('data-project-doc-flag', 'reject');
  await expect(page.locator('[data-cull-complete]')).toBeVisible();

  await page.locator('[data-cull-reenter]').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('[data-cull-complete]')).toBeHidden();

  await page.keyboard.press('4'); // set a nonzero final rating and prove it persists before clearing
  await expect(walked(2)).toHaveAttribute('data-project-doc-rating', '4');
  await expect(page.locator('[data-cull-complete]')).toBeVisible();

  await page.locator('[data-cull-reenter]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-cull-complete]')).toBeHidden();
  await page.keyboard.press('0'); // clear the nonzero rating without advancing into a completion boundary
  await expect(walked(2)).toHaveAttribute('data-project-doc-rating', '0');
  await expect(page.locator('[data-cull-complete]')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(overlay).toBeHidden();

  // The underlying grid reflects every keyboard mutation.
  await expect(walked(1)).toHaveAttribute('data-project-doc-rating', '3');
  await expect(walked(2)).toHaveAttribute('data-project-doc-flag', 'reject');
  await expect(walked(2)).toHaveAttribute('data-project-doc-rating', '0');

  // Populated projects keep a visible Add Photos action in the header.
  await expect(page.locator('[data-project-add-photos]')).toBeVisible();

  // Range selection stays intact across Quick Look browsing and enables Select Shown.
  await walked(0).locator('[data-project-photo-target]').click();
  await walked(1).locator('[data-project-photo-target]').click({ modifiers: ['Shift'] });
  const selectionCount = page.locator('[data-project-selection-count]');
  await expect(selectionCount).toContainText(PROJECT_DOCUMENT_SELECTION_COPY.selected(2, 0));
  const selectShown = page.getByRole('button', { exact: true, name: PROJECT_DOCUMENT_SELECTION_COPY.selectShown });
  await expect(selectShown).toBeEnabled();

  await page.keyboard.press('Space');
  const quickLook = page.getByRole('dialog', { name: PROJECT_GRID_COPY.quickLook });
  await expect(quickLook).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-quick-look-counter]')).toHaveText(PROJECT_GRID_COPY.quickLookPosition(3, 3));
  await page.keyboard.press('Escape');
  await expect(quickLook).toBeHidden();
  await expect(walked(2).locator('[data-project-photo-target]')).toBeFocused();
  await expect(selectionCount).toContainText(PROJECT_DOCUMENT_SELECTION_COPY.selected(2, 0));

  await selectShown.click();
  await expect(selectionCount).toContainText(PROJECT_DOCUMENT_SELECTION_COPY.selected(3, 0));

  await page.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.actions, exact: true }).click();
  await page.getByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.remove, exact: true }).click();
  const removal = page.getByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeTitle });
  await expect(removal).toHaveAccessibleDescription(PROJECT_DOCUMENT_SELECTION_COPY.removeBody(3, 'Cull Overlay'));
  const targets = removal.getByRole('list', { name: PROJECT_DOCUMENT_SELECTION_COPY.targets, includeHidden: true });
  await expect(targets).toBeHidden();
  const details = removal.locator('summary');
  await expect(details).toHaveText(PROJECT_DOCUMENT_SELECTION_COPY.removeDetails);
  await details.click();
  await expect(targets.getByRole('listitem')).toHaveCount(3);
  await removal.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.cancel }).click();
  await expect(removal).toBeHidden();
  await expect(selectionCount).toContainText(PROJECT_DOCUMENT_SELECTION_COPY.selected(3, 0));

  // Un-paced marking keys in Cull queue in order without dropping the second mark.
  await page.locator('[data-cull-open]').click();
  await expect(overlay).toBeVisible();
  await expect(page.locator('[data-cull-counter]')).toContainText('1 of 3');
  await page.keyboard.press('5');
  await page.keyboard.press('p');
  await expect(walked(0)).toHaveAttribute('data-project-doc-rating', '5');
  await expect(walked(0)).toHaveAttribute('data-project-doc-flag', 'none');
  await expect(walked(1)).toHaveAttribute('data-project-doc-flag', 'pick');
  await expect(page.locator('[data-cull-counter]')).toContainText('3 of 3');
  await page.keyboard.press('Escape');
  await expect(overlay).toBeHidden();
});

test('compares two photos, keeps zoom, applies rapid shortcuts to the focused photo, and pins a candidate', async ({ page }) => {
  await openFreshEditor(page);
  const api = libraryApi(page);
  const project = await api.createProject('Compare Candidates');
  await gotoProjects(page);
  const detail = await openProjectDetail(page, project.id);
  await seedDocumentsByDrop(page, project.id, ['reference.png', 'candidate-a.png', 'candidate-b.png']);
  const order = await detail.locator('[data-project-doc-tile]')
    .evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('data-project-doc-tile') ?? ''));
  const tile = (index: number) => detail.locator(`[data-project-doc-tile="${order[index]}"]`);

  await detail.locator('[data-cull-open]').click();
  const cull = page.locator('[data-cull-mode]');
  const reference = cull.locator('[data-cull-pane="reference"]');
  const candidate = cull.locator('[data-cull-pane="challenger"]');
  const compare = cull.getByRole('button', { name: CULL_COMPARE, exact: true });
  await expect(cull).toBeFocused();
  await page.keyboard.press('c');
  await expect(compare).toHaveAttribute('aria-pressed', 'true');
  await expect(reference).toHaveAttribute('data-cull-pane-document', order[0]);
  await expect(candidate).toHaveAttribute('data-cull-pane-document', order[1]);
  await expect(reference).toHaveAttribute('data-cull-pane-focused', 'true');

  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    const left = await reference.boundingBox();
    const right = await candidate.boundingBox();
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    expect(left!.x + left!.width).toBeLessThan(right!.x);
    expect(left!.y).toBe(right!.y);
    await expect(cull.getByRole('button', { name: CULL_LOCK_ZOOM, exact: true })).toBeVisible();
  }

  const preview = candidate.locator('[data-cull-preview-canvas]');
  await preview.click();
  await expect(candidate).toHaveAttribute('data-cull-pane-focused', 'true');
  await expect(preview).toHaveAttribute('data-cull-preview-zoom', 'fit');
  await page.keyboard.press('z');
  await page.keyboard.press('l');
  await expect(preview).toHaveAttribute('data-cull-preview-zoom', '100');
  await expect(cull.getByRole('button', { name: CULL_LOCK_ZOOM, exact: true })).toHaveAttribute('aria-pressed', 'true');
  await cull.getByRole('button', { name: 'Rate 4 stars' }).click();
  await expect(tile(1)).toHaveAttribute('data-project-doc-rating', '4');
  await expect(tile(0)).toHaveAttribute('data-project-doc-rating', '0');
  await page.keyboard.press('p');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('x');
  await expect(tile(1)).toHaveAttribute('data-project-doc-flag', 'pick');
  await expect(tile(2)).toHaveAttribute('data-project-doc-flag', 'reject');
  await expect(tile(0)).toHaveAttribute('data-project-doc-flag', 'none');
  await expect(candidate).toHaveAttribute('data-cull-pane-document', order[2]);
  await expect(preview).toHaveAttribute('data-cull-preview-zoom', '100');
  await expect(reference.locator('[data-cull-preview-canvas]')).toHaveAttribute('data-cull-preview-zoom', 'fit');

  await candidate.getByRole('button', { name: CULL_COMPARE_PIN }).click();
  await expect(reference).toHaveAttribute('data-cull-pane-document', order[2]);
  await expect(reference).toHaveAttribute('data-cull-pane-focused', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(candidate).toHaveAttribute('data-cull-pane-document', order[1]);
  await compare.click();
  await expect(candidate).toBeHidden();
  await expect(cull.locator('[data-cull-film-current]')).toHaveAttribute('data-cull-film-item', order[2]);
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

  await openProjectPhotoDetails(page, detail.locator('[data-project-doc-tile]').first());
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
  await openProjectPhotoDetails(page, detailAgain.locator('[data-project-doc-tile]').first());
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
  await page.locator('[data-project-detail-back]').click();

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
  await expect(page.locator(`[data-project-detail="${project.id}"] [data-project-detail-back]`)).toBeFocused();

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
  await (await openProjectPhotoDetails(page, page.locator(`[data-project-doc-tile="${docs[0].id}"]`))).locator('[data-project-doc-rating-star="4"]').click();
  await expect(page.locator(`[data-project-doc-tile="${docs[0].id}"]`)).toHaveAttribute('data-project-doc-rating', '4');

  // Export → capture the download and stage it for the import file input.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Project options' }).click()
      .then(() => page.locator('[data-project-export-archive]').click()),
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

// -------------------------------------------------------------------------
// Journey 7 (UX4 E3-3) — SEARCH JUMP INTO AN OPEN PROJECT: activating a document
// result for a document the active cull filter is HIDING. Navigating from the
// grid always worked, because `project.id` changes and the detail's mount effect
// resets the filter; landing on the detail that is already open does not re-key
// anything, which is the whole defect.
// -------------------------------------------------------------------------

test('a hub-search jump inside the open project reveals a document the active filter is hiding', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const api = libraryApi(page);

  const project = await api.createProject('Rejected Set');
  await gotoProjects(page);
  await openProjectDetail(page, project.id);
  const docs = await seedDocumentsByDrop(page, project.id, ['keeper-ridge.png', 'hidden-cove.png', 'spare-tile.png']);

  const tile = (id: string) => page.locator(`[data-project-doc-tile="${id}"]`);
  // The flag toggle cycles none → pick → reject; two real clicks land on reject.
  const flagToggle = (await openProjectPhotoDetails(page, tile(docs[0].id))).locator('[data-project-doc-flag-toggle]');
  await flagToggle.click();
  await expect(tile(docs[0].id)).toHaveAttribute('data-project-doc-flag', 'pick');
  await flagToggle.click();
  await expect(tile(docs[0].id)).toHaveAttribute('data-project-doc-flag', 'reject');

  await page.getByRole('button', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.filters }).click();
  await page.getByRole('button', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.moreFilters }).click();
  const flagFilter = page.getByRole('group', { name: PROJECT_PHOTO_QUERY_COPY.group })
    .getByRole('combobox', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.flag });
  await flagFilter.click();
  await page.getByRole('option', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.reject }).click();
  await expect(flagFilter).toHaveText(PROJECT_PHOTO_QUERY_COPY.reject);
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(1);
  await expect(tile(docs[0].id)).toBeVisible();
  await expect(tile(docs[1].id)).toHaveCount(0);

  // The hit flash is transient — the hub clears it after a beat — so a retrying
  // matcher can sample either side of it. Record it from a MutationObserver
  // installed HERE, on quiet ground, before the activation that starts it.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __searchHitSeen: string[] }).__searchHitSeen = seen;
    const record = () => {
      const id = window.document
        .querySelector('[data-doc-search-hit="true"]')
        ?.getAttribute('data-project-doc-tile');
      if (id && !seen.includes(id)) {
        seen.push(id);
      }
    };
    record();
    new MutationObserver(record).observe(window.document.body, {
      attributes: true,
      childList: true,
      subtree: true,
    });
  });

  await page.locator('[data-project-detail-back]').click();
  const search = page.locator('[data-hub-search]');
  await search.fill('hidden-cove');
  await expect(page.locator('[data-hub-search-result]').first()).toContainText('hidden-cove');
  await search.press('Enter');

  // The search reveal clears obstructing criteria when jumping back into the project detail.
  await page.getByRole('button', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.moreFilters }).click();
  await expect(flagFilter).toHaveText(PROJECT_PHOTO_QUERY_COPY.anyFlag);
  await expect(page.getByRole('button', { exact: true, name: PROJECT_PHOTO_QUERY_COPY.clear })).toBeHidden();
  await expect(page.locator('[data-project-photo-summary]')).toHaveCount(0);
  await expect(page.locator('[data-project-photo-count]')).toBeEmpty();
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(3);
  await expect(tile(docs[1].id)).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __searchHitSeen: string[] }).__searchHitSeen))
    .toEqual([docs[1].id]);

  browserErrors.assertClean();
});

// -------------------------------------------------------------------------
// Journey 8 — FOLDER BOUNDS: each tooltip states the cap for its own route.
// -------------------------------------------------------------------------

test('both folder affordances state the bound their directory walk enforces', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const api = libraryApi(page);

  const project = await api.createProject('Folder Bounds');
  await page.locator('[data-hub-nav="recents"]').click();

  await expectTooltip(
    page,
    page.getByRole('button', { exact: true, name: 'Import folder' }),
    importFolderTooltip(),
  );

  await gotoProjects(page);
  await openProjectDetail(page, project.id);

  // "Add folder…" is Chromium-only and falls back to an honest refusal sentence
  // elsewhere. Pin the precondition rather than let this pass against the
  // fallback branch: this suite runs the channel that has the directory picker.
  expect(
    await page.evaluate(() => typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker),
  ).toBe('function');
  // "Add folder…" is an item of Project options, and its description line states the bound.
  await page.getByRole('button', { name: 'Project options' }).click();
  const addFolder = page.locator('[data-project-ingest-add-folder]');
  await expect(addFolder).toContainText(addFolderTooltip());
  await expect(addFolder).toHaveAccessibleDescription(addFolderTooltip());
  await page.keyboard.press('Escape');

  browserErrors.assertClean();
});
