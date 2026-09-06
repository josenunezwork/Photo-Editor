import { writeFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';

import { agentRunLocalPlannerConsentSentenceV1 } from '@/ui/automation/agentRun/workspace/copy';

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
import { canvasArtifact, collectBrowserErrors, getStatus, mainCanvas, openFreshEditor } from './helpers';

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
      const artifact = testInfo.outputPath(`cc-native-preservation-${iteration + 1}.json`);
      await writeFile(artifact, JSON.stringify(proof, null, 2));
      await testInfo.attach(`cc-native-preservation-${iteration + 1}.json`, { path: artifact, contentType: 'application/json' });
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


test.describe('CC touch region controls', () => {
  test.use({ hasTouch: true });
  for (const width of [375, 390]) {
    test(`CC-F5 touch: ${width}px actual ring correction and Keep remain reachable`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 });
      const errors = collectBrowserErrors(page);
      await openFreshEditor(page);
      const source = await importCcFixture(page, `CC ${width}px touch correction`);
      await openCcLocalWorkspace(page);
      const experience = await requestCcAudition(page);
      await acceptCcRegion(page, 'touch');
      const input = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
      await input.fill(COPY.correctionPlaceholder);
      const submit = experience.getByRole('button', { name: COPY.submitCorrection, exact: true });
      await expectCcHitTarget(submit);
      await submit.tap();
      await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
      expect(await readCcDocument(page)).toEqual(source);
      const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
      await expectCcHitTarget(keep);
      const actionScreenshot = testInfo.outputPath(`cc-${width}px-keep-actionable.png`);
      await page.screenshot({ path: actionScreenshot, animations: 'disabled' });
      await testInfo.attach(`cc-${width}px-keep-actionable.png`, { path: actionScreenshot, contentType: 'image/png' });
      await keep.tap();
      await expect(experience).toHaveAttribute('data-phase', 'kept');
      const kept = await readCcDocument(page);
      expect(kept!.undo).toBe(1);
      expect(kept!.selection).toBe(false);
      expect(kept!.layers).toHaveLength(2);
      await expect(input).toBeFocused();
      const automaticFocusAfterKeep = await input.evaluate(element => document.activeElement === element);
      const fittedViewport = (await getStatus(page)).viewport;
      await expectCcHitTarget(input);
      await input.tap();
      await expect(input).toBeFocused();
      await input.fill('Less warmth here');
      await expect(submit).toBeEnabled();
      await input.press('Tab');
      await expect(submit).toBeFocused();
      await submit.press('Shift+Tab');
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('Less warmth here');
      expect(await readCcDocument(page)).toEqual(kept);
      const focusedScreenshot = testInfo.outputPath(`cc-${width}px-kept-composer-focused.png`);
      await page.screenshot({ path: focusedScreenshot, animations: 'disabled' });
      await testInfo.attach(`cc-${width}px-kept-composer-focused.png`, { path: focusedScreenshot, contentType: 'image/png' });
      const focusEvidence = { automaticFocusAfterKeep, photoZoom: fittedViewport.zoom,
        displayedPhotoWidth: source.width * fittedViewport.zoom,
        displayedPhotoHeight: source.height * fittedViewport.zoom,
        ...await input.evaluate(element => ({
        focused: document.activeElement === element,
        textareaHeight: element.getBoundingClientRect().height,
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
      })) };
      expect(focusEvidence.documentWidth).toBeLessThanOrEqual(focusEvidence.viewportWidth);
      const focusArtifact = testInfo.outputPath(`cc-${width}px-focus-evidence.json`);
      await writeFile(focusArtifact, JSON.stringify(focusEvidence, null, 2));
      await testInfo.attach(`cc-${width}px-focus-evidence.json`, { path: focusArtifact, contentType: 'application/json' });
      errors.assertClean();
    });
  }
});

