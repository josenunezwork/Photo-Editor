import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PROJECT_METHODS_COPY as COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { automationJobPhotoCountsLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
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

test.skip(photos.length < 10, 'Needs the ten git-ignored real product photographs under tests/fixtures/photos/open/product.');
test.setTimeout(30 * 60_000);

test('samples → proof → saved method → run → review → Keep → Undo → rerun on new photos, all on this device', async ({ page }, testInfo) => {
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

  // Samples: suggested locally from thumbnails; the person can replace any of them.
  await page.getByRole('button', { name: PROJECT_METHODS_LAUNCH, exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: COPY.title });
  await expect(dialog.locator('[data-project-methods-view="samples"]')).toBeVisible({ timeout: 30_000 });
  const options = dialog.locator('[data-project-method-sample-option]');
  await expect(options).toHaveCount(8);
  const chosen = () => dialog.locator('[data-project-method-sample-option][aria-pressed="true"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-sample-option')!));
  expect((await chosen()).length).toBeGreaterThanOrEqual(3);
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
  await expect(name).toHaveValue(COPY.handName(COPY.white, 7.5));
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
  const changed = await dialog.locator('[data-project-method-result-state="changed"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-result')!));
  const needsCheck = dialog.locator('[data-project-method-result-state="needs-check"]');
  expect(changed.length).toBeGreaterThanOrEqual(3);
  expect(await needsCheck.count()).toBeGreaterThan(0);
  const skipped = await needsCheck.count();
  await expect(page.locator('[data-project-job-outcome]')).toContainText(automationJobPhotoCountsLabel({ processed: changed.length, skipped, needsCheck: skipped }, 'prepared'));
  await expect(review.locator('[data-project-method-keep-checking]')).toHaveCount(0);
  const preparedSection = review.locator('[aria-labelledby="method-review-prepared"]');
  const canKeep = preparedSection.locator('[data-project-method-result-state="changed"]:not([data-project-method-keep-refusal])');
  const eligible = await canKeep.count();
  const checksSection = review.getByRole('region', { name: COPY.checksSection(skipped) });
  const footer = dialog.locator('[data-project-method-review-footer]');
  await expect(preparedSection.locator('[data-project-method-result]')).toHaveCount(changed.length);
  await expect(checksSection.locator('[data-project-method-result]')).toHaveCount(skipped);
  await expect(checksSection.getByRole('button', { name: COPY.openInEditor })).toHaveCount(skipped);
  await expect(dialog.getByRole('button', { name: COPY.openInAsk })).toHaveCount(0);
  await expect(footer.getByText(COPY.keptCount(0, changed.length))).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('review-1440.png') });
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(footer.getByRole('button', { name: COPY.keepPassing(eligible) })).toBeInViewport();
  await expect(footer.getByRole('button', { name: COPY.done })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('review-1280.png') });
  await page.setViewportSize({ width: 1440, height: 900 });

  // The first ready result compares both sides and has an individual Keep.
  const firstReady = canKeep.first();
  const firstReadyId = await firstReady.getAttribute('data-project-method-result');
  const firstResult = preparedSection.locator(`[data-project-method-result="${firstReadyId}"]`);
  await expect(firstReady.getByRole('img', { name: new RegExp(` ${COPY.before}$`) })).toBeVisible();
  await expect(firstReady.getByRole('img', { name: new RegExp(` ${COPY.after}$`) })).toBeVisible();
  await firstReady.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect(firstResult).toHaveAttribute('data-project-method-result-state', 'kept', { timeout: 120_000 });
  await expect(footer.getByText(COPY.keptCount(1, changed.length))).toBeVisible();

  // Keep All Ready names exactly the ready results; one command and one version per photo. A photo larger than
  // this device can open or save editably is refused before anything changes and stays ready to keep elsewhere.
  await footer.getByRole('button', { name: COPY.keepPassing(eligible - 1) }).click();
  await expect(dialog.locator('[data-project-method-activity="keep"]')).toHaveCount(0, { timeout: 600_000 });
  await expect(dialog).toBeVisible();
  const keptIds = await dialog.locator('[data-project-method-result-state="kept"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-result')!));
  expect(keptIds.length).toBeGreaterThanOrEqual(3);
  await expect(footer.getByText(COPY.keptCount(keptIds.length, changed.length))).toBeVisible();
  for (const id of changed.filter(item => !keptIds.includes(item))) {
    const card = dialog.locator(`[data-project-method-result="${id}"]`);
    await expect(card).toHaveAttribute('data-project-method-result-state', 'changed');
    const refusal = await card.getAttribute('data-project-method-keep-refusal');
    if (refusal === 'cannot-open' || refusal === 'keep-storage' || refusal === 'versions-full') {
      await expect(card).toContainText(COPY.keepOutcome[refusal]);
      await expect(card.getByRole('button', { name: COPY.keep, exact: true })).toHaveCount(0);
    } else {
      await expect(card).toContainText(COPY.keepOutcome['not-kept']);
    }
  }
  const kept = await storedRefs(page, project.id);
  for (const ref of kept) {
    const prior = before.find(item => item.id === ref.id)!;
    if (keptIds.includes(ref.id)) {
      expect(ref.source.tileDocumentId).not.toBe(prior.source.tileDocumentId);
      expect(ref.versions?.length).toBe((prior.versions?.length ?? 0) + 1);
    } else expect(ref).toEqual(prior);
  }
  await page.screenshot({ path: testInfo.outputPath('kept-1440.png') });
  await expect(needsCheck.first()).toBeVisible();

  // Undo restores that photo exactly.
  const undone = dialog.locator(`[data-project-method-result="${keptIds[0]}"]`);
  await undone.getByRole('button', { name: COPY.undo }).click();
  await expect(undone).toHaveAttribute('data-project-method-result-state', 'undone', { timeout: 120_000 });
  expect((await storedRefs(page, project.id)).find(ref => ref.id === keptIds[0])).toEqual(before.find(ref => ref.id === keptIds[0]));

  await expect(footer.getByText(COPY.keptCount(keptIds.length - 1, changed.length))).toBeVisible();
  await footer.getByRole('button', { name: COPY.done }).click();
  await expect(dialog).toHaveCount(0);
  await expect(detail).toBeVisible();

  // Two new photos alone are below the selection minimum. Include one earlier photo and rerun just that selection.
  await dropPhotos(page, detail, photos.slice(8, 10));
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(10, { timeout: 180_000 });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath('project-grid-1440.png') });
  const ids = (await storedRefs(page, project.id)).map(ref => ref.id).filter(id => !before.some(ref => ref.id === id));
  expect(ids).toHaveLength(2);
  await page.locator(`[data-project-photo-target="${ids[0]}"]`).click();
  const toggle = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.locator(`[data-project-photo-target="${ids[1]}"]`).click({ modifiers: [toggle] });
  const selectionCount = page.locator('[data-project-selection-count]');
  const selectionMethods = page.locator('[data-project-selection-methods]');
  await expect(selectionCount).toHaveText(PROJECT_DOCUMENT_SELECTION_COPY.selected(2, 0));
  await expect(selectionMethods).toBeDisabled();
  await expect(selectionMethods).toHaveAccessibleDescription(PROJECT_DOCUMENT_SELECTION_COPY.consistencySelectionMinimum);
  await page.locator(`[data-project-photo-target="${before[0]!.id}"]`).click({ modifiers: [toggle] });
  await expect(selectionCount).toHaveText(PROJECT_DOCUMENT_SELECTION_COPY.selected(3, 0));
  await selectionMethods.click();
  const rerun = page.getByRole('dialog', { name: COPY.title });
  const savedRow = rerun.locator('[data-project-method-saved]');
  await expect(savedRow).toHaveCount(1);
  await expect(savedRow).toContainText('White Catalogue');
  await savedRow.getByRole('button', { name: COPY.rerun }).first().click();
  await rerun.getByRole('radio', { name: COPY.runSelection(3) }).check();
  await rerun.getByRole('button', { name: COPY.run }).click();
  await expect(rerun.locator('[data-project-method-review]')).toHaveAttribute('data-project-method-review', 'ready', { timeout: 900_000 });
  await expect(rerun.locator('[data-project-method-result]')).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath('rerun-1440.png') });

  expect(external).toEqual([]);
  errors.assertClean();
});
