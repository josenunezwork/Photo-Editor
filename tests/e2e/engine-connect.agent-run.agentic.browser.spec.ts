import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ENGINE_CONNECTION_COPY as COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY as SEND } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { GENERAL_IMAGE_COPY as TASK } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';

// The agentic suite enables the worker transport; standalone Ask intentionally has none.
const origin = 'http://127.0.0.1:48732';
const policy = { policyId: 'd'.repeat(64), plannerProvider: 'openai', plannerAdapterRevision: 'openai-responses-v1', routine: { model: 'fixture', maxCostMicrosPerCall: 21000 }, repair: { model: 'repair', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 };
const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: policy, imageService: null, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true } };
async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');
  const png = new PNG({ width: 64, height: 48 }); png.data.fill(180);
  for (let i = 3; i < png.data.length; i += 4) png.data[i] = 255;
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({ name: 'engine-connect.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().structure.layerCount)).toBe(1);
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  return page.locator('[data-creative-partner-host="true"]');
}

test('discovers a fake worker, connects once, confirms the first send and sends later requests directly', async ({ page }) => {
  let connects = 0, turns = 0;
  let release = () => {};
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route(`${origin}/**`, async route => {
    const url = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body, headers: { 'Access-Control-Allow-Origin': '*' } });
    if (url.pathname === '/v1/discover') return json({ version: 'engine-connect-v1', challenge: 'b'.repeat(64) });
    if (url.pathname === '/v1/connect') { connects++; return json({ version: 'engine-connect-v1', token: 'c'.repeat(64) }); }
    if (url.pathname === '/v1/status') return json(status);
    if (url.pathname === '/v1/delivery-gate/status') return json({ version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1 });
    if (url.pathname === '/v1/turn') {
      turns++;
      await hold;
      const request = route.request().postDataJSON();
      return json({ proposal: { kind: 'question', question: 'Which shade of green?', options: [] }, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route as 'routine'].model, reservedMicros: policy[request.routing.route as 'routine'].maxCostMicrosPerCall, usage: null } });
    }
    if (url.pathname === '/v1/cancel') return json({ cancelled: true });
    return route.fulfill({ status: 404, json: { code: 'unavailable' } });
  });
  const host = await open(page);
  // The engine's connection lives under More Options; a found engine adds nothing to the conversation.
  const found = host.locator('[data-engine-connection="found"]');
  await expect(found).toBeHidden();
  const options = host.locator('details[data-ask-header-options="true"]');
  await options.locator('> summary').click();
  await expect(found).toBeVisible();
  expect(connects).toBe(0); expect(turns).toBe(0);
  await host.getByRole('button', { name: COPY.connect, exact: true }).click();
  await expect(host.locator('[data-engine-connection="connected"]')).toContainText(COPY.connected);
  expect(connects).toBe(1);
  await options.locator('> summary').click();
  await expect(options).not.toHaveAttribute('open');
  await expect(host.locator('[data-engine-estimate]')).toHaveCount(0);
  await expect(host.locator('[data-ask-starter="engine"]').first()).toBeVisible();
  const composer = host.locator('[data-ask-composer]');
  // Relighting exercises the first sharing review after connection.
  await composer.fill('Relight the tote with directional light from the right');
  await expect(host.locator('[data-engine-estimate]')).toHaveCount(0);
  await composer.press('Enter');
  const card = host.locator('[data-general-image-send-card]');
  await expect(card).toBeVisible();
  await expect(card).toContainText(SEND.plannerRecipient('OpenAI', '$1.50'));
  expect(turns).toBe(0);
  await card.getByRole('button', { name: SEND.sendWithPhoto, exact: true }).click();
  await expect.poll(() => turns).toBe(1);
  await expect(host.locator('[data-engine-connection="working"]')).toContainText(COPY.working);
  release();
  await expect(host.locator('[data-general-image-phase="needs-input"]')).toBeVisible();
  await host.getByRole('button', { name: TASK.close, exact: true }).click();
  await composer.fill('Add a shadow under the tote');
  await composer.press('Enter');
  await expect.poll(() => turns).toBe(2);
  await expect(card).toHaveCount(0);
  expect(connects).toBe(1);

  await expect(host.locator('[data-general-image-phase="needs-input"]')).toBeVisible();
  await host.getByRole('button', { name: TASK.close, exact: true }).click();
  await composer.fill('Remove the red promotional text');
  await composer.press('Enter');
  await expect(host.locator('[data-ask-reply]')).toHaveText(`${ASK_COPY.markRemovalDeclined('text')} ${ASK_COPY.retouchTools('text', true)}`);
  await expect(card).toHaveCount(0);
  expect(turns).toBe(2);
  await host.getByRole('button', { name: ASK_COPY.openInEngine, exact: true }).click();
  await expect(card).toBeVisible();
  await expect(card).toContainText(SEND.plannerRecipient('OpenAI', '$1.50'));
  expect(turns).toBe(2);
});

