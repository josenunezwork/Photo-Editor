import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { GimpshopAutomationApi } from '@/automationRuntime/AutomationBridge';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { ASK_WORKSPACE_LOAD_COPY } from '@/ui/layout/askWorkspaceLoadCopy';
import { PROJECT_CLEANUP_COPY } from '@/ui/projects/projectCleanupCopy';

const output = '/private/tmp/cp19-final-artifact-evidence';
const artifactRoot = process.env.CP19_FINAL_ARTIFACTS ?? '/private/tmp/cp19-final-artifacts-output';
const origins = { standalone: 'http://127.0.0.1:4239', hosted: 'http://127.0.0.1:4240', agentic: 'http://127.0.0.1:4241', agentDisabled: 'http://127.0.0.1:4242' };
const hostedOrigin = 'https://abcdefghijklmnopqrst.supabase.co';
function receipt(name: string, value: unknown) { mkdirSync(output, { recursive: true }); writeFileSync(`${output}/${name}.json`, JSON.stringify(value, null, 2)); }
function matrix() { return JSON.parse(readFileSync(`${artifactRoot}/matrix.json`, 'utf8')); }
async function ready(page: Page) { await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { gimpshopAutomation?: GimpshopAutomationApi }).gimpshopAutomation))).toBe(true); }
async function status(page: Page) { return page.evaluate(() => (window as unknown as { gimpshopAutomation: GimpshopAutomationApi }).gimpshopAutomation.getStatus()); }
async function editorCommandIds(page: Page) {
  return page.evaluate(() => (window as unknown as { gimpshopAutomation: GimpshopAutomationApi }).gimpshopAutomation
    .listEditorCommands({ includeDisabled: true, limit: 2000 }).commands.map(command => command.id));
}

/**
 * The Ask host stays mounted-but-`hidden` once it has been opened (AppShell keeps
 * the run's in-memory state through a Hub or legacy exit), so every Ask assertion
 * is scoped to the host and asks about visibility, never about DOM presence.
 */
function askHost(page: Page): Locator { return page.locator('[data-creative-partner-host="true"]'); }
function askComposer(page: Page): Locator { return askHost(page).locator('[data-ask-composer="true"]'); }
function askShortcut(page: Page): Locator { return page.locator('[data-agent-run-topbar-shortcut]'); }
function hubAsk(page: Page): Locator { return page.locator('[data-hub-open-ask]'); }

async function bootHub(page: Page, origin: string) {
  await page.goto(origin);
  await expect(page.locator('#project-hub')).toBeVisible();
  await ready(page);
}
/**
 * The Hub opens on its Start section; the project list and its New-project
 * control live in the Projects section, so every project assertion enters it
 * explicitly. A reload returns to Start, so this is called again after one.
 */
async function openHubProjects(page: Page) {
  const hub = page.locator('#project-hub');
  await expect(hub).toBeVisible();
  await hub.getByRole('button', { name: 'Projects', exact: true }).click();
  return hub;
}
/**
 * Open the Hub through the shipped Window command. The document tab strip's own
 * Hub control detaches as the Hub takes the stage, and a click on it does not
 * settle; the command is the same navigation without that race.
 */
