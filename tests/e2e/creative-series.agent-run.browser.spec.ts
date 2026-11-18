import { expect, test } from '@playwright/test';
import { collectBrowserErrors, openFreshEditor, openLayeredSample } from './helpers';

/** Pixel proof for the real production adapter; the rollout spec owns its reachable UI mount. */
test('actual-recipe rehearsal renders both saved sources through GL and releases every preview', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const result = await page.evaluate(async () => {
    const { createBlankDocument } = await import('/src/model/Document.ts');
    const { saveProjectDocumentSnapshot, loadProjectDocumentComposite } = await import('/src/lib/library/projectDocuments.ts');
    const { createProjectSeriesRehearsalHostV1 } = await import('/src/ui/automation/agentRun/project/projectSeriesRehearsalAdapter.ts');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const beforeDocument = useEditorStore.getState().document;
    const targets: { documentRefId: string; title: string; tileDocumentId: string }[] = [];
    for (const value of [64, 96]) {
      const document = createBlankDocument(320, 160, `Neutral ${value}`);
      const data = new Uint8Array(320 * 160 * 4);
      for (let i = 0; i < data.length; i += 4) { data[i] = value; data[i + 1] = value; data[i + 2] = value; data[i + 3] = 255; }
      const pixels = { width: 320, height: 160, data };
      const tileDocumentId = await saveProjectDocumentSnapshot({ document, composite: pixels, readLayerPixels: () => pixels, readMaskPixels: () => null });
      targets.push({ documentRefId: document.id, title: document.name, tileDocumentId });
    }
    const host = createProjectSeriesRehearsalHostV1();
    await new Promise<void>((resolve) => {
      const unsubscribe = host.subscribe((state) => { if (state.status === 'complete' || state.status === 'unavailable') { unsubscribe(); resolve(); } });
      host.start({ targets, steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 1, blackLevel: 0 } }] });
    });
    const state = host.getState();
    const faces = [];
    const urls: string[] = [];
    for (const tile of state.tiles) {
      const samples = [];
      for (const url of [tile.beforeUrl, tile.afterUrl]) {
        if (!url) throw new Error('Expected both actual preview faces.');
        urls.push(url);
        const bitmap = await createImageBitmap(await (await fetch(url)).blob());
        // Incidental decode/readback only: filters and compositing ran in the production GL adapter.
        const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
        const context = canvas.getContext('2d'); if (!context) throw new Error('Readback unavailable.');
        context.drawImage(bitmap, 0, 0); bitmap.close();
        samples.push({ width: canvas.width, height: canvas.height, pixel: [...context.getImageData(0, 0, 1, 1).data] });
      }
      faces.push(samples);
    }
    host.release();
    const sourceValues = [];
    for (const target of targets) sourceValues.push((await loadProjectDocumentComposite(target.tileDocumentId))?.data[0]);
    return { status: state.status, faces, sourceValues, editorUnchanged: useEditorStore.getState().document === beforeDocument, releasedTiles: host.getState().tiles.length, uniqueUrls: new Set(urls).size };
  });
  expect(result.status).toBe('complete');
  expect(result.sourceValues).toEqual([64, 96]);
  expect(result.editorUnchanged).toBe(true);
  expect(result.releasedTiles).toBe(0);
  expect(result.uniqueUrls).toBe(4);
  for (let index = 0; index < result.faces.length; index += 1) {
    const [before, after] = result.faces[index];
    expect([before.width, before.height, after.width, after.height]).toEqual([192, 96, 192, 96]);
    const original = [64, 96][index];
    expect(before.pixel).toEqual([original, original, original, 255]);
    const srgb = original / 255;
    const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    const doubled = linear * 2;
    const expected = Math.round((doubled <= 0.0031308 ? doubled * 12.92 : 1.055 * doubled ** (1 / 2.4) - 0.055) * 255);
    for (const channel of after.pixel.slice(0, 3)) expect(Math.abs(channel - expected)).toBeLessThanOrEqual(1);
    expect(after.pixel[3]).toBe(255);
  }
  errors.assertClean();
});

