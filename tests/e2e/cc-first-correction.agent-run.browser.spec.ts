import { expect, test } from '@playwright/test';

import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';

import {
  CC_INITIAL_REQUEST,
  acceptCcRegion,
  ccNativeUndo,
  expectCcHitTarget,
  importCcFixture,
  installCcNativeRecorder,
  openCcLocalWorkspace,
  readCcDocument,
  readCcNativeOracle,
  requestCcAudition,
  restoreCcNativeRecorder,
} from './cc-fixtures';
import { canvasArtifact, collectBrowserErrors, openFreshEditor } from './helpers';

/**
 * Independent mounted-path acceptance. These tests deliberately do not import
 * the CC reducer, candidate builder, controller, or a synthetic acceptance API.
 * Exercises the real shared host with native pixel observations and real input.
 */
test('CC-F1: the ordinary local ask mounts a visible audition before region setup without publishing', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC first visible audition');
  await openCcLocalWorkspace(page);
  const before = await canvasArtifact(page, testInfo, 'cc-source-before-ask');

  const experience = await requestCcAudition(page);
  await expect(experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true })).toBeVisible();
  const mark = experience.getByRole('button', { name: COPY.requestRegion, exact: true });
  await expectCcHitTarget(mark);
  await expect(experience.getByText(COPY.regionAccepted, { exact: true })).toHaveCount(0);
  const audition = await canvasArtifact(page, testInfo, 'cc-initial-audition');
  expect(audition.hash).not.toBe(before.hash);
  expect(await readCcDocument(page)).toEqual(source);
  errors.assertClean();
});

test('CC-F1 cancel: a displayed audition can be cancelled through its real control without a hidden command', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC cancel visible audition');
  await openCcLocalWorkspace(page);
  const before = await canvasArtifact(page, testInfo, 'cc-before-cancelled-ask');
  const experience = await requestCcAudition(page);
  const cancel = experience.getByRole('button', { name: COPY.cancel, exact: true });
  await expectCcHitTarget(cancel);
  await cancel.click();
  await expect.poll(async () => {
    const state = await readCcDocument(page);
    return state?.undo;
  }).toBe(0);
  expect(await readCcDocument(page)).toEqual(source);
  const after = await canvasArtifact(page, testInfo, 'cc-after-cancel');
  // The Agent workspace remains in place, so the same crop compares real frames.
  expect(after.hash).toBe(before.hash);
  errors.assertClean();
});

for (const width of [375, 390]) {
  test(`CC-F5: ${width}px keyboard ask preserves normal Enter and mounts the same editable session`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    const source = await importCcFixture(page, `CC ${width}px keyboard source`);
    await openCcLocalWorkspace(page);
    const goal = page.getByRole('textbox', { name: 'Agent Run goal', exact: true });
    await goal.fill(CC_INITIAL_REQUEST);
    await goal.press('Enter');
    await expect(goal).toHaveValue(`${CC_INITIAL_REQUEST}\n`);
    await expect(page.getByTestId('creative-session-experience')).toHaveCount(0);
    const experience = await requestCcAudition(page);
    const correction = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
    await expect(correction).toBeVisible();
    await correction.fill('Less warmth here');
    await correction.press('Enter');
    await expect(correction).toHaveValue('Less warmth here\n');
    await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
    expect(await readCcDocument(page)).toEqual(source);
    // Missing region disables correction without turning the newline into an edit.
    await expect(experience.getByRole('button', { name: COPY.submitCorrection, exact: true })).toBeDisabled();
    await correction.press('Escape');
    expect(await readCcDocument(page)).toEqual(source);
    errors.assertClean();
  });
}

test('CC-F2: real regional corrections preserve native pixels and Keep has coherent single-step Undo and Redo', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC regional Keep and native replay');
  await openCcLocalWorkspace(page);
  await installCcNativeRecorder(page);
  try {
    const experience = await requestCcAudition(page);
    await acceptCcRegion(page);
    let referenceHash: string | null = null;
    let ownedIds: string[] | null = null;
    const keptStates = [];
    for (let iteration = 0; iteration < 3; iteration += 1) {
      const beforeCorrection = await readCcDocument(page);
      const correction = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
      await correction.fill('Less warmth here, keep the background');
      await correction.press('ControlOrMeta+Enter');
      await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
      await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
      expect(await readCcDocument(page)).toEqual(beforeCorrection);
      const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
      await expectCcHitTarget(keep);
      if (iteration === 0) await keep.dblclick(); else await keep.click();
      await expect(experience).toHaveAttribute('data-phase', 'kept');
      const kept = await readCcDocument(page);
      expect(kept).not.toBeNull();
      expect(kept!.undo).toBe(iteration + 1);
      expect(kept!.redo).toBe(0);
      expect(kept!.selection).toBe(false);
      expect(kept!.layers).toHaveLength(2);
      expect(kept!.layers.map(layer => layer.sourceHash)).toEqual([source.layers[0]!.sourceHash, source.layers[0]!.sourceHash]);
      expect(kept!.layers.map(layer => layer.effects.map(effect => effect.type))).toEqual([['color-temperature'], ['color-temperature']]);
      const ids = kept!.layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]);
      if (ownedIds) expect(ids).toEqual(ownedIds); else ownedIds = ids;
      expect(kept!.layers[0]!.hasMask).toBe(false);
      const mask = kept!.layers[1]!.mask;
      expect(mask).not.toBeNull();
      const proof = await readCcNativeOracle(page, mask!);
      expect(proof.protectedPixels).toBeGreaterThan(0);
      expect(proof.fullPixels).toBeGreaterThan(0);
      expect(proof.fractionalPixels).toBeGreaterThan(0);
      expect(proof.maskCenter).toBe(255);
      expect(proof.maskFarCorner).toBe(0);
      expect(proof.protectedByteMismatches).toBe(0);
      expect(proof.maxBlendError).toBeLessThanOrEqual(proof.bound);
      expect(proof.frameLayers[0]!.map(layer => layer.temperatures)).toEqual([[0.18]]);
      expect(proof.frameLayers[2]!.map(layer => layer.temperatures)).toEqual([[(170 - iteration * 10) / 1000]]);
      if (referenceHash) expect(proof.referenceHash).toBe(referenceHash); else referenceHash = proof.referenceHash;
      await testInfo.attach(`cc-native-preservation-${iteration + 1}.json`, { body: JSON.stringify(proof, null, 2), contentType: 'application/json' });
      keptStates.push(kept!);
    }
    await canvasArtifact(page, testInfo, 'cc-third-kept-correction');
    await ccNativeUndo(page, 2);
    const undone = await readCcDocument(page);
    expect(undone!.layers).toEqual(keptStates[1]!.layers);
    expect(undone!.redo).toBe(1);
    await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeDisabled();
    await experience.getByRole('heading').first().click();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(3);
    expect((await readCcDocument(page))!.layers).toEqual(keptStates[2]!.layers);
    errors.assertClean();
  } finally {
    await restoreCcNativeRecorder(page);
  }
});
