import { expect, test, type Locator, type Page } from '@playwright/test';
import { ASK_ANNOUNCEMENT_COPY, ASK_ASSESSMENT_COPY, ASK_COPY, ASK_REFUSAL_COPY, ASK_SUPPORT_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { expectCcHitTarget, importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, cpCanvasArtifact, cpDocumentContent, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

/**
 * CP1 §5 and §13.2/§13.4: the bounded local grammar must report what it did and
 * did not understand, must never map unknown aesthetic wording onto the one
 * warming operation it happens to own, and must never reach for a provider
 * because local parsing failed.
 */

/** Every HTTP request that leaves the app origin, so a parsing failure can be proven local. */
function collectExternalRequests(page: Page): string[] {
  const appOrigin = new URL(test.info().project.use.baseURL as string).origin;
  const external: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== appOrigin) external.push(request.url());
  });
  return external;
}

/** Submit words that the grammar may legitimately refuse; no Keep is implied. */
async function submitAskWords(host: Locator, text: string) {
  const composer = host.locator('[data-ask-composer="true"]');
  await composer.fill(text);
  await expect(host.locator('form button[type="submit"]')).toBeEnabled();
  await composer.press('Enter');
}

/** MAGIC1 A1: What I Understood is a disclosure button inside More Options; both are opened only if closed. */
async function openAskInterpretation(host: Locator) {
  const options = host.locator('details[data-ask-header-options="true"]');
  if ((await options.getAttribute('open')) === null) await options.locator('> summary').click();
  const toggle = options.getByRole('button', { name: ASK_COPY.interpretation, exact: true });
  await expect(toggle).toHaveCount(1);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return options.locator(`[id=${JSON.stringify(await toggle.getAttribute('aria-controls'))}] > li`);
}

function askRemaining(host: Locator) {
  return host.locator(`section[aria-label=${JSON.stringify(ASK_COPY.remaining)}]`);
}

/** AskExperience owns the atomic announcement; nested tools have their own status regions. */
function askAnnouncement(host: Locator) {
  return host.locator('[role="status"][aria-live="polite"][aria-atomic="true"][id$="-status"]');
}

test('CP18 public intent: supported paraphrases report their own dispositions and stay local', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const external = collectExternalRequests(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP18 supported paraphrases');
  const host = await openPublicAsk(page);

  await submitPublicAsk(page, 'Make it warmer');
  expect(await readCcDocument(page)).toEqual(original);
  const clauses = await openAskInterpretation(host);
  await expect(clauses).toHaveCount(1);
  await expect(clauses.first()).toContainText('Make it warmer');
  await expect(clauses.first()).toContainText(ASK_SUPPORT_COPY.executable);
  await expect(askRemaining(host)).toHaveCount(0);

  // A refinement of the same property refines the same clause; it does not
  // accumulate a second warmth instruction.
  await submitPublicAsk(page, 'A little more warmth');
  await expect(clauses).toHaveCount(1);
  await expect(clauses.first()).toContainText('A little more warmth');
  await expect(clauses.first()).toContainText(ASK_SUPPORT_COPY.executable);

  // A different photographic property is a second supported clause.
  await submitPublicAsk(page, 'Brighten it slightly');
  await expect(clauses).toHaveCount(2);
  await expect(clauses.nth(1)).toContainText('Brighten it slightly');
  await expect(clauses.nth(1)).toContainText(ASK_SUPPORT_COPY.executable);
  await expect(askRemaining(host)).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(original);

  const kept = await (async () => {
    const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
    await expectCcHitTarget(keep);
    await keep.click();
    await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
    return (await readCcDocument(page))!;
  })();
  expect(kept.layers[0]!.sourceHash).toBe(original.layers[0]!.sourceHash);
  expect(kept.layers[0]!.effects.map(effect => effect.type).sort()).toEqual(['color-temperature', 'exposure']);
  expect(external).toEqual([]);
  await attachCpEvidence(testInfo, 'cp-intent-paraphrases.json', JSON.stringify({ original, kept, external }), 'application/json');
  errors.assertClean();
});

