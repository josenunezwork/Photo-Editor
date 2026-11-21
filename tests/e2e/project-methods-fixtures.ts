import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { PROJECT_METHODS_COPY as COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { libraryApi, type LibraryDocumentSummary } from './helpers';

export function photoPaths(directory: string): string[] {
  return existsSync(directory) ? readdirSync(directory)
    .filter(name => /\.(jpe?g|png|webp)$/i.test(name)).sort().map(name => join(directory, name)) : [];
}

const catalogueRoot = resolve(process.env.GIMPSHOP_CATALOGUE_PHOTOS ?? 'tests/fixtures/photos/smb');
const lockers = photoPaths(join(catalogueRoot, 'lockers-1000'));
const mailboxes = photoPaths(join(catalogueRoot, 'mailboxes'));
export const catalogueOriginals = [...lockers, ...mailboxes.slice(0, 3)];
export const catalogueArrivals = mailboxes.slice(3, 8);

export async function dropMethodPhotos(page: Page, target: Locator, paths: readonly string[]) {
  // The file input creates real File objects for the app's drop boundary.
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.id = 'method-photos';
    input.hidden = true;
    document.body.append(input);
  });
  await page.locator('#method-photos').setInputFiles([...paths]);
  const transfer = await page.evaluateHandle(() => {
    const input = document.getElementById('method-photos') as HTMLInputElement;
    const data = new DataTransfer();
    for (const file of input.files ?? []) data.items.add(file);
    input.remove();
    return data;
  });
  try {
    await target.dispatchEvent('dragover', { dataTransfer: transfer });
    await target.dispatchEvent('drop', { dataTransfer: transfer });
  } finally {
    await transfer.dispose();
  }
}

export async function catalogueDocuments(page: Page, projectId: string, count: number): Promise<LibraryDocumentSummary[]> {
  const read = async () => (await libraryApi(page).listProjects()).find(project => project.id === projectId)?.documents ?? [];
  // A large catalogue virtualizes its tiles, so the loaded project is the source of the count.
  await expect.poll(async () => (await read()).length, { timeout: 180_000 }).toBe(count);
  await expect(page.locator('[data-ingest-progress]')).toHaveCount(0);
  return read();
}

export async function useOnDeviceMethodFixture(page: Page) {
  // Reject the pinned remote model locally and keep the fallback path repeatable.
  await page.route(SALIENT_OBJECT_MODEL.url, route => route.fulfill({
    status: 200, contentType: 'application/octet-stream', body: Buffer.from('not the pinned model'),
  }));
}

export async function saveCatalogueLook(dialog: Locator, name: string, margin: number) {
  await expect(dialog.getByText(COPY.oneSizeForGroupCount(40))).toBeVisible();
  await dialog.getByRole('button', { name: COPY.useOneSizeForAll, exact: true }).click();
  const readiness = dialog.locator('[data-project-method-sample-readiness]');
  await expect(readiness).toContainText(COPY.sampleCheckProgress(3, 3), { timeout: 120_000 });
  await expect(dialog.getByText(COPY.includedSizeMix(31, 9, 1000, 1000))).toBeVisible();
  await expect(dialog.getByText(COPY.mixedSizesOthers(2))).toBeVisible();
  await dialog.getByRole('button', { name: COPY.continue, exact: true }).click();
  await expect(dialog.locator('[data-project-method-measuring-margin]')).toHaveCount(0, { timeout: 120_000 });
  await dialog.getByRole('radio', { name: COPY.logoRemove, exact: true }).check();
  await dialog.getByRole('slider', { name: COPY.margin }).fill(String(margin));
  await dialog.getByRole('button', { name: COPY.tryOnSamples, exact: true }).click();

  const view = dialog.locator('[data-project-methods-view="proof"]');
  await expect(view).toBeVisible();
  const cards = view.locator('[data-project-method-sample]');
  const failed = view.locator('[data-project-method-sample-state="needs-check"]');
  const replaced = new Set<string>();
  for (let attempt = 0; attempt < 4; attempt++) {
    await expect(cards).toHaveCount(3, { timeout: 120_000 });
    await expect(view.locator('[data-project-method-sample-progress]')).toHaveCount(0, { timeout: 120_000 });
    if (!await failed.count()) break;
    const row = failed.first();
    const id = await row.getAttribute('data-project-method-sample');
    if (!id) throw new Error('The failed proof sample has no photo ID.');
    replaced.add(id);
    await row.getByRole('button', { name: COPY.replace, exact: true }).click();
    const candidates = dialog.locator('[data-project-method-sample-option][aria-pressed="false"]')
      .filter({ hasNotText: COPY.sampleNeedsCheck('').trim() });
    const candidateIds = await candidates.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-project-method-sample-option')!));
    const replacement = candidateIds.find(candidateId => !replaced.has(candidateId));
    if (!replacement) throw new Error('No unused catalogue sample is available.');
    await candidates.and(dialog.locator(`[data-project-method-sample-option="${replacement}"]`)).click();
    await dialog.locator('[data-project-method-try-new]').click();
    await expect(view).toBeVisible();
  }
  await expect(view.locator('[data-project-method-sample-state="checks-passed"]')).toHaveCount(3, { timeout: 120_000 });
  await dialog.getByRole('button', { name: COPY.acceptRemaining, exact: true }).click();
  await dialog.getByRole('textbox', { name: COPY.nameLabel }).fill(name);
  await dialog.getByRole('button', { name: COPY.saveLook, exact: true }).click();
  await expect(dialog.getByRole('heading', { name: COPY.runTitle })).toBeVisible();
}
