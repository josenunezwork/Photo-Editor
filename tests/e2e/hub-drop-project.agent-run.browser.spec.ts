import { expect, test } from '@playwright/test';

import { ASK_SET_STARTERS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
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
  test('creates one project, selects the dropped photos on its grid, opens set Ask with starting points, and offers Open in tabs instead', async ({ page }) => {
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
    await expect(detail.locator('[data-project-photo-target][aria-pressed="true"]')).toHaveCount(5);

    expect((await getStatus(page)).document).toBeNull();
    const documentTabCount = await page.evaluate(async () => {
      const { useDocumentTabsStore } = await (0, eval)('import("/src/state/documentTabsStore.ts")') as typeof import('@/state/documentTabsStore');
      return useDocumentTabsStore.getState().tabs.filter((tab) => tab.kind === 'document').length;
    });
    expect(documentTabCount).toBe(0);

    const askHost = page.locator('[data-creative-partner-host="true"]');
    await expect(askHost).toBeVisible();
    await expect(askHost.locator('[data-ask-project-set-hint="true"]'))
      .toHaveText(ASK_SET_REVIEW_COPY.selectionScopeHint(project!.name, 5));

    const starters = askHost.locator('[data-ask-set-starters="true"]');
    await expect(starters).toBeVisible();
    await expect(starters.getByRole('button')).toHaveText([PROJECT_METHODS_LAUNCH, ...ASK_SET_STARTERS.map((starter) => starter.label)]);
    await expect(askHost.locator('[data-ask-set-strip="true"] img')).toHaveCount(5);

    const openInTabs = page.locator('[data-hub-drop-open-tabs="true"]');
    await expect(openInTabs).toBeVisible();
    await expect(openInTabs).toHaveText(START_SECTION_COPY.openInTabs);
    await assertNoViewportOverflow(page);

    const askBox = await askHost.boundingBox();
    const closeBox = await askHost.getByRole('button', { name: 'Close Ask', exact: true }).boundingBox();
    const jobsBox = await page.getByRole('button', { name: /Open automation jobs/u }).boundingBox();
    expect(askBox).not.toBeNull();
    expect(closeBox).not.toBeNull();
    expect(jobsBox).not.toBeNull();
    expect(closeBox!.x + closeBox!.width).toBeLessThanOrEqual(1440);
    expect(jobsBox!.x + jobsBox!.width).toBeLessThanOrEqual(askBox!.x);

    await starters.getByRole('button', { name: ASK_SET_STARTERS[1]!.label, exact: true }).click();
    const setReview = page.locator('[data-ask-set-review="true"]');
    await expect(setReview).toBeVisible();
    await expect(setReview.locator('[data-ask-set-photo-count="true"]')).toHaveText(ASK_SET_REVIEW_COPY.photoCount(5));
    await expect(setReview.getByRole('button', { name: ASK_SET_REVIEW_COPY.keepAll(5), exact: true })).toBeEnabled();

    await setReview.getByRole('button', { name: ASK_SET_REVIEW_COPY.closeSurface, exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(setReview).toBeHidden();
    await expect(detail).toBeVisible();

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