test('CP18 public intent: an ambiguous phrase, an unsupported request and a short reply stay in Ask', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const external = collectExternalRequests(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP18 unresolved intent');
  const host = await openPublicAsk(page);
  const composer = host.locator('[data-ask-composer="true"]');

  // 1. Ambiguous: one clause naming two opposite directions of the same axis.
  //    The attempt as a whole is refused for an answer; the clause says why.
  await submitAskWords(host, 'Make it warmer or cooler');
  await expect(host.getByText(ASK_COPY.temperatureQuestion, { exact: true })).toBeVisible();
  await expect(host.getByRole('button', { name: ASK_COPY.warmerAnswer.label, exact: true })).toBeEnabled();
  await expect(host.getByRole('button', { name: ASK_COPY.coolerAnswer.label, exact: true })).toBeEnabled();
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  await expect(host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true })).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(original);
  const clauses = await openAskInterpretation(host);
  await expect(clauses).toHaveCount(1);
  await expect(clauses.first()).toContainText('Make it warmer or cooler');
  await expect(clauses.first()).toContainText(ASK_SUPPORT_COPY['needs-clarification']);

  // 2. Unknown aesthetic wording is never mapped onto the one warming operation
  //    this grammar owns, and never reaches for a model because it failed.
  const beforeUnsupported = await cpCanvasArtifact(page, testInfo, 'cp-intent-before-unsupported');
  await submitAskWords(host, 'Give it a vintage film look');
  await expect(clauses).toHaveCount(2);
  await expect(clauses.nth(1)).toContainText('Give it a vintage film look');
  await expect(clauses.nth(1)).toContainText(ASK_SUPPORT_COPY.unsupported);
  await expect(askRemaining(host)).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(original);
  expect((await cpCanvasArtifact(page, testInfo, 'cp-intent-after-unsupported')).hash).toBe(beforeUnsupported.hash);
  // R70: this submission announces the reason it actually has. The ambiguous clause of case 1 is
  // carried, not asked again — it may not raise its question for a request that never made it —
  // so the announcement is this attempt's own unsupported wording. The carried question is not
  // lost: it stays in What I Understood; a request with no draft has no unmet-work card.
  await expect(askAnnouncement(host)).toHaveText(ASK_REFUSAL_COPY.unsupported);
  await expect(clauses.first()).toContainText('Make it warmer or cooler');
  await expect(askRemaining(host)).toHaveCount(0);

  // 3. A bare short reply weakens nothing: "less" alone carries no property, so
  //    it may not quietly reduce the warmth this session already discussed. A
  //    steering phrase with no draft to steer is answered, not kept as an unmet
  //    clause; the clauses already listed stay as they were.
  await submitAskWords(host, 'less');
  // The answer to this submission is the signal it was processed; only then is the count meaningful.
  await expect(host.locator('[data-ask-reply]')).toHaveText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.noLastChange);
  await expect(clauses).toHaveCount(2);
  await expect(clauses.filter({ hasText: /^less/u })).toHaveCount(0);
  await expect(clauses.first()).toContainText('Make it warmer or cooler');
  await expect(clauses.nth(1)).toContainText('Give it a vintage film look');
  await expect(askRemaining(host)).toHaveCount(0);
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(original);
  expect((await cpCanvasArtifact(page, testInfo, 'cp-intent-after-short-reply')).hash).toBe(beforeUnsupported.hash);

  // Ask itself stays available for the next words in every one of those cases.
  await composer.fill('Make it warmer');
  await expect(host.locator('form button[type="submit"]')).toBeEnabled();
  expect(external).toEqual([]);
  await attachCpEvidence(testInfo, 'cp-intent-unresolved.json', JSON.stringify({ original, external }), 'application/json');
  errors.assertClean();
});

test('CP18 public intent: a partial draft keeps its supported changes and stays partial', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const external = collectExternalRequests(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP18 partial request');
  const host = await openPublicAsk(page);
  const before = await cpCanvasArtifact(page, testInfo, 'cp-intent-partial-source');

  await submitAskWords(host, 'Make it warmer and give it a vintage film look');
  const clauses = await openAskInterpretation(host);
  await expect(clauses).toHaveCount(2);
  await expect(clauses.first()).toContainText('Make it warmer');
  await expect(clauses.first()).toContainText(ASK_SUPPORT_COPY.executable);
  await expect(clauses.nth(1)).toContainText('give it a vintage film look');
  await expect(clauses.nth(1)).toContainText(ASK_SUPPORT_COPY.unsupported);
  // The partial heading, not the "still to address" one: a draft does exist.
  await expect(askRemaining(host).getByRole('heading', { name: ASK_COPY.partial, exact: true })).toBeVisible();
  await expect(askRemaining(host).getByText(ASK_SUPPORT_COPY.unsupported, { exact: true })).toHaveCount(1);

  // The supported clause alone was drafted; the unknown look invented nothing
  // and published nothing.
  const keepPartial = host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true });
  await expect(keepPartial).toBeVisible();
  expect(await readCcDocument(page)).toEqual(original);
  expect((await cpCanvasArtifact(page, testInfo, 'cp-intent-partial-draft')).hash).not.toBe(before.hash);
  const reply = host.locator('[data-ask-reply="true"]');
  await expect(reply).toContainText(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.skipped(['give it a vintage film look']));
  const partialReply = await reply.innerText();

  // CP1 §13.4: the unmet work must survive an actual Keep. The supported subset is
  // proven, so Keep Supported Changes is offered, and its reason line says exactly what
  // it will and will not do rather than borrowing the complete draft's promise.
  await expect(keepPartial).toBeEnabled();
  await expect(host.locator('[id$="-keep-reason"]')).toHaveText(ASK_COPY.keepPartialDetail);
  await expectCcHitTarget(keepPartial);
  await keepPartial.click();

  // One Keep is one native command over the same photo bytes, with the warming applied.
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(1);
  const kept = (await readCcDocument(page))!;
  expect(kept.layers).toHaveLength(original.layers.length);
  expect(kept.layers[0]!.sourceHash).toBe(original.layers[0]!.sourceHash);
  expect(kept.layers[0]!.effects.map(effect => effect.type)).toEqual(['color-temperature']);
  expect(kept.layers[0]!.effects[0]!.params.temperature).toBeGreaterThan(0);
  expect(kept.redo).toBe(0);

  // Keep retires the draft card. Its settled receipt preserves the complete description,
  // including the named unfinished work, and still identifies the result as partial.
  await expect(askRemaining(host)).toHaveCount(0);
  await expect(host.getByRole('heading', { name: ASK_COPY.keptPartial, exact: true })).toBeVisible();
  await expect(host.locator('[data-ask-kept-summary="true"]')).toBeVisible();
  await expect(host.locator('[data-ask-kept-summary="true"]')).toHaveText(partialReply);
  await expect(host.locator('[data-ask-kept-undo]')).toBeVisible();
  await expect(host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true })).toHaveCount(0);
  await expect(askAnnouncement(host)).toHaveText(ASK_ANNOUNCEMENT_COPY.committed);
  const afterKeepClauses = await openAskInterpretation(host);
  await expect(afterKeepClauses).toHaveCount(1);
  await expect(afterKeepClauses.first()).toContainText('Make it warmer');
  await expect(afterKeepClauses.first()).toContainText(ASK_SUPPORT_COPY.executable);
  await expect(afterKeepClauses.first()).toContainText(ASK_ASSESSMENT_COPY['mechanically-verified']);

  // That one command is reversible through ordinary editor History.
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
  expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(original));
  expect(external).toEqual([]);
  await attachCpEvidence(testInfo, 'cp-intent-partial.json', JSON.stringify({ original, kept, external }), 'application/json');
  errors.assertClean();
});

