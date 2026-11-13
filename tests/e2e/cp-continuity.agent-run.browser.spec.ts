import { expect, test } from '@playwright/test';
import { ASK_COPY, ASK_MODE_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { TASTE_COPY } from '@/ui/automation/agentRun/creative/partner/taste/tasteCopy';
import { importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, cpCanvasArtifact, cpDocumentContent, keepPublicAsk, openLegacyAgentRunFromAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor, revealAskOptions } from './helpers';

for (const mode of ['guide', 'collaborate', 'finish-draft'] as const) {
  test(`CP18 public involvement ${mode}: checked draft requires explicit Keep and remains undoable`, async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    const original = await importCcFixture(page, `CP18 ${mode}`);
    const host = await openPublicAsk(page);
    await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
    const control = host.getByRole('combobox', { name: ASK_COPY.involvement, exact: true });
    await expect(control).toBeVisible();
    await control.selectOption(mode);
    await expect(control).toHaveValue(mode);
    await expect(host.getByText(ASK_MODE_COPY[mode].description, { exact: false })).toBeVisible();
    await submitPublicAsk(page, 'Make it warmer');
    expect(await readCcDocument(page)).toEqual(original);
    const draft = await cpCanvasArtifact(page, testInfo, `cp-${mode}-draft`);
    const composer = host.locator('[data-ask-composer="true"]');
    await expect(composer).toHaveValue('');
    await composer.fill('Leave these next words unsent');
    const kept = await keepPublicAsk(page, 1);
    expect(kept.layers[0]!.sourceHash).toBe(original.layers[0]!.sourceHash);
    expect(kept.layers[0]!.effects[0]!.params.temperature).toBeGreaterThan(0);
    await expect(composer).toHaveValue('Leave these next words unsent');
    await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
    expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(original));
    await attachCpEvidence(testInfo, `cp-${mode}-receipt.json`, JSON.stringify({ original, kept, draftHash: draft.hash }), 'application/json');
    errors.assertClean();
  });
}

test('CP18 public taste: distinct native comparisons publish nothing until the favorite is kept', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP18 taste comparisons');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await host.locator('[data-ask-composer="true"]').fill('Keep these next words');
  // UX10 A2: after a request the comparison launcher is one of Ask's options, inside More Options.
  await revealAskOptions(host);
  await host.getByRole('button', { name: TASTE_COPY.compareWarmth, exact: true }).click();
  const decision = host.locator('[data-taste-decision]');
  const prefer = decision.getByRole('button', { name: TASTE_COPY.preferA, exact: true });
  await expect(prefer).toBeEnabled();
  const previews = await decision.locator('img').evaluateAll(images => images.map(image => ({ source: image.getAttribute('src'), width: (image as HTMLImageElement).naturalWidth, height: (image as HTMLImageElement).naturalHeight })));
  expect(previews).toHaveLength(2);
  expect(previews[0]!.source).not.toBe(previews[1]!.source);
  // Both previews are real, separately rendered comparison captures of THIS photo:
  // decoded PNG data URLs of identical, non-empty size, in the source's aspect
  // ratio, and bounded below the full document (the comparison capture is a
  // thumbnail — `capturePixels` itself refuses an edge above the bound). Asserting
  // the document's own 384 × 240 here only ever asserted the source dimensions.
  expect(previews.every(image => image.source?.startsWith('data:image/png;base64,'))).toBe(true);
  expect([previews[0]!.width, previews[0]!.height]).toEqual([previews[1]!.width, previews[1]!.height]);
  expect(previews[0]!.width).toBeGreaterThan(0);
  expect(previews[0]!.height).toBeGreaterThan(0);
  expect(Math.max(previews[0]!.width, previews[0]!.height)).toBeLessThan(Math.max(original.width, original.height));
  expect(Math.abs(previews[0]!.width / previews[0]!.height - original.width / original.height)).toBeLessThan(0.02);
  expect(await readCcDocument(page)).toEqual(original);
  const firstId = await decision.getAttribute('data-taste-decision');
  await prefer.click();
  await expect(decision).not.toHaveAttribute('data-taste-decision', firstId!);
  await expect(decision.getByRole('button', { name: TASTE_COPY.similar, exact: true })).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(original);
  await decision.getByRole('button', { name: TASTE_COPY.done, exact: true }).click();
  await expect(decision).toHaveCount(0);
  // CP1 §10/§11: the favorite is an exact checked frame, so the ordinary Keep — not a
  // partial one — is offered. Answering a comparison is not a correction the person has
  // to re-explain, and it does not demote the draft they already had.
  await expect(host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true })).toHaveCount(0);
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  await expect(host.locator('[data-ask-composer="true"]')).toHaveValue('Keep these next words');
  expect(await readCcDocument(page)).toEqual(original);
  // Everything up to here created no native history at all; the single Keep creates one command.
  const kept = await keepPublicAsk(page, 1);
  expect(kept.layers[0]!.sourceHash).toBe(original.layers[0]!.sourceHash);
  expect(kept.layers[0]!.effects[0]!.params.temperature).toBeGreaterThan(0);
  await expect(host.locator('[data-ask-composer="true"]')).toHaveValue('Keep these next words');
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
  expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(original));
  await attachCpEvidence(testInfo, 'cp-taste-review.png', await page.screenshot(), 'image/png');
  errors.assertClean();
});

test('CP18 public legacy fallback ends Ask without applying its draft', async ({ page }) => {
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP18 explicit legacy fallback');
  await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await openLegacyAgentRunFromAsk(page);
  await expect(page.getByRole('region', { name: 'Interactive Agent Run', exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(original);
});
