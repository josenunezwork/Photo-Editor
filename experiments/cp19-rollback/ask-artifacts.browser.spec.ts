import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { GimpshopAutomationApi } from '@/automationRuntime/AutomationBridge';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';

const output = '/private/tmp/cp19-final-artifact-evidence';
const artifactRoot = process.env.CP19_FINAL_ARTIFACTS ?? '/private/tmp/cp19-final-artifacts-output';
const origins = { standalone: 'http://127.0.0.1:4239', hosted: 'http://127.0.0.1:4240', agentic: 'http://127.0.0.1:4241' };
const hostedOrigin = 'https://abcdefghijklmnopqrst.supabase.co';
function receipt(name: string, value: unknown) { mkdirSync(output, { recursive: true }); writeFileSync(`${output}/${name}.json`, JSON.stringify(value, null, 2)); }
async function ready(page: Page) { await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { gimpshopAutomation?: GimpshopAutomationApi }).gimpshopAutomation))).toBe(true); }
async function status(page: Page) { return page.evaluate(() => (window as unknown as { gimpshopAutomation: GimpshopAutomationApi }).gimpshopAutomation.getStatus()); }
async function controlled(page: Page) {
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  return page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const registrations = await navigator.serviceWorker.getRegistrations();
    return { active: registrations.map(registration => registration.active?.scriptURL), caches: await caches.keys() };
  });
}
async function nativeLibrary(page: Page) {
  return page.evaluate(async () => {
    const databases = await indexedDB.databases();
    const output: Record<string, { version: number; stores: Record<string, unknown[]> }> = {};
    for (const name of ['gimpshop-library', 'gimpshop-library-tiles', 'gimpshop-automation-jobs']) {
      if (!databases.some(database => database.name === name)) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open(name); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      const stores: Record<string, unknown[]> = {};
      for (const name of [...db.objectStoreNames]) {
        stores[name] = await new Promise<unknown[]>((resolve, reject) => {
          const request = db.transaction(name).objectStore(name).getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
        });
      }
      output[name] = { version: db.version, stores }; db.close();
    }
    return output;
  });
}
async function mockHosted(page: Page) {
  const userId = '3a36bfb8-3d92-46ad-a88e-1e48fbf052ca';
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated', sub: userId })}.cp19-local-signature`;
  const now = new Date().toISOString();
  await page.addInitScript(session => localStorage.setItem('sb-abcdefghijklmnopqrst-auth-token', JSON.stringify(session)), {
    access_token: token, refresh_token: 'cp19-local-refresh', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: userId, aud: 'authenticated', role: 'authenticated', email: 'cp19@gimpshop.app', created_at: now, updated_at: now,
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {}, identities: [], is_anonymous: false },
  });
  await page.route(`${hostedOrigin}/**`, route => {
    if (new URL(route.request().url()).pathname === '/functions/v1/access-session') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({
      access: 'free', activeFreeSeats: 1, freeSeatLimit: 10, granted: true, heartbeatIntervalSeconds: 30,
      expiresAt: new Date(Date.now() + 90_000).toISOString(), leaseId: 'dc9fc771-20b1-4a73-a84f-25747867f59a', requestId: 'cp19-controlled-admission',
    }) });
    return route.fulfill({ contentType: 'application/json', body: '[]' });
  });
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({ contentType: 'application/javascript', body: 'window.turnstile={render:()=>"cp19",remove:()=>{}};' }));
}

for (const mode of ['standalone', 'hosted', 'agentic'] as const) {
  test(`${mode} artifact exposes default local Ask with its exact provider boundary`, async ({ page, context }) => {
    const requests: string[] = [];
    const escaped: string[] = [];
    context.on('request', request => requests.push(request.url()));
    // External hosted requests are locally fulfilled below; every other external path is aborted.
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.protocol.startsWith('http') && url.origin !== origins[mode]) { escaped.push(url.href); return route.abort(); }
      return route.continue();
    });
    if (mode === 'hosted') await mockHosted(page);
    await page.goto(origins[mode]);
    await expect(page.locator('[data-hub-open-ask]')).toBeVisible();
    await ready(page);
    const before = await status(page);
    await page.locator('[data-hub-open-ask]').click();
    await expect(page.locator('[data-ask-composer]')).toBeVisible();
    await page.getByText(ASK_COPY.advanced, { exact: true }).click();
    await expect(page.getByRole('button', { name: COPY.local, exact: true })).toHaveAttribute('aria-pressed', 'true');
    const model = page.getByRole('button', { name: COPY.model, exact: true });
    if (mode === 'agentic') {
      await expect(model).toBeEnabled();
      await expect(page.getByText(COPY.modelReviewFirst, { exact: true })).toBeVisible();
    } else {
      await expect(model).toBeDisabled();
      await expect(page.getByText(COPY.modelUnavailable, { exact: true })).toBeVisible();
    }
    const after = await status(page);
    expect(after.document).toEqual(before.document);
    expect(after.history).toEqual(before.history);
    expect(escaped).toEqual([]);
    expect(requests.filter(url => /api\.openai\.com|generativelanguage\.googleapis\.com|__gimpshop\/(?:local-ai|mcp)/.test(url))).toEqual([]);
    const library = await nativeLibrary(page);
    expect(library['gimpshop-library']?.stores.providerKeys ?? []).toEqual([]);
    const matrix = JSON.parse(readFileSync(`${artifactRoot}/matrix.json`, 'utf8'));
    expect(matrix.modes[mode].privacy.status).toBe('passed');
    expect(matrix.modes[mode].hostedKillSwitch).toBe(mode === 'hosted');
    receipt(`${mode}-entrypoints`, { sha: matrix.sha, mode, before, after, escaped, requests, providerKeys: 0,
      hostedAdmission: mode === 'hosted' ? 'route-controlled synthetic session; no actual hosted service used' : null });
  });
}

