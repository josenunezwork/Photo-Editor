import { expect, test } from '@playwright/test';

import { PROJECT_HUB_SEARCH_COPY } from '@/ui/hub/projectHubSearchCopy';

import { collectBrowserErrors, expectProjectHub, libraryApi, openFreshEditor } from './helpers';

test('UX13 Library search resets roving focus when its category changes', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const library = libraryApi(page);
  await library.createProject('UX13 category first');
  await library.createProject('UX13 category second');

  const search = page.getByRole('combobox', { name: PROJECT_HUB_SEARCH_COPY.ariaLabel, exact: true });
  await search.fill('UX13 category');
  await expect(page.locator('[data-hub-search-result]')).toHaveCount(2);
  await search.press('ArrowDown');
  await expect(page.locator('[data-hub-search-result][data-active="true"]')).toHaveCount(1);
  await page.locator('[data-hub-search-kind="project"]').click();
  await expect(page.locator('[data-hub-search-result][data-active="true"]')).toHaveCount(1);
  await expect(search).toHaveAttribute('aria-activedescendant', /hub-search-results-option-0/);
  browserErrors.assertClean();
});

test('UX13 deleting a filtered Library project restores focus to its visible survivor', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const library = libraryApi(page);
  const first = await library.createProject('UX13 delete first');
  const second = await library.createProject('UX13 delete second');
  await library.updateProjectMetadata(first.id, { colorTag: 'red' });
  await library.updateProjectMetadata(second.id, { colorTag: 'red' });
  await expectProjectHub(page);
  await page.locator('[data-hub-nav="projects"]').click();

  const firstCard = page.locator('[data-project-card="' + first.id + '"]');
  const secondCard = page.locator('[data-project-card="' + second.id + '"]');
  await expect(firstCard).toBeVisible();
  await expect(secondCard).toBeVisible();
  await page.locator('[data-project-color-chip="red"]').click();
  await expect(firstCard).toBeVisible();
  await expect(secondCard).toBeVisible();
  await firstCard.click();
  await expect(page.locator('[data-project-detail="' + first.id + '"]')).toBeVisible();
  await page.getByRole('button', { name: 'Project options' }).click();
  await page.getByRole('menuitem', { name: 'Delete project', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete Project', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete Project', exact: true }).click();
  await expect(firstCard).toHaveCount(0);
  await expect(secondCard).toBeFocused();
  browserErrors.assertClean();
});