import { PROJECT_SERIES_REVIEW_COPY } from '@/ui/automation/agentRun/project/projectSeriesCopy';
import { AUTOMATION_JOB_SERIES_COPY } from '@/ui/automation/jobs/automationJobSeriesCopy';

test('mounted Jobs series review restores the exact saved version and refuses later manual work', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const seeded = await page.evaluate(async () => {
    const { createBlankDocument } = await import('/src/model/Document.ts');
    const { saveProjectDocumentSnapshot } = await import('/src/lib/library/projectDocuments.ts');
    const { saveProject } = await import('/src/lib/library/libraryDb.ts');
    const { AutomationJobsDatabase, automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
    const { buildProjectLookRolloutSubmissionV1 } = await import('/src/lib/automation/project/jobs/projectLookRolloutPlan.ts');
    const { createProjectLookExecutableRecipeV1 } = await import('/src/lib/automation/recipe/libraryVersionOutput.ts');
    const { AUTOMATION_MINTED_RECIPE_TAG } = await import('/src/lib/automation/recipe/recipeValidation.ts');
    const { useAutomationJobsStore } = await import('/src/state/automationJobsStore.ts');
    const tiles: string[] = [];
    for (const value of [64, 80, 96]) {
      const document = createBlankDocument(64, 64, `Saved ${value}`), data = new Uint8Array(64 * 64 * 4);
      for (let i = 0; i < data.length; i += 4) { data[i] = value; data[i + 1] = value; data[i + 2] = value; data[i + 3] = 255; }
      const pixels = { width: 64, height: 64, data };
      tiles.push(await saveProjectDocumentSnapshot({ document, composite: pixels, readLayerPixels: () => pixels, readMaskPixels: () => null }));
    }
    const project = { id: 'cc7-review-project', name: 'Reviewed Series', createdAt: 1, updatedAt: 10, documents: [0, 1].map((ordinal) => ({
      id: `photo${ordinal}`, title: `Result ${ordinal + 1}`, width: 64, height: 64, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: tiles[1] }, revisionAtAdd: 3,
      versions: [{ id: `version${ordinal}`, tileDocumentId: tiles[0], revisionAtSave: 2, savedAt: 8, estimatedBytes: 16_384 }],
    })) };
    await saveProject(project);
    const executable = await createProjectLookExecutableRecipeV1({ id: 'agent-run-minted', name: 'Review fixture', description: 'Saved reviewed rollout.', loop: 'product-cleanup', tags: ['agent-run', AUTOMATION_MINTED_RECIPE_TAG], steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.2 } }] });
    if (executable.status !== 'accepted') throw new Error('Fixture recipe refused.');
    // Build a terminal fixture in an isolated database before placing its validated metadata in the live Jobs database.
    const fixture = new AutomationJobsDatabase({ databaseName: 'cc7-terminal-fixture', now: () => 10 });
    await fixture.submit({ ...buildProjectLookRolloutSubmissionV1({ dedupeKey: 'cc7-series', assignmentId: 'assignment', assignmentRecordDigest: 'digest', project, canaryDocumentRefId: 'canary', executable: executable.executable, targets: project.documents.map((ref, ordinal) => ({ documentRefId: ref.id, ordinal, headTileDocumentId: tiles[0], versionCount: 0 })), excluded: [] }), id: 'cc7-series' });
    const claimed = await fixture.claim('cc7-series', 'fixture', 100_000);
    if (claimed.status !== 'claimed') throw new Error('Fixture claim failed.');
    for (const ordinal of [0, 1]) {
      await fixture.beginItem('cc7-series', claimed.fence, ordinal);
      const receipt = { version: 1 as const, state: 'committed' as const, versionId: `version${ordinal}`, priorTileId: tiles[0], currentTileId: tiles[1], alternateVersionId: null, projectUpdatedAt: 10, at: 9 };
      await fixture.recordItemLibraryVersion('cc7-series', claimed.fence, ordinal, { ...receipt, state: 'intent', currentTileId: null });
      await fixture.recordItemLibraryVersion('cc7-series', claimed.fence, ordinal, { ...receipt, state: 'prepared', currentTileId: null });
      await fixture.finishItem('cc7-series', claimed.fence, ordinal, 0, undefined, receipt);
    }
    for (const step of ['preflight', 'run-batch', 'record-report']) {
      await fixture.updateStep('cc7-series', claimed.fence, step, { status: 'running' });
      await fixture.updateStep('cc7-series', claimed.fence, step, { status: 'succeeded' });
    }
    await fixture.transition('cc7-series', claimed.fence, { status: 'succeeded' });
    const job = (await fixture.load('cc7-series')).job, items = (await fixture.listItems('cc7-series')).items;
    if (job?.status !== 'succeeded' || items.length !== 2) throw new Error('Terminal fixture incomplete.');
    await automationJobsDatabase.listItems('cc7-series');
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-automation-jobs');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, transaction = db.transaction(['jobs', 'jobItems'], 'readwrite');
        transaction.objectStore('jobs').put(job);
        for (const item of items) transaction.objectStore('jobItems').put(item);
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onabort = () => { db.close(); reject(transaction.error); };
      };
    });
    await useAutomationJobsStore.getState().refresh();
    return { projectId: project.id, before: tiles[0], after: tiles[1], manual: tiles[2] };
  });
  await openLayeredSample(page);
  await page.getByRole('button', { name: /Open automation jobs/ }).click();
  const entry = page.locator('[data-automation-job="cc7-series"]');
  await entry.locator('[data-automation-job-more] > summary').click();
  await entry.getByRole('button', { name: AUTOMATION_JOB_SERIES_COPY.review, exact: true }).click();
  const review = page.getByTestId('project-series-review');
  await expect(review).toBeVisible();
  await expect(review.getByRole('button', { name: PROJECT_SERIES_REVIEW_COPY.putBack, exact: true })).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await review.getByRole('button', { name: PROJECT_SERIES_REVIEW_COPY.putBack, exact: true }).click();
  await expect(review.getByText(PROJECT_SERIES_REVIEW_COPY.putBackAlready)).toBeVisible();
  const restored = await page.evaluate(async (projectId) => {
    const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
    const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts');
    const project = await loadProjectStrict(projectId), item = (await automationJobsDatabase.listItems('cc7-series')).items[0];
    return { ref: project?.documents[0], item };
  }, seeded.projectId);
  expect(restored.ref?.source).toEqual({ kind: 'snapshot', tileDocumentId: seeded.before });
  expect(restored.ref?.versions?.[0]?.tileDocumentId).toBe(seeded.after);
  expect(restored.item.reviewDecision).toBe('put-back');
  expect(restored.item.libraryReviewJournal?.state).toBe('settled');
  await page.evaluate(async (seed) => {
    const { pushProjectDocumentVersion } = await import('/src/lib/library/libraryDb.ts');
    await pushProjectDocumentVersion(seed.projectId, 'photo1', { tileDocumentId: seed.manual, estimatedBytes: 16_384, revision: 4 }, 'manual-version', Date.now());
  }, seeded);
  await review.getByRole('button', { name: PROJECT_SERIES_REVIEW_COPY.refresh, exact: true }).click();
  await review.getByRole('button', { name: PROJECT_SERIES_REVIEW_COPY.inspect('Result 2'), exact: true }).click();
  await expect(review.getByText(PROJECT_SERIES_REVIEW_COPY.laterWork)).toBeVisible();
  await expect(review.getByRole('button', { name: PROJECT_SERIES_REVIEW_COPY.putBack, exact: true })).toBeDisabled();
  const unchanged = await page.evaluate(async (projectId) => {
    const { loadProjectStrict } = await import('/src/lib/library/libraryDb.ts');
    return (await loadProjectStrict(projectId))?.documents[1].source;
  }, seeded.projectId);
  expect(unchanged).toEqual({ kind: 'snapshot', tileDocumentId: seeded.manual });
  errors.assertClean();
});
