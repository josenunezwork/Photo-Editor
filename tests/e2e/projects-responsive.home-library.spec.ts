import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_HUB_SEARCH_COPY } from '@/ui/hub/projectHubSearchCopy';
import { PROJECTS_SECTION_COPY } from '@/ui/hub/projectsSectionCopy';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';

import {
  openProjectPhotoDetails,
  assertNoViewportOverflow,
  collectBrowserErrors,
  dropImagePngsOnto,
  expectProjectHub,
  libraryApi,
  openFreshEditor,
} from './helpers';

const PHONE_WIDTHS = [320, 375, 480] as const;

// Use a touch-capable context so the coarse-pointer media queries exercised by
// ProjectCard, ProjectDetail, and CullMode are active in the browser rather than
// only being inferred from class names.
test.use({ hasTouch: true, isMobile: true });

async function expectInViewport(page: Page, locator: Locator, label: string): Promise<void> {
  await expect(locator, `${label} should be visible`).toBeVisible();
  await locator.scrollIntoViewIfNeeded();
  const viewport = page.viewportSize();
  const box = await locator.boundingBox();
  expect(viewport, `viewport should be available for ${label}`).not.toBeNull();
  expect(box, `${label} should have a layout box`).not.toBeNull();

  if (!viewport || !box) {
    return;
  }

  expect(box.width, `${label} should have positive width`).toBeGreaterThan(0);
  expect(box.height, `${label} should have positive height`).toBeGreaterThan(0);
  expect(box.x, `${label} should not start left of the viewport`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${label} should stay inside the viewport`).toBeLessThanOrEqual(viewport.width + 1);
}

async function openProjects(page: Page): Promise<Locator> {
  const detailBack = page.locator('[data-project-detail-back]');
  if (await detailBack.isVisible()) {
    await detailBack.click();
  } else {
    // The Hub keeps separate desktop and phone rail renderings in the DOM. Role
    // lookup excludes the CSS-hidden copy and therefore clicks the active rail at
    // every viewport instead of waiting forever on the desktop-only data hook.
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
  }
  const section = page.locator('[data-hub-section="projects"]');
  await expect(section).toBeVisible();
  await expect(page.getByRole('button', { name: 'Projects', exact: true })).toHaveCount(1);
  await expect(section.getByRole('navigation', { name: PROJECT_LIFECYCLE_COPY.views })
    .getByRole('button', { name: PROJECT_LIFECYCLE_COPY.active, exact: true })).toHaveAttribute('aria-current', 'page');
  return section;
}

async function expectTouchTarget(locator: Locator, label: string): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, `${label} should have a layout box`).not.toBeNull();
  if (box) {
    expect(box.width, `${label} should be at least 40px wide for touch`).toBeGreaterThanOrEqual(40);
    expect(box.height, `${label} should be at least 40px tall for touch`).toBeGreaterThanOrEqual(40);
  }
}

test('populated Project Hub and culling stay reachable at phone widths', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const api = libraryApi(page);
  const project = await api.createProject('Responsive phone project');
  const section = await openProjects(page);
  await section.locator(`[data-project-card="${project.id}"]`).click();
  const detail = section.locator(`[data-project-detail="${project.id}"]`);
  await expect(detail).toBeVisible();
  await dropImagePngsOnto(page, detail, ['touch-one.png', 'touch-two.png', 'touch-three.png']);
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(3);

  for (const width of PHONE_WIDTHS) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await expectProjectHub(page);
      await openProjects(page);
      await assertNoViewportOverflow(page);

      const cardWrap = page.locator(`[data-project-card-wrap="${project.id}"]`);
      const card = cardWrap.locator(`[data-project-card="${project.id}"]`);
      await expectInViewport(page, card, 'project card');

      // The project overflow menu remains visible and touch-sized on coarse
      // pointers instead of relying on hover to reveal the only project action.
      const menuTrigger = cardWrap.locator(`[data-project-card-menu="${project.id}"]`);
      await expectInViewport(page, menuTrigger, 'project actions menu trigger');
      await expectTouchTarget(menuTrigger, 'project actions menu trigger');
      await menuTrigger.click();
      const menuItem = page.getByRole('menuitem', { name: 'Duplicate project' });
      await expectInViewport(page, menuItem, 'project actions menu item');
      await page.keyboard.press('Escape');
      await expect(menuItem).toBeHidden();

      // Search starts as an icon at phone widths; activating it expands a real
      // combobox and keeps the result list inside the viewport.
      const searchButton = page.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel });
      await expectInViewport(page, searchButton, 'collapsed project search button');
      await expectTouchTarget(searchButton, 'collapsed project search button');
      await searchButton.click();
      const search = page.locator('[data-hub-search]');
      await expectInViewport(page, search, 'expanded project search');
      await search.fill('responsive phone');
      const results = page.locator('[data-hub-search-results]');
      await expectInViewport(page, results, 'project search results');
      await expect(results).toContainText('Responsive phone project');
      const clearSearch = page.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.clearLabel });
      await expectInViewport(page, clearSearch, 'clear project search');
      await expectTouchTarget(clearSearch, 'clear project search');
      await clearSearch.click();
      await expect(search).toHaveValue('');
      await expect(search).toBeFocused();
      for (const key of ['Enter', 'Space']) {
        await search.fill('responsive phone');
        await clearSearch.focus();
        await clearSearch.press(key);
        await expect(search).toHaveValue('');
        await expect(search).toBeFocused();
      }
      await search.fill('responsive phone');
      await search.press('Escape');
      await expect(search).toHaveValue('');
      await expect(search).toBeFocused();
      await search.press('Escape');
      await expect(search).toBeHidden();
      await expect(searchButton).toBeFocused();

      // These compact header controls retain their familiar dense desktop shape,
      // but every coarse-pointer target reaches the 40px floor.
      await expectTouchTarget(page.getByRole('button', {
        name: 'Open New Document setup to choose canvas size, DPI, and fill',
      }), 'new document action');
      await expectTouchTarget(page.getByRole('button', { name: 'Open File', exact: true }), 'open file action');
      const importFolder = section.getByRole('button', { name: PROJECTS_SECTION_COPY.importFolder, exact: true });
      await expectInViewport(page, importFolder, 'folder project import');
      await expectTouchTarget(importFolder, 'folder project import');

      // Reopen the detail view and exercise its action bar plus the coarse
      // pointer rating/flag controls on an actual document tile.
      await card.click();
      await expect(detail).toBeVisible();
      await expectInViewport(page, detail.locator('[data-project-detail-back]'), 'detail back action');
      await expectInViewport(page, detail.locator('[data-project-detail-title]'), 'project title editor');
      await expectInViewport(page, detail.locator('[data-project-add-photos]'), 'add photos action');
      await expectTouchTarget(detail.locator('[data-project-add-photos]'), 'add photos action');
      await expectInViewport(page, detail.locator('[data-project-methods-open]'), 'consistency action');
      await expectTouchTarget(detail.locator('[data-project-methods-open]'), 'consistency action');
      await expectInViewport(page, detail.locator('[data-cull-open]'), 'cull project action');
      // Add files and Export are items of the one Project options menu.
      await expectInViewport(page, detail.getByRole('button', { name: 'Project options' }), 'project options menu');
      await expectTouchTarget(detail.getByRole('button', { name: 'Project options' }), 'project options menu');
      await detail.getByRole('button', { name: 'Project options' }).click();
      await expectInViewport(page, page.locator('[data-project-automation-open]'), 'run recipe action');
      await expectInViewport(page, page.locator('[data-project-ingest-add-files]'), 'add files action');
      await expectInViewport(page, page.locator('[data-project-export-archive]'), 'export project action');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);

      const tileId = await detail.locator('[data-project-doc-tile]').first().getAttribute('data-project-doc-tile');
      if (!tileId) throw new Error('The grid document has no stable Library identity.');
      const tile = detail.locator(`[data-project-doc-tile="${tileId}"]`);
      const photoDetails = await openProjectPhotoDetails(page, tile);
      const ratingStar = photoDetails.locator('[data-project-doc-rating-star="4"]');
      const flagToggle = photoDetails.locator('[data-project-doc-flag-toggle]').first();
      await expectInViewport(page, ratingStar, 'document rating control');
      await expectInViewport(page, flagToggle, 'document flag control');
      await expectTouchTarget(ratingStar, 'document rating control');
      await expectTouchTarget(flagToggle, 'document flag control');
      if (width === PHONE_WIDTHS[0]) {
        await ratingStar.click();
        await expect(tile).toHaveAttribute('data-project-doc-rating', '4');
        await flagToggle.click();
        await expect(tile).toHaveAttribute('data-project-doc-flag', 'pick');
      }

      // Cull mode is a full-bleed, keyboard-first surface. Verify wrapped
      // phone headers, touch-sized rating/flag buttons, and the single-tab-stop
      // filmstrip, then prove closing returns focus to its trigger.
      await page.keyboard.press('Escape');
      const cullTrigger = detail.locator('[data-cull-open]');
      await cullTrigger.focus();
      await cullTrigger.click();
      const cull = page.locator('[data-cull-mode]');
      await expect(cull).toBeVisible();
      await assertNoViewportOverflow(page);
      await expectInViewport(page, cull.locator('[data-cull-close]'), 'cull close action');
      await expectInViewport(page, cull.locator('[data-cull-rating]'), 'cull rating group');
      await expectInViewport(page, cull.locator('[data-cull-flag]'), 'cull flag group');
      await expectTouchTarget(cull.locator('[data-cull-rating-star="1"]'), 'cull rating button');
      await expectTouchTarget(cull.locator('[data-cull-flag-pick]'), 'cull pick button');
      await expectTouchTarget(cull.locator('[data-cull-flag-reject]'), 'cull reject button');
      const filmstrip = cull.locator('[data-cull-film]');
      await expectInViewport(page, filmstrip, 'cull filmstrip');
      await expect(filmstrip.locator('[data-cull-film-item]')).toHaveCount(3);
      await expect(filmstrip.locator('[data-cull-film-current="true"]')).toHaveAttribute('tabindex', '0');
      await filmstrip.locator('[data-cull-film-item]').nth(1).focus();
      await expect(filmstrip.locator('[data-cull-film-item]').nth(1)).toBeFocused();
      if (width === PHONE_WIDTHS[0]) {
        // The grid sorts newest first; Cull retains project insertion order.
        // Select the exact document picked above instead of assuming index zero
        // identifies the same photo in both surfaces. Focus alone does not select.
        const pickedFilmItem = filmstrip.locator(`[data-cull-film-item="${tileId}"]`);
        await pickedFilmItem.click();
        await expect(filmstrip.locator('[data-cull-film-current="true"]')).toHaveAttribute('data-cull-film-item', tileId);
        const cullPick = cull.locator('[data-cull-flag-pick]');
        await expect(cullPick).toHaveAttribute('aria-pressed', 'true');
        await cull.locator('[data-cull-rating-star="2"]').click();
        await cullPick.click();
        // The grid set this document to Pick immediately before opening Cull, so
        // clicking the pressed Pick button clears it. Wait for the durable store
        // mutation before closing/reusing the same document in the next viewport.
        await expect(cullPick).toHaveAttribute('aria-pressed', 'false');
      }
      await cull.locator('[data-cull-close]').click();
      await expect(cull).toBeHidden();
      await expect(cullTrigger).toBeFocused();
      await assertNoViewportOverflow(page);

      // Return to the grid before the next viewport pass; the detail focus
      // restoration is separately covered by the desktop project specs.
      await detail.locator('[data-project-detail-back]').click();
      await expect(card).toBeVisible();
    });
  }

  browserErrors.assertClean();
});

test('Continue editing keeps many long document tabs in one reachable phone row', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const firstTitle = 'Long mobile document title for horizontal scrolling';
  const tabCount = 12;

  await openFreshEditor(page);
  await page.evaluate(async (name) => {
    const api = window.gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.createBlankDocument({ height: 32, name, width: 32 });
  }, firstTitle);
  await page.getByRole('button', { name: `Continue editing ${firstTitle} (unsaved changes)` }).click();
  for (let index = 1; index < tabCount; index += 1) {
    await page.getByRole('button', { name: 'Create a new blank document tab' }).click();
  }
  await page.getByRole('button', { name: 'Open the Project Hub' }).click();
  await expectProjectHub(page);
  await page.setViewportSize({ width: 320, height: 900 });

  const strip = page.locator('[data-hub-continue]');
  const scroller = page.locator('[data-hub-continue-scroll]');
  const cards = strip.locator('[data-hub-tab-card]');
  await expect(cards).toHaveCount(tabCount);
  await expect(strip).toHaveAttribute('aria-label', 'Continue editing');
  await assertNoViewportOverflow(page);
  await expect.poll(() => scroller.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await expect(strip.locator('[data-hub-continue-overflow-cue]')).toBeVisible();

  const lastCard = cards.last();
  await lastCard.focus();
  await expect(lastCard).toBeFocused();
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft > 0)).toBe(true);
  await expect(strip.locator('[data-hub-continue-overflow-cue]')).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect.poll(async () => (await page.evaluate(() => window.gimpshopAutomation?.getStatus().document?.name ?? null)))
    .toBe('Untitled');

  browserErrors.assertClean();
});