async function openProjectHubCommand(page: Page) {
  await page.evaluate(async () => {
    await (window as unknown as { gimpshopAutomation: GimpshopAutomationApi }).gimpshopAutomation
      .runEditorCommand({ id: 'editor.window.project-hub', allowUi: true });
  });
  await expect(page.locator('#project-hub')).toBeVisible();
}
/** Create a project through the Hub's own UI and return its id. */
async function createOfflineProject(page: Page, name: string): Promise<string> {
  await openHubProjects(page);
  await expect(hubCreateProject(page)).toBeVisible();
  await hubCreateProject(page).click();
  const dialog = page.getByRole('dialog', { name: 'New Project' });
  await dialog.locator('[data-project-create-name]').fill(name);
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  const detail = page.locator('[data-project-detail]');
  await expect(detail).toBeVisible();
  const id = await detail.getAttribute('data-project-detail');
  if (!id) throw new Error('The created project detail carried no id.');
  return id;
}
/** An empty library offers its own first-project CTA instead of the grid toolbar's. */
function hubCreateProject(page: Page): Locator {
  return page.locator('#project-hub [data-project-create], #project-hub [data-project-create-first]');
}
async function openLayeredSample(page: Page) {
  // The sample card lives in the Hub's Start section; a project journey leaves
  // the Hub on Projects, so select Start explicitly rather than assuming it.
  await page.locator('#project-hub').getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Open the layered sample document', exact: true }).click();
  await expect.poll(async () => (await status(page)).structure.layerCount, { timeout: 30_000 }).toBe(7);
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect(page.locator('#canvas-workspace')).toBeVisible();
}
async function openAskFromShortcut(page: Page) {
  const entry = askShortcut(page);
  await expect(entry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await entry.click();
  await expect(askComposer(page)).toBeVisible();
}
/** Open Advanced Details, where the provider route controls live. */
async function openProviderControls(page: Page): Promise<Locator> {
  const host = askHost(page);
  const advanced = host.getByText(ASK_COPY.advanced, { exact: true });
  await expect(advanced).toBeVisible();
  await advanced.click();
  const route = host.getByRole('region', { name: COPY.route, exact: true });
  await expect(route).toBeVisible();
  return route;
}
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
  test(`${mode} artifact opens Ask from the editor and the Hub with its exact provider boundary`, async ({ page, context }) => {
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
    await bootHub(page, origins[mode]);
    await expect(hubAsk(page)).toBeVisible();
    // The catalog populates once the canvas registers its actions; poll rather
    // than read it once, so an empty catalog cannot read as an absent command.
    await expect.poll(async () => (await editorCommandIds(page)).includes('editor.window.agent-run')).toBe(true);

    // 1. The editor entry. Open a real document first so the provider boundary is
    //    read on the surface a person actually reaches it from.
    await openLayeredSample(page);
    const before = await status(page);
    await openAskFromShortcut(page);
    const route = await openProviderControls(page);
    await expect(route.getByRole('button', { name: COPY.local, exact: true })).toHaveAttribute('aria-pressed', 'true');
    const model = route.getByRole('button', { name: COPY.model, exact: true });
    if (mode === 'agentic') {
      await expect(model).toBeEnabled();
      await expect(route.getByText(COPY.modelReviewFirst, { exact: true })).toBeVisible();
    } else {
      await expect(model).toBeDisabled();
      await expect(route.getByText(COPY.modelUnavailable, { exact: true })).toBeVisible();
      await expect(route.getByText(COPY.modelReviewFirst, { exact: true })).toHaveCount(0);
    }
    // Opening Ask is navigation: no capture, no publication, no History entry.
    const after = await status(page);
    expect(after.document).toEqual(before.document);
    expect(after.history).toEqual(before.history);

    // 2. The Hub entry, from the same session, reaching the same host. The Hub is
    //    reopened through the shipped Window command rather than Ask's own header
    //    control, whose `onClose` reveals the editor panels instead of leaving Ask.
    await openProjectHubCommand(page);
    await expect(askComposer(page)).toBeHidden();
    const hubEntry = hubAsk(page);
    await expect(hubEntry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
    await hubEntry.click();
    await expect(askComposer(page)).toBeVisible();
    await expect(page.locator('#project-hub')).toBeHidden();
    const reopened = await status(page);
    expect(reopened.document).toEqual(before.document);
    expect(reopened.history).toEqual(before.history);

    expect(escaped).toEqual([]);
    expect(requests.filter(url => /api\.openai\.com|generativelanguage\.googleapis\.com|__gimpshop\/(?:local-ai|mcp)/.test(url))).toEqual([]);
    const library = await nativeLibrary(page);
    // No shipped credential: nothing stored a key, and the emitted bytes carry none.
    expect(library['gimpshop-library']?.stores.providerKeys ?? []).toEqual([]);
    const report = matrix();
    expect(report.modes[mode].privacy.status).toBe('passed');
    expect(report.modes[mode].keyShaped).toEqual([]);
    expect(report.modes[mode].scannedFiles).toBeGreaterThan(0);
    // The endpoint string itself is only permitted in the agentic artifact.
    if (mode !== 'agentic') expect(report.modes[mode].providerTransport).toEqual([]);
    else expect(report.modes[mode].providerTransport.length).toBeGreaterThan(0);
    expect(report.modes[mode].hostedKillSwitch).toBe(mode === 'hosted');
    receipt(`${mode}-entrypoints`, { sha: report.sha, mode, before, after, reopened, escaped, requests, providerKeys: 0,
      keyShaped: report.modes[mode].keyShaped, providerTransport: report.modes[mode].providerTransport,
      hostedAdmission: mode === 'hosted' ? 'route-controlled synthetic session; no actual hosted service used' : null });
  });
}

test('agentic artifact offers the reviewed BYO-key route only after the operator stores a key', async ({ page, context }) => {
  const escaped: string[] = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith('http') && url.origin !== origins.agentic) { escaped.push(url.href); return route.abort(); }
    return route.continue();
  });
  await bootHub(page, origins.agentic);
  await openLayeredSample(page);
  await openAskFromShortcut(page);
  const route = await openProviderControls(page);
  // Before: the disclosure exists, and says plainly that it holds nothing.
  const disclosure = route.getByTestId('agent-browser-provider-disclosure');
  await expect(disclosure).toBeVisible();
  await expect(route.getByTestId('agent-browser-provider-summary')).toHaveText('No key stored');
  await disclosure.locator('summary').click();
  await expect(route.getByTestId('agent-browser-provider-state-openai-browser')).toHaveText('No key');
  const emptyStore = await nativeLibrary(page);
  expect(emptyStore['gimpshop-library']?.stores.providerKeys ?? []).toEqual([]);

  // Store a synthetic, shape-valid key through the shipped write-only field. It
  // is never dispatched: nothing here starts a provider turn.
  const field = route.getByTestId('agent-browser-provider-key-openai-browser');
  await field.fill('cp19-local-synthetic-key-0000000000');
  await route.getByTestId('agent-browser-provider-save-openai-browser').click();
  await expect(route.getByTestId('agent-browser-provider-state-openai-browser')).toHaveText('Key stored');
  await expect(route.getByTestId('agent-browser-provider-summary')).toHaveText('1 stored');
  const stored = await nativeLibrary(page);
  const keys = stored['gimpshop-library']?.stores.providerKeys ?? [];
  expect(keys).toHaveLength(1);
  // The write-only contract: the value never comes back to the page.
  await expect(field).toHaveValue('');
  expect(escaped).toEqual([]);
  receipt('agentic-byo-key', { escaped, storedProviderKeyRows: keys.length,
    keyShaped: matrix().modes.agentic.keyShaped });
});

