import { expect, test } from '@playwright/test';
import { CREATIVE_REFERENCE_HOST_COPY as hostCopy } from '@/ui/automation/agentRun/creative/references/creativeReferenceHost';
import { CREATIVE_REFERENCE_COPY as referenceCopy } from '@/ui/automation/agentRun/creative/references/referenceCopy';
import { ccSourceFixture, importCcFixture, openCcLocalWorkspace, readCcDocument, requestCcAudition } from './cc-fixtures';
import { collectBrowserErrors, libraryApi, openFreshEditor } from './helpers';

/** Real mounted editor and native browser decoding; DB access below is observation only. */
test('CC references: explicit local comparison, saved result reload, reviewed reuse and actual deletion', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const project = await libraryApi(page).createProject('Creative reference series');
  const source = await importCcFixture(page, 'Creative reference source');
  await openCcLocalWorkspace(page);
  await requestCcAudition(page);
  let panel = page.locator('[data-creative-references-panel="true"]');
  await expect(panel).toBeVisible();
  const fixture = ccSourceFixture();
  await panel.getByLabel(referenceCopy.choose, { exact: true }).setInputFiles({ name: 'comparison.png', mimeType: 'image/png', buffer: fixture.png });
  await expect(panel.getByRole('img', { name: referenceCopy.previewAlt, exact: true })).toBeVisible();
  await expect(panel.getByText(referenceCopy.sessionOnly, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(source);
  const readExamples = () => page.evaluate(async (projectId) => {
    const db = await import('/src/lib/library/creativeExampleDb.ts');
    const result = await db.loadCreativeExamplesV1(projectId);
    if (result.code !== 'ready') return result;
    return { code: result.code, memoryPaused: result.memoryPaused, events: result.events, examples: await Promise.all(result.examples.map(async ({ example, width, height }) => ({
      id: example.id, width, height, treatment: example.treatment, previewDigest: example.previewDigest,
      bytes: (await db.readCreativeExamplePreviewV1(projectId, example.id))?.size ?? null,
    }))) };
  }, project.id);
  expect(await readExamples()).toMatchObject({ code: 'ready', examples: [], events: [] });
  await panel.getByRole('button', { name: referenceCopy.remove, exact: true }).click();
  await expect(panel.getByRole('img', { name: referenceCopy.previewAlt, exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: hostCopy.save, exact: true }).click();
  await expect(panel.getByText(hostCopy.saved, { exact: true })).toBeVisible();
  const saved = await readExamples();
  expect(saved).toMatchObject({ code: 'ready', events: [], examples: [{ width: expect.any(Number), height: expect.any(Number), bytes: expect.any(Number) }] });
  if (saved.code !== 'ready') throw new Error('Saved example unavailable.');
  expect(saved.examples).toHaveLength(1);
  const example = saved.examples[0]!;
  expect(Math.max(example.width, example.height)).toBeLessThanOrEqual(512);
  expect(example.bytes).toBeLessThanOrEqual(1024 * 1024);
  expect(await readCcDocument(page)).toEqual(source);
  await testInfo.attach('saved-comparison-metadata', { body: JSON.stringify(saved, null, 2), contentType: 'application/json' });

  await page.reload();
  await importCcFixture(page, 'Another series photograph');
  await openCcLocalWorkspace(page);
  await requestCcAudition(page);
  panel = page.locator('[data-creative-references-panel="true"]');
  await expect(panel.getByRole('button', { name: referenceCopy.useExample, exact: true })).toBeEnabled();
  expect(await readExamples()).toEqual(saved);
  const beforeReuse = await readCcDocument(page);
  await panel.getByRole('button', { name: referenceCopy.useExample, exact: true }).click();
  await expect(panel.getByText(hostCopy.proposed, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(beforeReuse);
  expect(await readExamples()).toEqual(saved);
  await panel.getByRole('button', { name: referenceCopy.deleteExample, exact: true }).click();
  await expect(panel.getByText(hostCopy.deleted, { exact: true })).toBeVisible();
  expect(await readExamples()).toMatchObject({ code: 'ready', examples: [], events: [] });
  expect(await page.evaluate(async ({ projectId, exampleId }) => {
    const { readCreativeExamplePreviewV1 } = await import('/src/lib/library/creativeExampleDb.ts');
    return await readCreativeExamplePreviewV1(projectId, exampleId) === null;
  }, { projectId: project.id, exampleId: example.id })).toBe(true);
  expect(await readCcDocument(page)).toEqual(beforeReuse);
  errors.assertClean();
});
