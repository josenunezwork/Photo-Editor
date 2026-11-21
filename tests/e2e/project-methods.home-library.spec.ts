import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { DEFAULT_ARCHIVE_LIMITS } from '@/lib/platform/archiveLimits';
import { openZipReader } from '@/lib/project/projectArchiveZip';
import { PROJECT_METHODS_COPY as COPY, PROJECT_METHOD_NEED_CHECK_GROUPS } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { PROJECT_METHOD_REVIEW_COPY as SECTIONS } from '@/ui/projects/project-methods-lazy/projectMethodReviewCopy';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH } from '@/ui/projects/project-methods-lazy/projectMethodTeachStepCopy';
import { BATCH_EXPORT_REVIEW_COPY as EXPORT } from '@/ui/projects/batch-export-review-lazy/batchExportReviewCopy';
import { PROJECT_BATCH_EXPORT_COPY as EXPORT_SCOPE } from '@/ui/projects/projectBatchExportCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_CARD_COPY as WAITING } from '@/ui/projects/projectCardCopy';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import { collectBrowserErrors, libraryApi, openFreshEditor } from './helpers';
import { catalogueArrivals, catalogueDocuments, catalogueOriginals, dropMethodPhotos, photoPaths, saveCatalogueLook, useOnDeviceMethodFixture } from './project-methods-fixtures';

// Real product photographs are git-ignored; the journey runs only where they are present on this device.
const photos = photoPaths(resolve(process.env.GIMPSHOP_OPEN_PHOTOS ?? 'tests/fixtures/photos/open', 'product'));

type StoredRef = { id: string; source: { kind: string; tileDocumentId?: string }; versions?: unknown[]; revisionAtAdd?: number };
function storedRefs(page: Page, projectId: string): Promise<StoredRef[]> {
  return page.evaluate(id => new Promise<StoredRef[]>((done, fail) => {
    const open = indexedDB.open('gimpshop-library');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const read = open.result.transaction('projects', 'readonly').objectStore('projects').get(id);
      read.onsuccess = () => { open.result.close(); done((read.result?.documents ?? []).map((ref: StoredRef) => ({ id: ref.id, source: { kind: ref.source.kind, tileDocumentId: ref.source.tileDocumentId },
        versions: ref.versions ?? [], revisionAtAdd: ref.revisionAtAdd }))); };
      read.onerror = () => { open.result.close(); fail(read.error); };
    };
  }), projectId);
}
async function storedRuns(page: Page, projectId: string) {
  return page.evaluate(async id => {
    const { automationJobsDatabase } = await import('/src/lib/automation/project/jobs/database.ts') as typeof import('@/lib/automation/project/jobs/database');
    const { jobs } = await automationJobsDatabase.list();
    return jobs.filter(job => job.plan.target.kind === 'project' && job.plan.target.projectId === id && job.plan.projectMethod)
      .map(job => job.plan.projectMethod!.targets.map(target => target.documentRefId));
  }, projectId);
}

function resultIds(root: Locator, state: string): Promise<string[]> {
  return root.locator(`[data-project-method-result-state="${state}"]`).evaluateAll(rows =>
    rows.map(row => row.getAttribute('data-project-method-result')!).sort());
}

function savedPixels(page: Page, tileDocumentId: string) {
  return page.evaluate(async id => {
    const { loadProjectDocumentComposite } = await import('/src/lib/library/projectDocuments.ts') as typeof import('@/lib/library/projectDocuments');
    const pixels = await loadProjectDocumentComposite(id);
    if (!pixels) throw new Error(`Saved composite missing for ${id}.`);
    const { width, height, data } = pixels;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data)));
    return { width, height, sha256: Array.from(digest, value => value.toString(16).padStart(2, '0')).join('') };
  }, tileDocumentId);
}

async function exportProjectPhotos(page: Page, detail: Locator, scope: string, count: number, appearance: string) {
  await detail.locator('[data-project-export-photos]').click();
  const dialog = page.getByRole('dialog', { name: EXPORT.projectTitle, exact: true });
  const choose = async (label: string, option: string) => {
    await dialog.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  const option = EXPORT.scopeOption(scope, count);
  await choose(EXPORT.scopeLabel, option);
  await expect(dialog.getByRole('combobox', { name: EXPORT.scopeLabel })).toHaveText(option);
  await expect(dialog.locator('[data-batch-export-appearance]')).toHaveText(appearance);
  await choose(EXPORT.formatLabel, EXPORT.formats.png);
  if (scope === EXPORT_SCOPE.photoScopes.selected) {
    await choose(EXPORT.longEdgeLabel, EXPORT.longEdgePresets.full);
  } else {
    await choose(EXPORT.longEdgeLabel, EXPORT.longEdgePresets.custom);
    await dialog.getByLabel(EXPORT.customLongEdgeLabel).fill('320');
  }
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    dialog.getByRole('button', { name: EXPORT.zip(count), exact: true }).click({ timeout: 15_000 }),
  ]);
  expect(await download.failure()).toBeNull();
  const receipt = page.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.results, exact: true });
  await expect(receipt).toContainText(EXPORT_SCOPE.photoScopeCount(scope, count));
  await expect(receipt).toContainText(PROJECT_DOCUMENT_SELECTION_COPY.deliverySummary(count, 0, 0));
  await receipt.getByRole('button', { name: EXPORT_SCOPE.dismiss }).click();
  const file = await download.path();
  if (!file) throw new Error('The export download has no local file.');
  const bytes = await readFile(file);
  return openZipReader(new Blob([new Uint8Array(bytes)]), 'Project export fixture', DEFAULT_ARCHIVE_LIMITS);
}

