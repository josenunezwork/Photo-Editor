import { expect, test } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ACTIVITY_COPY } from '@/ui/automation/agentRun/creative/partner/activity/activityCopy';
import { SERIES_COPY } from '@/ui/automation/agentRun/creative/partner/series/seriesCopy';
import { CREATIVE_PARTNER_HOST_COPY as HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { expectCcHitTarget, importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, openPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, libraryApi, openFreshEditor, revealAskOptions } from './helpers';

/** Reads the actual Jobs series-draft store; a saved record is metadata, never runnable work. */
async function savedSeriesRecordCount(page: import('@playwright/test').Page, projectId: string): Promise<number> {
  return page.evaluate(async (id) => {
    const database = await import('/src/lib/automation/project/jobs/database.ts');
    const result = await database.automationJobsDatabase.listSeriesDraftRecordsV1(id);
    return result.status === 'ready' ? result.records.length : -1;
  }, projectId);
}

test('CP19 public Ask: Review a Series opens an unprepared launcher that survives collapse, and a saved review returns after reload', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1279, height: 1000 });
  const errors = collectBrowserErrors(page);
  const externalRequests: string[] = [];
  page.on('request', request => { const url = new URL(request.url()); if (/^https?:$/u.test(url.protocol) && !/^(?:localhost|127\.0\.0\.1)$/u.test(url.hostname)) externalRequests.push(request.url()); });
  await openFreshEditor(page);
  const api = libraryApi(page);
  const project = await api.createProject('CP19 series project');
  const beforeLibrary = await api.getProjectAnalytics(project.id);
  const imported = await importCcFixture(page, 'CP19 series source');
  const host = await openPublicAsk(page);

  // Activity offers the explicit Series entry; opening it prepares nothing.
  await revealAskOptions(host);
  await host.getByRole('button', { name: ASK_COPY.activity, exact: true }).click();
  const reviewSeries = host.getByRole('button', { name: HOST_COPY.reviewSeries, exact: true });
  await expectCcHitTarget(reviewSeries);
  await reviewSeries.click();
  const launcher = host.locator('[data-series-launch="true"]');
  await expect(launcher).toBeVisible();
  await expect(launcher.getByRole('combobox').first()).toHaveValue('');
  await expect(launcher.getByRole('combobox').nth(1)).toHaveValue('');
  await expect(launcher.getByRole('button', { name: SERIES_COPY.openSeriesReview, exact: true })).toBeDisabled();
  await expect(host.getByRole('button', { name: SERIES_COPY.prepare, exact: true })).toHaveCount(0);
  expect(await savedSeriesRecordCount(page, project.id)).toBe(0);
  expect(await api.getProjectAnalytics(project.id)).toEqual(beforeLibrary);
  expect(await readCcDocument(page)).toEqual(imported);

  // Collapsing Ask and returning leaves the same launcher, not a restarted one.
  await host.getByRole('button', { name: ASK_COPY.showEditorPanels, exact: true }).click();
  await expect(launcher).toBeHidden();
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  await expect(launcher).toBeVisible();
  await expect(launcher.getByRole('combobox').first()).toHaveValue('');
  await expect(launcher.getByRole('button', { name: SERIES_COPY.openSeriesReview, exact: true })).toBeDisabled();
  expect(await savedSeriesRecordCount(page, project.id)).toBe(0);
  await attachCpEvidence(testInfo, 'cp19-series-launcher.png', await page.screenshot(), 'image/png');

  // Lane D's public Series preparation flow is not mounted in this checkout, so the
  // saved record is written through the real putSeriesDraftRecordV1 storage API with
  // the project's actual incarnation. Everything after this point is public UI.
  const seeded = await page.evaluate(async (projectId) => {
    const [database, library] = await Promise.all([
      import('/src/lib/automation/project/jobs/database.ts'),
      import('/src/lib/library/libraryDb.ts'),
    ]);
    const incarnation = await library.readProjectIncarnationV1(projectId);
    if (!incarnation) return 'no-incarnation';
    const scope = { version: 'series-preparation-scope-v1', seriesId: 'cp19-series-1', assignmentId: 'cp19-assignment-1',
      scopeRevision: 1, projectId, exampleRefId: 'cp19-example', targetRefIds: ['cp19-target-1', 'cp19-target-2'] } as const;
    const result = await database.automationJobsDatabase.putSeriesDraftRecordV1({
      id: 'cp19-series-record-1', projectId, projectIncarnation: incarnation, expected: null,
      payload: { version: 'series-preparation-state-v1', scope, status: 'idle',
        budget: { version: 'series-work-budget-v1', seriesId: scope.seriesId, scopeRevision: 1, allowanceId: 'cp19-allowance-1',
          previousAllowanceId: null, providerAllowanceId: null, initialAttemptsLimit: 1, rebuildAttemptsLimit: 1,
          targetActiveMillisecondsLimit: 60000, setActiveMillisecondsLimit: 1200000, activeMillisecondsSpent: 0,
          targets: scope.targetRefIds.map(documentRefId => ({ documentRefId, initialAttemptsSpent: 0, rebuildAttemptsSpent: 0, activeMillisecondsSpent: 0 })) },
        targets: scope.targetRefIds.map(documentRefId => ({ documentRefId, phase: 'not-started' })) },
    });
    return result.status;
  }, project.id);
  expect(seeded).toBe('stored');
  expect(await savedSeriesRecordCount(page, project.id)).toBe(1);

  await page.reload();
  await expect(page.locator('#project-hub')).toBeVisible();
  const reopened = await openPublicAsk(page, 'hub');
  await revealAskOptions(reopened);
  await reopened.getByRole('button', { name: ASK_COPY.activity, exact: true }).click();
  const card = reopened
    .getByRole('article')
    .filter({ hasText: ACTIVITY_COPY.savedSeries('cp19-series-1') })
    .filter({ hasText: project.name });
  await expect(card).toHaveCount(1);
  const openReview = card.getByRole('button', { name: new RegExp(`^${ACTIVITY_COPY.openReview} ${ACTIVITY_COPY.savedSeries('cp19-series-1')}$`) });
  await expectCcHitTarget(openReview);
  await openReview.click();
  const recovery = reopened.locator('[data-ask-saved-series-review="true"]');
  await expect(recovery).toBeVisible();
  await expect(recovery.getByText(SERIES_COPY.recoveryScope, { exact: true })).toBeVisible();
  // A saved record is inert: it offers no Prepare, no Keep and no series launcher.
  await expect(reopened.getByRole('button', { name: SERIES_COPY.prepare, exact: true })).toHaveCount(0);
  await expect(reopened.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  await expect(reopened.locator('[data-series-launch="true"]')).toHaveCount(0);
  expect(await savedSeriesRecordCount(page, project.id)).toBe(1);
  await attachCpEvidence(testInfo, 'cp19-saved-series-review.png', await page.screenshot(), 'image/png');
  await reopened.getByRole('button', { name: HOST_COPY.backToActivity, exact: true }).click();
  await expect(recovery).toHaveCount(0);
  expect(externalRequests).toEqual([]);
  errors.assertClean();
});
