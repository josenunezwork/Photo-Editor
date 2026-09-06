import { writeFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';
import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';
import { CREATIVE_INSTRUMENT_COPY as INSTRUMENT } from '@/ui/automation/agentRun/creative/instruments/instrumentCopy';

import {
  acceptCcRegion, ccNativeUndo, expectCcHitTarget, importCcFixture,
  installCcNativeRecorder, openCcLocalWorkspace, readCcCompositionOracle,
  readCcDocument, requestCcAudition, restoreCcNativeRecorder,
} from './cc-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

test('CC-I1: two numerical axes survive three warmth corrections before exact Keep and native Undo/Redo', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC Light Balance then warmth');
  await openCcLocalWorkspace(page);
  const experience = await requestCcAudition(page);
  await acceptCcRegion(page);
  const instrument = experience.getByRole('region', { name: INSTRUMENT.title, exact: true });
  await expect(instrument).toBeVisible();
  const balance = instrument.getByRole('slider', { name: INSTRUMENT.balance, exact: true });
  const lift = instrument.getByRole('slider', { name: INSTRUMENT.lift, exact: true });
  const verified = experience.locator('[data-creative-proof-kind="two-region-composition"][data-creative-proof-status="proven"]');
  const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
  await expect(balance).toHaveAttribute('aria-valuenow', '0');
  await expect(lift).toHaveAttribute('aria-valuenow', '0');
  for (const value of [100, 200]) {
    await expectCcHitTarget(balance);
    await balance.press('PageUp');
    await expect(balance).toHaveAttribute('aria-valuenow', value.toString());
    await expect(verified).toBeVisible();
    await expect(keep).toBeEnabled();
  }
  await expectCcHitTarget(lift);
  await lift.press('PageUp');
  await expect(lift).toHaveAttribute('aria-valuenow', '100');
  await expect(verified).toBeVisible();
  await expect(instrument.getByText(`${INSTRUMENT.insideValue(0.3)} · ${INSTRUMENT.outsideValue(-0.1)}`, { exact: true })).toBeVisible();
  await expect(experience.locator('[data-preservation="proven"]')).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(source);

  // Bound this observation window to the three post-instrument corrections.
  // The recorder only observes real production calls and is restored below.
  await installCcNativeRecorder(page);
  try {
    for (let step = 0; step < 3; step += 1) {
      const less = experience.getByRole('button', { name: COPY.less, exact: true });
      await expectCcHitTarget(less);
      await less.click();
      await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
      await expect(verified).toBeVisible();
      await expect(balance).toHaveAttribute('aria-valuenow', '200');
      await expect(lift).toHaveAttribute('aria-valuenow', '100');
      expect(await readCcDocument(page)).toEqual(source);
    }
    await expectCcHitTarget(keep);
    await keep.dblclick();
    await expect(experience).toHaveAttribute('data-phase', 'kept');
    const kept = await readCcDocument(page);
    expect(kept!.undo).toBe(1);
    expect(kept!.redo).toBe(0);
    expect(kept!.selection).toBe(false);
    expect(kept!.layers).toHaveLength(2);
    expect(kept!.layers.map(layer => layer.sourceHash)).toEqual([source.layers[0]!.sourceHash, source.layers[0]!.sourceHash]);
    expect(kept!.layers.map(layer => layer.effects.map(effect => ({ type: effect.type, params: effect.params })))).toEqual([
      [{ type: 'color-temperature', params: { temperature: 0.18, tint: 0 } }, { type: 'exposure', params: { exposure: -0.1, blackLevel: 0 } }],
      [{ type: 'color-temperature', params: { temperature: 0.15, tint: 0 } }, { type: 'exposure', params: { exposure: 0.3, blackLevel: 0 } }],
    ]);
    const mask = kept!.layers[1]!.mask;
    expect(mask).not.toBeNull();
    const proof = await readCcCompositionOracle(page, mask!);
    expect(proof.outsidePixels).toBeGreaterThan(0);
    expect(proof.fullPixels).toBeGreaterThan(0);
    expect(proof.fractionalPixels).toBeGreaterThan(0);
    expect(proof.outsideByteMismatches).toBe(0);
    expect(proof.sampleViolations).toBe(0);
    expect(proof.maskCenter).toBe(255);
    expect(proof.maskFarCorner).toBe(0);
    expect(proof.referenceHash).not.toBe(proof.outsideHash);
    expect(proof.frameLayers.map(layers => layers.map(layer => layer.exposures))).toEqual([[[]], [[0.3]], [[-0.1]], [[-0.1], [0.3]]]);
    expect(proof.observedLayers.filter((_, index) => index % 4 === 1).map(layers => layers.map(layer => layer.temperatures)))
      .toEqual([[[0.17]], [[0.16]], [[0.15]]]);
    const artifact = testInfo.outputPath('cc-light-balance-composition-native.json');
    await writeFile(artifact, JSON.stringify(proof, null, 2));
    await testInfo.attach('cc-light-balance-composition-native.json', { path: artifact, contentType: 'application/json' });
    await ccNativeUndo(page, 0);
    expect((await readCcDocument(page))!.layers).toEqual(source.layers);
    await expect(keep).toBeDisabled();
    await experience.getByRole('heading').first().click();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
    expect((await readCcDocument(page))!.layers).toEqual(kept!.layers);
    errors.assertClean();
  } finally {
    await restoreCcNativeRecorder(page);
  }
});

