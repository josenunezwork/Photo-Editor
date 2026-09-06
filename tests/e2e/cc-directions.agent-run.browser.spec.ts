import { writeFile } from 'node:fs/promises';

import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { CREATIVE_DIRECTION_LABELS as LABELS, CREATIVE_RETAINED_DIRECTION_COPY as DIRECTIONS } from '@/ui/automation/agentRun/creative/instruments/retainedDirectionCopy';
import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';

import { acceptCcRegion, expectCcHitTarget, importCcFixture, installCcNativeRecorder, openCcLocalWorkspace,
  readCcDocument, readCcNativeOracle, requestCcAudition, restoreCcNativeRecorder } from './cc-fixtures';
import { installCcDirectionObservations, readCcCandidateMapEvidence, readCcDirectionFrameEvidence,
  restoreCcDirectionObservations, startCcDirectionFrameCapture } from './cc-direction-observations';
import { canvasArtifact, collectBrowserErrors, openFreshEditor } from './helpers';

const IDS = ['warm-color', 'tonal-contrast', 'soft-detail'] as const;

async function importFlatBlackFixture(page: Page) {
  const image = new PNG({ width: 384, height: 240 });
  for (let i = 0; i < image.data.length; i += 4) image.data.set([0, 0, 0, 255], i);
  const transfer = await page.evaluateHandle(bytes => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(bytes)], 'CC flat black.png', { type: 'image/png' }));
    return transfer;
  }, Array.from(PNG.sync.write(image)));
  try {
    await page.locator('#canvas-workspace').dispatchEvent('dragover', { dataTransfer: transfer });
    await page.locator('#canvas-workspace').dispatchEvent('drop', { dataTransfer: transfer });
  } finally { await transfer.dispose(); }
  await expect.poll(async () => {
    const source = await readCcDocument(page);
    return source && { width: source.width, height: source.height, undo: source.undo, layers: source.layers.length, opaque: source.layers[0]?.opaque };
  }).toEqual({ width: 384, height: 240, undo: 0, layers: 1, opaque: true });
  return (await readCcDocument(page))!;
}

