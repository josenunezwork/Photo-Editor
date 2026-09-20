import { expect, test, type Locator } from '@playwright/test';
import { CREATIVE_PREFERENCE_CHOICES_COPY as preferenceCopy } from '@/ui/automation/agentRun/creative/references/creativePreferenceChoices';
import { CREATIVE_SESSION_COPY as sessionCopy } from '@/ui/automation/agentRun/creative/creativeSessionCopy';
import { CREATIVE_REFERENCE_HOST_COPY as hostCopy } from '@/ui/automation/agentRun/creative/references/creativeReferenceHost';
import { CREATIVE_REFERENCE_COPY as referenceCopy } from '@/ui/automation/agentRun/creative/references/referenceCopy';
import { acceptCcRegion, ccNativeUndo, ccSourceFixture, importCcFixture, openCcLocalWorkspace, readCcDocument, requestCcAudition } from './cc-fixtures';
import { canvasArtifact, collectBrowserErrors, libraryApi, openFreshEditor } from './helpers';

async function savedExampleActions(panel: Locator) {
  const article = panel.locator('article');
  await expect(article).toHaveCount(1);
  const identity = await article.getAttribute('aria-label');
  if (!identity) throw new Error('The saved example article has no accessible identity.');
  return {
    article,
    deleteExample: article.getByRole('button', {
      name: referenceCopy.deleteSavedExample(identity),
      exact: true,
    }),
    useExample: article.getByRole('button', {
      name: referenceCopy.useSavedExample(identity),
      exact: true,
    }),
  };
}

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
  const savedExample = await savedExampleActions(panel);
  await expect(savedExample.useExample).toBeEnabled();
  expect(await readExamples()).toEqual(saved);
  const beforeReuse = await readCcDocument(page);
  // Exercise the already-loaded local editor without network access; cold PWA
  // startup is a separate artifact gate, not a claim of this Vite browser test.
  await page.context().setOffline(true);
  await panel.getByRole('button', { name: hostCopy.refresh, exact: true }).click();
  await expect(panel.getByText(hostCopy.loaded, { exact: true })).toBeVisible();
  await savedExample.useExample.click();
  await expect(panel.getByText(hostCopy.proposed, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(beforeReuse);
  expect(await readExamples()).toEqual(saved);
  await savedExample.deleteExample.click();
  await expect(panel.getByText(hostCopy.deleted, { exact: true })).toBeVisible();
  await expect(savedExample.article).toHaveCount(0);
  expect(await readExamples()).toMatchObject({ code: 'ready', examples: [], events: [] });
  expect(await page.evaluate(async ({ projectId, exampleId }) => {
    const { readCreativeExamplePreviewV1 } = await import('/src/lib/library/creativeExampleDb.ts');
    return await readCreativeExamplePreviewV1(projectId, exampleId) === null;
  }, { projectId: project.id, exampleId: example.id })).toBe(true);
  expect(await readCcDocument(page)).toEqual(beforeReuse);
  await page.context().setOffline(false);
  errors.assertClean();
});


test('CC references: a kept regional pair refuses whole-photo reuse without claiming a shown proposal or changing the frame', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await libraryApi(page).createProject('Kept reference series');
  await importCcFixture(page, 'Kept reference source');
  await openCcLocalWorkspace(page);
  const experience = await requestCcAudition(page);
  const panel = page.locator('[data-creative-references-panel="true"]');
  await panel.getByRole('button', { name: hostCopy.save, exact: true }).click();
  await expect(panel.getByText(hostCopy.saved, { exact: true })).toBeVisible();
  await acceptCcRegion(page);
  await experience.getByRole('textbox', { name: sessionCopy.correctionLabel, exact: true }).fill('Less warmth here, keep the background');
  await experience.getByRole('button', { name: sessionCopy.submitCorrection, exact: true }).click();
  await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
  await experience.getByRole('button', { name: sessionCopy.keep, exact: true }).click();
  await expect(experience).toHaveAttribute('data-phase', 'kept');
  const before = await readCcDocument(page);
  const frame = await canvasArtifact(page, testInfo, 'cc-reference-before-refused-use');
  await (await savedExampleActions(panel)).useExample.click();
  await expect(panel.getByText(hostCopy.failed, { exact: true })).toBeVisible();
  await expect(panel.getByText(hostCopy.proposed, { exact: true })).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(before);
  expect((await canvasArtifact(page, testInfo, 'cc-reference-after-refused-use')).hash).toBe(frame.hash);
  errors.assertClean();
});


