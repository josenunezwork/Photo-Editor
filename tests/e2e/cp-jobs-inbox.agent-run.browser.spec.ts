import { expect, test, type Locator, type Page } from '@playwright/test';

import { collectBrowserErrors, dropImagePngsOnto, libraryApi, openFreshEditor } from './helpers';

/**
 * R74 — the Jobs inbox must close from its own header control when it was
 * opened by the planner's `View Jobs` deep link.
 *
 * The inbox is reached two ways: from the global Jobs launcher, and from the
 * planner deep link, which leaves the `Automate Project` dialog mounted behind
 * it. Only the launcher route was ever proven; on the deep-link route the
 * header's `Close automation jobs` did nothing, and `Escape` was used instead.
 * These cases drive the deep-link route with a real pointer press on the header
 * control, and require the planner to survive it.
 */

async function openProjectDetail(page: Page, projectId: string): Promise<Locator> {
  const detail = page.locator(`[data-project-detail="${projectId}"]`);
  if ((await detail.count()) === 0 || !(await detail.isVisible())) {
    await page.getByRole('button', { exact: true, name: 'Projects' }).click();
    const section = page.locator('[data-hub-section="projects"]');
    await expect(section).toBeVisible();
    const card = section.locator(`[data-project-card="${projectId}"]`);
    await expect(card).toBeVisible();
    await card.click();
  }
  await expect(detail).toBeVisible();
  return detail;
}

/** A project with two real dropped photos, ready for the automation launcher. */
async function prepareProject(page: Page, name: string): Promise<Locator> {
  await openFreshEditor(page);
  const project = await libraryApi(page).createProject(name);
  const detail = await openProjectDetail(page, project.id);
  await dropImagePngsOnto(page, detail, ['inbox-one.png', 'inbox-two.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(2);
  return detail;
}

/** Queue a real durable Batch Treatment, so the inbox has a job to show. */
async function queueBatchTreatment(page: Page, detail: Locator): Promise<Locator> {
  const trigger = detail.locator('[data-project-automation-open="true"]');
  await expect(trigger).toBeVisible();
  await trigger.click();
  const planner = page.getByRole('dialog', { name: 'Automate Project' });
  await expect(planner).toBeVisible();

  await planner.getByRole('button', { name: 'Use a Recipe Instead' }).click();
  await expect(planner.locator('#project-automation-recipe')).toHaveValue('social-pack-starter');
  const queue = planner.getByRole('button', { name: 'Queue Automation' });
  await expect(queue).toBeEnabled();
  await queue.click();
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible({ timeout: 60_000 });
  return planner;
}

function jobsInbox(page: Page): Locator {
  return page.getByRole('dialog', { name: 'Automation Jobs' });
}

test('CP15 Jobs inbox: the header Close control dismisses the inbox opened by the planner deep link', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  const detail = await prepareProject(page, 'Jobs inbox deep link');
  const planner = await queueBatchTreatment(page, detail);

  const viewJobs = planner.getByRole('button', { name: 'View Jobs' });
  await viewJobs.click();
  const jobs = jobsInbox(page);
  await expect(jobs).toBeVisible();
  await expect(jobs.getByRole('article').filter({ hasText: 'Social Pack Starter' })).toBeVisible({ timeout: 60_000 });

  // The control this case exists for. A real pointer click, actionability
  // checks on: the inbox must go away and the planner must still be there.
  const close = jobs.getByRole('button', { name: 'Close automation jobs' });
  await expect(close).toBeVisible();
  await close.click();

  await expect(jobs).toHaveCount(0);
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible();
  // Closing hands the keyboard back to the control that opened the inbox.
  await expect(viewJobs).toBeFocused();
  errors.assertClean();
});

test('CP15 Jobs inbox: Escape still dismisses the deep-linked inbox and keeps the planner', async ({ page }) => {
  // The route that already worked. Pinned alongside the fix so a regression in
  // either direction is attributable, and because the two share one handler.
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  const detail = await prepareProject(page, 'Jobs inbox escape');
  const planner = await queueBatchTreatment(page, detail);

  const viewJobs = planner.getByRole('button', { name: 'View Jobs' });
  await viewJobs.click();
  const jobs = jobsInbox(page);
  await expect(jobs).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(jobs).toHaveCount(0);
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible();
  await expect(viewJobs).toBeFocused();
  errors.assertClean();
});

test('CP15 Jobs inbox: the header Close control still dismisses the inbox opened from the launcher', async ({ page }) => {
  // The launcher route has no dialog behind it. It was never claimed broken, so
  // pin it: the fix must not trade one route for the other.
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  const detail = await prepareProject(page, 'Jobs inbox launcher');
  const planner = await queueBatchTreatment(page, detail);

  // Leave the planner, so the inbox is opened with nothing mounted behind it.
  // Its own header control does this now, with a real pointer press: the
  // general fence repair (7c7f5764) exempts any Element inside an automation
  // boundary from the global input fences, so a press landing on this
  // icon-only control's SVG is no longer cancelled at pointerdown. Escape was
  // the only way out before that; the case above still pins Escape for the
  // inbox, so both routes stay attributable.
  const closePlanner = planner.getByRole('button', { name: 'Close project automation' });
  await expect(closePlanner).toBeEnabled();
  await closePlanner.click();
  await expect(planner).toHaveCount(0);

  const launcher = page.locator('[data-automation-jobs-launcher="true"]');
  await expect(launcher).toBeVisible();
  await launcher.click();
  const jobs = jobsInbox(page);
  await expect(jobs).toBeVisible();

  await jobs.getByRole('button', { name: 'Close automation jobs' }).click();
  await expect(jobs).toHaveCount(0);
  await expect(launcher).toBeFocused();
  errors.assertClean();
});
