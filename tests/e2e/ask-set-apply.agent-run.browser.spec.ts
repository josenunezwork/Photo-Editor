import { expect, test } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_SET_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { canvasArtifact, expectCanvasArtifactsEqual, openFreshEditor, revealAskOptions, settleRender } from './helpers';
import { openCpFixtureAsDocument, openPublicAsk, submitPublicAsk, keepPublicAsk } from './cp-acceptance-fixtures';
import { readCcDocument, ccSourceFixture } from './cc-fixtures';

test('a kept local look previews each selected photo and applies one undoable command without provider traffic', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const external: string[] = [];
  const sheetRequests: string[] = [];
  page.on('request', request => { if (/\/(AskSetSheet|askSetRecipe)\.(tsx|ts)(?:\?|$)/u.test(request.url())) sheetRequests.push(request.url()); });
  page.on('request', request => { if (/^https?:/.test(request.url()) && !new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/)) external.push(request.url()); });
  await openFreshEditor(page);
  const other = await openCpFixtureAsDocument(page, 'Other catalogue photo');
  await openCpFixtureAsDocument(page, 'Reference catalogue photo');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await keepPublicAsk(page, 1);
  const action = host.getByRole('button', { name: COPY.action, exact: true }).filter({ visible: true });
  await expect(action).toBeVisible();
  expect(sheetRequests).toEqual([]);
  await action.click();
  const dialog = page.getByRole('dialog', { name: COPY.title, exact: true });
  await expect(dialog.getByRole('button', { name: COPY.apply, exact: true })).toBeEnabled();
  expect(sheetRequests.some(url => url.includes('/AskSetSheet.tsx'))).toBe(true);
  expect(sheetRequests.some(url => url.includes('/askSetRecipe.ts'))).toBe(true);
  await expect(dialog.locator('img')).toHaveCount(1);
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'Added catalogue photo.png', mimeType: 'image/png', buffer: ccSourceFixture().png });
  await expect(dialog.locator('img')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: COPY.apply, exact: true })).toBeEnabled();
  await expect(dialog.getByRole('checkbox', { name: /Other catalogue photo/ })).toBeChecked();
  const added = await readCcDocument(page);
  expect(added?.undo).toBe(0);
  await dialog.getByRole('checkbox', { name: /Other catalogue photo/ }).uncheck();
  await dialog.getByRole('switch', { name: COPY.match }).click();
  await expect(dialog.getByRole('checkbox', { name: /Other catalogue photo/ })).not.toBeChecked();
  await dialog.getByRole('checkbox', { name: /Other catalogue photo/ }).check();
  await expect(dialog.getByText(COPY.matchMeaning)).toBeVisible();
  await expect(dialog.getByRole('button', { name: COPY.apply, exact: true })).toBeEnabled();
  await dialog.getByRole('switch', { name: COPY.match }).click();
  await expect(dialog.getByRole('button', { name: COPY.apply, exact: true })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('set-preview-1440.png') });
  await dialog.getByRole('button', { name: COPY.apply, exact: true }).click();
  await expect(dialog.getByText(COPY.summary(2, 0))).toBeVisible();
  await dialog.getByRole('button', { name: COPY.close, exact: true }).click();
  await page.getByRole('tab', { name: /Other catalogue photo/ }).click();
  await expect.poll(async () => (await readCcDocument(page))?.id).toBe(other.id);
  const after = await readCcDocument(page);
  expect(after?.undo).toBe(1);
  expect(after?.layers.at(-1)?.effects[0]?.type).toBe('color-temperature');
  await page.locator('#canvas-workspace').click({ position: { x: 30, y: 30 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
  expect((await readCcDocument(page))?.layers).toEqual(other.layers);
  await revealAskOptions(host);
  await host.getByRole('button', { name: COPY.action, exact: true }).click();
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(dialog.getByRole('button', { name: COPY.apply, exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('set-preview-1280.png') });
  await dialog.getByRole('textbox', { name: COPY.recipeName }).fill('My catalogue warmth');
  await dialog.getByRole('button', { name: COPY.recipe, exact: true }).click();
  await expect(dialog.getByText(COPY.recipeSaved)).toBeVisible();
  const recipeId = await dialog.getByRole('textbox', { name: COPY.recipeId, exact: true }).inputValue();
  expect(recipeId).toMatch(/^ask-set-recipe-/);
  await dialog.getByRole('textbox', { name: COPY.recipeName }).fill('Another catalogue look');
  await expect(dialog.getByRole('button', { name: COPY.recipe, exact: true })).toBeEnabled();
  expect(external).toEqual([]);
  await dialog.getByRole('button', { name: /Close/ }).click();
  await expect(host.getByRole('heading', { name: ASK_COPY.title, exact: true })).toBeVisible();
  await openCpFixtureAsDocument(page, 'Recipe target photo');
  const run = await page.evaluate(async id => window.gimpshopAutomation!.runRecipeById(id), recipeId);
  expect(run.steps).toHaveLength(1);
  expect(run.steps[0]?.status).toBe('ran');
  const replayed = await readCcDocument(page);
  expect(replayed?.undo).toBe(1);
  expect(replayed?.layers[0]?.effects[0]?.params).toEqual(after?.layers.at(-1)?.effects[0]?.params);
});

test('Stop during a paged photo activation leaves every not-yet-applied photo unchanged', async ({ page }) => {
  await openFreshEditor(page);
  await openCpFixtureAsDocument(page, 'Stop target');
  await openCpFixtureAsDocument(page, 'Stop reference');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await keepPublicAsk(page, 1);
  await host.getByRole('button', { name: COPY.action, exact: true }).filter({ visible: true }).click();
  const dialog = page.getByRole('dialog', { name: COPY.title, exact: true });
  await expect(dialog.getByRole('button', { name: COPY.apply, exact: true })).toBeEnabled();
  await page.evaluate(async () => {
    const { ResourceManager } = await import('/src/engine/ResourceManager.ts');
    const original = ResourceManager.prototype.hydrateLayerResource;
    const probe = window as typeof window & { releaseSetActivation?: () => void; setActivationPending?: boolean };
    ResourceManager.prototype.hydrateLayerResource = async function (id: string) {
      if (this.isLayerResourcePaged(id) && !probe.setActivationPending) {
        probe.setActivationPending = true;
        await new Promise<void>(resolve => { probe.releaseSetActivation = resolve; });
      }
      return original.call(this, id);
    };
  });
  await dialog.getByRole('button', { name: COPY.apply, exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as typeof window & { setActivationPending?: boolean }).setActivationPending)).toBe(true);
  await expect(dialog.getByRole('status')).toHaveText(COPY.progress(1, 1, 'Stop target'));
  await dialog.getByRole('button', { name: COPY.stop, exact: true }).press('Enter');
  await page.evaluate(() => (window as typeof window & { releaseSetActivation?: () => void }).releaseSetActivation?.());
  await expect(dialog.getByText(COPY.summary(0, 1))).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveText(`Stop target: ${COPY.stopped}`);
  await dialog.getByRole('button', { name: COPY.close, exact: true }).click();
  await page.getByRole('tab', { name: /Stop target/ }).click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
  expect((await readCcDocument(page))?.layers).toHaveLength(1);
});

test('a failed cold photo load is named in the summary without changing either photo', async ({ page }) => {
  await openFreshEditor(page);
  await openCpFixtureAsDocument(page, 'Unavailable target');
  const reference = await openCpFixtureAsDocument(page, 'Available reference');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await keepPublicAsk(page, 1);
  await host.getByRole('button', { name: COPY.action, exact: true }).filter({ visible: true }).click();
  const dialog = page.getByRole('dialog', { name: COPY.title, exact: true });
  await expect(dialog.getByRole('button', { name: COPY.apply, exact: true })).toBeEnabled();
  await page.evaluate(async () => {
    const { ResourceManager } = await import('/src/engine/ResourceManager.ts');
    const original = ResourceManager.prototype.hydrateLayerResource;
    ResourceManager.prototype.hydrateLayerResource = async function (id: string) {
      if (this.isLayerResourcePaged(id)) {
        ResourceManager.prototype.hydrateLayerResource = original;
        throw new Error('Local photo page unavailable');
      }
      return original.call(this, id);
    };
  });
  await dialog.getByRole('button', { name: COPY.apply, exact: true }).click();
  await expect(dialog.getByText(COPY.summary(0, 1))).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveText(`Unavailable target: ${COPY.loadFailed}`);
  expect((await readCcDocument(page))?.id).toBe(reference.id);
  expect((await readCcDocument(page))?.undo).toBe(1);
  await dialog.getByRole('button', { name: COPY.close, exact: true }).click();
  await page.getByRole('tab', { name: /Unavailable target/ }).click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
  expect((await readCcDocument(page))?.layers).toHaveLength(1);
});

test('WebGL replacement preserves cold set photos and their independent Undo', async ({ page }, testInfo) => {
  await openFreshEditor(page);
  await openCpFixtureAsDocument(page, 'Cold recovery target');
  const reference = await openCpFixtureAsDocument(page, 'Visible recovery reference');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await keepPublicAsk(page, 1);
  await host.getByRole('button', { name: COPY.action, exact: true }).filter({ visible: true }).click();
  const dialog = page.getByRole('dialog', { name: COPY.title, exact: true });
  await expect(dialog.getByRole('button', { name: COPY.apply, exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: COPY.apply, exact: true }).click();
  await expect(dialog.getByText(COPY.summary(1, 0))).toBeVisible();
  await dialog.getByRole('button', { name: COPY.close, exact: true }).click();
  await page.getByRole('tab', { name: /Cold recovery target/ }).click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  await settleRender(page);
  const coldBeforeLoss = await canvasArtifact(page, testInfo, 'cold-target-before');
  await page.getByRole('tab', { name: /Visible recovery reference/ }).click();
  await expect.poll(async () => (await readCcDocument(page))?.id).toBe(reference.id);
  await settleRender(page);
  const beforeLoss = await canvasArtifact(page, testInfo, 'paged-context-before');
  expect((await page.evaluate(async () => (await import('/src/lib/platform/recoveryCheckpointPort.ts')).flushRecoveryCheckpoint())).ok).toBe(true);
  await page.evaluate(async () => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const { ResourceManager } = await import('/src/engine/ResourceManager.ts');
    const { acquireDocumentResourceVisit } = await import('/src/ui/canvas/hooks/documentTabPaging.ts');
    const { flushRecoveryCheckpoint } = await import('/src/lib/platform/recoveryCheckpointPort.ts');
    const probe = window as typeof window & { checkpointCaptures?: number; checkpointDone?: boolean; releaseCheckpointVisit?: () => void; restoreCheckpointProbe?: () => void };
    const signature = ResourceManager.prototype.pagedResourceSignature;
    const capture = Compositor.prototype.captureResidentResourceSnapshot;
    const owner: { renderer?: InstanceType<typeof Compositor> } = {};
    ResourceManager.prototype.pagedResourceSignature = function () { return `${signature.call(this)}:probe`; };
    Compositor.prototype.captureResidentResourceSnapshot = function (maxBytes: number) {
      owner.renderer = this; probe.checkpointCaptures = (probe.checkpointCaptures ?? 0) + 1;
      return capture.call(this, maxBytes);
    };
    await flushRecoveryCheckpoint();
    ResourceManager.prototype.pagedResourceSignature = signature;
    if (!owner.renderer) throw new Error('The resident checkpoint did not capture.');
    probe.releaseCheckpointVisit = await acquireDocumentResourceVisit(owner.renderer);
    probe.checkpointCaptures = 0; probe.checkpointDone = false;
    probe.restoreCheckpointProbe = () => { Compositor.prototype.captureResidentResourceSnapshot = capture; };
    void flushRecoveryCheckpoint().then(() => { probe.checkpointDone = true; });
  });
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as typeof window & { checkpointCaptures?: number }).checkpointCaptures)).toBe(0);
  await page.evaluate(() => (window as typeof window & { releaseCheckpointVisit?: () => void }).releaseCheckpointVisit?.());
  await expect.poll(() => page.evaluate(() => (window as typeof window & { checkpointDone?: boolean }).checkpointDone)).toBe(true);
  expect(await page.evaluate(() => (window as typeof window & { checkpointCaptures?: number }).checkpointCaptures)).toBe(1);
  await page.evaluate(() => (window as typeof window & { restoreCheckpointProbe?: () => void }).restoreCheckpointProbe?.());
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const extension = canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if (!canvas || !extension) { reject(new Error('WEBGL_lose_context is unavailable.')); return; }
    canvas.addEventListener('webglcontextlost', () => {
      canvas.addEventListener('webglcontextrestored', () => resolve(), { once: true });
      window.setTimeout(() => extension.restoreContext(), 100);
    }, { once: true });
    extension.loseContext();
  }));
  await expect.poll(() => page.evaluate(() => new Promise<boolean>(resolve => {
    const timeout = window.setTimeout(() => resolve(false), 100);
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', { detail: {
      kind: 'status', ownerToken: 'paged-context-status', settle: (value: { rendererHealthy: boolean }) => { window.clearTimeout(timeout); resolve(value.rendererHealthy); },
    } }));
  }))).toBe(true);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'paged-context-after'), beforeLoss, { maxChangedPixelRatio: .001, maxChannelDelta: 2 });
  await page.getByRole('tab', { name: /Cold recovery target/ }).click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  await settleRender(page);
  expectCanvasArtifactsEqual(await canvasArtifact(page, testInfo, 'cold-target-after'), coldBeforeLoss, { maxChangedPixelRatio: .001, maxChannelDelta: 2 });
  await page.locator('#canvas-workspace').click({ position: { x: 30, y: 30 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
  expect((await readCcDocument(page))?.layers).toHaveLength(1);
});
