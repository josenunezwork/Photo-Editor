import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { ASK_ANNOUNCEMENT_COPY, ASK_COPY, ASK_STARTERS, ASK_SUBJECT_STARTERS, ASK_REFUSAL_COPY, askWithdrawLabel } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_CROP_DRAFT_COPY } from '@/ui/automation/agentRun/creative/partner/askCropDraftCopy';
import { ASK_SET_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/askSetCopy';
import { ASK_DOCUMENT_COPY } from '@/ui/automation/agentRun/creative/partner/host/askDocumentCopy';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { REGION_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/regions/regionCopy';
import { drawCcRegion, expectCcHitTarget, importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, cpCanvasArtifact as canvasArtifact, cpDocumentContent, cpIsAgentFamilyRequest, keepPublicAsk, openCpFixtureAsDocument, openPublicAsk, returnToAskFromEditorPanels, startMarkAreaFromOptions, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor, revealAskOptions } from './helpers';
import { createSubjectPortrait } from '@/lib/automation/agent/creativePartner/regions/subjectPortrait.testFixture';

test('CP18 public Ask: reviewed local Keep survives later global Keep and native Undo/Redo', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP18 public native continuity');
  const host = await openPublicAsk(page);
  const original = await canvasArtifact(page, testInfo, 'cp-source');
  await submitPublicAsk(page, 'Make it warmer');
  expect(await readCcDocument(page)).toEqual(source);
  const draft = await canvasArtifact(page, testInfo, 'cp-first-draft');
  expect(draft.hash).not.toBe(original.hash);
  await startMarkAreaFromOptions(host);
  await drawCcRegion(page);
  expect(await readCcDocument(page)).toEqual(source);
  const area = host.getByRole('button', { name: REGION_REVIEW_COPY.useArea, exact: true });
  await expect(area).toBeVisible();
  await expectCcHitTarget(area);
  await area.click();
  expect(await readCcDocument(page)).toEqual(source);
  await submitPublicAsk(page, 'Make this area cooler');
  const local = await keepPublicAsk(page, 1);
  expect(local.selection).toBe(false);
  expect(local.layers.some(layer => layer.hasMask)).toBe(true);
  expect(local.layers.map(layer => layer.effects.map(effect => effect.type))).toEqual([
    ['color-temperature'], ['color-temperature'],
  ]);
  expect(local.layers[0]!.effects[0]!.params.temperature).toBeGreaterThan(0);
  expect(local.layers[1]!.effects[0]!.params.temperature).toBeLessThan(0);
  expect(local.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);
  const localCanvas = await canvasArtifact(page, testInfo, 'cp-local-kept');
  await host.getByRole('button', { name: ASK_COPY.useWholePhoto, exact: true }).click();
  await submitPublicAsk(page, 'Make it brighter');
  expect(await readCcDocument(page)).toEqual(local);
  const global = await keepPublicAsk(page, 2);
  expect(global.layers.map(layer => layer.id)).toEqual(local.layers.map(layer => layer.id));
  expect(global.layers.map(layer => layer.effects.filter(effect => effect.type !== 'exposure'))).toEqual(local.layers.map(layer => layer.effects));
  expect(global.layers[0]!.effects[0]!.type).toBe('exposure');
  expect(global.layers[0]!.effects[0]!.params.exposure).toBeGreaterThan(0);
  expect(global.layers.filter(layer => layer.hasMask).map(layer => layer.mask)).toEqual(local.layers.filter(layer => layer.hasMask).map(layer => layer.mask));
  expect(global.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);
  const globalCanvas = await canvasArtifact(page, testInfo, 'cp-global-kept');
  expect(globalCanvas.hash).not.toBe(localCanvas.hash);
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(local));
  expect((await canvasArtifact(page, testInfo, 'cp-undo-local')).hash).toBe(localCanvas.hash);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(2);
  expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(global));
  expect((await canvasArtifact(page, testInfo, 'cp-redo-global')).hash).toBe(globalCanvas.hash);
  await attachCpEvidence(testInfo, 'native-document-receipts.json', JSON.stringify({ source, local, global }), 'application/json');
  errors.assertClean();
});

test('CP18 public Ask: no-photo words and the same composer survive editor panels and explicit import', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1279, height: 1000 });
  const sourceRequests: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/src/')) sourceRequests.push(path);
  });
  await openFreshEditor(page);
  await expect.poll(() => page.evaluate(async () => (await import('/src/state/libraryStore.ts')).useLibraryStore.getState().hydrated)).toBe(true);
  const agentRequests = sourceRequests.filter(cpIsAgentFamilyRequest);
  expect(agentRequests).toEqual([]);
  await attachCpEvidence(testInfo, 'empty-hub-agent-requests.json', JSON.stringify({ sourceRequests, agentRequests }), 'application/json');
  const host = await openPublicAsk(page, 'hub');
  expect(sourceRequests.filter(cpIsAgentFamilyRequest).length).toBeGreaterThan(0);
  const composer = host.locator('[data-ask-composer="true"]');
  const node = await composer.elementHandle();
  await composer.fill('Make it warmer');
  await composer.press('Shift+Enter');
  await expect(composer).toHaveValue('Make it warmer\n');
  await composer.press('ArrowLeft');
  const caret = await composer.evaluate((element: HTMLTextAreaElement) => ({ start: element.selectionStart, end: element.selectionEnd }));
  await expect(host.locator('form button[type="submit"]')).toBeDisabled();
  expect(await readCcDocument(page)).toBeNull();
  await host.getByRole('button', { name: ASK_COPY.showEditorPanels, exact: true }).click();
  await expect(composer).toBeHidden();
  // Words with no photo and no request: Ask is idle, so there is no card and the top bar is the way back.
  await returnToAskFromEditorPanels(page, 'top-bar');
  await expect(composer).toBeVisible();
  expect(await composer.evaluate((element, prior) => element === prior, node)).toBe(true);
  expect(await composer.evaluate((element: HTMLTextAreaElement) => ({ start: element.selectionStart, end: element.selectionEnd }))).toEqual(caret);
  await expect(composer).toHaveValue('Make it warmer\n');
  const source = await importCcFixture(page, 'CP18 explicit photo after words');
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  await expect(composer).toHaveValue('Make it warmer\n');
  expect(await readCcDocument(page)).toEqual(source);
  await attachCpEvidence(testInfo, 'no-photo-words-after-import.png', await page.screenshot(), 'image/png');
  await host.locator('form button[type="submit"]').click();
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(source);
  await node?.dispose();
});

test('CP18 public Ask: Stop revokes Keep while retaining the unkept draft and words', async ({ page }, testInfo) => {
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP18 stop checked draft');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  const draft = await canvasArtifact(page, testInfo, 'cp-stop-draft');
  await host.locator('[data-ask-composer="true"]').fill('Make it brighter');
  // UX10 A2: nothing is running, so Stop is not beside the box; a settled request is stopped from More Options.
  await expect(host.getByRole('button', { name: ASK_COPY.stop, exact: true })).toHaveCount(0);
  await revealAskOptions(host);
  await host.getByRole('button', { name: ASK_COPY.stop, exact: true }).click();
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeDisabled();
  await expect(host.locator('[data-ask-composer="true"]')).toHaveValue('Make it brighter');
  expect(await readCcDocument(page)).toEqual(source);
  expect((await canvasArtifact(page, testInfo, 'cp-stopped-draft')).hash).toBe(draft.hash);
  await host.getByRole('button', { name: ASK_COPY.resume, exact: true }).click();
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(source);
});

test('CP18 public Ask: cancelling Mark Area returns one fresh checked-draft review', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP18 cancelled area review');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await startMarkAreaFromOptions(host);
  await expect(host.getByRole('heading', { name: REGION_REVIEW_COPY.title, exact: true })).toBeVisible();
  await host.getByRole('button', { name: REGION_REVIEW_COPY.cancel, exact: true }).click();
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(source);
  errors.assertClean();
});

test('CP18 public Ask: a partial draft retains Keep Supported Changes after Stop and Continue', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await importCcFixture(page, 'CP18 partial stop review');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer and give it a vintage film look', 'partial');
  await expect(host.locator('[data-ask-decision="partial"]')).toBeVisible();
  await expect(host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true })).toBeEnabled();
  // UX10 A2: a settled partial draft is stopped from More Options; Resume is then the answer above the box.
  await revealAskOptions(host);
  await host.getByRole('button', { name: ASK_COPY.stop, exact: true }).click();
  await host.getByRole('button', { name: ASK_COPY.resume, exact: true }).click();
  await expect(host.locator('[data-ask-decision="partial"]')).toBeVisible();
  await expect(host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true })).toBeEnabled();
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  errors.assertClean();
});

test('CP18 public Ask: imported-photo words and caret survive Context and editor panels', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1279, height: 1000 });
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP18 manual panels continuity');
  const host = await openPublicAsk(page);
  const composer = host.locator('[data-ask-composer="true"]');
  const node = await composer.elementHandle();
  await composer.fill('Make it warmer');
  await composer.press('ArrowLeft');
  const caret = await composer.evaluate((element: HTMLTextAreaElement) => ({ start: element.selectionStart, end: element.selectionEnd }));
  await revealAskOptions(host);
  await host.getByRole('button', { name: ASK_COPY.context, exact: true }).click();
  await host.getByRole('button', { name: ASK_COPY.returnToConversation, exact: true }).click();
  await host.getByRole('button', { name: ASK_COPY.showEditorPanels, exact: true }).click();
  await expect(composer).toBeHidden();
  // Unsent words on an imported photo: Ask is idle, so there is no card and the top bar is the way back.
  await returnToAskFromEditorPanels(page, 'top-bar');
  await expect(composer).toBeVisible();
  expect(await composer.evaluate((element, prior) => element === prior, node)).toBe(true);
  expect(await composer.evaluate((element: HTMLTextAreaElement) => ({ start: element.selectionStart, end: element.selectionEnd }))).toEqual(caret);
  await expect(composer).toHaveValue('Make it warmer');
  expect(await readCcDocument(page)).toEqual(source);
  await attachCpEvidence(testInfo, 'manual-panel-return.png', await page.screenshot(), 'image/png');
  await node?.dispose();
});

