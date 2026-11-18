import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PROJECT_METHODS_COPY as COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { automationJobPhotoCountsLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { METHOD_MODEL_COPY } from '@/lib/automation/generalImage/methodModelCopy';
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
      // With no engine connected the choice is one line: no cost sheet, and nothing that could confirm a send.
      const engine = dialog.locator('[data-project-method-engine-choice]');
      await expect(engine).toContainText(COPY.engineTitle);
      await expect(engine).not.toContainText(COPY.engineCap);
      await expect(engine.getByRole('button', { name: COPY.engineConfirm })).toHaveCount(0);
      if (round === 0) {
        await dialog.getByRole('textbox', { name: COPY.requestLabel }).fill('White background, product centred, same margin on every photo');
        await dialog.getByRole('textbox', { name: COPY.nameLabel }).fill('White Catalogue');
      }
      await dialog.getByRole('button', { name: COPY.tryOnSamples }).click();
    }
    const cards = dialog.locator('[data-project-method-sample]');
    await expect(cards).toHaveCount(picks.length, { timeout: 600_000 });
    await expect(dialog.getByText(/Trying the method on this device/)).toHaveCount(0, { timeout: 600_000 });
    const failed = await dialog.locator('[data-project-method-sample][data-project-method-sample-state="needs-check"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-sample')!));
    if (!failed.length) { proven = true; break; }
    // A failed sample shows its reason in words and cannot be accepted.
    const first = dialog.locator(`[data-project-method-sample="${failed[0]}"]`);
    await expect(first.locator('[data-project-method-sample-reason]')).toContainText(COPY.needsCheck);
    await expect(first.getByRole('button', { name: COPY.accept })).toHaveCount(0);
    await first.getByRole('button', { name: COPY.replace }).click();
    for (const id of failed.slice(1)) await dialog.locator(`[data-project-method-sample-option="${id}"]`).click();
  }
  expect(proven).toBe(true);

  // Proof: whole photo and 100%, each sample accepted by the person; Save is refused until all are accepted.
  const cards = dialog.locator('[data-project-method-sample]');
  const save = dialog.getByRole('button', { name: METHOD_MODEL_COPY.save });
  await expect(save).toBeDisabled();
  await cards.first().getByRole('button', { name: COPY.actual }).click();
  await expect(cards.first().getByRole('img', { name: new RegExp(`${COPY.after} ${COPY.actual}$`) })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('proof-100-1440.png') });
  for (let i = 0; i < await cards.count(); i++) {
    await cards.nth(i).getByRole('button', { name: COPY.accept }).focus();
    await page.keyboard.press('Enter');
  }
  await expect(dialog.locator('[data-project-method-proven]')).toHaveText(METHOD_MODEL_COPY.proven);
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
  expect(await storedRefs(page, project.id)).toEqual(before);
  const changed = await dialog.locator('[data-project-method-result-state="changed"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-result')!));
  const needsCheck = dialog.locator('[data-project-method-result-state="needs-check"]');
  expect(changed.length).toBeGreaterThanOrEqual(3);
  expect(await needsCheck.count()).toBeGreaterThan(0);
  const skipped = await needsCheck.count();
  await expect(page.locator('[data-project-job-outcome]')).toContainText(automationJobPhotoCountsLabel({ processed: changed.length, skipped, needsCheck: skipped }, 'prepared'));
  await expect(needsCheck.first()).toContainText(`${COPY.needsCheck}: `);
  await page.screenshot({ path: testInfo.outputPath('review-1440.png') });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.screenshot({ path: testInfo.outputPath('review-1280.png') });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Keep All Ready names exactly the ready results; one command and one version per photo. A photo larger than
  // this device can open or save editably is refused before anything changes and stays ready to keep elsewhere.
  await dialog.getByRole('button', { name: COPY.keepPassing(changed.length) }).click();
  await expect(dialog.locator('[data-project-method-activity="keep"]')).toHaveCount(0, { timeout: 600_000 });
  await expect(dialog).toBeVisible();
  const keptIds = await dialog.locator('[data-project-method-result-state="kept"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-result')!));
  expect(keptIds.length).toBeGreaterThanOrEqual(3);
  for (const id of changed.filter(item => !keptIds.includes(item))) {
    await expect(dialog.locator(`[data-project-method-result="${id}"]`)).toHaveAttribute('data-project-method-result-state', 'changed');
    await expect(dialog.locator(`[data-project-method-result="${id}"]`)).toContainText(new RegExp(`${COPY.keepOutcome['cannot-open'].slice(0, 30)}|${COPY.keepOutcome['not-kept'].slice(0, 30)}`));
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
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Rerun the saved method later on two new photos.
  await dropPhotos(page, detail, photos.slice(8, 10));
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(10, { timeout: 180_000 });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath('project-grid-1440.png') });
  const ids = (await storedRefs(page, project.id)).map(ref => ref.id).filter(id => !before.some(ref => ref.id === id));
  expect(ids).toHaveLength(2);
  await page.locator(`[data-project-photo-target="${ids[0]}"]`).click();
  await page.locator(`[data-project-photo-target="${ids[1]}"]`).click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-project-selection-count]')).toContainText('2');
  await page.locator('[data-project-selection-methods]').click();
  const rerun = page.getByRole('dialog', { name: COPY.title });
  const savedRow = rerun.locator('[data-project-method-saved]');
  await expect(savedRow).toHaveCount(1);
  await expect(savedRow).toContainText('White Catalogue');
  await savedRow.getByRole('button', { name: COPY.rerun }).first().click();
  await rerun.getByRole('radio', { name: COPY.runSelection(2) }).check();
  await rerun.getByRole('button', { name: COPY.run }).click();
  await expect(rerun.locator('[data-project-method-review]')).toHaveAttribute('data-project-method-review', 'ready', { timeout: 900_000 });
  await expect(rerun.locator('[data-project-method-result]')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('rerun-1440.png') });

  expect(external).toEqual([]);
  errors.assertClean();
});
