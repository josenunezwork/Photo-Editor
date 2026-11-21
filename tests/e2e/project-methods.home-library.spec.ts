import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PROJECT_METHODS_COPY as COPY, PROJECT_METHOD_NEED_CHECK_GROUPS } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { PROJECT_CARD_COPY as WAITING } from '@/ui/projects/projectCardCopy';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import { collectBrowserErrors, libraryApi, openFreshEditor } from './helpers';

// Real product photographs are git-ignored; the journey runs only where they are present on this device.
const PHOTO_ROOT = resolve(process.env.GIMPSHOP_OPEN_PHOTOS ?? 'tests/fixtures/photos/open', 'product');
const photos = existsSync(PHOTO_ROOT) ? readdirSync(PHOTO_ROOT).filter(name => /\.(jpe?g|png)$/i.test(name)).sort().map(name => join(PHOTO_ROOT, name)) : [];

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
async function dropPhotos(page: Page, target: Locator, paths: readonly string[]) {
  // A drop is the only way a test can hand real files to the project pane; buttons below use real input.
  await page.evaluate(() => { const input = document.createElement('input'); input.type = 'file'; input.multiple = true; input.id = 'method-photos'; input.hidden = true; document.body.append(input); });
  await page.locator('#method-photos').setInputFiles([...paths]);
  const transfer = await page.evaluateHandle(() => { const input = document.getElementById('method-photos') as HTMLInputElement; const t = new DataTransfer(); for (const file of input.files ?? []) t.items.add(file); input.remove(); return t; });
  await target.dispatchEvent('dragover', { dataTransfer: transfer });
  await target.dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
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
  await page.route(SALIENT_OBJECT_MODEL.url, route => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from('not the pinned model') }));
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
  await dropPhotos(page, detail, photos.slice(0, 8));
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(8, { timeout: 180_000 });

  // Tiles can be chosen while originals are checked, even before three products have been found.
  await page.getByRole('button', { name: PROJECT_METHODS_LAUNCH, exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: COPY.title });
  await expect(dialog.locator('[data-project-methods-view="samples"]')).toBeVisible({ timeout: 30_000 });
  const options = dialog.locator('[data-project-method-sample-option]');
  await expect(options).toHaveCount(8);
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
  await expect(checksSection.getByText(COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['cropped-at-edge'].title, 1))).toBeVisible();
  await expect(checksSection.getByText(COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['multiple-products'].title, 1))).toBeVisible();
  await expect(checksSection.getByRole('button', { name: COPY.openInEditor })).toHaveCount(3);
  await expect(dialog.getByRole('button', { name: COPY.openInAsk })).toHaveCount(0);
  await expect(footer.getByText(COPY.keptCount(0, 5))).toBeVisible();
  await expect(footer.getByRole('button', { name: COPY.keepPassing(5), exact: true })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('review-1440.png') });
  await page.setViewportSize({ width: 1280, height: 720 });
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
  await firstResult.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect(firstResult).toHaveAttribute('data-project-method-result-state', 'kept', { timeout: 120_000 });
  await expect(footer.getByText(COPY.keptCount(1, 5))).toBeVisible();
  await expect(review.getByRole('heading', { name: COPY.readySection(4), exact: true })).toBeVisible();

  // The other four results each get one saved version.
  await footer.getByRole('button', { name: COPY.keepPassing(4), exact: true }).click();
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

  // The waiting line surfaces the new arrivals ahead of lingering checks while keeping checks beside it.
  await dropPhotos(page, detail, photos.slice(8, 10));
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
