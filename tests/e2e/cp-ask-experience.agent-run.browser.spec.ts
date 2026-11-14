import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { ASK_ANNOUNCEMENT_COPY, ASK_COPY, ASK_STARTERS, ASK_REFUSAL_COPY, askWithdrawLabel } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { REGION_REVIEW_COPY } from '@/ui/automation/agentRun/creative/partner/regions/regionCopy';
import { drawCcRegion, expectCcHitTarget, importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, cpCanvasArtifact as canvasArtifact, cpDocumentContent, cpIsAgentFamilyRequest, keepPublicAsk, openCpFixtureAsDocument, openPublicAsk, returnToAskFromEditorPanels, startMarkAreaFromOptions, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor, revealAskOptions } from './helpers';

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

test('CP18 public Ask: explicit second-photo admission recovers from a stale draft without publishing it', async ({ page }, testInfo) => {
  await openFreshEditor(page);
  const first = await importCcFixture(page, 'CP18 first source');
  const host = await openPublicAsk(page);
  await submitPublicAsk(page, 'Make it warmer');
  await host.locator('[data-ask-composer="true"]').fill('Make it brighter');
  const second = await openCpFixtureAsDocument(page, 'CP18 explicitly chosen second source');
  expect(second.id).not.toBe(first.id);
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeDisabled();
  await expect(host.locator('[data-ask-composer="true"]')).toHaveValue('Make it brighter');
  const reconcile = host.getByRole('button', { name: ASK_COPY.reconcile, exact: true });
  await expectCcHitTarget(reconcile);
  await reconcile.click();
  await expect(host.locator('form button[type="submit"]')).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(second);
  await submitPublicAsk(page, 'Make it brighter');
  expect(await readCcDocument(page)).toEqual(second);
  const kept = await keepPublicAsk(page, 1);
  expect(kept.id).toBe(second.id);
  expect(kept.layers[0]!.sourceHash).toBe(second.layers[0]!.sourceHash);
  expect(kept.layers.flatMap(layer => layer.effects).map(effect => effect.type)).toEqual(['exposure']);
  await attachCpEvidence(testInfo, 'source-switch-receipts.json', JSON.stringify({ first, second, kept }), 'application/json');
});

/**
 * R70, through the displayed UI. An unsupported request leaves a clause this workflow cannot
 * serve; CP1 §5 keeps it listed until the person withdraws it. The next, ordinary request must
 * still be its own complete checked draft — reviewed and kept directly — not a Partial Draft the
 * earlier sentence demoted, and keeping it must not withdraw the clause that is still outstanding.
 */