test('reveals the command on setup, hides offline engine starters, and offers dismissible inline setup without re-stuffing the composer', async ({ page }) => {
  const writes: string[] = [];
  await page.route(`${origin}/**`, route => {
    if (route.request().method() !== 'GET') writes.push(route.request().method());
    return route.abort();
  });
  const host = await open(page);
  // Opening Ask makes no engine request; offline engine starters stay hidden and setup sits under More Options.
  await expect(host.locator('[data-engine-connection]')).toHaveCount(0);
  await expect(host.locator('[data-ask-starter="engine"]')).toHaveCount(0);
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await expect(host.locator('[data-engine-connection="absent"]')).toContainText(COPY.absent);
  await expect(host.getByRole('button', { name: COPY.copy })).toHaveCount(0);
  await host.getByRole('button', { name: COPY.showSetup, exact: true }).click();
  const troubleshooting = host.locator('[data-engine-setup] details');
  await expect(troubleshooting).not.toHaveAttribute('open');
  await expect(host.getByRole('button', { name: COPY.copyDoctor, exact: true })).toBeHidden();
  await troubleshooting.getByText(COPY.troubleshooting, { exact: true }).click();
  for (const [index, script] of ['engine', 'engine:doctor'].entries()) {
    const command = host.locator('[data-engine-setup] code').nth(index);
    await expect(command).toContainText(`npm run ${script} -- --origin '${new URL(page.url()).origin}'`);
    await expect(command).not.toContainText('--image-cost-micros');
  }
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  const composer = host.locator('[data-ask-composer]');
  await composer.fill('Remove the red promotional text');
  await composer.press('Enter');
  await expect(composer).toHaveValue('');
  await expect(host.locator('[data-ask-reply]')).toHaveText(`${ASK_COPY.markRemovalDeclined('text')} ${ASK_COPY.retouchTools('text', true)}`);
  await expect(host.getByRole('button', { name: 'Healing Brush', exact: true })).toBeEnabled();
  await expect(host.getByRole('button', { name: 'Clone', exact: true })).toBeEnabled();
  await host.getByRole('button', { name: ASK_COPY.connectEngine, exact: true }).click();
  // Clicking Connect Image Engine… opens inline dismissible setup without re-stuffing the composer.
  const setup = host.locator('[data-engine-setup]');
  await expect(setup).toBeVisible();
  await expect(composer).toHaveValue('');
  await expect(host.locator('[data-engine-connection="absent"]')).toContainText(COPY.absent);
  await expect(page.locator('[data-general-image-task]')).toHaveCount(0);
  await expect(host.getByRole('button', { name: ASK_COPY.connectEngine, exact: true })).toHaveCount(0);
  await expect(host.getByRole('button', { name: COPY.showSetup, exact: true })).toHaveCount(0);
  await setup.getByRole('button', { name: COPY.checkAgain, exact: true }).click();
  await expect(host.locator('[data-engine-connection="absent"]')).toContainText(COPY.absent);
  await expect(composer).toHaveValue('');
  await setup.getByRole('button', { name: COPY.dismissAriaLabel, exact: true }).click();
  await expect(setup).toHaveCount(0);
  await expect(composer).toHaveValue('');
  await expect(host.getByRole('button', { name: ASK_COPY.connectEngine, exact: true })).toBeVisible();
  expect(writes).toEqual([]);
  await expect(host.getByText(ASK_COPY.staleDraft, { exact: true })).toHaveCount(0);
});