/** Real input and actual GPU readbacks; no direct controller/preview/Keep dispatch. */
test('CC-D1: screened directions preserve A-B-A and Compare before explicit reference adoption and regional Keep', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC retained directions');
  await openCcLocalWorkspace(page);
  await installCcDirectionObservations(page);
  await installCcNativeRecorder(page);
  try {
    const experience = await requestCcAudition(page);
    const reference = await canvasArtifact(page, testInfo, 'cc-direction-original-reference');
    await startCcDirectionFrameCapture(page);
    const find = experience.getByRole('button', { name: DIRECTIONS.findDirections, exact: true });
    await expectCcHitTarget(find); await find.click();
    const deck = experience.getByRole('region', { name: DIRECTIONS.title, exact: true });
    await expect(deck).toBeVisible();
    await expect(deck.getByRole('button', { name: DIRECTIONS.reference, exact: true })).toBeEnabled();
    const screening = await readCcDirectionFrameEvidence(page);
    expect(screening.frames).toHaveLength(4);
    expect(screening.frames.every(frame => frame.width === source.width && frame.height === source.height)).toBe(true);
    expect(screening.frames.slice(1).map(frame => frame.effects)).toEqual([
      [{ type: 'color-temperature', params: { temperature: .18, tint: 0 } }],
      [{ type: 'brightness-contrast', params: { brightness: 0, contrast: .18 } }],
      [{ type: 'clarity', params: { amount: -.18, radius: 42 } }],
    ]);
    const screeningArtifact = testInfo.outputPath('cc-direction-screening.json');
    await writeFile(screeningArtifact, JSON.stringify(screening, null, 2));
    await testInfo.attach('cc-direction-screening.json', { path: screeningArtifact, contentType: 'application/json' });
    const offeredIds = screening.selected.map(index => IDS[index - 1]!);
    expect(offeredIds.length).toBeGreaterThanOrEqual(2);
    for (const id of IDS) await expect(deck.getByRole('button', { name: LABELS[id], exact: true })).toHaveCount(offeredIds.includes(id) ? 1 : 0);
    expect(screening.pairComparisons.every(pair => pair.different && pair.ratio >= .01)).toBe(true);
    expect(await readCcDocument(page)).toEqual(source);
    const aId = offeredIds[0]!; const bId = offeredIds[1]!;
    const a = deck.getByRole('button', { name: LABELS[aId], exact: true });
    const b = deck.getByRole('button', { name: LABELS[bId], exact: true });
    await a.click(); await expect(a).toHaveAttribute('aria-pressed', 'true');
    const aFrame = await canvasArtifact(page, testInfo, 'cc-direction-A');
    await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeDisabled();
    await deck.getByRole('button', { name: DIRECTIONS.retain, exact: true }).click();
    await b.click(); await expect(b).toHaveAttribute('aria-pressed', 'true');
    const bFrame = await canvasArtifact(page, testInfo, 'cc-direction-B');
    await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeDisabled();
    expect(aFrame.hash).not.toBe(bFrame.hash);
    await deck.getByRole('button', { name: DIRECTIONS.retainedName(LABELS[aId]), exact: true }).click();
    await expect(a).toHaveAttribute('aria-pressed', 'true');
    expect((await canvasArtifact(page, testInfo, 'cc-direction-retained-A')).hash).toBe(aFrame.hash);
    await deck.getByRole('button', { name: DIRECTIONS.reference, exact: true }).click();
    await expect(deck.getByRole('button', { name: DIRECTIONS.returnToPreview, exact: true })).toBeEnabled();
    expect((await canvasArtifact(page, testInfo, 'cc-direction-reference-comparison')).hash).toBe(reference.hash);
    await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeDisabled();
    await expect(deck.getByRole('button', { name: DIRECTIONS.useReference, exact: true })).toBeDisabled();
    await deck.getByRole('button', { name: DIRECTIONS.returnToPreview, exact: true }).click();
    await expect(a).toHaveAttribute('aria-pressed', 'true');
    expect((await canvasArtifact(page, testInfo, 'cc-direction-A-restored')).hash).toBe(aFrame.hash);
    await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeDisabled();
    expect(await readCcDocument(page)).toEqual(source);

    await deck.getByRole('button', { name: DIRECTIONS.useReference, exact: true }).click();
    await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
    await expect(experience.getByRole('button', { name: DIRECTIONS.findDirections, exact: true })).toBeVisible();
    expect((await canvasArtifact(page, testInfo, 'cc-direction-A-as-new-reference')).hash).toBe(aFrame.hash);
    await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
    expect(await readCcDocument(page)).toEqual(source);
    await acceptCcRegion(page);
    const input = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
    await input.fill(COPY.correctionPlaceholder); await input.press('ControlOrMeta+Enter');
    await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
    expect(await readCcDocument(page)).toEqual(source);
    const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
    await expectCcHitTarget(keep); await keep.click();
    try { await expect(experience).toHaveAttribute('data-phase', 'kept'); }
    finally {
      const keepArtifact = testInfo.outputPath('cc-direction-keep-outcome.json');
      await writeFile(keepArtifact, JSON.stringify({ phase: await experience.getAttribute('data-phase'),
        notice: await experience.getByRole('status').first().textContent(), document: await readCcDocument(page) }, null, 2));
      await testInfo.attach('cc-direction-keep-outcome.json', { path: keepArtifact, contentType: 'application/json' });
    }
    const kept = (await readCcDocument(page))!;
    expect(kept.undo).toBe(1); expect(kept.redo).toBe(0); expect(kept.layers).toHaveLength(2);
    expect(kept.layers.map(layer => layer.sourceHash)).toEqual([source.layers[0]!.sourceHash, source.layers[0]!.sourceHash]);
    const chosenEffects = screening.frames[screening.selected[0]!]!.effects;
    expect(kept.layers[0]!.effects.map(({ type, params }) => ({ type, params }))).toEqual(chosenEffects);
    const proof = await readCcNativeOracle(page, kept.layers[1]!.mask!);
    expect(proof.protectedPixels).toBeGreaterThan(0); expect(proof.fractionalPixels).toBeGreaterThan(0);
    expect(proof.protectedByteMismatches).toBe(0); expect(proof.maxBlendError).toBeLessThanOrEqual(proof.bound);
    await restoreCcNativeRecorder(page);
    // Exercise more than the retained cap through real same-node correction previews.
    for (let iteration = 0; iteration < 5; iteration += 1) {
      await input.fill(COPY.correctionPlaceholder); await input.press('ControlOrMeta+Enter');
      await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
      await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
      expect(await readCcDocument(page)).toEqual(kept);
    }
    const maps = await readCcCandidateMapEvidence(page);
    expect(maps.length).toBeGreaterThan(0);
    expect(maps.some(map => map.events >= 6)).toBe(true);
    for (const map of maps) {
      expect(map.documentId).toBe(source.id);
      expect(map.maximumTotal).toBeLessThanOrEqual(4);
      expect(map.maximumAlternatives).toBeLessThanOrEqual(3);
      expect(map.currentTotal).not.toBeNull(); expect(map.referenceRetained).toBe(true);
    }
    const artifact = testInfo.outputPath('cc-direction-evidence.json');
    await writeFile(artifact, JSON.stringify({ screening, maps, proof }, null, 2));
    await testInfo.attach('cc-direction-evidence.json', { path: artifact, contentType: 'application/json' });
    errors.assertClean();
  } finally { await restoreCcNativeRecorder(page); await restoreCcDirectionObservations(page); }
});