test('CP19 public Ask: an unmet clause from an earlier request never demotes the next one', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP19 carried unmet clause');
  const host = await openPublicAsk(page);
  const unsupported = 'Give it a vintage film look';
  const composer = host.locator('[data-ask-composer="true"]');
  const submit = host.locator('form button[type="submit"]');
  const remaining = host.getByRole('region', { name: ASK_COPY.remaining });

  await composer.fill(unsupported);
  await expectCcHitTarget(submit);
  await submit.click();
  await expect(host.getByText(ASK_REFUSAL_COPY.unsupported, { exact: true })).toBeVisible();
  await expect(remaining.getByText(unsupported, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(source);

  await composer.fill('Make it warmer');
  await submit.click();
  // The disposition of the new request: an ordinary keep review, not the partial decision the
  // carried clause used to force. The clause is still listed, because only withdrawal removes it.
  await expect(host.locator('[data-ask-decision="keep-review"]')).toBeVisible();
  await expect(host.locator('[data-ask-decision="partial"]')).toHaveCount(0);
  await expect(remaining.getByText(unsupported, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(source);

  // The Keep control is offered on the draft itself, under the complete draft's own label and
  // promise: the two Ask components now read the runtime's disposition instead of counting the
  // clauses on screen, so the carried clause no longer relabels this request's control.
  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled();
  // MAGIC1 A1: the complete draft's Keep carries no sentence in view; a partial one would say what it leaves.
  await expect(host.locator('[id$="-keep-reason"]')).not.toHaveText(ASK_COPY.keepPartialDetail);
  await expect(remaining.getByRole('heading', { name: ASK_COPY.remaining, exact: true })).toBeVisible();
  await expect(host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true })).toHaveCount(0);
  await expectCcHitTarget(keep);
  await keep.click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  const kept = (await readCcDocument(page))!;
  expect(kept.layers.flatMap(layer => layer.effects).map(effect => effect.type)).toEqual(['color-temperature']);
  expect(kept.layers[0]!.effects[0]!.params.temperature).toBeGreaterThan(0);
  expect(kept.layers[0]!.sourceHash).toBe(source.layers[0]!.sourceHash);
  // One reversible edit was kept — the announcement says kept, not partial — and the clause the
  // person never withdrew is still there to answer or withdraw.
  await expect(host.locator('[data-ask-decision="kept"]')).toHaveCount(1);
  await expect(host.getByRole('heading', { name: ASK_COPY.kept, exact: true })).toBeVisible();
  await expect(host.getByText(ASK_ANNOUNCEMENT_COPY.committed, { exact: true })).toHaveCount(1);
  await expect(remaining.getByText(unsupported, { exact: true })).toBeVisible();
  await expect(remaining.getByRole('heading', { name: ASK_COPY.remaining, exact: true })).toBeVisible();
  await attachCpEvidence(testInfo, 'carried-clause-receipts.json', JSON.stringify({ source, kept }), 'application/json');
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
    await composer.fill(wording);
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
test('CP19 public Ask: a request past the clause budget refuses in its own words', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CP19 clause budget');
  const host = await openPublicAsk(page);
  const composer = host.locator('[data-ask-composer="true"]');
  const submit = host.locator('form button[type="submit"]');
  const nineParts = ['make it warmer', 'brighten it', 'add a little clarity', 'increase contrast',
    'boost vibrance', 'make it sharper', 'reduce saturation', 'cool the shadows', 'blur it slightly'].join(' and ');

  await composer.fill(nineParts);
  await expectCcHitTarget(submit);
  await submit.click();
  await expect(host.getByText(ASK_REFUSAL_COPY['clause-budget'], { exact: true })).toBeVisible();
  // The resource limit is a different fact, and it is not what happened here.
  await expect(host.getByText(ASK_REFUSAL_COPY.capacity, { exact: true })).toHaveCount(0);
  // Nothing was interpreted, so nothing is listed as still to address, and the photo is untouched.
  await expect(host.getByRole('region', { name: ASK_COPY.remaining })).toHaveCount(0);
  await expect(host.getByText(nineParts, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(source);

  // The sentence names something a person can actually do, so this case does it.
  await composer.fill('Make it warmer and brighten it');
  await submit.click();
  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled();
  await expect(host.getByText(ASK_REFUSAL_COPY['clause-budget'], { exact: true })).toHaveCount(0);
  await expectCcHitTarget(keep);
  await keep.click();
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  const kept = (await readCcDocument(page))!;
  expect([...kept.layers.flatMap(layer => layer.effects).map(effect => effect.type)].sort()).toEqual(['color-temperature', 'exposure']);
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
  await importCcFixture(page, 'Ask selected area');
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
  await expect(host.getByRole('button', { name: ASK_STARTERS[0]!.label, exact: true })).toHaveCount(0);
  const brighter = ASK_STARTERS.find(starter => starter.id === 'brighter')!;
  await host.getByRole('button', { name: brighter.label, exact: true }).click();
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
    await expect(host.locator('[data-ask-reply="true"]')).toHaveText('Warmer, +48 %');
    const warm = await canvasArtifact(page, testInfo, 'discard-warm');
    expect(warm.hash).not.toBe(original.hash);
    await page.locator('[data-ask-draft-bar="true"]').getByRole('button', { name: ASK_COPY.discard, exact: true }).click();
    await expect(page.locator('[data-ask-draft-bar="true"]')).toHaveCount(0);
    expect((await canvasArtifact(page, testInfo, 'discard-restored')).hash).toBe(original.hash);
    await submitPublicAsk(page, 'more contrast');
    await expect(host.locator('[data-ask-reply="true"]')).toHaveText('More contrast, +15 %');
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
    ['noir with vignette', 'Noir, with a vignette', ['brightness-contrast', 'vibrance', 'vignette']],
    ['golden hour with grain', 'Golden hour, with grain', ['exposure', 'color-temperature', 'vibrance', 'film-grain']],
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
  }
});


async function importAskRamp(page: Page, balanced: boolean) {
  const { PNG } = await import('pngjs');
  const image = new PNG({ width: 800, height: 500 });
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) {
    const level = Math.round(15 + (balanced ? 220 : 85) * x / (image.width - 1));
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

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Ask starting points fit and Enhance drafts on one click at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    await importAskRamp(page, false);
    const source = await readCcDocument(page);
    const host = await openPublicAsk(page);
    const starters = host.locator('[data-ask-starters]');
    const chips = starters.locator('[data-ask-starter]');
    await expect(chips.first()).toHaveText(ASK_STARTERS[0]!.label);
    const layout = await host.locator('[data-ask-experience]').evaluate(element => ({
      height: element.clientHeight, scrollHeight: element.scrollHeight, width: element.getBoundingClientRect().width,
      composerBottom: element.querySelector('textarea')!.getBoundingClientRect().bottom,
    }));
    expect(layout.scrollHeight).toBeLessThanOrEqual(layout.height);
    expect(layout.composerBottom).toBeLessThan(viewport.height);
    await chips.first().focus();
    for (const starter of ASK_STARTERS) {
      await expect(page.locator(':focus')).toHaveText(starter.label);
      await page.keyboard.press('Tab');
    }
    await expect(page.locator(':focus')).toHaveText(ASK_COPY.moreMoods);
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
}

test('Ask keeps starting points after a balanced reply without creating History', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFreshEditor(page);
  await importAskRamp(page, true);
  const source = await readCcDocument(page);
  const host = await openPublicAsk(page);
  await host.getByRole('button', { name: ASK_STARTERS[0]!.label, exact: true }).click();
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
  const warmer = ASK_STARTERS.find(starter => starter.id === 'warmer')!;
  await host.getByRole('button', { name: warmer.label, exact: true }).hover();
  await expect.poll(async () => (await canvasArtifact(page, testInfo, 'starter-audition')).hash).not.toBe(original.hash);
  expect(await readCcDocument(page)).toEqual(source);
  await expect(host.locator('[data-ask-reply]')).toHaveCount(0);
  await expect(page.locator('[data-ask-draft-bar]')).toHaveCount(0);
  await page.mouse.move(10, 10);
  await expect.poll(async () => (await canvasArtifact(page, testInfo, 'starter-restored')).hash).toBe(original.hash);
  expect(await readCcDocument(page)).toEqual(source);
});

/** Compare the whole document at a fixed scale; Keep changes fitted framing. */
async function subjectCanvasArtifact(page: Page, testInfo: TestInfo, name: string) {
  const saved = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const saved = { viewport: state.viewport, viewportFollowsCanvas: state.viewportFollowsCanvas };
    state.setViewport({ zoom: 0.5, panX: 0, panY: 0 });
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
    const clip = { x: box.x + viewport.panX, y: box.y + viewport.panY,
      width: geometry.width * viewport.zoom, height: geometry.height * viewport.zoom };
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

async function importAskPortrait(page: Page) {
  const { PNG } = await import('pngjs');
  const image = new PNG({ width: 640, height: 480 });
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) {
    const head = ((x - 320) / 72) ** 2 + ((y - 160) / 94) ** 2 < 1;
    const body = ((x - 320) / 150) ** 2 + ((y - 330) / 130) ** 2 < 1;
    const texture = ((Math.floor(x / 5) + Math.floor(y / 5)) % 2) * 12 - 6;
    const color = head ? [142, 76, 56, 255] : body ? [42, 67, 105, 255]
      : [205 + texture, 210 + texture, 205 + texture, 255];
    image.data.set(color, (y * image.width + x) * 4);
  }
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({
    name: 'ask-portrait.png', mimeType: 'image/png', buffer: PNG.sync.write(image),
  });
  await expect.poll(async () => (await readCcDocument(page))?.width).toBe(image.width);
  return (await readCcDocument(page))!;
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`Ask blurs the background and keeps an editable draft at ${viewport.width} × ${viewport.height}`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const errors = subjectBrowserErrors(page, testInfo);
    await page.setViewportSize(viewport);
    await openFreshEditor(page);
    const source = await importAskPortrait(page);
    const host = await openPublicAsk(page);
    const original = await subjectCanvasArtifact(page, testInfo, 'background-original');
    const started = Date.now();
    await host.locator('[data-ask-composer="true"]').fill('blur the background');
    await host.locator('form button[type="submit"]').click();
    await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled({ timeout: 90_000 });
    const firstDraftMilliseconds = Date.now() - started;
    expect(await readCcDocument(page)).toEqual(source);
    const first = await subjectCanvasArtifact(page, testInfo, 'background-draft');
    expect(first.hash).not.toBe(original.hash);
    await attachCpEvidence(testInfo, 'background-draft-screen.png', await page.screenshot(), 'image/png');
    await submitPublicAsk(page, 'more');
    expect(await readCcDocument(page)).toEqual(source);
    await expect.poll(async () => (await subjectCanvasArtifact(page, testInfo, 'background-more-poll')).hash).not.toBe(first.hash);
    const stronger = await subjectCanvasArtifact(page, testInfo, 'background-more');
    const kept = await keepPublicAsk(page, source.undo + 1);
    const maskedBlur = kept.layers.find(layer => layer.hasMask && layer.effects.some(effect => effect.type === 'gaussian-blur'));
    expect(maskedBlur?.mask).toBeTruthy();
    expect(maskedBlur?.effects.find(effect => effect.type === 'gaussian-blur')?.params.subjectSafeMask).toBe(true);
    expect((await subjectCanvasArtifact(page, testInfo, 'background-kept')).hash).toBe(stronger.hash);
    await host.locator('[data-ask-kept-undo="true"]').click();
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(source.undo);
    expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(source));
    expect((await subjectCanvasArtifact(page, testInfo, 'background-undo')).hash).toBe(original.hash);
    const undone = await readCcDocument(page);
    const again = Date.now();
    await host.locator('[data-ask-composer="true"]').fill('blur the background');
    await host.locator('form button[type="submit"]').click();
    await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled({ timeout: 90_000 });
    const secondDraftMilliseconds = Date.now() - again;
    expect(await readCcDocument(page)).toEqual(undone);
    await attachCpEvidence(testInfo, 'background-timing.json', JSON.stringify({ viewport, firstDraftMilliseconds, secondDraftMilliseconds }), 'application/json');
    await errors.assertClean();
  });
}
