import { expect, test } from '@playwright/test';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { importCcFixture, readCcDocument } from './cc-fixtures';
import { attachCpEvidence, openPublicAsk, submitPublicAsk } from './cp-acceptance-fixtures';
import { collectBrowserErrors, openFreshEditor } from './helpers';

test('CP18 default artifact policy: unavailable model controls cannot authorize egress or block a local draft', async ({ page }, testInfo) => {
  const providerRequests: string[] = [];
  await page.route(/https:\/\/(?:api\.openai\.com|generativelanguage\.googleapis\.com)\//u, async route => {
    providerRequests.push(route.request().url());
    await route.abort('blockedbyclient');
  });
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const original = await importCcFixture(page, 'CP18 default model refusal');
  const host = await openPublicAsk(page);
  await host.getByText(ASK_COPY.advanced, { exact: true }).click();
  await expect(host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.model, exact: true })).toBeDisabled();
  await expect(host.getByText(CREATIVE_PARTNER_HOST_COPY.modelUnavailable, { exact: true })).toBeVisible();
  await expect(host.getByTestId('agent-browser-provider-disclosure')).toHaveCount(0);
  await submitPublicAsk(page, 'Make it warmer');
  expect(await readCcDocument(page)).toEqual(original);
  expect(providerRequests).toEqual([]);
  await attachCpEvidence(testInfo, 'cp-default-provider-refusal.json', JSON.stringify({ providerRequests, original }), 'application/json');
  errors.assertClean();
});
