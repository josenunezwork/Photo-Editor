import { expect, test } from '@playwright/test';

import { START_SECTION_COPY } from '@/ui/hub/startSectionCopy';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import {
  assertNoViewportOverflow,
  collectBrowserErrors,
  dropImagePngsOnto,
  getStatus,
  libraryApi,
  openFreshEditor,
} from './helpers';

test.describe('multi-photo drop on the Start screen', () => {
  test('creates one project, lands on its full-width grid with Make These Consistent primary, and offers Open in tabs instead', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);

    const hub = page.locator('#project-hub');
    await expect(hub).toBeVisible();
    await dropImagePngsOnto(page, hub, [
      'drop-one.png',
      'drop-two.png',
      'drop-three.png',
      'drop-four.png',
      'drop-five.png',
    ]);

    await expect.poll(async () => (await libraryApi(page).listProjects()).length).toBe(1);
    const [project] = await libraryApi(page).listProjects();
    expect(project).toBeDefined();

    const detail = page.locator(`[data-project-detail="${project!.id}"]`);
    await expect(hub).toBeVisible();
    await expect(detail).toBeVisible();
    await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(5);
    await expect(detail.locator('[data-project-photo-target][aria-pressed="true"]')).toHaveCount(0);
    await expect(detail.locator('[data-project-methods-open="true"]')).toHaveText(PROJECT_METHODS_LAUNCH);
    await expect(page.locator('[data-creative-partner-host="true"]')).toHaveCount(0);
    await expect(page.locator('[data-automation-jobs-launcher]')).toHaveCount(0);

    expect((await getStatus(page)).document).toBeNull();
    const documentTabCount = await page.evaluate(async () => {
      const { useDocumentTabsStore } = await (0, eval)('import("/src/state/documentTabsStore.ts")') as typeof import('@/state/documentTabsStore');
      return useDocumentTabsStore.getState().tabs.filter((tab) => tab.kind === 'document').length;
    });
    expect(documentTabCount).toBe(0);

    const openInTabs = page.locator('[data-hub-drop-open-tabs="true"]');
    await expect(openInTabs).toBeVisible();
    await expect(openInTabs).toHaveText(START_SECTION_COPY.openInTabs);
    await assertNoViewportOverflow(page);

    await page.setViewportSize({ width: 1280, height: 720 });
    await assertNoViewportOverflow(page);

    await openInTabs.click();
    await expect(hub).toBeHidden();
    await expect(page.locator('[data-document-tab]')).toHaveCount(5);
    await expect.poll(async () => (await getStatus(page)).document?.width).toBe(16);

    errors.assertClean();
  });

  test('keeps the single-photo editor path when one image is dropped on Start', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);

    const hub = page.locator('#project-hub');
    await dropImagePngsOnto(page, hub, ['single-photo.png']);

    await expect(hub).toBeHidden();
    await expect(page.locator('[data-document-tab]')).toHaveCount(1);
    await expect.poll(async () => (await getStatus(page)).document?.width).toBe(16);
    expect(await libraryApi(page).listProjects()).toHaveLength(0);

    errors.assertClean();
  });
});