test('Agent-disabled artifact keeps Studio and project routes and shows no orphan Ask primary', async ({ page, context }) => {
  const escaped: string[] = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith('http') && url.origin !== origins.agentDisabled) { escaped.push(url.href); return route.abort(); }
    return route.continue();
  });
  await bootHub(page, origins.agentDisabled);
  // No Ask primary anywhere: not on the Hub, not in the top bar, not in the
  // command catalog the palette and automation both read.
  await expect(hubAsk(page)).toHaveCount(0);
  // Wait for a populated catalog first: an empty one would make every command
  // look absent, which is the opposite of the claim this test makes.
  await expect.poll(async () => (await editorCommandIds(page)).includes('editor.window.creative-studio')).toBe(true);
  const commands = await editorCommandIds(page);
  expect(commands).not.toContain('editor.window.agent-run');

  // The project route is independently available.
  await openHubProjects(page);
  await hubCreateProject(page).click();
  await page.getByRole('dialog', { name: 'New Project' }).locator('[data-project-create-name]').fill('Agent-disabled project');
  await page.getByRole('dialog', { name: 'New Project' }).getByRole('button', { name: 'Create', exact: true }).click();
  const detail = page.locator('[data-project-detail]');
  await expect(detail).toBeVisible();
  const projectId = await detail.getAttribute('data-project-detail');
  await page.locator('[data-project-detail-delete]').click();
  await page.getByRole('alertdialog', { name: 'Delete Project' }).getByRole('button', { name: 'Delete Project', exact: true }).click();
  await expect(page.locator(`[data-project-card="${projectId ?? ''}"]`)).toHaveCount(0);

  // The Studio route is independently available.
  await openLayeredSample(page);
  await expect(askShortcut(page)).toHaveCount(0);
  await page.evaluate(async () => {
    await (window as unknown as { gimpshopAutomation: GimpshopAutomationApi }).gimpshopAutomation
      .runEditorCommand({ id: 'editor.window.creative-studio', allowUi: true });
  });
  const studio = page.getByRole('region', { name: 'Creative Studio', exact: true });
  await expect(studio).toBeVisible();
  // Two close controls exist (compact header and wide rail); only one is visible.
  await studio.locator('button[aria-label="Close Creative Studio"]:visible').click();
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect(askComposer(page)).toHaveCount(0);
  expect(escaped).toEqual([]);
  const report = matrix();
  expect(report.modes.agentDisabled.agentRuns).toBe(false);
  expect(report.modes.agentDisabled.privacy.status).toBe('passed');
  expect(report.modes.agentDisabled.keyShaped).toEqual([]);
  receipt('agent-disabled-routes', { escaped, projectId, commands: commands.filter(id => id.startsWith('editor.window.')) });
});

