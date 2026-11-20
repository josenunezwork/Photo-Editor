import { expect, test } from '@playwright/test';

import { PROJECT_HUB_SEARCH_COPY } from '@/ui/hub/projectHubSearchCopy';
import { PROJECTS_SECTION_COPY } from '@/ui/hub/projectsSectionCopy';

import { collectBrowserErrors, expectProjectHub, libraryApi, openFreshEditor } from './helpers';

test('Hub search loads and activates matches beyond its first page', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const library = libraryApi(page);
  for (let index = 0; index < 45; index += 1) {
    await library.createProject(`UX14 search page ${index.toString().padStart(2, '0')}`);
  }

  await expectProjectHub(page);
  const search = page.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel, exact: true });
  await search.fill('UX14 search page');
  const listbox = page.getByRole('listbox', { name: 'Search results' });
  await expect(listbox.getByRole('option')).toHaveCount(20);
  await expect(page.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.showMore(20), exact: true })).toBeVisible();
  await page.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.showMore(20), exact: true }).click();
  await expect(listbox.getByRole('option')).toHaveCount(40);
  const pointerTarget = listbox.getByRole('option').nth(20);
  const pointerTitle = (await pointerTarget.locator('span').first().textContent())?.trim();
  expect(pointerTitle).toBeTruthy();
  await pointerTarget.click();
  await expect(page.locator('[data-project-detail-title]')).toHaveValue(pointerTitle ?? '');
  await page.locator('[data-project-detail-back]').click();

  await search.fill('UX14 search page');
  await expect(listbox.getByRole('option')).toHaveCount(20);
  await page.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.showMore(20), exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(listbox.getByRole('option')).toHaveCount(40);
  const finalPage = page.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.showMore(5), exact: true });
  await finalPage.focus();
  await page.keyboard.press('Enter');
  await expect(listbox.getByRole('option')).toHaveCount(45);
  await expect(search).toBeFocused();
  await expect(page.locator('[data-hub-search-more]')).toHaveCount(0);
  await expect(page.locator('[data-hub-search-announcement]')).toHaveText(PROJECT_HUB_SEARCH_COPY.resultCount(45, 'UX14 search page'));

  for (let index = 0; index < 44; index += 1) {
    await search.press('ArrowDown');
  }
  const active = page.locator('[data-hub-search-result][data-active="true"]');
  await expect(active).toHaveCount(1);
  await expect(search).toHaveAttribute('aria-activedescendant', 'hub-search-results-option-44');
  const expectedTitle = (await active.locator('span').first().textContent())?.trim();
  expect(expectedTitle).toBeTruthy();
  await search.press('Enter');
  await expect(page.locator('[data-project-detail-title]')).toHaveValue(expectedTitle ?? '');
  errors.assertClean();
});

test.describe('Hub search controls on coarse pointers', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { height: 844, width: 320 } });

  test('kind filters and New project have 44px touch targets', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    await libraryApi(page).createProject('UX14 touch project');
    await expectProjectHub(page);
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    const newProject = page.getByRole('button', { name: PROJECTS_SECTION_COPY.newProject, exact: true });
    const newProjectBox = await newProject.boundingBox();
    expect(newProjectBox?.height).toBeGreaterThanOrEqual(44);

    await page.getByRole('button', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel, exact: true }).click();
    const search = page.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel, exact: true });
    await search.fill('UX14 touch');
    const kindFilters = page.locator('[data-hub-search-kind]');
    await expect(kindFilters).toHaveCount(4);
    for (const filter of await kindFilters.all()) {
      const box = await filter.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect(box && box.x + box.width).toBeLessThanOrEqual(320);
    }
    const filterGroup = page.getByRole('group', { name: PROJECT_HUB_SEARCH_COPY.kindLabel });
    const dimensions = await filterGroup.evaluate((element) => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
    errors.assertClean();
  });
});