test('CC-D2: a flat photo gets no padded directions when all three actual GPU results are equivalent', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page); await openFreshEditor(page);
  const source = await importFlatBlackFixture(page); await openCcLocalWorkspace(page);
  await installCcDirectionObservations(page);
  try {
    const experience = await requestCcAudition(page); await startCcDirectionFrameCapture(page);
    await experience.getByRole('button', { name: DIRECTIONS.findDirections, exact: true }).click();
    const deck = experience.getByRole('region', { name: DIRECTIONS.title, exact: true });
    await expect(deck.getByText(DIRECTIONS.empty, { exact: true })).toBeVisible();
    await expect(deck.getByRole('button', { name: DIRECTIONS.reference, exact: true })).toBeEnabled();
    const evidence = await readCcDirectionFrameEvidence(page);
    expect(evidence.frames).toHaveLength(4); expect(evidence.selected).toEqual([]);
    expect(new Set(evidence.frames.map(frame => frame.hash)).size).toBe(1);
    for (const id of IDS) await expect(deck.getByRole('button', { name: LABELS[id], exact: true })).toHaveCount(0);
    await expect(deck.getByRole('button', { name: DIRECTIONS.useReference, exact: true })).toBeDisabled();
    expect(await readCcDocument(page)).toEqual(source);
    const artifact = testInfo.outputPath('cc-flat-direction-screen.json');
    await writeFile(artifact, JSON.stringify(evidence, null, 2));
    await testInfo.attach('cc-flat-direction-screen.json', { path: artifact, contentType: 'application/json' });
    errors.assertClean();
  } finally { await restoreCcDirectionObservations(page); }
});

test('CC-D3: an external selection invalidates an audition and cannot adopt its stale retained direction', async ({ page }) => {
  const errors = collectBrowserErrors(page); await openFreshEditor(page);
  await importCcFixture(page, 'CC directions source drift'); await openCcLocalWorkspace(page);
  const experience = await requestCcAudition(page);
  await experience.getByRole('button', { name: DIRECTIONS.findDirections, exact: true }).click();
  const deck = experience.getByRole('region', { name: DIRECTIONS.title, exact: true });
  const choice = deck.getByRole('button', { name: LABELS['tonal-contrast'], exact: true });
  await expect(choice).toBeEnabled(); await choice.click(); await expect(choice).toHaveAttribute('aria-pressed', 'true');
  await deck.getByRole('button', { name: DIRECTIONS.retain, exact: true }).click();
  await experience.getByRole('heading').first().click(); await page.keyboard.press('ControlOrMeta+a');
  await expect.poll(async () => (await readCcDocument(page))?.selection).toBe(true);
  const selected = await readCcDocument(page);
  await expect(experience).toHaveAttribute('data-phase', 'stale');
  await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeDisabled();
  const adoption = experience.getByRole('button', { name: DIRECTIONS.useReference, exact: true });
  if (await adoption.count()) await expect(adoption).toBeDisabled();
  expect(await readCcDocument(page)).toEqual(selected);
  errors.assertClean();
});