test.setTimeout(30 * 60_000);

test('native and output-size contact shadows produce the same WebGL composite', async ({ page }) => {
  await openFreshEditor(page);
  const result = await page.evaluate(async () => {
    const [{ Compositor }, { createDocument }, { createRasterLayer }, { applyProjectMethodCandidate }, { useEditorStore }, { captureRawTextureTiles }] = await Promise.all([
      import('/src/engine/Compositor.ts'), import('/src/model/Document.ts'), import('/src/model/Layer.ts'),
      import('/src/lib/automation/project/jobs/projectMethodResources.ts'), import('/src/state/editorStore.ts'),
      import('/src/engine/gl/rawTextureTileSnapshot.ts'),
    ]) as [typeof import('@/engine/Compositor'), typeof import('@/model/Document'), typeof import('@/model/Layer'),
      typeof import('@/lib/automation/project/jobs/projectMethodResources'), typeof import('@/state/editorStore'), typeof import('@/engine/gl/rawTextureTileSnapshot')];
    const width = 5, height = 4;
    const sourceSize = { width: 8, height: 6 };
    const count = sourceSize.width * sourceSize.height;
    const rgba = Uint8Array.from({ length: count * 4 }, (_, i) => [210, 114, 26, 255][i % 4]!);
    const mask = Uint8Array.from({ length: count }, (_, i) => i % 8 >= 3 && i < 24 ? 220 : 0);
    const candidate: import('@/lib/automation/generalImage/methodLocalRunner').LocalMethodCandidate = {
      width, height, mask, background: [235, 251, 237], shadow: 'keep',
      source: { ...sourceSize, rgba, identity: 'shadow-proof', revision: '1', decoder: 'synthetic', orientation: 1, profile: 'srgb' },
      shadowAlpha: Uint8Array.from({ length: count }, (_, i) => (i * 47) % 218),
      transform: { scale: 0.65, translateX: 0.85, translateY: -0.2, canvas: { width, height },
        placedBox: { left: 0.85, top: -0.2, right: 6.05, bottom: 3.7 }, mode: 'centre' },
      effects: [], preview: { width, height, rgba: new Uint8Array(width * height * 4) },
    };
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const renderer = new Compositor(canvas);
    const gl = canvas.getContext('webgl2');
    if (!gl) throw new Error('WebGL2 is required');
    const render = (compact: boolean) => {
      const layers = [createRasterLayer({ name: 'Original', ...sourceSize })];
      // The extra layer is hidden by Keep. Its dimensions trigger the budget path without allocating a large texture.
      if (compact) layers.push(createRasterLayer({ name: 'Large original layer', width: 15000, height: 14000, visible: false }));
      const before = createDocument({ name: 'Photo', ...sourceSize, layers });
      useEditorStore.getState().setDocument(before);
      const applied = applyProjectMethodCandidate(candidate, before, renderer, undefined, {
        foreground: rgba, alpha: Float32Array.from(mask, value => value / 255),
      });
      if (!applied) throw new Error('Could not apply synthetic candidate');
      const doc = applied.after;
      const shadow = doc.layers.at(-2)!;
      const shadowOnly = createDocument({ name: 'Shadow', width, height, layers: [shadow] });
      const capture = (target: typeof doc) => captureRawTextureTiles(gl, renderer.composite(target).texture,
        'resource-color', [{ x: 0, y: 0, width, height }])[0]!.data;
      return { size: shadow.sourceSize, composite: capture(doc), alpha: Array.from(capture(shadowOnly)).filter((_, i) => i % 4 === 3) };
    };
    try {
      const native = render(false);
      const compact = render(true);
      return { nativeSize: native.size, compactSize: compact.size, maxAlpha: Math.max(...native.alpha),
        alphaDelta: Math.max(...native.alpha.map((value, i) => Math.abs(value - compact.alpha[i]!))),
        compositeDelta: Math.max(...Array.from(native.composite, (value, i) => Math.abs(value - compact.composite[i]!))),
      };
    } finally { renderer.dispose(); }
  });
  expect(result.nativeSize).toEqual({ w: 8, h: 6 });
  expect(result.compactSize).toEqual({ w: 5, h: 4 });
  expect(result.maxAlpha).toBeGreaterThan(0.2);
  expect(result.alphaDelta).toBeLessThanOrEqual(1 / 255);
  expect(result.compositeDelta).toBeLessThanOrEqual(1 / 255);
  console.log('Shadow layout parity', result);
});