test('CP18 public Ask: a real external selection revokes Keep and retains unsubmitted words', async ({ page }) => {
  await openFreshEditor(page);
  await importCcFixture(page, 'CP18 external source selection');
  const host = await openPublicAsk(page);
  const keep = await submitPublicAsk(page, 'Make it warmer');
  await host.locator('[data-ask-composer="true"]').fill('Make it brighter');
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+a');
  await expect.poll(async () => (await readCcDocument(page))?.selection).toBe(true);
  await expect(keep).toBeDisabled();
  await expect(host.locator('[data-ask-composer="true"]')).toHaveValue('Make it brighter');
  await expect(host.getByRole('button', { name: ASK_COPY.reconcile, exact: true })).toBeVisible();
  await expect(host.locator('form button[type="submit"]')).toBeDisabled();
});

test('CP18 public Ask: separate conversations follow the active photo and reuse a draft locally', async ({ page }, testInfo) => {
  await openFreshEditor(page);
  const first = await importCcFixture(page, 'CP18 first source');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await host.locator('[data-ask-composer="true"]').fill('Make it brighter');
  const second = await openCpFixtureAsDocument(page, 'CP18 explicitly chosen second source');
  expect(second.id).not.toBe(first.id);
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  await expect(host.locator('[data-ask-composer="true"]')).toHaveValue('');
  await expect(host.getByRole('button', { name: ASK_COPY.reconcile, exact: true })).toHaveCount(0);
  await submitPublicAsk(page, 'same for the other photo');
  expect(await readCcDocument(page)).toEqual(second);
  await page.getByRole('tab').nth(0).click();
  await expect(page.locator('nav[data-document-tabs-busy]')).toHaveAttribute('data-document-tabs-busy', 'false');
  await expect(host.locator('[data-ask-composer="true"]')).toHaveValue('Make it brighter');
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(first);
  await page.getByRole('tab').nth(1).click();
  await expect(page.locator('nav[data-document-tabs-busy]')).toHaveAttribute('data-document-tabs-busy', 'false');
  await expect(host.locator('[data-ask-composer="true"]')).toHaveValue('');
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  const kept = await keepPublicAsk(page, 1);
  expect(kept.id).toBe(second.id);
  expect(kept.layers[0]!.sourceHash).toBe(second.layers[0]!.sourceHash);
  expect(kept.layers.flatMap(layer => layer.effects).map(effect => effect.type)).toEqual(['color-temperature']);
  await attachCpEvidence(testInfo, 'source-switch-receipts.json', JSON.stringify({ first, second, kept }), 'application/json');
});

test('CP19 public Ask: a standalone refusal stays in the transcript through the next complete draft and Keep', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP19 standalone refusal');
  const host = await openPublicAsk(page);
  const unsupported = 'Give it a vintage film look';
  const composer = host.locator('[data-ask-composer="true"]');
  const submit = host.locator('form button[type="submit"]');
  const remaining = host.getByRole('region', { name: ASK_COPY.remaining });
  const refusedRequest = host.getByRole('listitem').filter({ has: page.getByText(unsupported, { exact: true }) });

  await composer.fill(unsupported);
  await expectCcHitTarget(submit);
  await submit.click();
  await expect(host.getByText(ASK_REFUSAL_COPY.unsupported, { exact: true })).toBeVisible();
  await expect(remaining).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(source);

  await composer.fill('Make it warmer');
  await submit.click();
  await expect(host.locator('[data-ask-decision="keep-review"]')).toBeVisible();
  await expect(host.locator('[data-ask-decision="partial"]')).toHaveCount(0);
  await expect(remaining).toHaveCount(0);
  await expect(refusedRequest.getByText(unsupported, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(source);

  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled();
  // MAGIC1 A1: the complete draft's Keep carries no sentence in view; a partial one would say what it leaves.
  await expect(host.locator('[id$="-keep-reason"]')).not.toHaveText(ASK_COPY.keepPartialDetail);
  await expect(refusedRequest.getByText(ASK_REFUSAL_COPY.unsupported, { exact: true })).toBeVisible();
  await expect(host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true })).toHaveCount(0);
  await expectCcHitTarget(keep);
  await keep.click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  const kept = (await readCcDocument(page))!;
  expect(kept.layers.flatMap(layer => layer.effects).map(effect => effect.type)).toEqual(['color-temperature']);
  expect(kept.layers[0]!.effects[0]!.params.temperature).toBeGreaterThan(0);
  expect(kept.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);
  await expect(host.locator('[data-ask-decision="kept"]')).toHaveCount(1);
  await expect(host.getByRole('heading', { name: ASK_COPY.kept, exact: true })).toBeVisible();
  await expect(host.getByText(ASK_ANNOUNCEMENT_COPY.committed, { exact: true })).toHaveCount(1);
  await expect(remaining).toHaveCount(0);
  await expect(refusedRequest.getByText(ASK_REFUSAL_COPY.unsupported, { exact: true })).toBeVisible();
  await attachCpEvidence(testInfo, 'standalone-refusal-receipts.json', JSON.stringify({ source, kept }), 'application/json');
  errors.assertClean();
});

/**
 * R102, through the displayed UI. CP1 §5 keeps an unmet clause listed until the person withdraws
 * it, and explicit withdrawal is the only way one leaves. Withdrawing must remove that clause and
 * nothing else: the request that follows is unaffected, and the withdrawal itself is not work.
 */
test('CP19 public Ask: withdrawing an unmet clause removes only that clause', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP19 clause withdrawal');
  const host = await openPublicAsk(page);
  const vintage = 'Give it a vintage film look';
  const painterly = 'Give it a painterly feel';
  const composer = host.locator('[data-ask-composer="true"]');
  const submit = host.locator('form button[type="submit"]');
  const remaining = host.getByRole('region', { name: ASK_COPY.remaining });

  for (const wording of [vintage, painterly]) {
    await composer.fill(`Make it warmer and ${wording}`);
    await expectCcHitTarget(submit);
    await submit.click();
    await expect(remaining.getByText(wording, { exact: true })).toBeVisible();
  }
  expect(await readCcDocument(page)).toEqual(source);

  // The control names the clause it drops, so choosing between two of them is unambiguous.
  const withdraw = host.getByRole('button', { name: askWithdrawLabel(vintage) });
  await expect(withdraw).toBeEnabled();
  await expectCcHitTarget(withdraw);
  await withdraw.click();
  await expect(remaining.getByText(vintage, { exact: true })).toHaveCount(0);
  await expect(remaining.getByText(painterly, { exact: true })).toBeVisible();
  const announcement = host.locator('[role="status"][id$="-status"][aria-live="polite"][aria-atomic="true"]');
  await expect(announcement).toHaveText(ASK_ANNOUNCEMENT_COPY['clause-withdrawn']);
  // Withdrawing corrects the brief; it is not work and it keeps nothing.
  expect(await readCcDocument(page)).toEqual(source);

  // The next request is its own complete checked draft, and withdrawing again empties the card.
  const keep = await submitPublicAsk(page, 'Make it warmer');
  await expect(remaining.getByText(painterly, { exact: true })).toBeVisible();
  await expect(host.getByRole('heading', { name: ASK_COPY.remaining, exact: true })).toBeVisible();
  await host.getByRole('button', { name: askWithdrawLabel(painterly) }).click();
  await expect(host.getByRole('region', { name: ASK_COPY.remaining })).toHaveCount(0);
  await expect(keep).toBeEnabled();
  await keep.click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  const kept = (await readCcDocument(page))!;
  expect(kept.layers.flatMap(layer => layer.effects).map(effect => effect.type)).toEqual(['color-temperature']);
  expect(kept.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);
  await expect(host.getByRole('heading', { name: ASK_COPY.kept, exact: true })).toBeVisible();
  await attachCpEvidence(testInfo, 'clause-withdrawal-receipts.json', JSON.stringify({ source, kept }), 'application/json');
  errors.assertClean();
});

/**
 * R110, through the displayed UI. The eight-clause budget bounds how much of a request one
 * submission may carry (CP0 §35). It used to refuse in the resource limit's words — a sentence
 * about this device's capacity, which is a different fact and offers nothing to do about it. It
 * now says what it is, and the thing it tells the person to do actually produces their draft.
 */
test('CP19 public Ask: a request past the clause budget refuses in its own words and says which part was applied', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP19 clause budget');
  const host = await openPublicAsk(page);
  const composer = host.locator('[data-ask-composer="true"]');
  const submit = host.locator('form button[type="submit"]');
  const nineParts = ['make it warmer', 'brighten it', 'add a little clarity', 'increase contrast',
    'boost vibrance', 'make it sharper', 'add film grain', 'add a vignette', 'blur it slightly'].join(' and ');

  await composer.fill(nineParts);
  await expectCcHitTarget(submit);
  await submit.click();
  await expect(host.getByText(ASK_REFUSAL_COPY['clause-budget'], { exact: true })).toBeVisible();
  // The resource limit is a different fact, and it is not what happened here.
  await expect(host.getByText(ASK_REFUSAL_COPY.capacity, { exact: true })).toHaveCount(0);
  await expect(host.getByRole('region', { name: ASK_COPY.remaining })).toHaveCount(0);
  await expect(host.getByText(nineParts, { exact: true })).toBeVisible();
  await expect(host.locator('[data-ask-reply="true"]')).toContainText('Applied ');
  await expect(host.locator('[data-ask-reply="true"]')).toContainText('“blur it slightly”');
  expect(await readCcDocument(page)).toEqual(source);

  // Sending a follow-up clears the clause-budget notice and keeps cleanly as one History step.
  await composer.fill('a little less');
  await submit.click();
  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled();
  await expect(host.getByText(ASK_REFUSAL_COPY['clause-budget'], { exact: true })).toHaveCount(0);
  await expectCcHitTarget(keep);
  await keep.click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  const kept = (await readCcDocument(page))!;
  expect(kept.layers.flatMap(layer => layer.effects).length).toBeGreaterThanOrEqual(6);
  expect(kept.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);
  await expect(host.getByRole('heading', { name: ASK_COPY.kept, exact: true })).toBeVisible();
  await attachCpEvidence(testInfo, 'clause-budget-receipts.json', JSON.stringify({ source, kept }), 'application/json');
  errors.assertClean();
});