test('CC-I2: a kept pair survives a new Light Balance audition and warmth before a second exact Keep', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC kept pair then new balance');
  await openCcLocalWorkspace(page);
  const experience = await requestCcAudition(page);
  await acceptCcRegion(page);
  const instrument = experience.getByRole('region', { name: INSTRUMENT.title, exact: true });
  const balance = instrument.getByRole('slider', { name: INSTRUMENT.balance, exact: true });
  const verified = experience.locator('[data-creative-proof-kind="two-region-composition"][data-creative-proof-status="proven"]');
  const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
  await expectCcHitTarget(balance);
  await balance.press('PageUp');
  await expect(balance).toHaveAttribute('aria-valuenow', '100');
  await expect(verified).toBeVisible();
  await expectCcHitTarget(keep);
  await keep.click();
  await expect(experience).toHaveAttribute('data-phase', 'kept');
  const firstKept = await readCcDocument(page);
  expect(firstKept!.undo).toBe(1);
  expect(firstKept!.layers).toHaveLength(2);
  expect(firstKept!.layers.map(layer => layer.effects.map(effect => effect.params))).toEqual([
    [{ temperature: 0.18, tint: 0 }, { exposure: -0.1, blackLevel: 0 }],
    [{ temperature: 0.18, tint: 0 }, { exposure: 0.1, blackLevel: 0 }],
  ]);

  await installCcNativeRecorder(page);
  try {
    await expectCcHitTarget(balance);
    await balance.press('PageUp');
    await expect(balance).toHaveAttribute('aria-valuenow', '200');
    await expect(verified).toBeVisible();
    expect(await readCcDocument(page)).toEqual(firstKept);
    const less = experience.getByRole('button', { name: COPY.less, exact: true });
    await expectCcHitTarget(less);
    await less.click();
    await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
    await expect(verified).toBeVisible();
    await expect(balance).toHaveAttribute('aria-valuenow', '200');
    await expect(instrument.getByText(`${INSTRUMENT.insideValue(0.2)} · ${INSTRUMENT.outsideValue(-0.2)}`, { exact: true })).toBeVisible();
    expect(await readCcDocument(page)).toEqual(firstKept);
    await expectCcHitTarget(keep);
    await keep.dblclick();
    await expect(experience).toHaveAttribute('data-phase', 'kept');
    const secondKept = await readCcDocument(page);
    expect(secondKept!.undo).toBe(2);
    expect(secondKept!.redo).toBe(0);
    expect(secondKept!.selection).toBe(false);
    expect(secondKept!.layers.map(layer => layer.id)).toEqual(firstKept!.layers.map(layer => layer.id));
    expect(secondKept!.layers.map(layer => layer.sourceHash)).toEqual([source.layers[0]!.sourceHash, source.layers[0]!.sourceHash]);
    expect(secondKept!.layers[1]!.mask).toEqual(firstKept!.layers[1]!.mask);
    expect(secondKept!.layers.map(layer => layer.effects.map(effect => effect.params))).toEqual([
      [{ temperature: 0.18, tint: 0 }, { exposure: -0.2, blackLevel: 0 }],
      [{ temperature: 0.17, tint: 0 }, { exposure: 0.2, blackLevel: 0 }],
    ]);
    const proof = await readCcCompositionOracle(page, secondKept!.layers[1]!.mask!);
    expect(proof.outsidePixels).toBeGreaterThan(0);
    expect(proof.fullPixels).toBeGreaterThan(0);
    expect(proof.fractionalPixels).toBeGreaterThan(0);
    expect(proof.outsideByteMismatches).toBe(0);
    expect(proof.sampleViolations).toBe(0);
    // Keep advances the source head; only explicit reference replacement changes C.
    expect(proof.frameLayers[0]!.map(layer => layer.exposures)).toEqual([[]]);
    expect(proof.frameLayers[0]!.map(layer => layer.temperatures)).toEqual([[0.18]]);
    expect(proof.frameLayers[3]!.map(layer => layer.exposures)).toEqual([[-0.2], [0.2]]);
    expect(proof.frameLayers[3]!.map(layer => layer.temperatures)).toEqual([[0.18], [0.17]]);
    const artifact = testInfo.outputPath('cc-kept-pair-balance-continuation-native.json');
    await writeFile(artifact, JSON.stringify(proof, null, 2));
    await testInfo.attach('cc-kept-pair-balance-continuation-native.json', { path: artifact, contentType: 'application/json' });
    await ccNativeUndo(page, 1);
    expect((await readCcDocument(page))!.layers).toEqual(firstKept!.layers);
    await ccNativeUndo(page, 0);
    expect((await readCcDocument(page))!.layers).toEqual(source.layers);
    for (const [undo, layers] of [[1, firstKept!.layers], [2, secondKept!.layers]] as const) {
      await experience.getByRole('heading').first().click();
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(undo);
      expect((await readCcDocument(page))!.layers).toEqual(layers);
    }
    errors.assertClean();
  } finally {
    await restoreCcNativeRecorder(page);
  }
});
