import { expect, test, type Page } from '@playwright/test';
import { ASK_ANNOUNCEMENT_COPY, ASK_COPY, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, cpDocumentContent, keepPublicAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

/**
 * What the displayed UI showed at one moment, recorded from the page itself.
 *
 * Under ADR 0106, Keep applies the draft's operations at full size rather than waiting
 * on a full-resolution preview byte proof, and remains unkeepable until the draft is
 * ready. Sampling every mutation of the Ask host and draft bar records what a person
 * could actually have seen across every observed frame.
 */
type KeepState = 'absent' | 'disabled' | 'enabled';
type AskSample = Readonly<{ draftStatus: string | null; hostKeep: KeepState; barKeep: KeepState }>;

interface SampleBridge { readonly cpRecordAskSample: (sample: AskSample) => void }

async function recordAskSamples(page: Page): Promise<AskSample[]> {
  const samples: AskSample[] = [];
  await page.exposeFunction('cpRecordAskSample', (sample: AskSample) => { samples.push(sample); });
  await page.evaluate(keepName => {
    const host = document.querySelector('[data-creative-partner-host="true"]');
    if (!host) throw new Error('cp-host-progressive: the Ask host is not mounted');
    const stateOf = (button: HTMLButtonElement | null | undefined): KeepState =>
      !button ? 'absent' : button.disabled ? 'disabled' : 'enabled';
    const record = () => {
      const hostKeep = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.trim() === keepName);
      const barKeep = document.querySelector<HTMLButtonElement>('[data-ask-draft-bar="true"] [data-ask-keep="bar"]');
      const statusNode = document.querySelector('[data-ask-draft-bar="true"] [data-ask-draft-status]');
      (window as unknown as SampleBridge).cpRecordAskSample({
        draftStatus: statusNode?.getAttribute('data-ask-draft-status') ?? null,
        hostKeep: stateOf(hostKeep),
        barKeep: stateOf(barKeep),
      });
    };
    record();
    // Watch both the Ask host and the portal draft bar over the photo.
    new MutationObserver(record).observe(document.body, { attributes: true, characterData: true, childList: true, subtree: true });
  }, ASK_COPY.keep);
  return samples;
}

test('CP19 public Ask: a displayed draft is unkeepable until the draft is ready', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP19 progressive display');
  const host = await openPublicAsk(page);
  const samples = await recordAskSamples(page);

  await submitPublicAsk(page, 'Make it warmer');
  // Nothing about showing a draft touches the photo.
  expect(await readCcDocument(page)).toEqual(original);

  const preReady = samples.filter(sample => sample.draftStatus !== 'draft');
  const checking = samples.filter(sample => sample.draftStatus === 'checking');
  const ready = samples.filter(sample => sample.draftStatus === 'draft');
  await attachCpEvidence(testInfo, 'cp-progressive-samples.json',
    JSON.stringify({ preReadyFrames: preReady.length, checkingFrames: checking.length, readyFrames: ready.length, samples }), 'application/json');
  // Across every frame rendered before the draft is ready (including any checking frame),
  // neither the host Keep control nor the draft bar Keep control may be enabled.
  expect(preReady.length).toBeGreaterThan(0);
  expect(preReady.every(sample => sample.hostKeep !== 'enabled' && sample.barKeep !== 'enabled')).toBe(true);
  expect(samples.every(sample => (sample.hostKeep !== 'enabled' && sample.barKeep !== 'enabled') || sample.draftStatus === 'draft')).toBe(true);
  expect(ready.some(sample => sample.hostKeep === 'enabled' && sample.barKeep === 'enabled')).toBe(true);

  // Once the draft is ready, the bar stops checking, Ask says the draft is here, and Keep is offered.
  await expect(page.locator('[data-ask-draft-bar="true"] [data-ask-draft-status="checking"]')).toHaveCount(0);
  await expect(page.locator('[data-ask-draft-bar="true"] [data-ask-draft-status="draft"]')).toBeVisible();
  await expect(host.locator('[data-ask-reply="true"]')).toBeVisible();
  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled();

  const composer = host.locator('[data-ask-composer="true"]');
  await composer.fill('Leave these next words unsent');
  const kept = await keepPublicAsk(page, 1);
  expect(kept.layers[0]!.sourceHash).toBe(original.layers[0]!.sourceHash);
  expect(kept.layers[0]!.effects[0]!.params.temperature).toBeGreaterThan(0);

  // CP1 §11: the version, not a Keep control that can only refuse.
  const receipt = host.locator('[data-ask-decision="kept"]');
  await expect(receipt).toHaveCount(1);
  // MAGIC1 A2: "Kept." is Ask's line in the conversation; the slot keeps the receipt's heading.
  await expect(host.locator('[data-ask-kept-receipt="true"]')).toHaveText(ASK_COPY.keptReceipt);
  await expect(host.locator('[data-ask-kept-receipt="true"]')).toBeVisible();
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toHaveCount(0);
  await expect(receipt.getByText(ASK_REFUSAL_COPY['proof-unavailable'], { exact: true })).toHaveCount(0);
  await expect(host.getByText(ASK_REFUSAL_COPY['proof-unavailable'], { exact: true })).toHaveCount(0);
  const announcement = host.locator('[role="status"][id$="-status"][aria-live="polite"][aria-atomic="true"]');
  await expect(announcement).toHaveText(ASK_ANNOUNCEMENT_COPY.committed);
  await expect(composer).toHaveValue('Leave these next words unsent');

  // A native Undo is a change to the photo, so the receipt stops describing it.
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await readCcDocument(page))?.undo).toBe(0);
  await expect(host.getByText(ASK_COPY.keptReceipt, { exact: true })).toHaveCount(0);
  await expect(host.locator('[data-ask-decision="kept"]')).toHaveCount(0);
  expect(cpDocumentContent((await readCcDocument(page))!)).toEqual(cpDocumentContent(original));
  await expect(composer).toHaveValue('Leave these next words unsent');

  await attachCpEvidence(testInfo, 'cp-progressive-receipt.json', JSON.stringify({ kept, original }), 'application/json');
  errors.assertClean();
});