test('Search Commands sends a served request straight to a draft without changing History', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'Ask command send');
  let releaseStrength!: () => void;
  const strengthReady = new Promise<void>(resolve => { releaseStrength = resolve; });
  await page.route('**/src/ui/automation/agentRun/creative/partner/AskStrength.tsx*', async route => {
    await strengthReady;
    await route.continue();
  });
  try {
    await page.locator('#canvas-workspace').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+k');
    await page.locator('input[role="combobox"]').fill('make it warmer');
    await expect(page.locator('[data-command-palette-ask-served="true"]')).toBeVisible();
    await page.keyboard.press('Enter');
    const bar = page.locator('[data-ask-draft-bar="true"]');
    await expect(bar).toBeVisible();
    const before = await bar.boundingBox();
    await expect(bar.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeVisible();
    expect(await readCcDocument(page)).toEqual(original);
    releaseStrength();
    await expect(bar.getByRole('slider')).toBeVisible();
    const after = await bar.boundingBox();
    expect(after).toEqual(before);
    expect(after?.y).toBe(before?.y);
    expect(await readCcDocument(page)).toEqual(original);
    await attachCpEvidence(testInfo, 'first-draft-bar-layout.json', JSON.stringify({ before, after }), 'application/json');
  } finally { releaseStrength(); }
});

test('Ask uses the middle-third selection only after the explicit area decision', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  await importAskRamp(page, false);
  const host = await openPublicAsk(page);
  const geometry = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const box = document.getElementById('canvas-workspace')!.getBoundingClientRect();
    return { x: box.x + state.viewport.panX, y: box.y + state.viewport.panY,
      width: state.document!.width * state.viewport.zoom, height: state.document!.height * state.viewport.zoom };
  });
  const original = await page.screenshot({ clip: geometry });
  await page.getByRole('button', { name: 'Marquee tool, shortcut M', exact: true }).click();
  await page.mouse.move(geometry.x + geometry.width / 3, geometry.y);
  await page.mouse.down();
  await page.mouse.move(geometry.x + geometry.width * 2 / 3, geometry.y + geometry.height, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await readCcDocument(page))?.selection).toBe(true);
  await expect(host.getByText(ASK_COPY.areaStarters, { exact: true })).toBeVisible();
  await host.locator('[data-ask-composer]').fill(ASK_STARTERS[0]!.text);
  await host.locator('form button[type="submit"]').click();
  const area = host.getByRole('button', { name: ASK_COPY.keepToSelectedArea, exact: true });
  await expect(area).toBeVisible();
  const before = await readCcDocument(page);
  await area.click();
  await expect(host.getByText(ASK_COPY.selectedArea, { exact: true })).toBeVisible();
  const keep = page.locator('[data-ask-keep="bar"]');
  await expect(keep).toBeEnabled();
  await keep.click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(before!.undo + 1);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('menuitem', { name: /^None/ }).click();
  await expect.poll(async () => (await readCcDocument(page))?.selection).toBe(false);
  const after = await page.screenshot({ clip: geometry });
  const { PNG } = await import('pngjs');
  const a = PNG.sync.read(original), b = PNG.sync.read(after);
  expect([b.width, b.height]).toEqual([a.width, a.height]);
  let outsideMismatch = 0, insideChanged = 0;
  for (let y = 2; y < a.height - 2; y += 1) for (let x = 2; x < a.width - 2; x += 1) {
    const offset = (y * a.width + x) * 4;
    const changed = a.data.subarray(offset, offset + 4).some((value, channel) => value !== b.data[offset + channel]);
    if (x < a.width / 3 - 2 || x > a.width * 2 / 3 + 2) outsideMismatch += Number(changed);
    else insideChanged += Number(changed);
  }
  expect(outsideMismatch).toBe(0);
  expect(insideChanged).toBeGreaterThan(0);
  await attachCpEvidence(testInfo, 'selected-area-pixels.json', JSON.stringify({ outsideMismatch, insideChanged }), 'application/json');
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Discard restores the whole unkept draft at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    const source = await importCcFixture(page, 'Ask discard');
    const host = await openPublicAsk(page);
    const original = await canvasArtifact(page, testInfo, 'discard-original');
    const mean = (pixels: Uint8Array) => [0, 1, 2].map(channel => {
      let total = 0;
      for (let index = channel; index < pixels.length; index += 4) total += pixels[index]!;
      return total / (pixels.length / 4);
    });
    await submitPublicAsk(page, 'warmer');
    await expect(host.locator('[data-ask-reply="true"]')).toHaveText('Warmer, +48 %.');
    const warm = await canvasArtifact(page, testInfo, 'discard-warm');
    expect(warm.hash).not.toBe(original.hash);
    await page.locator('[data-ask-draft-bar="true"]').getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
    await expect(page.locator('[data-ask-draft-bar="true"]')).toHaveCount(0);
    await expect(host.getByText(ASK_COPY.discarded, { exact: true })).toBeVisible();
    await expect(host.locator('[data-ask-reply]')).toHaveCount(0);
    expect((await canvasArtifact(page, testInfo, 'discard-restored')).hash).toBe(original.hash);
    await submitPublicAsk(page, 'more contrast');
    await expect(host.locator('[data-ask-reply="true"]')).toHaveText('More contrast, +15 %.');
    const contrast = await canvasArtifact(page, testInfo, 'discard-contrast');
    expect(await readCcDocument(page)).toEqual(source);
    await page.locator('[data-ask-draft-bar="true"]').getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
    const composer = host.locator('[data-ask-composer="true"]');
    await composer.fill('undo that');
    await host.locator('form button[type="submit"]').click();
    await expect(host.locator('[data-ask-reply="true"]')).toHaveText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nothingToUndo);
    expect(await readCcDocument(page)).toEqual(source);
    await submitPublicAsk(page, 'more contrast');
    const cleanContrast = await canvasArtifact(page, testInfo, 'discard-clean-contrast');
    expect(cleanContrast.hash).toBe(contrast.hash);
    const kept = await keepPublicAsk(page, 1);
    expect(kept.layers.flatMap(layer => layer.effects).map(effect => effect.type)).toEqual(['brightness-contrast']);
    await attachCpEvidence(testInfo, 'discard-means.json', JSON.stringify({ viewport, original: mean(original.pixels), warmer: mean(warm.pixels), contrast: mean(contrast.pixels), cleanContrast: mean(cleanContrast.pixels) }), 'application/json');
  });
}

test('Ask drafts a named recipe or a look together with its finishing operation', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'Ask combinations');
  const host = await openPublicAsk(page);
  for (const [request, reply, effects] of [
    ['noir with vignette', 'Noir, with a vignette.', ['curves', 'brightness-contrast', 'vibrance', 'vignette']],
    ['golden hour with grain', 'Golden hour, with grain.', ['exposure', 'color-temperature', 'vibrance', 'film-grain']],
  ] as const) {
    const beforeDraft = await readCcDocument(page);
    await submitPublicAsk(page, request);
    await expect(host.locator('[data-ask-reply="true"]')).toHaveText(reply);
    expect(await readCcDocument(page)).toEqual(beforeDraft);
    await canvasArtifact(page, testInfo, request.replaceAll(' ', '-'));
    const kept = await keepPublicAsk(page, 1);
    expect(kept.layers.flatMap(layer => layer.effects).map(effect => effect.type)).toEqual(effects);
    await host.locator('[data-ask-kept-undo="true"]').click();
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
    expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(source));
    const restoredBar = page.locator('[data-ask-draft-bar="true"]');
    await expect(restoredBar).toBeVisible();
    await restoredBar.getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
    await expect(restoredBar).toHaveCount(0);
  }
});


async function importAskRamp(page: Page, balanced: boolean, shadows = false) {
  const { PNG } = await import('pngjs');
  const image = new PNG({ width: 800, height: 500 });
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) {
    const level = shadows ? x % 10 === 0 ? 0 : 128 : Math.round(15 + (balanced ? 220 : 85) * x / (image.width - 1));
    image.data.set([level, level, level, 255], (y * image.width + x) * 4);
  }
  const transfer = await page.evaluateHandle(bytes => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(bytes)], 'ask-ramp.png', { type: 'image/png' }));
    return data;
  }, Array.from(PNG.sync.write(image)));
  try { await page.locator('#canvas-workspace').dispatchEvent('drop', { dataTransfer: transfer }); }
  finally { await transfer.dispose(); }
  await expect.poll(async () => (await readCcDocument(page))?.width).toBe(image.width);
}

