import { writeFile } from 'node:fs/promises';

import { expect, test, type Locator } from '@playwright/test';
import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';
import { CREATIVE_REFERENCE_HOST_COPY as HOST_COPY } from '@/ui/automation/agentRun/creative/references/creativeReferenceHost';
import { CREATIVE_REFERENCE_COPY as REFERENCE_COPY } from '@/ui/automation/agentRun/creative/references/referenceCopy';

import {
  acceptCcRegion, ccNativeUndo, expectCcHitTarget, importCcFixture,
  installCcNativeRecorder, openCcLocalWorkspace, readCcDocument,
  readCcNativeOracle, readCcNativeSummary, requestCcAudition, restoreCcNativeRecorder,
} from './cc-fixtures';
import { collectBrowserErrors, libraryApi, openFreshEditor } from './helpers';

async function savedExampleUse(panel: Locator): Promise<Locator> {
  const article = panel.locator('article');
  await expect(article).toHaveCount(1);
  const identity = await article.getAttribute('aria-label');
  if (!identity) throw new Error('The saved example article has no accessible identity.');
  return article.getByRole('button', {
    name: REFERENCE_COPY.useSavedExample(identity),
    exact: true,
  });
}

/** CC6 owns Save/reload/Delete coverage. This case owns the session/region/Keep handoff. */
test('CC-R1: using a saved temperature resets old region authority and the next correction preserves its new reference', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await libraryApi(page).createProject('CC reference continuity');
  const source = await importCcFixture(page, 'CC reference continuity source');
  await openCcLocalWorkspace(page);
  await installCcNativeRecorder(page);
  try {
    const experience = await requestCcAudition(page);
    await acceptCcRegion(page);
    const input = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
    await input.fill(COPY.correctionPlaceholder);
    await input.press('ControlOrMeta+Enter');
    await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
    expect(await readCcDocument(page)).toEqual(source);
    const panel = experience.locator('[data-creative-references-panel="true"]');
    const save = panel.getByRole('button', { name: HOST_COPY.save, exact: true });
    await expectCcHitTarget(save);
    await save.click();
    await expect(panel.getByText(HOST_COPY.saved, { exact: true })).toBeVisible();
    const useExample = await savedExampleUse(panel);
    await expectCcHitTarget(useExample);

    const retainedDraft = 'Make this region a little warmer next';
    await input.fill(retainedDraft);
    await useExample.click();
    await expect(panel.getByText(HOST_COPY.proposed, { exact: true })).toBeVisible();
    await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
    await expect(experience.locator('[data-creative-proof-kind="whole-photo-exact"][data-creative-proof-status="proven"]')).toBeVisible();
    await expect(input).toHaveValue(retainedDraft);
    await expect(experience.getByText(COPY.staleDraft, { exact: true })).toBeVisible();
    await expect(experience.getByText(COPY.regionAccepted, { exact: true })).toHaveCount(0);
    await expect(experience.locator('[data-preservation="proven"]')).toHaveCount(0);
    const submit = experience.getByRole('button', { name: COPY.submitCorrection, exact: true });
    await expect(submit).toBeDisabled();
    await input.press('ControlOrMeta+Enter');
    expect(await readCcDocument(page)).toEqual(source);

    // Explicit Keep applies only the newly shown whole-photo temperature, never
    // the previous region or the preserved, unsubmitted draft.
    const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
    await expectCcHitTarget(keep);
    await keep.click();
    await expect(experience).toHaveAttribute('data-phase', 'kept');
    const newReference = await readCcDocument(page);
    expect(newReference!.undo).toBe(1);
    expect(newReference!.selection).toBe(false);
    expect(newReference!.layers).toHaveLength(1);
    expect(newReference!.layers[0]!.hasMask).toBe(false);
    expect(newReference!.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);
    expect(newReference!.layers[0]!.effects.map(effect => ({ type: effect.type, params: effect.params })))
      .toEqual([{ type: 'color-temperature', params: { temperature: 0.17, tint: 0 } }]);

    await experience.getByRole('button', { name: COPY.clearDraft, exact: true }).click();
    await expect(input).toHaveValue('');
    await acceptCcRegion(page);
    await input.fill(COPY.correctionPlaceholder);
    await input.press('ControlOrMeta+Enter');
    await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
    expect(await readCcDocument(page)).toEqual(newReference);
    await expectCcHitTarget(keep);
    await keep.click();
    await expect(experience).toHaveAttribute('data-phase', 'kept');
    const corrected = await readCcDocument(page);
    expect(corrected!.undo).toBe(2);
    expect(corrected!.selection).toBe(false);
    expect(corrected!.layers).toHaveLength(2);
    expect(corrected!.layers[0]).toEqual(newReference!.layers[0]);
    const mask = corrected!.layers[1]!.mask;
    expect(mask).not.toBeNull();
    const proof = await readCcNativeOracle(page, mask!);
    expect(proof.protectedPixels).toBeGreaterThan(0);
    expect(proof.fullPixels).toBeGreaterThan(0);
    expect(proof.fractionalPixels).toBeGreaterThan(0);
    expect(proof.maskCenter).toBe(255);
    expect(proof.maskFarCorner).toBe(0);
    expect(proof.protectedByteMismatches).toBe(0);
    expect(proof.maxBlendError).toBeLessThanOrEqual(proof.bound);
    expect(proof.frameLayers[0]!.map(layer => layer.temperatures)).toEqual([[0.17]]);
    expect(proof.frameLayers[2]!.map(layer => layer.temperatures)).toEqual([[0.16]]);
    const artifact = testInfo.outputPath('cc-reference-continuity-native.json');
    await writeFile(artifact, JSON.stringify(proof, null, 2));
    await testInfo.attach('cc-reference-continuity-native.json', { path: artifact, contentType: 'application/json' });
    await ccNativeUndo(page, 1);
    expect((await readCcDocument(page))!.layers).toEqual(newReference!.layers);
    errors.assertClean();
  } finally {
    try {
      const artifact = testInfo.outputPath('cc-reference-capture-stage.json');
      const diagnostic = { phase: await page.getByTestId('creative-session-experience').getAttribute('data-phase'), native: await readCcNativeSummary(page) };
      await writeFile(artifact, JSON.stringify(diagnostic, null, 2));
      await testInfo.attach('cc-reference-capture-stage.json', { path: artifact, contentType: 'application/json' });
    } finally {
      await restoreCcNativeRecorder(page);
    }
  }
});