test('cold installed standalone performs offline Hub save, delete and reconciliation without warming Ask', async ({ browser }) => {
  const context: BrowserContext = await browser.newContext();
  const page = await context.newPage();
  const requests: string[] = [];
  const errors: string[] = [];
  page.on('request', request => requests.push(request.url()));
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(origins.standalone);
    await expect(page.locator('#project-hub')).toBeVisible();
    const install = await controlled(page);
    const cachedAgent = await page.evaluate(async () => {
      const urls = (await Promise.all((await caches.keys()).map(async key => (await (await caches.open(key)).keys()).map(request => request.url)))).flat();
      return urls.filter(url => url.includes('/agent-lazy/'));
    });
    expect(cachedAgent).toEqual([]);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#project-hub')).toBeVisible();
    await expect(page.locator('[data-project-create]')).toBeVisible();
    await page.locator('[data-project-create]').click();
    await page.locator('[data-project-create-name]').fill('Offline native project');
    await page.getByRole('dialog', { name: 'New Project' }).getByRole('button', { name: 'Create', exact: true }).click();
    const detail = page.locator('[data-project-detail]');
    await expect(detail).toBeVisible();
    const projectId = await detail.getAttribute('data-project-detail');
    await ready(page);
    await page.evaluate(async () => {
      const api = (window as unknown as { gimpshopAutomation: GimpshopAutomationApi }).gimpshopAutomation;
      await api.createBlankDocument({ name: 'Offline native photo', width: 4, height: 4 });
    });
    await page.getByRole('button', { name: 'Back to the Project Hub', exact: true }).click();
    await expect(detail).toBeVisible();
    await page.locator('[data-project-add-current]').click();
    await expect(page.locator('[data-project-doc-tile]')).toHaveCount(1);
    const saved = await nativeLibrary(page);
    expect(saved['gimpshop-library-tiles']?.stores.documents).toHaveLength(1);
    expect(saved['gimpshop-library-tiles']?.stores.tiles.length).toBeGreaterThan(0);
    await page.reload();
    await expect(page.locator(`[data-project-card="${projectId}"]`)).toBeVisible();
    await page.locator(`[data-project-card="${projectId}"]`).click();
    await expect(page.locator('[data-project-doc-tile]')).toHaveCount(1);
    const reconciled = await nativeLibrary(page);
    expect(reconciled['gimpshop-library-tiles']).toEqual(saved['gimpshop-library-tiles']);
    await page.locator('[data-project-detail-delete]').click();
    await page.getByRole('alertdialog', { name: 'Delete Project' }).getByRole('button', { name: 'Delete Project', exact: true }).click();
    await expect(page.locator(`[data-project-card="${projectId}"]`)).toHaveCount(0);
    await expect(page.locator('[data-project-detail]')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#project-hub')).toBeVisible();
    const deleted = await nativeLibrary(page);
    expect(deleted['gimpshop-library-tiles']?.stores.documents).toEqual([]);
    expect(deleted['gimpshop-library-tiles']?.stores.tiles).toEqual([]);
    expect(deleted['gimpshop-library']?.stores.projects.filter(value => (value as { id?: unknown }).id === projectId)).toEqual([]);
    expect(errors).toEqual([]);
    expect(requests.filter(url => url.includes('/agent-lazy/'))).toEqual([]);
    receipt('cold-offline-library', { install, projectId, saved, reconciled, deleted, errors, requests,
      sha: JSON.parse(readFileSync(`${artifactRoot}/matrix.json`, 'utf8')).sha });
  } finally { await context.close(); }
});