test('samples → proof → saved method → run → review → Keep → Undo → rerun on new photos, all on this device', async ({ page }, testInfo) => {
  test.skip(photos.length < 10, 'Needs the ten git-ignored real product photographs under tests/fixtures/photos/open/product.');
  const errors = collectBrowserErrors(page);
  const external: string[] = [];
  // The pinned model answers with bytes that fail its SHA-256 check, so IS-Net is exercised and refused without a
  // network error in the console; the method falls back to its classical/SAM result exactly as without the model.
  await useOnDeviceMethodFixture(page);
  page.on('request', request => {
    const url = new URL(request.url());
    if (!url.protocol.startsWith('http') || url.hostname === '127.0.0.1') return;
    if (url.href !== SALIENT_OBJECT_MODEL.url || request.method() !== 'GET' || request.postData() !== null) external.push(url.origin + url.pathname);
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  const project = await libraryApi(page).createProject('Catalogue Method');
  await page.locator('[data-hub-nav="projects"]').click();
  await page.locator(`[data-project-card="${project.id}"]`).click();
  const detail = page.locator(`[data-project-detail="${project.id}"]`);
  await expect(detail).toBeVisible();
  await expect(detail.locator('[data-engine-status-badge], [data-engine-connection]')).toHaveCount(0);
  await dropMethodPhotos(page, detail, photos.slice(0, 8));
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(8, { timeout: 180_000 });

  // Tiles can be chosen while originals are checked, even before three products have been found.
  await page.getByRole('button', { name: PROJECT_METHODS_LAUNCH, exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: COPY.title });
  await expect(dialog.locator('[data-project-methods-view="samples"]')).toBeVisible({ timeout: 30_000 });
  const options = dialog.locator('[data-project-method-sample-option]');
  await expect(options).toHaveCount(8);
  await expect(dialog.getByRole('status').and(dialog.locator('[data-project-method-sample-readiness]')))
    .toContainText(COPY.sampleCheckProgress(3, 3), { timeout: 90_000 });
  const selectedOptions = dialog.locator('[data-project-method-sample-option][aria-pressed="true"]');
  const checkingOptions = selectedOptions.filter({ has: page.getByText(COPY.sampleChecking, { exact: true }) });
  await expect(checkingOptions).toHaveCount(0, { timeout: 90_000 });
  const chosen = () => selectedOptions.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-sample-option')!));
  const allIds = await options.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-sample-option')!));
  const tried = new Set<string>();
  let proven = false;
  for (let round = 0; round < 6 && !proven; round++) {
    const picks = await chosen();
    picks.forEach(id => tried.add(id));
    for (const id of allIds) {
      if (picks.length >= 3) break;
      if (!picks.includes(id) && !tried.has(id)) { await dialog.locator(`[data-project-method-sample-option="${id}"]`).click(); picks.push(id); tried.add(id); }
    }
    await expect(checkingOptions).toHaveCount(0, { timeout: 90_000 });
    const tryNew = dialog.locator('[data-project-method-try-new]');
    if (await tryNew.count()) {
      // A replaced sample: the samples that already have results keep them and only the newcomers are tried.
      await tryNew.click();
    } else {
      await dialog.getByRole('button', { name: COPY.continue }).click();
      // Standalone keeps the on-device form and exposes no engine choice or send control.
      await expect(dialog.getByText(COPY.engineAbsent, { exact: true })).toHaveCount(1);
      await expect(dialog.locator('[data-project-method-engine-choice], [data-engine-status-badge], [data-engine-connection]')).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: COPY.engineConfirm })).toHaveCount(0);
      await expect(dialog.getByRole('textbox', { name: COPY.nameLabel })).toHaveCount(0);
      await expect(dialog.getByRole('checkbox', { name: COPY.anchorClipped })).toHaveAccessibleDescription(COPY.anchorClippedHelp);
      // Keep the downstream comparison and Keep/Undo fixture at its known output size.
      await dialog.getByRole('combobox', { name: COPY.resultSizeLabel }).selectOption('square-1200');
      const margin = dialog.getByRole('slider', { name: COPY.margin });
      await margin.fill('7.5');
      const trySamples = dialog.getByRole('button', { name: COPY.tryOnSamples });
      await expect(trySamples).toBeEnabled();
      await trySamples.click();
    }
    const cards = dialog.locator('[data-project-method-sample]');
    await expect(cards).toHaveCount(picks.length, { timeout: 600_000 });
    await expect(dialog.locator('[data-project-method-sample-progress]')).toHaveCount(0, { timeout: 600_000 });
    const failed = await dialog.locator('[data-project-method-sample][data-project-method-sample-state="needs-check"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-sample')!));
    if (!failed.length) { proven = true; break; }
    // A failed sample shows its reason in words and cannot be accepted.
    const first = dialog.locator(`[data-project-method-sample="${failed[0]}"]`);
    await expect(first.locator('[data-project-method-sample-reason]')).toHaveText(/\S/);
    await expect(first.getByRole('button', { name: COPY.accept })).toHaveCount(0);
    await first.getByRole('button', { name: COPY.replace }).click();
    for (const id of failed.slice(1)) await dialog.locator(`[data-project-method-sample-option="${id}"]`).click();
  }
  expect(proven).toBe(true);

  // Proof: use both zooms and acceptance actions before editing the suggested name and saving.
  const cards = dialog.locator('[data-project-method-sample]');
  const save = dialog.getByRole('button', { name: COPY.saveLook });
  const name = dialog.getByRole('textbox', { name: COPY.nameLabel });
  await expect(name).toHaveValue(COPY.handName(COPY.white, 7.5, 1200, 1200));
  await expect(save).toBeDisabled();
  await cards.first().getByRole('button', { name: COPY.actual }).click();
  await expect(cards.first().getByRole('img', { name: new RegExp(`${COPY.after} ${COPY.actual}$`) })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('proof-100-1440.png') });
  await cards.first().getByRole('button', { name: COPY.whole }).click();
  const firstAccept = cards.first().getByRole('button', { name: COPY.accept });
  await firstAccept.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByText(COPY.acceptedCount(1, await cards.count()), { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: COPY.acceptRemaining }).click();
  const sampleCount = await cards.count();
  await expect(dialog.getByText(COPY.acceptedCount(sampleCount, sampleCount), { exact: true })).toBeVisible();
  await name.fill(' ');
  await expect(save).toBeDisabled();
  await name.fill('White Catalogue');
  await save.click();
  await expect(dialog.getByRole('heading', { name: COPY.runTitle })).toBeVisible();

  // Run: frozen results wait detached; no project head, version or History changes.
  const before = await storedRefs(page, project.id);
  await dialog.getByRole('radio', { name: COPY.runProject(8) }).check();
  await dialog.getByRole('button', { name: COPY.run }).click();
  const review = dialog.locator('[data-project-method-review]');
  await expect(review).toHaveAttribute('data-project-method-review', 'ready', { timeout: 900_000 });
  const results = dialog.locator('[data-project-method-result]');
  await expect(results).toHaveCount(8);
  await expect(review.getByText(COPY.resultSize(1200, 1200))).toBeVisible();
  expect(await storedRefs(page, project.id)).toEqual(before);
  const ready = dialog.locator('[data-project-method-result-state="changed"]');
  await expect(ready).toHaveCount(5);
  const changed = await ready.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-result')!));
  const needsCheck = dialog.locator('[data-project-method-result-state="needs-check"]');
  await expect(needsCheck).toHaveCount(3);
  const checkedIds = await resultIds(review, 'needs-check');
  const waiting = detail.locator('[data-project-waiting]');
  await expect(waiting).toContainText(WAITING.ready(5));
  await expect(waiting.locator('[data-project-method-review-open]')).toHaveText(WAITING.reviewWaiting);
  await expect(review.locator('[data-project-method-keep-checking]')).toHaveCount(0);
  await expect(review.locator('[data-project-method-keep-refusal]')).toHaveCount(0);
  await expect(review.getByRole('heading', { name: COPY.readySection(5), exact: true })).toBeVisible();
  const readySection = review.getByRole('region', { name: COPY.readySection(5), exact: true });
  const checksSection = review.getByRole('region', { name: COPY.checksSection(3) });
  const footer = dialog.locator('[data-project-method-review-footer]');
  await expect(readySection.locator('[data-project-method-result]')).toHaveCount(5);
  await expect(checksSection.locator('[data-project-method-result]')).toHaveCount(3);
  await expect(checksSection.getByText(new RegExp(`^${PROJECT_METHOD_NEED_CHECK_GROUPS['possible-overlay-text'].title} \\(\\d+\\)$`))).toHaveCount(0);
  await expect(checksSection.getByText(new RegExp(`^${PROJECT_METHOD_NEED_CHECK_GROUPS['overlay-text'].title} \\(\\d+\\)$`))).toHaveCount(0);
  const edgeReason = COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['cropped-at-edge'].title, 1);
  await expect(checksSection.getByText(edgeReason, { exact: true })).toBeVisible();
  await expect(checksSection.getByText(COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['multiple-products'].title, 1), { exact: true })).toBeVisible();
  await expect(checksSection.getByRole('button', { name: COPY.openInEditor })).toHaveCount(3);
  await expect(dialog.getByRole('button', { name: COPY.openInAsk })).toHaveCount(0);
  await expect(checksSection.getByRole('button', { name: TEACH.teachStepAction, exact: true })).toHaveCount(0);
  await expect(checksSection.locator('[data-project-method-teach-entry-engine]')).toHaveCount(0);
  await expect(footer.getByText(COPY.keptCount(0, 5))).toBeVisible();
  await expect(footer.getByRole('button', { name: COPY.keepPassing(5), exact: true })).toBeEnabled();
  const nav = review.getByRole('navigation', { name: SECTIONS.navigation });
  const readyLink = nav.getByRole('link', { name: SECTIONS.ready(5) });
  const checksLink = nav.getByRole('link', { name: SECTIONS.checks(3) });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await expect(checksLink).toBeInViewport();
    await expect(readyLink).toBeInViewport();
    await expect(nav.getByRole('link')).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath(`review-${viewport.width}.png`) });
    if (viewport.width === 1440) await checksLink.click();
    else await checksLink.press('Enter');
    await expect(checksSection.getByRole('heading', { name: COPY.checksSection(3), exact: true })).toBeFocused();
    await checksSection.getByRole('button', { name: SECTIONS.reason(edgeReason), exact: true }).press('Enter');
    await expect(checksSection.locator('summary').filter({ hasText: edgeReason })).toBeFocused();
    await readyLink.press('Enter');
    await expect(readySection.getByRole('heading', { name: COPY.readySection(5), exact: true })).toBeFocused();
    await review.locator('#project-method-review-title').scrollIntoViewIfNeeded();
  }
  await expect(footer.getByRole('button', { name: COPY.keepPassing(5), exact: true })).toBeInViewport();
  await expect(footer.getByRole('button', { name: COPY.done })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('review-1280.png') });

  // A full browser quota leaves the photos staged. Check Again recovers on the same card.
  await page.evaluate(() => {
    Object.defineProperty(navigator.storage, 'estimate', { configurable: true,
      value: async () => ({ usage: 1024, quota: 1024 }) });
    window.dispatchEvent(new Event('focus'));
  });
  await expect(review.locator('[data-project-method-keep-refusal="keep-storage"]')).toHaveCount(5);
  await expect(footer.getByText(COPY.bulkStorageFit(0, 5))).toBeInViewport();
  await expect(footer.getByRole('button', { name: COPY.keepPassing(0), exact: true })).toHaveCount(0);
  const firstResult = review.locator(`[data-project-method-result="${changed[0]}"]`);
  const checkAgain = firstResult.getByRole('button', { name: COPY.checkAgain, exact: true });
  await checkAgain.scrollIntoViewIfNeeded();
  await expect(checkAgain).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('review-storage-1280.png') });
  await page.evaluate(() => { Reflect.deleteProperty(navigator.storage, 'estimate'); });
  await checkAgain.click();
  await expect(footer.getByRole('button', { name: COPY.keepPassing(5), exact: true })).toBeEnabled();
  await expect(review.locator('[data-project-method-keep-refusal]')).toHaveCount(0);
  expect(await storedRefs(page, project.id)).toEqual(before);
  await page.setViewportSize({ width: 1440, height: 900 });

  // The first ready result compares both sides and has an individual Keep.
  await expect(firstResult.getByRole('img', { name: new RegExp(` ${COPY.before}$`) })).toBeVisible();
  await expect(firstResult.getByRole('img', { name: new RegExp(` ${COPY.after}$`) })).toBeVisible();
  await firstResult.getByRole('button', { name: COPY.draftDetail, exact: true }).press('Enter');
  await expect(firstResult.getByRole('img', { name: new RegExp(` ${COPY.after} ${COPY.draftDetail}$`) })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('review-detail-1440.png') });
  await firstResult.getByRole('button', { name: COPY.whole, exact: true }).click();
  await firstResult.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect(firstResult).toHaveAttribute('data-project-method-result-state', 'kept', { timeout: 120_000 });
  await expect(footer.getByText(COPY.keptCount(1, 5))).toBeVisible();
  await expect(review.getByRole('heading', { name: COPY.readySection(4), exact: true })).toBeVisible();

  // Bulk Keep settles the cards together. Hold the second publication so Stop can land after the first commit.
  const publicationGate = await page.evaluateHandle(async () => {
    const { automationJobsDatabase: database } = await import('/src/lib/automation/project/jobs/database.ts') as typeof import('@/lib/automation/project/jobs/database');
    const write = database.writeMethodPublicationData;
    let attempts = 0;
    let resume!: () => void;
    const paused = new Promise<void>(resolve => { resume = resolve; });
    const gate = { waiting: false, release() { database.writeMethodPublicationData = write; resume(); } };
    database.writeMethodPublicationData = async data => {
      if (++attempts === 2) {
        gate.waiting = true;
        await paused;
      }
      return write.call(database, data);
    };
    return gate;
  });
  try {
    await footer.getByRole('button', { name: COPY.keepPassing(4), exact: true }).click();
    await page.waitForFunction(gate => gate.waiting, publicationGate, { timeout: 120_000 });
    await expect(footer.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
    await footer.getByRole('button', { name: COPY.keepStop, exact: true }).press('Enter');
  } finally {
    await publicationGate.evaluate(gate => gate.release()).finally(() => publicationGate.dispose());
  }
  await expect(dialog.locator('[data-project-method-activity="keep"]')).toHaveCount(0, { timeout: 120_000 });
  const stopped = await storedRefs(page, project.id);
  const published = stopped.filter(ref => ref.source.tileDocumentId !== before.find(prior => prior.id === ref.id)?.source.tileDocumentId);
  expect(published.length).toBeGreaterThanOrEqual(2);
  expect(published.length).toBeLessThanOrEqual(3);
  const remaining = changed.filter(id => !published.some(ref => ref.id === id)).sort();
  expect(await resultIds(review, 'changed')).toEqual(remaining);
  await expect(nav.getByRole('link', { name: SECTIONS.kept(published.length) })).toBeInViewport();
  await footer.getByRole('button', { name: COPY.keepPassing(remaining.length), exact: true }).click();
  await expect(footer.getByText(COPY.keptCount(5, 5))).toBeVisible({ timeout: 600_000 });
  await expect(dialog.locator('[data-project-method-activity="keep"]')).toHaveCount(0, { timeout: 600_000 });
  await expect(footer.getByRole('button', { name: COPY.keepPassing(0), exact: true })).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(review.getByRole('region', { name: COPY.keptSection(5), exact: true })).toBeVisible();
  await expect(review.locator('[data-project-method-keep-refusal]')).toHaveCount(0);
  const kept = await storedRefs(page, project.id);
  for (const ref of kept) {
    const prior = before.find(item => item.id === ref.id)!;
    if (changed.includes(ref.id)) {
      await expect(review.locator(`[data-project-method-result="${ref.id}"]`)).toHaveAttribute('data-project-method-result-state', 'kept');
      expect(ref.source.tileDocumentId).not.toBe(prior.source.tileDocumentId);
      expect(ref.versions?.length).toBe((prior.versions?.length ?? 0) + 1);
    } else expect(ref).toEqual(prior);
  }
  await page.screenshot({ path: testInfo.outputPath('kept-1440.png') });
  await expect(needsCheck.first()).toBeVisible();

  // Undo restores that photo exactly.
  await firstResult.getByRole('button', { name: COPY.undo }).click();
  await expect(firstResult).toHaveAttribute('data-project-method-result-state', 'undone', { timeout: 120_000 });
  expect((await storedRefs(page, project.id)).find(ref => ref.id === changed[0])).toEqual(before.find(ref => ref.id === changed[0]));

  await expect(footer.getByText(COPY.keptCount(4, 5))).toBeVisible();
  await footer.getByRole('button', { name: COPY.done }).click();
  await expect(dialog).toHaveCount(0);
  await expect(detail).toBeVisible();

  const docs = await catalogueDocuments(page, project.id, 8);
  const sourceRefs = await storedRefs(page, project.id);
  const heldId = docs.filter(doc => checkedIds.includes(doc.id))
    .sort((left, right) => left.width * left.height - right.width * right.height)[0]!.id;
  const keptIds = changed.slice(1, 3);
  // Two photos use individual downloads. The third selection exercises the ZIP path.
  const selectedIds = [...keptIds, heldId];
  const all = await exportProjectPhotos(page, detail, EXPORT_SCOPE.photoScopes.all, 8, EXPORT.scopeAppearance(4, 3));
  expect(all.entries.size).toBe(8);
  const edited = await exportProjectPhotos(page, detail, EXPORT_SCOPE.photoScopes['edited-kept'], 4, EXPORT.scopeAppearance(4, 0));
  const fileName = (id: string) => `${docs.find(doc => doc.id === id)!.title.replace(/\.[^.]+$/, '')}.png`;
  expect([...edited.entries.keys()].sort()).toEqual(changed.slice(1).map(fileName).sort());
  const tile = (id: string) => detail.locator(`[data-project-doc-tile="${id}"]`);
  for (const [index, id] of selectedIds.entries()) {
    await tile(id).click({ modifiers: index === 0 ? [] : ['ControlOrMeta'] });
  }
  const selected = await exportProjectPhotos(page, detail, EXPORT_SCOPE.photoScopes.selected, 3, EXPORT.scopeAppearance(2, 1));
  expect([...selected.entries.keys()].sort()).toEqual(selectedIds.map(fileName).sort());
  for (const id of selectedIds) {
    const ref = sourceRefs.find(candidate => candidate.id === id)!;
    const original = before.find(candidate => candidate.id === id)!;
    const bytes = await selected.read(fileName(id));
    expect(bytes).not.toBeNull();
    const { width, height, data } = PNG.sync.read(Buffer.from(bytes!));
    const expectedPixels = await savedPixels(page, id === heldId ? original.source.tileDocumentId! : ref.source.tileDocumentId!);
    expect({ width, height, sha256: createHash('sha256').update(data).digest('hex') }).toEqual(expectedPixels);
    if (id !== heldId) expect(expectedPixels).not.toEqual(await savedPixels(page, original.source.tileDocumentId!));
  }
  expect(await storedRefs(page, project.id)).toEqual(sourceRefs);

  // The waiting line surfaces the new arrivals ahead of lingering checks while keeping checks beside it.
  await dropMethodPhotos(page, detail, photos.slice(8, 10));
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(10, { timeout: 180_000 });
  const beforeRerun = await storedRefs(page, project.id);
  const ids = beforeRerun.map(ref => ref.id).filter(id => !before.some(ref => ref.id === id));
  expect(ids).toHaveLength(2);
  const postDropWaiting = detail.locator('[data-project-waiting]');
  await expect(postDropWaiting).toHaveAccessibleName(WAITING.newPhotos(2, 'White Catalogue'));
  await expect(postDropWaiting).toContainText(WAITING.checks(3));
  await expect(postDropWaiting.locator('[data-project-method-review-open]')).toHaveText(WAITING.reviewWaiting);
  await page.screenshot({ path: testInfo.outputPath('project-grid-1440.png') });
  await postDropWaiting.getByRole('button', { name: WAITING.applyToPhotos(2) }).click();
  const rerun = page.getByRole('dialog', { name: COPY.title });
  await expect(rerun.getByRole('heading', { name: COPY.runTitle })).toBeVisible();
  await expect(rerun.getByText(COPY.runNew(2))).toBeVisible();
  await rerun.getByRole('button', { name: COPY.run }).click();
  await expect(rerun.locator('[data-project-method-review]')).toHaveAttribute('data-project-method-review', 'ready', { timeout: 900_000 });
  await expect(rerun.locator('[data-project-method-result]')).toHaveCount(2);
  for (const id of ids) await expect(rerun.locator(`[data-project-method-result="${id}"]`)).toBeVisible();
  expect(await storedRefs(page, project.id)).toEqual(beforeRerun);
  await page.screenshot({ path: testInfo.outputPath('rerun-1440.png') });

  expect(external).toEqual([]);
  errors.assertClean();
});