/**
 * R27. An attempt that served no clause must announce the reason it actually has. Wording this
 * workflow cannot execute — unknown meaning, or meaning that belongs to another editing workflow —
 * is unsupported, and saying "a detail needs your answer" instead sends the person back into
 * wording that cannot help them. Ambiguity keeps its question: the two are not the same refusal.
 */
test('CP18 public intent: an unsupported-only request announces that, never a question', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const external = collectExternalRequests(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP18 unsupported intent');
  const host = await openPublicAsk(page);
  const before = await cpCanvasArtifact(page, testInfo, 'cp-intent-unsupported-source');

  // 1. Unknown aesthetic wording, and nothing else in the brief.
  await submitAskWords(host, 'Give it a vintage film look');
  const clauses = await openAskInterpretation(host);
  await expect(clauses).toHaveCount(1);
  await expect(clauses.first()).toContainText(ASK_SUPPORT_COPY.unsupported);
  await expect(host.getByText(ASK_REFUSAL_COPY.unsupported, { exact: true })).toBeVisible();
  await expect(host.locator('[data-ask-clarification-actions]')).toHaveCount(0);
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  await expect(host.getByRole('button', { name: ASK_COPY.keepPartial, exact: true })).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(original);

  // 2. Work that belongs to a guided workflow reads the same way at the attempt level: this
  //    workflow cannot make the change. It is still not a question.
  await submitAskWords(host, 'Remove the car');
  await expect(clauses).toHaveCount(2);
  await expect(clauses.nth(1)).toContainText(ASK_SUPPORT_COPY.guided);
  await expect(host.getByText(ASK_REFUSAL_COPY.unsupported, { exact: true })).toBeVisible();
  await expect(host.locator('[data-ask-clarification-actions]')).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(original);
  expect((await cpCanvasArtifact(page, testInfo, 'cp-intent-unsupported-after')).hash).toBe(before.hash);

  // 3. One genuinely ambiguous clause restores the question: it is answerable, and answering it
  //    changes the result. The unsupported clauses stay listed and stay unmade.
  await submitAskWords(host, 'Make it warmer or cooler');
  await expect(clauses).toHaveCount(3);
  await expect(clauses.nth(2)).toContainText(ASK_SUPPORT_COPY['needs-clarification']);
  await expect(host.getByText(ASK_COPY.temperatureQuestion, { exact: true })).toBeVisible();
  await expect(host.getByText(ASK_REFUSAL_COPY.unsupported, { exact: true })).toHaveCount(0);
  expect(await readCcDocument(page)).toEqual(original);
  const answer = host.getByRole('button', { name: ASK_COPY.coolerAnswer.label, exact: true });
  await expectCcHitTarget(answer);
  await answer.click();
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  expect(await readCcDocument(page)).toEqual(original);

  expect(external).toEqual([]);
  await attachCpEvidence(testInfo, 'cp-intent-unsupported-only.json', JSON.stringify({ original, external }), 'application/json');
  errors.assertClean();
});