test('warm standalone artifact opens Ask offline once its chunks are cached', async ({ browser }) => {
  const context: BrowserContext = await browser.newContext();
  const page = await context.newPage();
  try {
    await bootHub(page, origins.standalone);
    const install = await controlled(page);
    await openLayeredSample(page);
    // Warm the on-demand Ask segment while online.
    await openAskFromShortcut(page);
    await context.setOffline(true);
    await page.reload();
    // The shell itself must boot offline: this is the `Vary` regression guard.
    await expect(page.locator('#project-hub')).toBeVisible();
    await ready(page);
    await openLayeredSample(page);
    await openAskFromShortcut(page);
    const route = await openProviderControls(page);
    await expect(route.getByText(COPY.modelUnavailable, { exact: true })).toBeVisible();
    receipt('warm-offline-ask', { install, sha: matrix().sha });
  } finally { await context.close(); }
});

test('cold uncached offline Ask leaves the editor and its unsaved work usable behind the load boundary', async ({ browser }) => {
  const context: BrowserContext = await browser.newContext();
  const page = await context.newPage();
  const lazyRequests: string[] = [];
  page.on('request', request => { if (request.url().includes('/agent-lazy/')) lazyRequests.push(request.url()); });
  try {
    await bootHub(page, origins.standalone);
    await openLayeredSample(page);
    await expect(askShortcut(page)).toBeVisible();
    // An unsaved edit that must survive the failure.
    await page.evaluate(async () => {
      await (window as unknown as { gimpshopAutomation: GimpshopAutomationApi }).gimpshopAutomation
        .runEditorCommand({ id: 'editor.image.flip-horizontal', allowUi: false });
    });
    const beforeFailure = await status(page);
    expect(beforeFailure.history.undoCount).toBeGreaterThan(0);
    expect(lazyRequests, 'The on-demand Ask segment was fetched before Ask was ever opened.').toEqual([]);

    await context.setOffline(true);
    await askShortcut(page).click();
    // Cold and uncached the segment cannot arrive, so this may only demand
    // honesty — never a composer the artifact could not load.
    const recovery = page.getByRole('region', { name: ASK_WORKSPACE_LOAD_COPY.title, exact: true });
    await expect(recovery).toBeVisible();
    await expect(recovery).toContainText(ASK_WORKSPACE_LOAD_COPY.message);
    await expect(askComposer(page)).toHaveCount(0);
    // A module-scope `React.lazy` caches its rejection: a Retry that cannot retry
    // would be a lie, and the app-wide preload boundary must not have escalated.
    await expect(recovery.getByRole('button', { name: /reload|retry|try again/iu })).toHaveCount(0);
    await expect(page.locator('[data-lazy-boundary="preload-failed"]')).toHaveCount(0);
    // Outside the boundary: the editor, the document and the unsaved edit survive.
    await expect(page.locator('#canvas-workspace')).toBeVisible();
    const during = await status(page);
    expect(during.structure.layerCount).toBe(7);
    expect(during.history).toEqual(beforeFailure.history);

    const back = recovery.getByRole('button', { name: ASK_WORKSPACE_LOAD_COPY.returnToEditor, exact: true });
    await expect(back).toBeFocused();
    await back.click();
    await expect(recovery).toHaveCount(0);
    await expect(page.locator('#canvas-workspace')).toBeVisible();
    const afterReturn = await status(page);
    expect(afterReturn.history).toEqual(beforeFailure.history);
    expect(afterReturn.document).toEqual(beforeFailure.document);
    receipt('cold-offline-ask-boundary', { beforeFailure, during, afterReturn, lazyRequests, sha: matrix().sha });
  } finally { await context.close(); }
});

