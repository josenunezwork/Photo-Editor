import { automationJobPhotoCountsLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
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

/** Two completed, runtime-admitted History records keep this route read-only. */
async function seedReviewToJobsSnapshot(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const now = Date.now();
    const request = indexedDB.open('gimpshop-automation-jobs');
    request.onerror = () => reject(request.error ?? new Error('Could not open Jobs.'));
    request.onupgradeneeded = () => {
      const db = request.result;
      const jobs = db.createObjectStore('jobs', { keyPath: 'id' });
      jobs.createIndex('byDedupeKey', 'dedupeKey', { unique: true });
      jobs.createIndex('byUpdatedAt', 'updatedAt');
      jobs.createIndex('byStatus', 'status');
      const items = db.createObjectStore('jobItems', { keyPath: ['jobId', 'ordinal'] });
      items.createIndex('byJobId', 'jobId');
      items.createIndex('byStatus', ['jobId', 'status']);
      const events = db.createObjectStore('events', { keyPath: ['jobId', 'sequence'] });
      events.createIndex('byJobId', 'jobId');
    };
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(['jobs', 'jobItems'], 'readwrite');
      const recipe = {
        id: 'review-to-jobs', name: 'Review To Jobs', description: 'Local test recipe.',
        loop: 'product-cleanup', tags: ['e2e'],
        steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'e2e', format: 'png' } }],
      };
      const plan = (id: string) => ({
        schemaVersion: 1, kind: 'project-batch-v1', recipeId: recipe.id,
        recipeVersion: '1', recipeSnapshot: recipe,
        target: { kind: 'project', projectId: 'review-project', projectName: 'Review To Jobs' },
        parameters: {}, attachments: [{ kind: 'project-document', id: `${id}-attachment`, projectId: 'review-project', documentRefId: `${id}-document`, name: `${id}.png` }],
        steps: [
          { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
          { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' },
          { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' },
        ],
      });
      const job = (id: string, updatedAt: number) => ({
        schemaVersion: 1, id, dedupeKey: id, createdAt: updatedAt - 1_000, updatedAt,
        pinned: false, plan: plan(id), attempts: [{ status: 'succeeded', number: 1, ownerId: 'e2e', fencingEpoch: 1, startedAt: updatedAt - 2_000, endedAt: updatedAt - 1_000, error: null }],
        steps: [
          { id: 'preflight', label: 'Verify Project', sideEffect: 'none', status: 'succeeded', startedAt: updatedAt - 2_000, endedAt: updatedAt - 1_900, error: null },
          { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external', status: 'succeeded', startedAt: updatedAt - 1_800, endedAt: updatedAt - 1_200, error: null },
          { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none', status: 'succeeded', startedAt: updatedAt - 1_100, endedAt: updatedAt - 1_000, error: null },
        ],
        artifacts: [{ kind: 'file-export', id: `${id}-artifact`, name: `${id}.png`, mimeType: 'image/png', byteLength: 1024, attachmentId: `${id}-attachment`, createdAt: updatedAt - 1_000 }], control: { kind: 'none' }, nextEventSequence: 0, fencingEpoch: 1,
        batchSummary: { total: 1, completed: 1, processed: 1, skipped: 0, exported: 1, nextOrdinal: 1, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' },
        status: 'succeeded', lease: null, outcome: { kind: 'succeeded', completedAt: updatedAt },
      });
      transaction.objectStore('jobs').put(job('history-before-review', now - 1_000));
      transaction.objectStore('jobs').put(job('critic-history-target', now - 2_000));
      transaction.objectStore('jobItems').put({
        jobId: 'critic-history-target', ordinal: 0, attachmentId: 'critic-history-target-attachment', documentRefId: 'critic-history-target-document',
        status: 'succeeded', startedAt: now - 2_000, endedAt: now - 1_000, exportCount: 1, skipReason: null,
        criticReceipt: { kind: 'automation-job-critic-v1', executionAuthority: 'none', deltas: [{ criticId: 'highlight-clipping-introduced', deltaBp: 240 }], notMeasured: [] },
      });
      transaction.oncomplete = () => {
        db.close();
        const channel = new BroadcastChannel('gimpshop-automation-jobs-v1');
        channel.postMessage({ type: 'jobs-changed', jobId: 'critic-history-target' });
        channel.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error ?? new Error('Could not seed Jobs.'));
    };
  }));
}

test('CP15 Jobs inbox: the header Close control dismisses the inbox opened by the planner deep link and returns to the project', async ({ page }) => {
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
  // checks on: the inbox must go away. Jobs replaced the planner (it does not
  // stack on it), so closing returns to the project with focus on its
  // automation entry.
  const close = jobs.getByRole('button', { name: 'Close automation jobs' });
  await expect(close).toBeVisible();
  await close.click();

  await expect(jobs).toHaveCount(0);
  await expect(planner).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Project title' })).toHaveValue('Jobs inbox deep link');
  // The opener lived in the replaced planner, so focus must land on a real control in the Project Hub, never be lost.
  await expect.poll(() => page.evaluate(() => {
    const active = document.activeElement;
    return active !== null && active !== document.body && document.querySelector('[aria-label="Project Hub"], section[aria-label="Project Hub"], [role="region"][aria-label="Project Hub"]')?.contains(active) === true;
  })).toBe(true);
  errors.assertClean();
});

test('CP15 Jobs inbox: Escape still dismisses the deep-linked inbox and returns to the project', async ({ page }) => {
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
  await expect(planner).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Project title' })).toHaveValue('Jobs inbox escape');
  // The opener lived in the replaced planner, so focus must land on a real control in the Project Hub, never be lost.
  await expect.poll(() => page.evaluate(() => {
    const active = document.activeElement;
    return active !== null && active !== document.body && document.querySelector('[aria-label="Project Hub"], section[aria-label="Project Hub"], [role="region"][aria-label="Project Hub"]')?.contains(active) === true;
  })).toBe(true);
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

test('UX12 Review: View in Jobs focuses the exact non-first History card and preserves the job', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await seedReviewToJobsSnapshot(page);

  const launcher = page.locator('[data-automation-jobs-launcher="true"]');
  await expect(launcher).toBeVisible();
  await launcher.click();
  let jobs = jobsInbox(page);
  const preceding = jobs.locator('[data-automation-job="history-before-review"]');
  const target = jobs.locator('[data-automation-job="critic-history-target"]');
  await expect(preceding).toBeVisible();
  await expect(target).toBeVisible();
  await expect(preceding.boundingBox()).resolves.toMatchObject({ y: expect.any(Number) });
  expect((await target.boundingBox())?.y).toBeGreaterThan((await preceding.boundingBox())?.y ?? Number.MAX_SAFE_INTEGER);

  await target.locator('summary').filter({ hasText: 'Pixel checks' }).click();
  await expect(target).toContainText('Pixel-check summary:');
  await jobs.getByRole('button', { name: 'Close automation jobs' }).click();
  await expect(jobs).toHaveCount(0);

  await page.locator('[data-hub-nav="review"]').click();
  const review = page.locator('[data-hub-section="review"]');
  const view = review.getByRole('button', { name: 'View in Jobs: Review To Jobs' });
  await expect(view).toBeVisible();
  await view.click();

  jobs = jobsInbox(page);
  await expect(jobs).toBeVisible();
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(target).toContainText(automationJobPhotoCountsLabel({ processed: 1, skipped: 0 }, true));
  await expect(target.getByRole('button', { name: /Keep|Put Back|Retry/ })).toHaveCount(0);
  await jobs.getByRole('button', { name: 'Close automation jobs' }).click();
  await expect(view).toHaveCount(0);
  await expect(page.locator('[data-hub-section-focus="review"]:visible').first()).toBeFocused();
  errors.assertClean();
});