test('CC-F3: cancel a proven regional correction returns to source without publishing', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC proven correction cancellation');
  await openCcLocalWorkspace(page);
  const before = await canvasArtifact(page, testInfo, 'cc-regional-before');
  const experience = await requestCcAudition(page);
  await acceptCcRegion(page);
  const input = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
  await input.fill(COPY.correctionPlaceholder);
  await input.press('ControlOrMeta+Enter');
  await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
  await expectCcHitTarget(experience.getByRole('button', { name: COPY.cancel, exact: true }));
  await experience.getByRole('button', { name: COPY.cancel, exact: true }).click();
  expect(await readCcDocument(page)).toEqual(source);
  expect((await canvasArtifact(page, testInfo, 'cc-regional-cancelled')).hash).toBe(before.hash);
  await expect(experience).toHaveCount(0);
  errors.assertClean();
});

test('CC-F4: transparent source falls back to reviewed Agent Run without a Creative Keep', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC transparent refusal', { opaque: false });
  await openCcLocalWorkspace(page);
  const goal = page.getByRole('textbox', { name: 'Agent Run goal', exact: true });
  await goal.fill(CC_INITIAL_REQUEST);
  await goal.press('ControlOrMeta+Enter');
  const experience = page.getByTestId('creative-session-experience');
  const approval = page.getByRole('checkbox', { name: agentRunLocalPlannerConsentSentenceV1({ maxTurns: 20, maxMutations: 4 }), exact: true });
  await expect(approval).toBeVisible();
  await expect(approval).not.toBeChecked();
  expect(await readCcDocument(page)).toEqual(source);
  await expect(experience).toHaveCount(0);
  errors.assertClean();
});


test('CC-F4 selection: live selection stays intact when the ask returns to reviewed Agent Run', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await importCcFixture(page, 'CC live selection refusal');
  await page.locator('#canvas-workspace').click({ position: { x: 30, y: 30 } });
  await page.keyboard.press('ControlOrMeta+a');
  await expect.poll(async () => (await readCcDocument(page))?.selection).toBe(true);
  const selected = await readCcDocument(page);
  await openCcLocalWorkspace(page);
  const goal = page.getByRole('textbox', { name: 'Agent Run goal', exact: true });
  await goal.fill(CC_INITIAL_REQUEST);
  await goal.press('ControlOrMeta+Enter');
  const approval = page.getByRole('checkbox', { name: agentRunLocalPlannerConsentSentenceV1({ maxTurns: 20, maxMutations: 4 }), exact: true });
  await expect(approval).toBeVisible();
  await expect(approval).not.toBeChecked();
  await expect(page.getByTestId('creative-session-experience')).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(selected);
  errors.assertClean();
});

test('CC-F3 stale: an external selection makes the displayed proof nonactionable without losing the draft', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await importCcFixture(page, 'CC stale correction');
  await openCcLocalWorkspace(page);
  const experience = await requestCcAudition(page);
  await acceptCcRegion(page);
  const input = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
  await input.fill(COPY.correctionPlaceholder);
  await input.press('ControlOrMeta+Enter');
  await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
  await input.fill('Keep this draft while I inspect the photo');
  await experience.getByRole('heading').first().click();
  await page.keyboard.press('ControlOrMeta+a');
  await expect.poll(async () => (await readCcDocument(page))?.selection).toBe(true);
  const external = await readCcDocument(page);
  await expect(experience).toHaveAttribute('data-phase', 'stale');
  await expect(input).toHaveValue('Keep this draft while I inspect the photo');
  await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeDisabled();
  await expect(experience.getByRole('button', { name: COPY.submitCorrection, exact: true })).toBeDisabled();
  await input.press('ControlOrMeta+Enter');
  expect(await readCcDocument(page)).toEqual(external);
  errors.assertClean();
});