test('cold installed standalone saves and reconciles a project offline without warming Ask', async ({ browser }) => {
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
    // Library maintenance is what save and reconciliation run on; it must be
    // install-precached, or neither could work on a cold offline first use.
    const maintenance = matrix().modes.standalone.maintenance;
    expect(maintenance.length).toBeGreaterThan(0);
    expect(maintenance.every((chunk: { installPrecached: boolean }) => chunk.installPrecached)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    const projectId = await createOfflineProject(page, 'Offline native project');
    await ready(page);
    await page.evaluate(async () => {
      const api = (window as unknown as { gimpshopAutomation: GimpshopAutomationApi }).gimpshopAutomation;
      await api.createBlankDocument({ name: 'Offline native photo', width: 4, height: 4 });
    });
    await openProjectHubCommand(page);
    const detail = page.locator('[data-project-detail]');
    await expect(detail).toBeVisible();
    await detail.locator('[data-project-add-current]').click();
    await expect(page.locator('[data-project-doc-tile]')).toHaveCount(1);
    const saved = await nativeLibrary(page);
    expect(saved['gimpshop-library-tiles']?.stores.documents).toHaveLength(1);
    expect(saved['gimpshop-library-tiles']?.stores.tiles.length).toBeGreaterThan(0);
    await page.reload();
    await openHubProjects(page);
    await expect(page.locator(`[data-project-card="${projectId}"]`)).toBeVisible();
    await page.locator(`[data-project-card="${projectId}"]`).click();
    await expect(page.locator('[data-project-doc-tile]')).toHaveCount(1);
    const reconciled = await nativeLibrary(page);
    expect(reconciled['gimpshop-library-tiles']).toEqual(saved['gimpshop-library-tiles']);
    expect(errors).toEqual([]);
    expect(requests.filter(url => url.includes('/agent-lazy/'))).toEqual([]);
    receipt('cold-offline-library', { install, projectId, saved, reconciled, errors, requests,
      maintenance, sha: matrix().sha });
  } finally { await context.close(); }
});