test('Ask look tile labels remain complete at phone widths', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openFreshEditor(page);
  await importAskRamp(page, false);
  const host = await openPublicAsk(page);
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 812 });
    const tiles = host.locator('[data-ask-starter-tile]');
    await expect(tiles.first()).toBeVisible();
    await expect.poll(() => tiles.evaluateAll(elements => elements.flatMap(element => {
      const caption = element.lastElementChild as HTMLElement;
      return caption.scrollWidth > caption.clientWidth || caption.scrollHeight > caption.clientHeight
        ? [caption.textContent] : [];
    }))).toEqual([]);
    await expect(host.getByRole('textbox')).toBeInViewport({ ratio: 1 });
  }
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Ask selected starting points fit and draft on one click at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    await importAskRamp(page, false);
    const source = await readCcDocument(page);
    const host = await openPublicAsk(page);
    const starters = host.locator('[data-ask-starters]');
    const chips = starters.locator('[data-ask-starter]');
    await expect(starters.locator('[data-ask-starter-tiles]:not([data-ask-starter-tiles="more-moods"]) [data-ask-starter-thumb]:not([data-ask-starter-thumb="ready"])')).toHaveCount(0);
    const selectedTiles = starters.locator('[data-ask-starter-tiles="recommended"] button');
    await expect(selectedTiles.first()).toBeVisible();
    expect(await selectedTiles.count()).toBeLessThanOrEqual(3);
    expect(ASK_STARTERS.map(starter => starter.label)).toContain(await selectedTiles.first().innerText());
    // The ramp has no subject: the three subject-and-background starters stay reachable but unavailable, and
    // carry no preview. That verdict arrives after the whole-photo tiles, so it is the signal to wait on.
    const backgroundTiles = host.getByRole('group', { name: ASK_COPY.subjectBackground }).locator('[data-ask-starter-tile="background"]');
    await expect(backgroundTiles).toHaveCount(ASK_SUBJECT_STARTERS.length);
    await expect(backgroundTiles.and(host.locator('[aria-disabled="true"]'))).toHaveCount(ASK_SUBJECT_STARTERS.length);
    await expect(starters.locator('[data-ask-starter-split]:visible')).toHaveCount(await starters.locator('[data-ask-starter-tile]:visible:not([aria-disabled="true"])').count());
    const layout = await host.locator('[data-ask-experience]').evaluate(element => ({
      height: element.clientHeight, scrollHeight: element.scrollHeight, width: element.getBoundingClientRect().width,
      composerBottom: element.querySelector('textarea')!.getBoundingClientRect().bottom,
      headerBottom: element.querySelector('[data-ask-header-band]')!.getBoundingClientRect().bottom,
      startersTop: element.querySelector('[data-ask-starters]')!.getBoundingClientRect().top,
      bodyHeight: element.querySelector('[data-ask-conversation-scroll]')!.clientHeight,
      bodyScrollHeight: element.querySelector('[data-ask-conversation-scroll]')!.scrollHeight,
      chipHeights: [...element.querySelectorAll<HTMLElement>('[data-ask-starter]')].filter(chip => !chip.closest('details')).map(chip => chip.getBoundingClientRect().height),
    }));
    expect(layout.scrollHeight).toBeLessThanOrEqual(layout.height);
    expect(layout.bodyScrollHeight).toBeLessThanOrEqual(layout.bodyHeight);
    expect(layout.startersTop - layout.headerBottom).toBeLessThanOrEqual(12);
    expect(layout.width).toBeGreaterThanOrEqual(359);
    expect(Math.min(...layout.chipHeights)).toBeGreaterThanOrEqual(24);
    await expect(host.getByText(ASK_COPY.firstScreen, { exact: true })).toBeVisible();
    await expect(host.getByRole('group', { name: ASK_COPY.withEngine })).toHaveCount(0);
    expect(layout.composerBottom).toBeLessThan(viewport.height);
    await chips.first().focus();
    const visibleLabels = await starters.locator('button, summary').evaluateAll(elements => elements
      .filter(element => !element.closest('details') || element.tagName === 'SUMMARY')
      .map(element => element.textContent));
    for (let index = 0; index < visibleLabels.length; index += 1) {
      await expect(page.locator(':focus')).toHaveText(visibleLabels[index]!);
      if (index + 1 < visibleLabels.length) await page.keyboard.press('Tab');
    }
    await attachCpEvidence(testInfo, 'starting-points.png', await page.screenshot(), 'image/png');
    const started = Date.now();
    await chips.first().click();
    await expect(page.locator('[data-ask-draft-bar]')).toBeVisible();
    const draftMilliseconds = Date.now() - started;
    await expect(host.locator('[data-ask-reply]')).not.toBeEmpty();
    expect(await readCcDocument(page)).toEqual(source);
    await expect(starters).toHaveCount(0);
    await expect(page.locator('[data-ask-keep="bar"]')).toBeEnabled();
    await expect(host.getByText(ASK_COPY.followUpHint, { exact: true })).toBeVisible();
    await attachCpEvidence(testInfo, 'enhance-draft.png', await page.screenshot(), 'image/png');
    await attachCpEvidence(testInfo, 'starting-points-layout.json', JSON.stringify({ viewport, layout, draftMilliseconds }), 'application/json');
  });

  test(`Ask introduces selected-area starting points at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    await importAskRamp(page, false);
    const host = await openPublicAsk(page);
    const geometry = await page.evaluate(async () => {
      const state = (await import('/src/state/editorStore.ts')).useEditorStore.getState();
      const bounds = document.getElementById('canvas-workspace')!.getBoundingClientRect();
      return { x: bounds.x + state.viewport.panX, y: bounds.y + state.viewport.panY,
        width: state.document!.width * state.viewport.zoom, height: state.document!.height * state.viewport.zoom };
    });
    await page.getByRole('button', { name: 'Marquee tool, shortcut M', exact: true }).click();
    await page.mouse.move(geometry.x + geometry.width / 3, geometry.y);
    await page.mouse.down();
    await page.mouse.move(geometry.x + geometry.width * 2 / 3, geometry.y + geometry.height, { steps: 8 });
    await page.mouse.up();
    await expect(host.getByText(ASK_COPY.areaStarters, { exact: true })).toBeVisible();
    await expect(host.getByText(ASK_COPY.firstScreen, { exact: true })).toHaveCount(0);
    await expect(host.getByRole('group', { name: ASK_COPY.subjectBackground })).toHaveCount(0);
    await expect(host.getByRole('group', { name: ASK_COPY.withEngine })).toHaveCount(0);
    const scroll = await host.locator('[data-ask-conversation-scroll]').evaluate(element => ({ height: element.clientHeight, scrollHeight: element.scrollHeight }));
    expect(scroll.scrollHeight).toBeLessThanOrEqual(scroll.height);
    await attachCpEvidence(testInfo, 'selected-area-starting-points.png', await page.screenshot(), 'image/png');
  });
}

test('Ask keeps starting points after a balanced reply without creating History', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFreshEditor(page);
  await importAskRamp(page, true);
  const source = await readCcDocument(page);
  const host = await openPublicAsk(page);
  await expect(host.locator('[data-ask-starter-tiles]:not([data-ask-starter-tiles="more-moods"]) [data-ask-starter-thumb]:not([data-ask-starter-thumb="ready"])')).toHaveCount(0);
  await expect(host.getByRole('button', { name: ASK_STARTERS[0]!.label, exact: true })).toHaveCount(0);
  await host.locator('[data-ask-composer]').fill(ASK_STARTERS[0]!.text);
  await host.locator('form button[type="submit"]').click();
  await expect(host.locator('[data-ask-reply]')).toHaveText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedPhoto);
  await expect(host.locator('[data-ask-starters]')).toBeVisible();
  await expect(page.locator('[data-ask-draft-bar]')).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(source);
  await attachCpEvidence(testInfo, 'balanced-with-starting-points.png', await page.screenshot(), 'image/png');
});

test('Ask auditions a starter and restores the photo without a request or History', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  await importAskRamp(page, false);
  const source = await readCcDocument(page);
  const host = await openPublicAsk(page);
  const original = await canvasArtifact(page, testInfo, 'starter-original');
  const recommendations = host.locator('[data-ask-starter-tiles="recommended"]');
  const selectedTiles = recommendations.getByRole('button');
  await expect(selectedTiles.first()).toBeVisible();
  await expect(recommendations.locator('[data-ask-starter-thumb]:not([data-ask-starter-thumb="ready"])')).toHaveCount(0);
  const labels = await selectedTiles.allTextContents();
  expect(labels.length).toBeGreaterThanOrEqual(2);
  for (const label of labels.slice(0, 2)) {
    const starter = ASK_STARTERS.find(starter => starter.label === label)!;
    const id = starter.id;
    await host.getByRole('button', { name: starter.label, exact: true }).hover();
    await expect.poll(async () => (await canvasArtifact(page, testInfo, `${id}-audition`)).hash).not.toBe(original.hash);
    expect(await readCcDocument(page)).toEqual(source);
    await expect(host.locator('[data-ask-reply]')).toHaveCount(0);
    await expect(page.locator('[data-ask-draft-bar]')).toHaveCount(0);
    await page.mouse.move(10, 10);
    await expect.poll(async () => (await canvasArtifact(page, testInfo, `${id}-restored`)).hash).toBe(original.hash);
    await host.getByRole('button', { name: starter.label, exact: true }).focus();
    await expect.poll(async () => (await canvasArtifact(page, testInfo, `${id}-focused`)).hash).not.toBe(original.hash);
    await host.getByRole('textbox').focus();
    await expect.poll(async () => (await canvasArtifact(page, testInfo, `${id}-blurred`)).hash).toBe(original.hash);
    expect(await readCcDocument(page)).toEqual(source);
  }
});

/** Compare the whole document at a fixed scale; Keep changes fitted framing. */
async function subjectCanvasArtifact(page: Page, testInfo: TestInfo, name: string, inset = 0) {
  const saved = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const saved = { viewport: state.viewport, viewportFollowsCanvas: state.viewportFollowsCanvas };
    state.setViewport({ zoom: 0.3, panX: 0, panY: 0 });
    return saved;
  });
  const style = await page.addStyleTag({ content: '[data-ask-draft-bar], [data-canvas-toast-stack], #canvas-workspace > canvas.pointer-events-none { visibility: hidden !important; }' });
  try {
    const box = await page.locator('#canvas-workspace').boundingBox();
    if (!box) throw new Error('The canvas has no layout box.');
    const geometry = await page.evaluate(async () => {
      const state = (await import('/src/state/editorStore.ts')).useEditorStore.getState();
      return { viewport: state.viewport, width: state.document!.width, height: state.document!.height };
    });
    const { viewport } = geometry;
    expect(geometry.width * viewport.zoom + 28).toBeLessThanOrEqual(box.width);
    expect(geometry.height * viewport.zoom + 24).toBeLessThanOrEqual(box.height);
    const clip = { x: box.x + viewport.panX + 28 + inset, y: box.y + viewport.panY + 24 + inset,
      width: geometry.width * viewport.zoom - 2 * inset, height: geometry.height * viewport.zoom - 2 * inset };
    const capture = async () => {
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const bytes = await page.screenshot({ clip, animations: 'disabled' });
      return { bytes, hash: createHash('sha256').update(PNG.sync.read(bytes).data).digest('hex') };
    };
    let artifact = await capture();
    let stable = 0;
    await expect.poll(async () => {
      const current = await capture();
      stable = current.hash === artifact.hash ? stable + 1 : 0;
      artifact = current;
      return stable;
    }).toBe(2);
    await attachCpEvidence(testInfo, `${name}.png`, artifact.bytes, 'image/png');
    return artifact;
  } finally {
    await style.evaluate(element => element.parentNode?.removeChild(element));
    await page.evaluate(async saved => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      useEditorStore.setState(saved);
      if (saved.viewportFollowsCanvas) useEditorStore.getState().fitToWindow();
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, saved);
  }
}

/** LiteRT writes informational backend diagnostics to stderr; retain them without calling them app errors. */
function subjectBrowserErrors(page: Page, testInfo: TestInfo) {
  const diagnostics: string[] = [], failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    const known = /^INFO: \[(?:environment|accelerator_registry|gpu_registry|cpu_registry|gpu_environment|compiled_model)\.(?:cc|h):\d+\] /u.test(text)
      || text === 'INFO: Created TensorFlow Lite XNNPACK delegate for CPU.'
      || /^WARNING: \[npu_registry\.cc:\d+\] NPU accelerator could not be loaded and registered: kLiteRtStatusErrorInvalidArgument\.$/u.test(text);
    (known ? diagnostics : failures).push(text);
  });
  return { async assertClean() {
    await attachCpEvidence(testInfo, 'local-model-diagnostics.json', JSON.stringify(diagnostics), 'application/json');
    expect(failures).toEqual([]);
  } };
}

async function installPortraitMaskFixture(page: Page) {
  if (process.env.ASK_PORTRAIT_REAL_MODEL === '1') return;
  await page.route(/\/subjectCutout\.ts(?:\?.*)?$/, route => route.fulfill({
    contentType: 'application/javascript',
    body: `import { createSubjectPortrait, downsampleSubjectAlpha } from '/src/lib/automation/agent/creativePartner/regions/subjectPortrait.testFixture.ts';
      import { refineSubjectCutout } from '/src/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement.ts';
      import { chooseMarketplaceCutout } from '/src/lib/marketplace/plainBackgroundCutout.ts';
      export async function computeSubjectCutout(pixels, signal, onInference = () => {}) {
        signal.throwIfAborted();
        globalThis.__askPortraitCutoutInferences = (globalThis.__askPortraitCutoutInferences ?? 0) + 1;
        onInference();
        if (pixels.width !== 1600 || pixels.height !== 1067) throw new Error('Unexpected portrait dimensions');
        const fixture = createSubjectPortrait(pixels.width, pixels.height);
        if (pixels.rgba.length !== fixture.rgba.length || pixels.rgba.some((value, i) => value !== fixture.rgba[i])) {
          throw new Error('Portrait mask does not match the source image');
        }
        const grid = { width: 256, height: Math.round(256 * pixels.height / pixels.width) };
        const alpha = downsampleSubjectAlpha(fixture, grid.width, grid.height);
        for (let i = 0; i < alpha.length; i++) alpha[i] = alpha[i] >= 140 ? 255 : 0;
        const nearest = Uint8Array.from({ length: pixels.width * pixels.height }, (_, i) => alpha[
          Math.min(grid.height - 1, Math.floor(Math.floor(i / pixels.width) * grid.height / pixels.height)) * grid.width
          + Math.min(grid.width - 1, Math.floor((i % pixels.width) * grid.width / pixels.width))]);
        const chosen = chooseMarketplaceCutout({ width: pixels.width, height: pixels.height, data: pixels.rgba }, nearest);
        if (chosen?.method !== 'portrait') throw new Error('Fixture mask failed cutout admission');
        return { ...chosen, alpha: refineSubjectCutout(pixels, alpha, grid) };
      }`,
  }));
}

async function portraitScreenshots(page: Page, testInfo: TestInfo, name: string) {
  const saved = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const previous = { viewport: state.viewport, viewportFollowsCanvas: state.viewportFollowsCanvas };
    state.fitToWindow();
    return previous;
  });
  try {
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await attachCpEvidence(testInfo, `${name}-fit.png`, await page.screenshot(), 'image/png');
    const box = await page.locator('#canvas-workspace').boundingBox();
    if (!box) throw new Error('The canvas has no layout box.');
    await page.evaluate(async ({ width, height }) => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      useEditorStore.getState().setViewport({ zoom: 1, panX: width / 2 - 560, panY: height / 2 - 320 });
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, box);
    await attachCpEvidence(testInfo, `${name}-hair-100.png`, await page.screenshot({ clip: {
      x: box.x + box.width / 2 - 200, y: box.y + box.height / 2 - 160, width: 400, height: 320,
    } }), 'image/png');
  } finally {
    await page.evaluate(async saved => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      useEditorStore.setState(saved);
      if (saved.viewportFollowsCanvas) useEditorStore.getState().fitToWindow();
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, saved);
  }
}

async function readPortraitDocument(page: Page) {
  return page.evaluate(async () => {
    const state = (await import('/src/state/editorStore.ts')).useEditorStore.getState();
    const document = state.document;
    if (!document) return null;
    const digest = async (data: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data)))).map(value => value.toString(16).padStart(2, '0')).join('');
    const layers = await Promise.all(document.layers.map(async layer => {
      const pixels = layer.type === 'raster' ? state.resourceBridge?.readLayerPixels?.(layer) : null;
      const mask = layer.hasMask ? state.resourceBridge?.readMaskPixels?.(layer) : null;
      return { id: layer.id, type: layer.type, parentId: layer.parentId, visible: layer.visible, locked: layer.locked,
        opacity: layer.opacity, blendMode: layer.blendMode, hasMask: layer.hasMask,
        effects: layer.effects.map(effect => ({ id: effect.id, type: effect.type, params: effect.params })),
        sourceWidth: pixels?.width ?? null, sourceHeight: pixels?.height ?? null,
        sourceHash: pixels ? await digest(pixels.data) : null,
        mask: mask ? { width: mask.width, height: mask.height, hash: await digest(mask.data) } : null };
    }));
    return { id: document.id, revision: document.revision, width: document.width, height: document.height,
      selection: document.selection !== null, undo: state.history.undoStack.length, redo: state.history.redoStack.length, layers };
  });
}

async function importAskPortrait(page: Page) {
  const { PNG } = await import('pngjs');
  const fixture = createSubjectPortrait(1600, 1067);
  const image = new PNG({ width: fixture.width, height: fixture.height });
  image.data.set(fixture.rgba);
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({
    name: 'ask-portrait.png', mimeType: 'image/png', buffer: PNG.sync.write(image),
  });
  await expect.poll(async () => (await readPortraitDocument(page))?.width).toBe(image.width);
  return (await readPortraitDocument(page))!;
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Ask blurs the background and keeps an editable draft at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const errors = subjectBrowserErrors(page, testInfo);
    await page.setViewportSize(viewport);
    await installPortraitMaskFixture(page);
    await openFreshEditor(page);
    const source = await importAskPortrait(page);
    const host = await openPublicAsk(page);
    await expect(host.getByRole('group', { name: ASK_COPY.subjectBackground })).toHaveCount(1);
    const original = await subjectCanvasArtifact(page, testInfo, 'background-original');
    // The transient frame and the live canvas can draw a different border around the photo.
    const photoInset = 32;
    const originalInterior = await subjectCanvasArtifact(page, testInfo, 'background-original-interior', photoInset);
    if (viewport.width === 1440) await portraitScreenshots(page, testInfo, 'portrait-original');
    // Subject-and-background starters have their own always-present group; they become available, with a preview,
    // once the idle cutout has found the subject.
    const blurStarter = ASK_SUBJECT_STARTERS.find(starter => starter.id === 'blur-background')!;
    const blurTile = host.getByRole('group', { name: ASK_COPY.subjectBackground })
      .getByRole('button', { name: blurStarter.label, exact: true });
    await expect(blurTile).toBeVisible({ timeout: 30_000 });
    await expect(blurTile).not.toHaveAttribute('aria-disabled', 'true');
    await expect(blurTile.locator('[data-ask-starter-thumb="ready"]')).toBeVisible();
    await expect(blurTile.locator('[data-ask-starter-split="true"]')).toBeVisible();
    await blurTile.scrollIntoViewIfNeeded();
    const inferencesBeforeClick = await page.evaluate(() => (globalThis as { __askPortraitCutoutInferences?: number }).__askPortraitCutoutInferences ?? 0);
    const started = Date.now();
    await blurTile.click();
    await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled({ timeout: 90_000 });
    const firstDraftMilliseconds = Date.now() - started;
    if (process.env.ASK_PORTRAIT_REAL_MODEL !== '1') {
      expect(inferencesBeforeClick).toBe(1);
      expect(await page.evaluate(() => (globalThis as { __askPortraitCutoutInferences?: number }).__askPortraitCutoutInferences ?? 0)).toBe(1);
    }
    expect(await readPortraitDocument(page)).toEqual(source);
    const first = await subjectCanvasArtifact(page, testInfo, 'background-draft');
    expect(first.hash).not.toBe(original.hash);
    if (viewport.width === 1440) await portraitScreenshots(page, testInfo, 'portrait-blur');
    await attachCpEvidence(testInfo, 'background-draft-screen.png', await page.screenshot(), 'image/png');
    const composer = host.locator('[data-ask-composer="true"]');
    await composer.fill('undo that');
    await composer.press('Enter');
    await expect(page.locator('[data-ask-draft-bar="true"]')).toContainText(ASK_COPY.samePhoto);
    await expect(page.locator('[data-ask-keep="bar"]')).toBeDisabled();
    expect(await readPortraitDocument(page)).toEqual(source);
    expect((await subjectCanvasArtifact(page, testInfo, 'background-draft-undo', photoInset)).hash).toBe(originalInterior.hash);
    await submitPublicAsk(page, 'blur the background');
    await submitPublicAsk(page, 'more');
    await expect(host.locator('[data-ask-reply="true"]')).toContainText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.scoped('background', '').trim());
    expect(await readPortraitDocument(page)).toEqual(source);
    await expect.poll(async () => (await subjectCanvasArtifact(page, testInfo, 'background-more-poll')).hash).not.toBe(first.hash);
    if (viewport.width === 1440) await portraitScreenshots(page, testInfo, 'portrait-more');
    await submitPublicAsk(page, 'less');
    await expect(host.locator('[data-ask-reply="true"]')).toContainText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.scoped('background', '').trim());
    await page.getByRole('button', { name: ASK_COPY.strengthUp, exact: true }).click();
    await expect(host.locator('[data-ask-reply="true"]')).toContainText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.scoped('background', '').trim());
    await expect(page.locator('[data-ask-keep="bar"]')).toBeEnabled();
    await subjectCanvasArtifact(page, testInfo, 'background-more');
    await host.getByRole('button', { name: ASK_COPY.keep, exact: true }).click();
    await expect.poll(async () => (await readPortraitDocument(page))?.undo).toBe(source.undo + 1);
    const kept = (await readPortraitDocument(page))!;
    const maskedBlur = kept.layers.find(layer => layer.hasMask && layer.effects.some(effect => effect.type === 'gaussian-blur'));
    expect(maskedBlur?.mask).toBeTruthy();
    expect(maskedBlur?.effects.find(effect => effect.type === 'gaussian-blur')?.params.subjectSafeMask).toBe(true);
    expect((await subjectCanvasArtifact(page, testInfo, 'background-kept')).hash).not.toBe(original.hash);
    await host.locator('[data-ask-kept-undo="true"]').click();
    await expect.poll(async () => (await readPortraitDocument(page))?.undo).toBe(source.undo);
    const content = ({ revision: _revision, undo: _undo, redo: _redo, ...rest }: NonNullable<Awaited<ReturnType<typeof readPortraitDocument>>>) => rest;
    expect(content((await readPortraitDocument(page))!)).toEqual(content(source));
    expect((await subjectCanvasArtifact(page, testInfo, 'background-undo')).hash).toBe(original.hash);
    const undone = await readPortraitDocument(page);
    const again = Date.now();
    await host.locator('[data-ask-composer="true"]').fill('blur the background');
    await host.locator('form button[type="submit"]').click();
    await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled({ timeout: 90_000 });
    const secondDraftMilliseconds = Date.now() - again;
    expect(await readPortraitDocument(page)).toEqual(undone);
    if (viewport.width === 1440) {
      await page.locator('[data-ask-draft-bar="true"]').getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
      for (const [request, name] of [['darken the background', 'portrait-darken'], ['colour pop', 'portrait-colour-pop']] as const) {
        await submitPublicAsk(page, request);
        await expect(page.locator('[data-ask-keep="bar"]')).toBeEnabled({ timeout: 90_000 });
        expect(await readPortraitDocument(page)).toEqual(undone);
        await portraitScreenshots(page, testInfo, name);
        await page.locator('[data-ask-draft-bar="true"]').getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
      }
    }
    await attachCpEvidence(testInfo, 'background-timing.json', JSON.stringify({ viewport, firstDraftMilliseconds, secondDraftMilliseconds }), 'application/json');
    await errors.assertClean();
  });
}


test('Enhance is absent when the selected area needs an unsupported regional tone correction', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFreshEditor(page);
  await importAskRamp(page, false, true);
  const host = await openPublicAsk(page);
  const box = await page.evaluate(async () => {
    const state = (await import('/src/state/editorStore.ts')).useEditorStore.getState();
    const bounds = document.getElementById('canvas-workspace')!.getBoundingClientRect();
    return { x: bounds.x + state.viewport.panX, y: bounds.y + state.viewport.panY,
      width: state.document!.width * state.viewport.zoom, height: state.document!.height * state.viewport.zoom };
  });
  await page.getByRole('button', { name: 'Marquee tool, shortcut M', exact: true }).click();
  await page.mouse.move(box.x + box.width / 3, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 2 / 3, box.y + box.height, { steps: 8 });
  await page.mouse.up();
  await expect(host.getByText(ASK_COPY.areaStarters, { exact: true })).toBeVisible();
  await expect(host.getByRole('button', { name: ASK_STARTERS[0]!.label, exact: true })).toHaveCount(0);
  const historyBefore = (await readCcDocument(page))!.undo;
  const brighter = ASK_STARTERS.find(starter => starter.id === 'brighter')!;
  await host.getByRole('button', { name: brighter.label, exact: true }).click();
  await expect(host.getByRole('button', { name: ASK_COPY.keepToSelectedArea, exact: true })).toBeVisible();
  expect((await readCcDocument(page))?.undo).toBe(historyBefore);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Ask opens focused with a photo and remembers a real close at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await openFreshEditor(page, { showAskOnPhotoOpen: true });
    await page.evaluate(async () => {
      const { Compositor } = await import('/src/engine/Compositor.ts');
      const original = Compositor.prototype.captureCompositeSample;
      const observations = {
        askReadbacks: 0,
        framesBehindHub: 0,
        frames: [] as { zoom: number; panX: number; panY: number; width: number }[],
        canvasSizes: [] as unknown[],
      };
      Object.assign(window, { askPhotoOpenObservations: observations });
      Compositor.prototype.captureCompositeSample = function (...args) {
        if (new Error().stack?.includes('creativePartnerPhotoStatistics')) observations.askReadbacks++;
        return original.apply(this, args);
      };
      const render = Compositor.prototype.render;
      Compositor.prototype.render = function (document, currentViewport, size) {
        render.call(this, document, currentViewport, size);
        // The Project Hub is an opaque layer over the canvas until the editor's layout exists. A composite made under
        // it is counted, not compared: the promise is that the photo a person can see never changes framing.
        if (globalThis.document.getElementById('project-hub')) observations.framesBehindHub++;
        else {
          observations.frames.push({ ...currentViewport, width: size.width });
          observations.canvasSizes.push(size);
        }
      };
    });
    await openCpFixtureAsDocument(page, 'Automatic Ask');
    const host = page.locator('[data-creative-partner-host="true"]');
    const composer = host.locator('[data-ask-composer="true"]');
    await expect(composer).toBeVisible();
    await expect(page.locator('#editor-panel-dock')).toBeVisible();
    await expect(composer).toBeFocused();
    await expect(host.locator('[data-ask-starters]')).toBeVisible();
    expect((await readCcDocument(page))?.undo).toBe(0);
    const observation = await page.evaluate(async () => {
      await new Promise<void>(resolve => {
        let remaining = 30;
        const frame = () => { if (--remaining === 0) resolve(); else requestAnimationFrame(frame); };
        requestAnimationFrame(frame);
      });
      return (window as unknown as { askPhotoOpenObservations: { askReadbacks: number; framesBehindHub: number; frames: { zoom: number; panX: number; panY: number; width: number }[] } }).askPhotoOpenObservations;
    });
    expect(observation.askReadbacks).toBe(0);
    expect(observation.frames.length).toBeGreaterThan(0);
    await attachCpEvidence(testInfo, 'automatic-photo-first-frames.json', JSON.stringify(observation), 'application/json');
    expect(new Set(observation.frames.map(frame => JSON.stringify(frame))).size).toBe(1);
    await attachCpEvidence(testInfo, 'automatic-photo-first-screen.png', await page.screenshot(), 'image/png');
    await host.getByRole('button', { name: ASK_COPY.close, exact: true }).click();
    await expect(composer).toBeHidden();
    await expect(page.locator('#editor-panel-dock')).toBeVisible();
    await openCpFixtureAsDocument(page, 'Closed preference');
    await expect(composer).toBeHidden();
    await openPublicAsk(page);
    await expect(composer).toBeFocused();
    await openCpFixtureAsDocument(page, 'Manually reopened preference');
    await expect(composer).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('gimpshop:showAskOnPhotoOpen'))).toBe('true');
  });
}

test('closing Ask retains the labelled unkept draft and reopens the same review', async ({ page }) => {
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'Retained close draft');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await host.getByRole('button', { name: ASK_COPY.close, exact: true }).click();
  await expect(host.locator('[data-ask-composer]')).toBeHidden();
  await expect(page.locator('[data-ask-draft-bar]')).toBeVisible();
  expect(await readCcDocument(page)).toEqual(original);
  await openPublicAsk(page);
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(original);
});

const askReviewViewports = [{ width: 1440, height: 900 }, { width: 1280, height: 720 }] as const;

async function openAskTestPhoto(page: Page, name: string, image: PNG) {
  const prior = (await readCcDocument(page))?.id;
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({
    name: name + '.png', mimeType: 'image/png', buffer: PNG.sync.write(image),
  });
  await expect.poll(async () => {
    const photo = await readCcDocument(page);
    return photo && photo.id !== prior ? [photo.width, photo.height, photo.undo, photo.layers.length] : null;
  }).toEqual([image.width, image.height, 0, 1]);
  return (await readCcDocument(page))!;
}

function productCutout() {
  const image = new PNG({ width: 192, height: 320 });
  for (let y = 12; y < 308; y++) {
    for (let x = 23; x < 169; x++) {
      const edge = x === 23 || x === 168 || y === 12 || y === 307;
      const panel = x < 100 ? [58, 103, 127] : [72, 121, 145];
      image.data.set([...panel, edge ? 96 : 255], (y * image.width + x) * 4);
    }
  }
  return image;
}

async function askWords(page: Page, words: string) {
  const composer = page.locator('[data-ask-composer="true"]');
  await composer.fill(words);
  await composer.press('Enter');
  await expect(composer).toHaveValue('');
}

async function menuUndoAsk(page: Page) {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo / }).click();
}

async function expectExactAskUndo(page: Page, source: NonNullable<Awaited<ReturnType<typeof readCcDocument>>>) {
  await expect.poll(async () => {
    const photo = await readCcDocument(page);
    return photo ? { undo: photo.undo, content: cpDocumentContent(photo) } : null;
  }).toEqual({ undo: source.undo, content: cpDocumentContent(source) });
}

async function selectAskPhoto(page: Page, name: string) {
  const tab = page.getByRole('tab').filter({ has: page.getByText(name, { exact: true }) });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('nav[data-document-tabs-busy]')).toHaveAttribute('data-document-tabs-busy', 'false');
}

for (const viewport of askReviewViewports) {
  test(`Ask switches between fit and crop and resumes after exact Undo at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    const source = await openAskTestPhoto(page, 'Tall product', productCutout());
    const host = await openPublicAsk(page);
    const crop = page.locator('[data-ask-crop-frame="true"]');

    await submitPublicAsk(page, 'crop to square');
    await expect(host.getByText(ASK_CROP_DRAFT_COPY.clipsProduct, { exact: true })).toBeVisible();
    const previousY = await crop.getAttribute('data-ask-crop-y');
    await crop.press('ArrowDown');
    await expect(crop).not.toHaveAttribute('data-ask-crop-y', previousY!);
    const nudgedY = await crop.getAttribute('data-ask-crop-y');
    await host.getByRole('button', { name: ASK_CROP_DRAFT_COPY['fit-whole-product'], exact: true }).click();
    await expect(crop).toHaveCount(0);
    await host.getByRole('button', { name: ASK_CROP_DRAFT_COPY['crop-instead'], exact: true }).click();
    await expect(crop).toHaveAttribute('data-ask-crop-y', nudgedY!);
    await host.getByRole('button', { name: ASK_CROP_DRAFT_COPY['fit-whole-product'], exact: true }).click();
    const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
    await expect(keep).toBeEnabled();
    expect(await readCcDocument(page)).toEqual(source);
    await attachCpEvidence(testInfo, 'fit-whole-product.png', await page.screenshot(), 'image/png');
    const fitted = await keepPublicAsk(page, 1);
    expect([fitted.width, fitted.height]).toEqual([320, 320]);

    await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await expectExactAskUndo(page, source);
    await expect(host.getByRole('button', { name: ASK_COPY.reconcile, exact: true })).toHaveCount(0);
    await submitPublicAsk(page, 'crop to square');
    expect((await readCcDocument(page))?.undo).toBe(0);
    const cropped = await keepPublicAsk(page, 1);
    expect([cropped.width, cropped.height]).toEqual([192, 192]);
    await menuUndoAsk(page);
    await expectExactAskUndo(page, source);

    await submitPublicAsk(page, 'extend to square');
    expect((await readCcDocument(page))?.undo).toBe(0);
    await keepPublicAsk(page, 1);
    await page.locator('[data-ask-kept-undo="true"]').click();
    await expectExactAskUndo(page, source);
    await submitPublicAsk(page, 'make the background pure white');
    await expectExactAskUndo(page, source);
  });

  test(`Ask parks a photo draft behind set review and keeps only the focused tile at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    await openAskTestPhoto(page, 'Locker A', productCutout());
    const source = await openAskTestPhoto(page, 'Locker B', productCutout());
    const host = await openPublicAsk(page);
    await submitPublicAsk(page, 'extend to square');
    const draft = page.locator('[data-ask-full-draft-name]');
    const priorName = await draft.textContent();

    await askWords(page, 'make all open photos consistent on a pure white background');
    const review = page.locator('[data-ask-set-review="true"]');
    const all = review.getByRole('button', { name: ASK_SET_REVIEW_COPY.keepAll(2), exact: true });
    const outcome = { total: 2, drafts: 2, eligible: 2, edgeChecks: 0, subjectChoices: 0, scenes: 0,
      skipped: 0, kept: 0, unchanged: 0, unavailable: 0 };
    await expect(all).toBeEnabled();
    await expect(review.getByRole('heading', { name: ASK_SET_REVIEW_COPY.title, exact: true })).toBeVisible();
    await expect(review.locator('[data-ask-set-photo-count]')).toHaveText(ASK_SET_REVIEW_COPY.photoCount(2));
    await expect(review.locator('header').getByRole('status')).toHaveText(ASK_SET_REVIEW_COPY.outcomeCounts(outcome));
    await expect(host.locator('[data-ask-reply]')).toHaveText(
      ASK_SET_REVIEW_COPY.replyPreparedSet(outcome, ASK_SET_REVIEW_COPY.toneKeptNoPeersCount(2)),
    );
    await expect(page.locator('[data-ask-keep]')).toHaveCount(0);
    expect(await readCcDocument(page)).toEqual(source);
    const toolbarLayout = await review.locator('[data-ask-set-toolbar]').evaluate(toolbar => {
      const tops = Array.from(toolbar.children, child => child.getBoundingClientRect().top);
      return { overflow: toolbar.scrollWidth - toolbar.clientWidth,
        rows: new Set(tops.map(top => tops.find(candidate => Math.abs(top - candidate) < 4))).size };
    });
    expect(toolbarLayout.overflow).toBe(0);
    expect(toolbarLayout.rows).toBeLessThanOrEqual(2);
    await attachCpEvidence(testInfo, 'set-review.png', await page.screenshot(), 'image/png');
    await review.getByRole('button', { name: ASK_SET_REVIEW_COPY.closeSurface, exact: true }).click();
    await expect(draft).toHaveText(priorName!);
    await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
    expect(await readCcDocument(page)).toEqual(source);

    await askWords(page, 'make all open photos consistent on a pure white background');
    await expect(all).toBeEnabled();
    const sourceTile = review.locator('article[data-ask-set-tile="2"]');
    const firstTile = review.locator('article[data-ask-set-tile="1"]');
    await sourceTile.locator('[data-ask-set-keep]').press('k');
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
    await expect(sourceTile.locator('[data-ask-set-undo]')).toBeEnabled();
    await expect(firstTile.locator('[data-ask-set-undo]')).toHaveCount(0);
    await sourceTile.locator('[data-ask-set-undo]').click();
    await expectExactAskUndo(page, source);
  });
}

test('Ask binds reuse to the visible source and Keep All gives each tab its own exact Undo', async ({ page }) => {
  await page.setViewportSize(askReviewViewports[0]);
  await openFreshEditor(page);
  const first = await openCpFixtureAsDocument(page, 'Source photo');
  const second = await openCpFixtureAsDocument(page, 'Target photo');
  const third = await openCpFixtureAsDocument(page, 'Third photo');
  const host = await openPublicAsk(page);
  const batch = host.locator('[data-ask-open-photo-drafts]');
  await selectAskPhoto(page, 'Source photo');
  await submitPublicAsk(page, 'make it sharper');
  await page.locator('[data-ask-draft-bar]').getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
  await askWords(page, 'do the same to the next photo');
  await expect(host.getByRole('status').getByText(ASK_DOCUMENT_COPY.noEditToRepeat, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(first);

  await submitPublicAsk(page, 'make it warmer');
  await keepPublicAsk(page, 1);
  await askWords(page, 'do the same to the next photo');
  await expect(batch).toContainText(ASK_DOCUMENT_COPY.nextPhotoDrafted('Target photo', 'Source photo'));
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(second);

  await selectAskPhoto(page, 'Source photo');
  await menuUndoAsk(page);
  await expectExactAskUndo(page, first);
  await selectAskPhoto(page, 'Target photo');
  await page.locator('[data-ask-draft-bar]').getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
  await askWords(page, 'do the same here');
  await expect(host.getByText(ASK_DOCUMENT_COPY.noEditToRepeat, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(second);

  await submitPublicAsk(page, 'make it cooler');
  await askWords(page, 'apply this to all open photos');
  const keepAll = batch.getByRole('button', { name: ASK_DOCUMENT_COPY.keepAll, exact: true });
  await expect(batch).toContainText(ASK_DOCUMENT_COPY.batchReady(3, 'Target photo'));
  await expect(keepAll).toBeEnabled();
  const previewHistory = await page.evaluate(async () => {
    const { useDocumentTabsStore } = await import('/src/state/documentTabsStore.ts');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { tabs, activeTabId } = useDocumentTabsStore.getState();
    return tabs.filter(tab => tab.kind === 'document').map(tab => tab.id === activeTabId
      ? useEditorStore.getState().history.undoStack.length : tab.session?.history.undoStack.length);
  });
  expect(previewHistory).toEqual([0, 0, 0]);
  await keepAll.click();
  await expect(batch).toContainText(ASK_DOCUMENT_COPY.batchKept(3));
  for (const [name, before] of [['Source photo', first], ['Target photo', second], ['Third photo', third]] as const) {
    await selectAskPhoto(page, name);
    const kept = (await readCcDocument(page))!;
    expect(kept.undo).toBe(1);
    expect(kept.layers.flatMap(layer => layer.effects).map(effect => effect.type)).toEqual(['color-temperature']);
    await menuUndoAsk(page);
    await expectExactAskUndo(page, before);
  }
});

test('Ask recovers the verified shadow draft when the next candidate cannot render', async ({ page }, testInfo) => {
  await page.setViewportSize(askReviewViewports[0]);
  await openFreshEditor(page);
  const source = await openAskTestPhoto(page, 'Shadow product', productCutout());
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'add a soft floor shadow');
  const draft = page.locator('[data-ask-full-draft-name]');
  const summary = await draft.textContent();
  const before = await canvasArtifact(page, testInfo, 'before-replacement');
  const injectFailure = () => page.evaluate(async () => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const original = Compositor.prototype.installLayerPixelsChecked;
    const probe = window as typeof window & { rejectedCandidate?: boolean; restoreCandidateProbe?: () => void };
    probe.restoreCandidateProbe = () => { Compositor.prototype.installLayerPixelsChecked = original; };
    Compositor.prototype.installLayerPixelsChecked = function (layer, ...args) {
      if (layer.id.startsWith('cp-subject-frame-preview-') && !probe.rejectedCandidate) {
        probe.rejectedCandidate = true;
        return false;
      }
      return original.call(this, layer, ...args);
    };
  });
  await injectFailure();
  try {
    await askWords(page, 'make the background pure white');
    await expect(host.locator('[data-ask-reply]')).toHaveText(ASK_COPY.previousDraftStillReady);
    expect(await page.evaluate(() => (window as typeof window & { rejectedCandidate?: boolean }).rejectedCandidate)).toBe(true);
  } finally {
    await page.evaluate(() => (window as typeof window & { restoreCandidateProbe?: () => void }).restoreCandidateProbe?.());
  }
  await expect(draft).toHaveText(summary!);
  expect((await canvasArtifact(page, testInfo, 'retained-shadow')).hash).toBe(before.hash);
  expect(await readCcDocument(page)).toEqual(source);
  await keepPublicAsk(page, 1);
  await page.locator('[data-ask-kept-undo="true"]').click();
  await expectExactAskUndo(page, source);
});

test('Ask explains the retouch target, selects each tool and preserves a separate draft', async ({ page }, testInfo) => {
  await page.setViewportSize(askReviewViewports[1]);
  await page.route('http://127.0.0.1:48732/**', route => route.abort());
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'Retouch surface');
  const host = await openPublicAsk(page);
  const tools = host.locator('[data-ask-editor-tools]');
  const tool = (name: string) => tools.getByRole('button', { name, exact: true });
  const activeTool = () => page.evaluate(() => window.gimpshopAutomation!.getStatus().activeTool);
  const declined = (target: string) => `${ASK_COPY.markRemovalDeclined(target)} ${ASK_COPY.retouchTools(target, false)}`;

  await askWords(page, 'remove the red promotional text');
  await expect(host.locator('[data-ask-reply]')).toHaveText(declined('text'));
  await expect(tool('Healing Brush')).toBeEnabled();
  await expect(tool('Clone')).toBeEnabled();
  await tool('Healing Brush').click();
  await expect.poll(activeTool).toBe('heal');
  await expect(host.locator('[data-engine-setup]')).toHaveCount(0);
  await expect(host.locator('[data-ask-composer]')).toHaveValue('');
  expect(await readCcDocument(page)).toEqual(source);

  await askWords(page, 'remove the logo in the corner');
  await expect(host.locator('[data-ask-reply]')).toHaveText(declined('logo'));
  await expect(tool('Healing Brush')).toBeEnabled();
  await tool('Clone').click();
  await expect.poll(activeTool).toBe('clone');
  expect(await readCcDocument(page)).toEqual(source);

  await submitPublicAsk(page, 'make it sharper');
  const draft = page.locator('[data-ask-full-draft-name]');
  const summary = await draft.textContent();
  await askWords(page, 'remove the logo in the corner');
  await expect(host.locator('[data-ask-reply]')).toHaveText(declined('logo'));
  await expect(tool('Healing Brush')).toBeEnabled();
  await expect(tool('Clone')).toBeEnabled();
  await expect(draft).toHaveText(summary!);
  expect(await readCcDocument(page)).toEqual(source);
  await attachCpEvidence(testInfo, 'retouch-with-sharpen-draft.png', await page.screenshot(), 'image/png');
  await keepPublicAsk(page, 1);
  const undo = page.locator('[data-ask-kept-undo="true"]');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expectExactAskUndo(page, source);
});

test('Ask drafts a detached corner logo removal and keeps one editable repair', async ({ page }) => {
  await page.setViewportSize(askReviewViewports[0]);
  await openFreshEditor(page);
  const photo = colourTestPhoto((x, y) => {
    if (x >= 120 && x < 300 && y >= 40 && y < 256) return [54, 74, 98];
    if (x >= 388 && x < 442 && y >= 288 && y < 302 && ((x - 388) % 11 < 3 || y % 6 < 2)) return [20, 20, 20];
    return [255, 255, 255];
  });
  const source = await openAskTestPhoto(page, 'Detached corner logo', photo);
  const host = await openPublicAsk(page);
  const keep = page.locator('[data-ask-keep="bar"]');
  await askWords(page, 'remove the logo');
  await expect(keep).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(source);
  await askWords(page, 'a bit more');
  await expect(keep).toBeEnabled();
  await expect(host.locator('[data-ask-reply]')).toHaveText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.markCleanupWider);
  expect(await readCcDocument(page)).toEqual(source);
  await askWords(page, 'undo that');
  await expect(keep).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(source);
  await askWords(page, 'keep it');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(source.undo + 1);
  const kept = await readCcDocument(page);
  expect(kept?.layers).toHaveLength(2);
  expect(kept?.layers[0]).toEqual(source.layers[0]);
  expect(kept?.layers[1]?.sourceWidth).toBeLessThan(100);
  await page.locator('[data-ask-kept-undo="true"]').click();
  await expectExactAskUndo(page, source);
  await expect(host.locator('[data-ask-reply]')).toHaveText(ASK_COPY.replyUndone);
  await expect(keep).toHaveCount(0);
});

function colourTestPhoto(colourAt: (x: number, y: number) => readonly number[]) {
  const image = new PNG({ width: 480, height: 320 });
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) image.data.set([...colourAt(x, y), 255], (y * image.width + x) * 4);
  }
  return image;
}

test('Ask offers the same Point diagnosis for both colour requests and limits the correction to that light', async ({ page }, testInfo) => {
  await page.setViewportSize(askReviewViewports[0]);
  await openFreshEditor(page);
  await openAskTestPhoto(page, 'Neutral card', colourTestPhoto(() => [140, 140, 140]));
  const source = await openAskTestPhoto(page, 'Two lighting areas',
    colourTestPhoto(x => x < 240 ? [132, 140, 150] : [150, 140, 132]));
  const host = await openPublicAsk(page);
  const reply = host.locator('[data-ask-reply]');
  const point = page.locator('[data-ask-area-surface="point"]');
  const mixed = CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pointForColourCast;

  await askWords(page, 'fix the colour cast');
  await expect(reply).toHaveText(mixed);
  await expect(point).toBeVisible();
  expect(await readCcDocument(page)).toEqual(source);
  await page.keyboard.press('Escape');
  await askWords(page, 'remove the colour cast');
  await expect(reply).toHaveText(mixed);
  await expect(point).toBeVisible();
  const position = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const rect = document.querySelector('#canvas-workspace')!.getBoundingClientRect();
    const { panX, panY, zoom } = state.viewport;
    return { x: rect.x + panX + state.document!.width * zoom * 0.22,
      y: rect.y + panY + state.document!.height * zoom * 0.5 };
  });
  await page.mouse.click(position.x, position.y);
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  await expect(host.getByRole('region', { name: ASK_COPY.remaining })).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(source);
  await attachCpEvidence(testInfo, 'point-colour-draft.png', await page.screenshot(), 'image/png');
  const kept = await keepPublicAsk(page, 1);
  expect(kept.layers.some(layer => layer.hasMask && layer.effects.some(effect => effect.type === 'color-temperature'))).toBe(true);
  const swatches = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const sample = useEditorStore.getState().resourceBridge!.captureCompositeSample(256)!;
    return [0.22, 0.78].map(x => {
      const index = 4 * (Math.floor(sample.height / 2) * sample.width + Math.floor(x * sample.width));
      return Array.from(sample.data.slice(index, index + 3));
    });
  });
  expect(swatches[0]).not.toEqual([132, 140, 150]);
  expect(swatches[1]).toEqual([150, 140, 132]);
  await page.locator('[data-ask-kept-undo="true"]').click();
  await expectExactAskUndo(page, source);
  await askWords(page, 'match this photo to the others');
  await expect(reply).toHaveText(ASK_COPY.matchNoPeers(null));
  await expectExactAskUndo(page, source);

  await selectAskPhoto(page, 'Neutral card');
  const neutral = (await readCcDocument(page))!;
  await askWords(page, 'remove the colour cast');
  await expect(reply).toHaveText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedColour);
  await expect(point).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(neutral);
  const cast = await openAskTestPhoto(page, 'Single cool cast', colourTestPhoto(() => [132, 140, 150]));
  await submitPublicAsk(page, 'fix the colour cast');
  expect(await readCcDocument(page)).toEqual(cast);
});
