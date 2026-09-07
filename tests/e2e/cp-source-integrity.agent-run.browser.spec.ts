import { expect, test } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { expectCcHitTarget, importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, cpCanvasArtifact, cpDocumentContent, keepPublicAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, getStatus, openFreshEditor, openLayeredSample } from './helpers';

/**
 * CP1 §13.8 and §13.12: native Undo/Redo must never revive the authority of a
 * draft that the person has since undone, and a source Ask cannot admit must
 * refuse in a way the person can act on — never by quietly converting their
 * document into something Ask can handle.
 */

test('CP18 public source integrity: native Undo after Keep revokes the kept draft authority', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP18 stale draft authority');
  const host = await openPublicAsk(page);
  const before = await cpCanvasArtifact(page, testInfo, 'cp-source-before');

  await submitPublicAsk(page, 'Make it warmer');
  const kept = await keepPublicAsk(page, 1);
  expect(kept.layers[0]!.effects.map(effect => effect.type)).toEqual(['color-temperature']);
  const keptCanvas = await cpCanvasArtifact(page, testInfo, 'cp-source-kept');

  // A real native Undo, addressed through the mounted UI.
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
  expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(original));
  expect((await cpCanvasArtifact(page, testInfo, 'cp-source-undone')).hash).toBe(before.hash);

  // The already-kept draft may not be re-applied from its old authority: either
  // Ask offers no Keep at all, or it offers one that is refused.
  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  const keepPartial = host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true });
  await expect(keep).toBeDisabled();
  await expect(keepPartial).toHaveCount(0);
  expect((await readCcDocument(page))!.undo).toBe(0);

  // Redo restores exactly the one kept command — never a second application.
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  const redone = (await readCcDocument(page))!;
  expect(cpDocumentContent(redone)).toEqual(cpDocumentContent(kept));
  expect(redone.layers[0]!.effects.map(effect => effect.type)).toEqual(['color-temperature']);
  expect((await cpCanvasArtifact(page, testInfo, 'cp-source-redone')).hash).toBe(keptCanvas.hash);
  await attachCpEvidence(testInfo, 'cp-source-undo-redo.json', JSON.stringify({ kept, original, redone }), 'application/json');
  errors.assertClean();
});

test('CP18 public source integrity: a source Ask cannot admit refuses without converting it', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // The bundled layered sample is a real multi-layer document with a mask — the
  // shape CP0/D03 deliberately does not admit for a regional owned graph. Its
  // structure is read through the shipped automation bridge: this document's
  // full pixel readback is far too large to serialise per layer.
  await openLayeredSample(page);
  const before = await getStatus(page);
  expect(before.structure.layerCount).toBeGreaterThan(1);
  expect(before.structure.maskCount).toBeGreaterThan(0);

  const entry = page.locator('[data-agent-run-topbar-shortcut]');
  await expectCcHitTarget(entry);
  await entry.click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host).toBeVisible();
  // The pixel comparison is taken inside the Ask layout on both sides: opening
  // Ask narrows the canvas, which legitimately changes a viewport-relative crop.
  const beforeCanvas = await cpCanvasArtifact(page, testInfo, 'cp-source-refusal-before');

  // Whatever Ask decides about this source, it must settle into words the person
  // can act on, and it must never flatten, rasterize or otherwise convert the
  // document to make itself usable.
  const composer = host.locator('[data-ask-composer="true"]');
  const failure = host.getByText(CREATIVE_PARTNER_HOST_COPY.admitFailed, { exact: true })
    .or(host.getByText(CREATIVE_PARTNER_HOST_COPY.unavailable, { exact: true }));
  await expect.poll(async () => (await composer.count()) + (await failure.count())).toBeGreaterThan(0);
  const admitted = (await composer.count()) > 0;
  if (admitted) {
    // Admission is itself a claim: it may not have changed the document to earn it.
    await expect(composer).toBeVisible();
    await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  } else {
    // A refusal must leave an actionable exit rather than a dead surface.
    await expect(failure.first()).toBeVisible();
    await expect(host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.legacy, exact: true })).toBeVisible();
  }
  const after = await getStatus(page);
  expect(after.structure).toEqual(before.structure);
  expect(after.document).toEqual(before.document);
  expect(after.history).toEqual(before.history);
  expect((await cpCanvasArtifact(page, testInfo, 'cp-source-refusal-after')).hash).toBe(beforeCanvas.hash);
  await attachCpEvidence(testInfo, 'cp-source-refusal.json', JSON.stringify({ admitted, after, before }), 'application/json');
  errors.assertClean();
});