test('CC-F4 GPU: real context loss revokes a proven Keep without publishing a command', async ({ page }, testInfo) => {
  const diagnostics: string[] = [];
  page.on('pageerror', error => diagnostics.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') diagnostics.push(`${message.type()}: ${message.text()}`); });
  await openFreshEditor(page);
  await importCcFixture(page, 'CC native context loss');
  await openCcLocalWorkspace(page);
  const experience = await requestCcAudition(page);
  await acceptCcRegion(page);
  const input = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
  await input.fill(COPY.correctionPlaceholder);
  await input.press('ControlOrMeta+Enter');
  await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
  await expectCcHitTarget(experience.getByRole('button', { name: COPY.keep, exact: true }));
  const model = async () => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    return { document: state.document, undo: state.history.undoStack.length, redo: state.history.redoStack.length };
  });
  const before = await model();
  const fault = await mainCanvas(page).evaluate(async element => {
    const gl = (element as HTMLCanvasElement).getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_lose_context');
    if (!gl || !extension) throw new Error('Real WebGL context-loss extension is required for this fault scenario.');
    await new Promise<void>(resolve => {
      element.addEventListener('webglcontextlost', () => resolve(), { once: true });
      extension.loseContext();
    });
    return { lossEvent: true, contextLost: gl.isContextLost() };
  });
  expect(fault).toEqual({ lossEvent: true, contextLost: true });
  await expect(experience).toHaveAttribute('data-phase', /^(stale|recovery-required|stopped)$/);
  const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
  await expect(keep).toBeDisabled();
  expect(await model()).toEqual(before);
  await input.press('ControlOrMeta+Enter');
  expect(await model()).toEqual(before);
  const artifact = testInfo.outputPath('cc-real-context-loss.json');
  await writeFile(artifact, JSON.stringify({ fault, diagnostics, phase: await experience.getAttribute('data-phase'), modelUnchanged: true }, null, 2));
  await testInfo.attach('cc-real-context-loss.json', { path: artifact, contentType: 'application/json' });
  expect(diagnostics).toEqual([]);
});

test('CC-F2 initial Keep: first whole-photo result continues into a regional Keep and both commands replay exactly', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC first Keep then local correction');
  await openCcLocalWorkspace(page);
  const experience = await requestCcAudition(page);
  const audition = await canvasArtifact(page, testInfo, 'cc-whole-photo-audition');
  const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
  await expectCcHitTarget(keep);
  await keep.dblclick();
  await expect(experience).toHaveAttribute('data-phase', 'kept');
  const first = await readCcDocument(page);
  expect(first!.undo).toBe(1);
  expect(first!.redo).toBe(0);
  expect(first!.selection).toBe(false);
  expect(first!.layers).toHaveLength(1);
  expect(first!.layers[0]!.id).toBe(source.layers[0]!.id);
  expect(first!.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);
  expect(first!.layers[0]!.effects.map(effect => ({ type: effect.type, params: effect.params })))
    .toEqual([{ type: 'color-temperature', params: { temperature: 0.18, tint: 0 } }]);
  expect((await canvasArtifact(page, testInfo, 'cc-whole-photo-kept')).hash).toBe(audition.hash);
  await expect(keep).toBeDisabled();

  await acceptCcRegion(page);
  const correction = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
  await correction.fill(COPY.correctionPlaceholder);
  await correction.press('ControlOrMeta+Enter');
  await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
  expect(await readCcDocument(page)).toEqual(first);
  await expectCcHitTarget(keep);
  await keep.click();
  await expect(experience).toHaveAttribute('data-phase', 'kept');
  const regional = await readCcDocument(page);
  expect(regional!.undo).toBe(2);
  expect(regional!.layers).toHaveLength(2);
  expect(regional!.selection).toBe(false);
  expect(regional!.layers[0]).toEqual(first!.layers[0]);
  expect(regional!.layers[1]!.sourceHash).toBe(source.layers[0]!.sourceHash);
  expect(regional!.layers[1]!.effects.map(effect => ({ type: effect.type, params: effect.params })))
    .toEqual([{ type: 'color-temperature', params: { temperature: 0.17, tint: 0 } }]);

  await ccNativeUndo(page, 1);
  expect((await readCcDocument(page))!.layers).toEqual(first!.layers);
  await ccNativeUndo(page, 0);
  expect((await readCcDocument(page))!.layers).toEqual(source.layers);
  await expect(keep).toBeDisabled();
  await experience.getByRole('heading').first().click();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  expect((await readCcDocument(page))!.layers).toEqual(first!.layers);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(2);
  expect((await readCcDocument(page))!.layers).toEqual(regional!.layers);
  errors.assertClean();
});