/**
 * The 2026-09-07 run of this file found offline project deletion refused on the
 * cold-installed standalone artifact: `deleteProject` →
 * `libraryMaintenance.deleteProjectWithTileIntegrity` →
 * `automationJobsDatabase.captureSeriesDraftCleanupV1` awaited
 * `@/lib/automation/agent/creativePartner/series/seriesPersistence`, which
 * `vite.config.ts` pins into the `agent-project` chunk and therefore emits under
 * `agent-project-lazy/` — a root `buildPrecacheManifest` deliberately excludes
 * from install precache. The unguarded `await import(...)` rejected, the delete
 * never committed and the project row survived.
 *
 * That import is now guarded and the case states the positive claim: offline the
 * delete COMMITS. The chunk stays out of install precache, so the assertions
 * below also pin that nothing was fixed by routing the chunk into every install:
 * no `agent-project-lazy/` request may succeed during the journey.
 */
test('offline project delete commits on the cold-installed artifact and leaves a retryable cleanup', async ({ browser }) => {
  const context: BrowserContext = await browser.newContext();
  const page = await context.newPage();
  const attempted: string[] = [];
  const completed: string[] = [];
  page.on('request', request => attempted.push(request.url()));
  page.on('requestfinished', request => completed.push(request.url()));
  try {
    await page.goto(origins.standalone);
    await expect(page.locator('#project-hub')).toBeVisible();
    await controlled(page);
    // The chunk the delete path reaches for is still excluded from install
    // precache; the fix must come from the guard, not from shipping it eagerly.
    expect(await page.evaluate(async () => {
      const urls = (await Promise.all((await caches.keys()).map(async key =>
        (await (await caches.open(key)).keys()).map(request => request.url)))).flat();
      return urls.filter(url => url.includes('/agent-project-lazy/'));
    })).toEqual([]);
    await context.setOffline(true);
    await page.reload();
    const projectId = await createOfflineProject(page, 'Offline delete probe');
    const before = await nativeLibrary(page);
    expect((before['gimpshop-library']?.stores.projects ?? [])
      .filter(row => (row as { id?: unknown }).id === projectId)).toHaveLength(1);

    await page.locator('[data-project-detail-delete]').click();
    await page.getByRole('alertdialog', { name: 'Delete Project' }).getByRole('button', { name: 'Delete Project', exact: true }).click();

    // The dialog and the detail pane both close: the delete is not refused.
    await expect(page.getByRole('alertdialog', { name: 'Delete Project' })).toHaveCount(0);
    await expect(page.locator('[data-project-detail]')).toHaveCount(0);
    await expect(page.locator(`[data-project-card="${projectId}"]`)).toHaveCount(0);

    // The committed fact is storage, not the grid: the project row is gone.
    const after = await nativeLibrary(page);
    const projects = after['gimpshop-library']?.stores.projects ?? [];
    expect(projects.filter(row => (row as { id?: unknown }).id === projectId)).toHaveLength(0);

    // The cleanup it could not capture is journaled as an explicit retry, named
    // by the shipped copy module rather than a sentence quoted into this file.
    const journal = projects.filter(row => Array.isArray((row as { id?: unknown }).id)
      && ((row as { id: unknown[] }).id)[0] === 'series-cleanup-v1');
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({ capture: { version: 'series-draft-cleanup-deferred-v1', projectId } });
    const notice = page.getByRole('region', { name: PROJECT_CLEANUP_COPY.label });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(PROJECT_CLEANUP_COPY.pending(1));
    await expect(notice.getByRole('button', { name: PROJECT_CLEANUP_COPY.retry })).toBeVisible();

    // The delete survives a reload — hydration reads the deferred journal row
    // on the same offline path that wrote it.
    await page.reload();
    await openHubProjects(page);
    await expect(page.locator(`[data-project-card="${projectId}"]`)).toHaveCount(0);
    // No on-demand request COMPLETED. The delete path may still reach for the
    // chunk (and fail); what it must never do is depend on that fetch.
    expect(completed.filter(url => url.includes('/agent-project-lazy/'))).toEqual([]);
    receipt('cold-offline-delete-commits', { projectId, journal, projects, sha: matrix().sha,
      onDemandAttempted: attempted.filter(url => url.includes('/agent-project-lazy/')) });
  } finally { await context.close(); }
});
