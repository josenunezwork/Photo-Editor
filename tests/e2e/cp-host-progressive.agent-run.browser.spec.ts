import { expect, test, type Page } from '@playwright/test';
import { ASK_ANNOUNCEMENT_COPY, ASK_COPY, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, cpDocumentContent, keepPublicAsk, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

/**
 * What the displayed UI showed at one moment, recorded from the page itself.
 *
 * The progressive display is a real transient: CP02's port fires once the displayed
 * lease has settled on the full-resolution pixels and exact proof has not finished, so
 * a poll cannot be relied on to land inside it. Sampling every mutation of the Ask host
 * records what a person could actually have seen, and lets the invariant be asserted
 * over every observed frame rather than over one lucky snapshot.
 */
type AskSample = Readonly<{ draftPreview: boolean; keep: 'absent' | 'disabled' | 'enabled' }>;

interface SampleBridge { readonly cpRecordAskSample: (sample: AskSample) => void }

async function recordAskSamples(page: Page): Promise<AskSample[]> {
  const samples: AskSample[] = [];
  await page.exposeFunction('cpRecordAskSample', (sample: AskSample) => { samples.push(sample); });
  await page.evaluate(keepName => {
    const host = document.querySelector('[data-creative-partner-host="true"]');
    if (!host) throw new Error('cp-host-progressive: the Ask host is not mounted');
    const record = () => {
      const keep = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.trim() === keepName);
      (window as unknown as SampleBridge).cpRecordAskSample({
        // MAGIC1 A1: beside the canvas the draft is marked by the bar over the photo, checking until the exact frame.
        draftPreview: document.querySelector('[data-ask-draft-bar="true"] [data-ask-draft-status="checking"]') !== null,
        keep: !keep ? 'absent' : keep.disabled ? 'disabled' : 'enabled',
      });
    };
    record();
    // MAGIC1 A2: the bar is outside the host (a portal over the photo); watch both.
    new MutationObserver(record).observe(document.body, { attributes: true, characterData: true, childList: true, subtree: true });
  }, ASK_COPY.keep);
  return samples;
}

test('CP19 public Ask: a displayed draft is labelled and unkeepable until the exact frame settles', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP19 progressive display');
  const host = await openPublicAsk(page);
  const samples = await recordAskSamples(page);

  await submitPublicAsk(page, 'Make it warmer');
  // Nothing about showing a draft touches the photo.
  expect(await readCcDocument(page)).toEqual(original);

  const displayed = samples.filter(sample => sample.draftPreview);
  await attachCpEvidence(testInfo, 'cp-progressive-samples.json',
    JSON.stringify({ displayedFrames: displayed.length, samples }), 'application/json');
  // The invariant, asserted over every frame the page actually rendered: while the
  // draft preview was labelled, Keep was never a control a person could press.
  expect(displayed.every(sample => sample.keep !== 'enabled')).toBe(true);
  expect(displayed.length).toBeGreaterThan(0);

  // The exact frame is the flip: the bar stops checking, Ask says the draft is here, Keep is offered.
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