for (const closePanel of [false, true]) {
  test(`CC preferences: explicit inspected choice withdraws through native Undo ${closePanel ? 'after workspace closes' : 'while review stays open'}`, async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page);
    const verdict = closePanel ? 'contradiction' : 'support';
    await openFreshEditor(page);
    const project = await libraryApi(page).createProject('Explicit preference series');
    await importCcFixture(page, 'Preference source');
    await openCcLocalWorkspace(page);
    const experience = await requestCcAudition(page);
    const panel = page.locator('[data-creative-references-panel="true"]');
    const readMemory = () => page.evaluate(async (projectId) => {
      const { loadCreativeExamplesV1 } = await import('/src/lib/library/creativeExampleDb.ts');
      return loadCreativeExamplesV1(projectId);
    }, project.id);
    await panel.getByRole('button', { name: hostCopy.save, exact: true }).click();
    await expect(panel.getByText(hostCopy.saved, { exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: hostCopy.preferenceAction(preferenceCopy.support), exact: true })).toHaveCount(0);
    const stored = await readMemory();
    if (stored.code !== 'ready') throw new Error('Saved example unavailable.');
    expect(stored.examples).toHaveLength(1);
    expect(stored.examples[0]!.example.assignmentId).toBeNull();
    expect(stored.events).toEqual([]);
    await (await savedExampleActions(panel)).useExample.click();
    await expect(panel.getByText(hostCopy.proposed, { exact: true })).toBeVisible();
    await experience.getByRole('button', { name: sessionCopy.keep, exact: true }).click();
    await expect(experience).toHaveAttribute('data-phase', 'kept');
    expect((await readCcDocument(page))?.undo).toBe(1);
    expect(await readMemory()).toMatchObject({ code: 'ready', events: [] });
    // The actual inspected example and real kept command make these choices
    // available. Keep itself did not save a preference or an Assignment.
    await panel.getByRole('button', { name: hostCopy.preferenceAction(preferenceCopy[verdict]), exact: true }).click();
    await expect(panel.getByText(hostCopy.preferenceSaved, { exact: true })).toBeVisible();
    const recorded = await readMemory();
    if (recorded.code !== 'ready') throw new Error('Recorded preference unavailable.');
    expect(recorded.events).toHaveLength(1);
    expect(recorded.events[0]).toMatchObject({ exampleId: stored.examples[0]!.example.id, verdict, comparedProperty: 'temperature' });
    await expect(panel.getByText(referenceCopy.support(verdict === 'support' ? 1 : 0), { exact: true })).toBeVisible();
    await expect(panel.getByText(referenceCopy.contradiction(verdict === 'contradiction' ? 1 : 0), { exact: true })).toBeVisible();
    await testInfo.attach(`explicit-preference-${closePanel ? 'closed' : 'open'}`, { body: JSON.stringify(recorded, null, 2), contentType: 'application/json' });
    if (closePanel) {
      await page.getByRole('button', { name: 'Close the Agent workspace', exact: true }).click();
      const confirm = page.getByRole('dialog', { name: 'Close the Agent Workspace?', exact: true });
      if (await confirm.isVisible()) await confirm.getByRole('button', { name: 'Close & Discard Run', exact: true }).click();
      await expect(experience).toHaveCount(0);
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
    } else {
      await ccNativeUndo(page, 0);
      await expect(panel.getByText(hostCopy.revoked, { exact: true })).toBeVisible();
      await expect(panel.getByText(referenceCopy.support(0), { exact: true })).toBeVisible();
    }
    await expect.poll(async () => {
      const result = await readMemory();
      return result.code === 'ready' ? result.events.map((event) => ({ eventId: event.eventId, settlementId: event.settlementId, verdict: event.verdict })) : null;
    }).toEqual([{ eventId: recorded.events[0]!.eventId, settlementId: recorded.events[0]!.settlementId, verdict: 'revoked' }]);
    await page.reload();
    await importCcFixture(page, 'Reloaded preference source');
    await openCcLocalWorkspace(page);
    await requestCcAudition(page);
    await expect(page.locator('[data-creative-references-panel="true"]').getByText(referenceCopy.support(0), { exact: true })).toBeVisible();
    await expect(page.locator('[data-creative-references-panel="true"]').getByText(referenceCopy.contradiction(0), { exact: true })).toBeVisible();
    expect(await readMemory()).toMatchObject({ code: 'ready', events: [{ verdict: 'revoked' }] });
    errors.assertClean();
  });
}