const outsideSizeChoice = new Set(['71-WoodLockers_Premier_FogLockers', '73-92368BLU-A_Featured']);
const catalogueCases = [
  { title: 'default 40, then five arrivals', width: 1440, height: 900, margin: 7.5, all: false, laterChecks: 0 },
  { title: 'opt in to 42 and review 16 + 1 checks', width: 1440, height: 900, margin: 7.5, all: true, laterChecks: 1 },
  { title: 'opt in to 42 and review 16 + 2 checks', width: 1280, height: 720, margin: 5, all: true, laterChecks: 2 },
] as const;

for (const scenario of catalogueCases) {
  test(`mixed-size catalogue: ${scenario.title}`, async ({ page }, testInfo) => {
    test.skip(catalogueOriginals.length !== 42 || catalogueArrivals.length !== 5,
      'Needs the local 42-photo locker and mailbox catalogue plus five mailbox arrivals.');
    const errors = collectBrowserErrors(page);
    await useOnDeviceMethodFixture(page);
    await page.setViewportSize({ width: scenario.width, height: scenario.height });
    await openFreshEditor(page);
    const project = await libraryApi(page).createProject('Lockers & Mailboxes Catalogue');
    await page.locator('[data-hub-nav="projects"]').click();
    await page.locator(`[data-project-card="${project.id}"]`).click();
    const detail = page.locator(`[data-project-detail="${project.id}"]`);
    await dropMethodPhotos(page, detail, catalogueOriginals);
    const original = await catalogueDocuments(page, project.id, 42);
    expect(original.filter(doc => doc.width === 1000 && doc.height === 1000)).toHaveLength(31);
    const included = original.filter(doc => !outsideSizeChoice.has(doc.title));
    expect(included).toHaveLength(40);

    const openLooks = detail.locator('[data-project-methods-open]');
    const dialog = page.getByRole('dialog', { name: COPY.title, exact: true });
    const review = dialog.locator('[data-project-method-review]');
    const footer = dialog.locator('[data-project-method-review-footer]');
    const lookName = 'Catalogue White';
    await openLooks.click();
    await saveCatalogueLook(dialog, lookName, scenario.margin);
    const sized = dialog.getByRole('radio', { name: COPY.runSizeChoice(40), exact: true });
    const all = dialog.getByRole('radio', { name: COPY.runProjectIncludingOutside(42, 2), exact: true });
    await expect(sized).toBeChecked();
    await expect(all).not.toBeChecked();
    await expect(dialog.getByText(COPY.includedSizeMix(31, 9, 1000, 1000))).toBeVisible();
    await expect(dialog.getByText(COPY.mixedSizesOthers(2))).toBeVisible();
    const waiting = detail.locator('[data-project-waiting]');
    await expect(waiting).toContainText(WAITING.photosToTry(42, lookName));
    if (scenario.all) {
      await all.press('Space');
      await expect(all).toBeChecked();
    }
    const apply = async (targetIds: readonly string[]) => {
      const refs = await storedRefs(page, project.id);
      const prior = await storedRuns(page, project.id);
      await dialog.getByRole('button', { name: COPY.run, exact: true }).click();
      await expect(review).toHaveAttribute('data-project-method-review', 'ready', { timeout: 300_000 });
      const runs = await storedRuns(page, project.id);
      expect(runs).toHaveLength(prior.length + 1);
      const next = runs.find(ids => !prior.some(previous => previous.join() === ids.join()));
      expect(next?.slice().sort()).toEqual(targetIds.slice().sort());
      expect(await storedRefs(page, project.id)).toEqual(refs);
      await expect(review.locator('[data-project-method-result]')).toHaveCount(targetIds.length);
      return resultIds(review, 'needs-check');
    };
    const keep = async (count: number) => {
      await footer.getByRole('button', { name: COPY.keepPassing(count), exact: true }).click();
      await expect(review.locator('[data-project-method-result-state="kept"]')).toHaveCount(count, { timeout: 300_000 });
      await expect(dialog.locator('[data-project-method-activity]')).toHaveCount(0);
    };
    const done = async () => {
      await footer.getByRole('button', { name: COPY.done, exact: true }).click();
      await expect(dialog).toHaveCount(0);
    };
    const firstChecks = await apply((scenario.all ? original : included).map(doc => doc.id));
    if (scenario.all) {
      expect(firstChecks).toHaveLength(16);
      await keep(26);
    }
    await done();

    await dropMethodPhotos(page, detail, catalogueArrivals);
    const after = await catalogueDocuments(page, project.id, 47);
    const arrivalIds = after.filter(doc => !original.some(before => before.id === doc.id)).map(doc => doc.id);
    expect(arrivalIds).toHaveLength(5);
    if (scenario.all) {
      await expect(waiting).toContainText(WAITING.newPhotos(5, lookName));
      await waiting.getByRole('button', { name: WAITING.applyToPhotos(5), exact: true }).click();
      await expect(dialog.getByText(COPY.runNew(5), { exact: true })).toBeVisible();
    } else {
      await openLooks.click();
      await dialog.locator('[data-project-method-saved]').filter({ hasText: lookName }).getByRole('button', { name: COPY.apply, exact: true }).click();
      await expect(dialog.getByRole('radio', { name: COPY.runNew(5), exact: true })).toBeChecked();
      await expect(dialog.getByRole('radio', { name: COPY.runWaiting(2), exact: true })).not.toBeChecked();
    }
    const laterChecks = await apply(arrivalIds);
    if (!scenario.all) {
      errors.assertClean();
      return;
    }
    expect(laterChecks).toHaveLength(scenario.laterChecks);
    await keep(5 - scenario.laterChecks);
    await done();

    const reviewButton = waiting.getByRole('button', { name: WAITING.reviewWaiting, exact: true });
    await expect(waiting).toContainText(WAITING.checks(16 + scenario.laterChecks));
    await expect(reviewButton).toHaveCount(1);
    const earlier = page.getByRole('menuitem', { name: WAITING.reviewBatch(lookName, 16, 42), exact: true });
    const later = page.getByRole('menuitem', { name: WAITING.reviewBatch(lookName, scenario.laterChecks, 5), exact: true });
    const assertChecks = async (scope: number, ids: string[]) => {
      await expect(review.locator('[data-project-method-result]')).toHaveCount(scope);
      await expect(review.getByRole('heading', { name: COPY.checksSection(ids.length), exact: true })).toBeFocused();
      expect(await resultIds(review, 'needs-check')).toEqual(ids);
    };
    await reviewButton.click();
    await expect(page.getByRole('menuitem')).toHaveCount(2);
    await expect(later).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('outstanding-review-menu.png') });
    await earlier.click();
    await assertChecks(42, firstChecks);
    await done();
    await expect(reviewButton).toBeFocused();
    await reviewButton.press('Enter');
    await expect(later).toBeFocused();
    await page.keyboard.press('Enter');
    await assertChecks(5, laterChecks);
    await done();
    await detail.locator('[data-project-detail-back]').click();
    await page.locator(`[data-project-card-status="${project.id}"]`).click();
    await earlier.click();
    await assertChecks(42, firstChecks);
    errors.assertClean();
  });
}
