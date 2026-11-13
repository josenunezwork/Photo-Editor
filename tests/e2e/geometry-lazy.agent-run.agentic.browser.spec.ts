import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

import { expect, test, type Locator, type Page, type Route, type TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';

import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';

const OPENAI_ORIGIN = 'https://api.openai.com';
const SYNTHETIC_PROVIDER_KEY = 'z'.repeat(48);
const GEOMETRY_GOAL = 'Rotate the whole document 90 degrees clockwise.';
// The geometry path is split across exactly TWO emitted chunks, and the split
// is the product behaviour this spec guards — not an accident to be tolerated.
//
//   * The optional Agent surface and the reviewed adapter CanvasView reaches
//     only through its dynamic import belong to the on-demand `agent-run`
//     family under `agent-lazy/`, which vite.config.ts deliberately EXCLUDES
//     from the install precache manifest (ADR 0024). Nothing there may be
//     downloaded before a human opens Ask.
//   * The two neutral engine leaves ResourceManager reaches through its own
//     fixed dynamic import are pinned to `document-geometry-resources`, which
//     falls through to `assets/` and is therefore install-precached.
//     `cbc6939d` ("fix: keep manual geometry available offline") made that
//     move precisely so an offline geometry edit never has to resolve an
//     optional Agent-family chunk the install deliberately skipped: before it,
//     the codec sat in `agent-run` and a cold offline client could not load it.
//
// Co-location WITHIN each group still matters (one network round trip, one
// parse, one cache entry per concern); co-location ACROSS the groups would be
// the regression, because it would put the offline codec back behind the
// on-demand fence. Both halves are asserted below.
interface GeometryChunkPolicy {
  readonly emitted: RegExp;
  readonly label: string;
  readonly precached: boolean;
  readonly sources: readonly string[];
}

const AGENT_RUN_CHUNK_POLICY: GeometryChunkPolicy = {
  emitted: /^agent-lazy\/agent-run-[^/]+\.js$/u,
  label: 'the on-demand Agent Run segment',
  precached: false,
  sources: [
    'src/ui/automation/agentRun/AgentRunWorkspace.tsx',
    'src/ui/canvas/agent/agentDocumentGeometryExecution.ts',
  ],
};

const GEOMETRY_RESOURCES_CHUNK_POLICY: GeometryChunkPolicy = {
  emitted: /^assets\/document-geometry-resources-[^/]+\.js$/u,
  label: 'the install-precached geometry codec',
  precached: true,
  sources: [
    'src/engine/agentDocumentGeometryResourceCodec.ts',
    'src/engine/agentDocumentGeometryResources.ts',
  ],
};

const GEOMETRY_CHUNK_POLICIES = [AGENT_RUN_CHUNK_POLICY, GEOMETRY_RESOURCES_CHUNK_POLICY] as const;

const GEOMETRY_PROVIDER_REPLY = {
  id: 'resp_geometry_lazy_e2e',
  output: [{
    arguments: JSON.stringify({ operation: 'rotate-90-cw' }),
    call_id: 'call_geometry_lazy_e2e',
    name: 'gimpshop_resize_canvas',
    type: 'function_call',
  }],
  status: 'completed',
};

interface AgenticStatus {
  document: {
    height: number;
    name: string;
    revision: number;
    width: number;
  } | null;
  experienceMode: 'essentials' | 'pro';
  history: { redoCount: number; undoCount: number };
  structure: { layerCount: number; maskCount: number };
}

interface AgenticAutomationWindow {
  gimpshopAutomation?: { getStatus: () => AgenticStatus };
}

interface CanvasArtifact {
  hash: string;
  height: number;
  pixels: Uint8Array;
  width: number;
}

interface BrowserErrorCollector {
  assertClean: () => void;
}

interface GeometryContextProofWindow extends Window {
  __geometryLazyContextProof?: { events: string[] };
}

interface ParsedSourceMap {
  sources?: unknown;
}

async function distFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? distFiles(path) : [path];
  }));
  return nested.flat();
}

function normalizedPath(path: string): string {
  return path.split(sep).join('/');
}

interface GeometryChunks {
  agentRun: string;
  geometryResources: string;
}

async function geometryChunks(outDir: string): Promise<GeometryChunks> {
  const maps = (await distFiles(outDir)).filter((path) => path.endsWith('.js.map'));
  const sourceOwners = new Map<string, string[]>();
  const expectedSources = GEOMETRY_CHUNK_POLICIES.flatMap((policy) => policy.sources);

  for (const mapPath of maps) {
    const parsed = JSON.parse(await readFile(mapPath, 'utf8')) as ParsedSourceMap;
    const sources = Array.isArray(parsed.sources)
      ? parsed.sources.filter((source): source is string => typeof source === 'string').map(normalizedPath)
      : [];
    for (const expectedSource of expectedSources) {
      if (sources.some((source) => source.endsWith(expectedSource))) {
        sourceOwners.set(expectedSource, [...(sourceOwners.get(expectedSource) ?? []), mapPath]);
      }
    }
  }

  // One owner per source is the un-negotiated half: a module duplicated into
  // two chunks is parsed twice and can hold two divergent module states.
  for (const expectedSource of expectedSources) {
    expect(
      sourceOwners.get(expectedSource) ?? [],
      `${expectedSource} must have exactly one emitted JavaScript owner.`,
    ).toHaveLength(1);
  }

  const precacheManifest = JSON.parse(
    await readFile(join(outDir, 'precache-manifest.json'), 'utf8'),
  ) as string[];
  const precached = new Set(precacheManifest.map((entry) => normalizedPath(entry).replace(/^\.\//u, '')));
  expect(precached.size, 'The agentic artifact emitted an empty install precache manifest.').toBeGreaterThan(0);

  const resolved = GEOMETRY_CHUNK_POLICIES.map((policy) => {
    const owners = policy.sources.map((source) => normalizedPath(relative(outDir, sourceOwners.get(source)![0]!)));
    expect(owners, `${policy.label} must own ${policy.sources.join(' and ')} in ONE emitted chunk.`)
      .toEqual(policy.sources.map(() => owners[0]));
    const chunk = owners[0]!.slice(0, -'.map'.length);
    expect(chunk, `${policy.label} must be emitted under its declared on-demand root.`)
      .toMatch(policy.emitted);
    // The install precache list is the offline contract: `assets/` entries are
    // warmed at install and resolve with no network, `agent-lazy/` entries are
    // deliberately absent and can only arrive while the client is online.
    expect(
      precached.has(chunk),
      policy.precached
        ? `${chunk} must be install-precached so a cold offline client can still run geometry.`
        : `${chunk} must stay OUT of the install precache — it is optional Agent work.`,
    ).toBe(policy.precached);
    return chunk;
  });

  const [agentRun, geometryResources] = resolved;
  expect(
    new Set(resolved).size,
    'The offline geometry codec must not share a chunk with the on-demand Agent segment.',
  ).toBe(GEOMETRY_CHUNK_POLICIES.length);
  return { agentRun: agentRun!, geometryResources: geometryResources! };
}

function collectBrowserErrors(page: Page): BrowserErrorCollector {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });
  page.on('pageerror', (error) => {
    errors.push('pageerror: ' + error.message);
  });
  return { assertClean: () => expect(errors, errors.join('\n')).toEqual([]) };
}

async function awaitAutomationBridge(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => Boolean((window as AgenticAutomationWindow).gimpshopAutomation)), {
      message: 'The agentic automation bridge never appeared on window.',
      timeout: 30_000,
    })
    .toBe(true);
}

async function agenticStatus(page: Page): Promise<AgenticStatus> {
  return page.evaluate(() => {
    const api = (window as AgenticAutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.getStatus();
  });
}

async function openAgenticEditor(page: Page): Promise<void> {
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await awaitAutomationBridge(page);
  await expect(page.locator('#project-hub')).toBeVisible();
}

async function openAsymmetricProDocument(page: Page): Promise<void> {
  const picture = new PNG({ height: 240, width: 384 });
  for (let y = 0; y < picture.height; y += 1) {
    for (let x = 0; x < picture.width; x += 1) {
      const offset = (y * picture.width + x) * 4;
      picture.data[offset] = (x * 7 + y * 3) % 256;
      picture.data[offset + 1] = x < picture.width / 3 ? 224 : (x + y * 5) % 160;
      picture.data[offset + 2] = y < picture.height / 2 ? 32 : 208;
      picture.data[offset + 3] = 255;
    }
  }
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({
    buffer: PNG.sync.write(picture),
    mimeType: 'image/png',
    name: 'Geometry lazy asymmetric source.png',
  });
  await expect.poll(async () => {
    const status = await agenticStatus(page);
    return {
      height: status.document?.height,
      history: status.history,
      layers: status.structure.layerCount,
      masks: status.structure.maskCount,
      width: status.document?.width,
    };
  }, { timeout: 30_000 }).toEqual({
    height: 240,
    history: { redoCount: 0, undoCount: 0 },
    layers: 1,
    masks: 0,
    width: 384,
  });
  const pro = page.locator('button[data-experience-mode="essentials"]');
  await pro.click();
  await expect.poll(async () => (await agenticStatus(page)).experienceMode).toBe('pro');
}

async function openAgentWorkspace(page: Page): Promise<Locator> {
  const shortcut = page.locator('[data-agent-run-topbar-shortcut]').and(
    page.getByRole('button', { name: ASK_ENTRY_COPY.open, exact: true }),
  );
  await shortcut.click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();
  // ASK6: Advanced Details folded into Ask's one More Options disclosure, below the box.
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.legacy, exact: true }).click();
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  await expect(workspace).toBeVisible();
  return workspace;
}

async function openDisclosure(details: Locator, summaryLabel: string | Locator): Promise<void> {
  if ((await details.getAttribute('open')) === null) {
    const summary = typeof summaryLabel === 'string'
      ? details.locator(`summary[aria-label='${summaryLabel}']`)
      : summaryLabel;
    await summary.click();
  }
  await expect(details).toHaveAttribute('open', '');
}

async function prepareGeometryProposal(workspace: Locator): Promise<Locator> {
  const keyDisclosure = workspace.getByTestId('agent-browser-provider-disclosure');
  await openDisclosure(keyDisclosure, keyDisclosure.locator("summary[aria-label^='Provider keys — ']"));
  const key = keyDisclosure.getByTestId('agent-browser-provider-key-openai-browser');
  await key.fill(SYNTHETIC_PROVIDER_KEY);
  await keyDisclosure.getByTestId('agent-browser-provider-save-openai-browser').click();
  await expect(keyDisclosure.getByTestId('agent-browser-provider-state-openai-browser')).toHaveText('Key stored');

  const sourceDisclosure = workspace.getByTestId('agent-run-source-disclosure');
  await openDisclosure(sourceDisclosure, sourceDisclosure.locator("summary[aria-label^='Run source — ']"));
  const source = sourceDisclosure.getByTestId('agent-run-source-openai-browser');
  await source.check();
  await expect(source).toBeChecked();

  const reviewPace = workspace.locator('[data-agent-run-pace="review"]');
  await expect(reviewPace).toBeVisible();
  await reviewPace.check();
  await expect(reviewPace).toBeChecked();

  await workspace.getByLabel('Agent Run goal').fill(GEOMETRY_GOAL);
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  const transferConsent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(transferConsent).toBeVisible({ timeout: 30_000 });
  await transferConsent.check();
  const arm = workspace.getByTestId('agent-browser-provider-arm-input');
  await arm.check();

  const primary = workspace.locator('[data-agent-run-primary-action]');
  await expect.poll(async () => primary.isEnabled()).toBe(true);
  await primary.click();
  const approve = workspace
    .getByRole('region', { exact: true, name: 'Agent Run Conversation' })
    .getByRole('button', { name: 'Approve' });
  await expect(approve).toBeVisible({ timeout: 60_000 });
  return approve;
}

async function stableCanvasArtifact(page: Page): Promise<CanvasArtifact> {
  const canvas = page.locator('#canvas-workspace > canvas[data-effect-comparison-active]');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('The main WebGL canvas does not have a visible bounding box.');
  const clip = {
    height: Math.max(1, Math.floor(box.height * 0.5)),
    width: Math.max(1, Math.floor(box.width * 0.6)),
    x: Math.round(box.x + box.width * 0.2),
    y: Math.round(box.y + box.height * 0.25),
  };
  const capture = async () => {
    const bytes = await page.screenshot({
      animations: 'disabled',
      clip,
      style: [
        '#canvas-workspace > canvas.pointer-events-none',
        '#canvas-workspace > div > [aria-live="assertive"][role="alert"]',
        '#canvas-workspace > div > [aria-live="polite"][role="status"]',
      ].join(', ') + ' { visibility: hidden !important; }',
    });
    return { bytes, hash: createHash('sha256').update(bytes).digest('hex') };
  };

  const deadline = Date.now() + 15_000;
  let previous = await capture();
  let stableSamples = 0;
  while (stableSamples < 2) {
    if (Date.now() > deadline) throw new Error('The WebGL canvas did not reach a stable presented frame.');
    await page.evaluate(() => new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    }));
    const current = await capture();
    stableSamples = current.hash === previous.hash ? stableSamples + 1 : 0;
    previous = current;
  }
  const decoded = PNG.sync.read(previous.bytes);
  return {
    hash: previous.hash,
    height: decoded.height,
    pixels: new Uint8Array(decoded.data),
    width: decoded.width,
  };
}

function changedPixelRatio(left: CanvasArtifact, right: CanvasArtifact, maxChannelDelta = 2): number {
  expect({ height: left.height, width: left.width }).toEqual({ height: right.height, width: right.width });
  let changed = 0;
  for (let offset = 0; offset < left.pixels.length; offset += 4) {
    const delta = Math.max(
      Math.abs((left.pixels[offset] ?? 0) - (right.pixels[offset] ?? 0)),
      Math.abs((left.pixels[offset + 1] ?? 0) - (right.pixels[offset + 1] ?? 0)),
      Math.abs((left.pixels[offset + 2] ?? 0) - (right.pixels[offset + 2] ?? 0)),
      Math.abs((left.pixels[offset + 3] ?? 0) - (right.pixels[offset + 3] ?? 0)),
    );
    if (delta > maxChannelDelta) changed += 1;
  }
  return changed / (left.width * left.height);
}

function expectCanvasEqual(actual: CanvasArtifact, expected: CanvasArtifact): void {
  expect(changedPixelRatio(actual, expected)).toBeLessThanOrEqual(0.001);
}

async function loseAndRestoreWebGlContext(page: Page): Promise<void> {
  const extensionAvailable = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    return Boolean(canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context'));
  });
  expect(extensionAvailable).toBe(true);
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const extension = canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if (!canvas || !extension) throw new Error('WEBGL_lose_context is unavailable.');
    const events: string[] = [];
    (window as GeometryContextProofWindow).__geometryLazyContextProof = { events };
    canvas.addEventListener('webglcontextlost', () => {
      events.push('lost');
      window.setTimeout(() => extension.restoreContext(), 100);
    }, { once: true });
    canvas.addEventListener('webglcontextrestored', () => events.push('restored'), { once: true });
    extension.loseContext();
  });
  await expect.poll(() => page.evaluate(() => (
    (window as GeometryContextProofWindow).__geometryLazyContextProof?.events ?? []
  )), { timeout: 15_000 }).toEqual(['lost', 'restored']);
  await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 15_000 });
}

async function recoveryCheckpointMatches(
  page: Page,
  witness: Readonly<{
    height: number;
    layerCount: number;
    maskCount: number;
    name: string;
    notBefore: number;
    revision: number;
    width: number;
  }>,
): Promise<boolean> {
  return page.evaluate(async (expected) => {
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === 'gimpshop-tile-checkpoints')) return false;
    return new Promise<boolean>((resolve) => {
      const request = indexedDB.open('gimpshop-tile-checkpoints');
      request.onupgradeneeded = () => {
        request.transaction?.abort();
        resolve(false);
      };
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('documents')) {
          database.close();
          resolve(false);
          return;
        }
        const transaction = database.transaction('documents', 'readonly');
        const all = transaction.objectStore('documents').getAll();
        all.onerror = () => {
          database.close();
          resolve(false);
        };
        all.onsuccess = () => {
          type Candidate = {
            payload?: {
              document?: {
                height?: unknown;
                layers?: readonly { hasMask?: unknown }[];
                name?: unknown;
                revision?: unknown;
                width?: unknown;
              };
              kind?: unknown;
              layerResources?: unknown;
            };
            resourceIds?: unknown;
            savedAt?: unknown;
          };
          const matched = all.result.some((value: unknown) => {
            if (!value || typeof value !== 'object') return false;
            const record = value as Candidate;
            const payload = record.payload;
            const document = payload?.document;
            return payload?.kind === 'tiled-v2'
              && typeof record.savedAt === 'number'
              && record.savedAt >= expected.notBefore
              && document?.name === expected.name
              && document.revision === expected.revision
              && document.width === expected.width
              && document.height === expected.height
              && Array.isArray(document.layers)
              && document.layers.length === expected.layerCount
              && document.layers.filter((layer) => layer.hasMask === true).length === expected.maskCount
              && Array.isArray(payload.layerResources)
              && Array.isArray(record.resourceIds)
              && record.resourceIds.length > 0;
          });
          database.close();
          resolve(matched);
        };
      };
    });
  }, witness);
}

interface GeometryProviderObservation {
  outcomes: Array<'aborted-offline' | 'fulfilled'>;
  requests: string[];
}

async function routeGeometryProvider(page: Page): Promise<GeometryProviderObservation> {
  const requests: string[] = [];
  const outcomes: GeometryProviderObservation['outcomes'] = [];
  await page.route(`${OPENAI_ORIGIN}/**`, async (route: Route) => {
    requests.push(route.request().url());
    if (requests.length > 1) {
      outcomes.push('aborted-offline');
      await route.abort('internetdisconnected');
      return;
    }
    outcomes.push('fulfilled');
    await route.fulfill({
      body: JSON.stringify(GEOMETRY_PROVIDER_REPLY),
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      status: 200,
    });
  });
  return { outcomes, requests };
}

test('warms the private geometry codec with Agent Run, executes first use offline, and replays across real WebGL replacement', async ({ page }, testInfo: TestInfo) => {
  const outDir = join(process.cwd(), 'dist-agentic');
  const { agentRun: agentChunk, geometryResources: geometryChunk } = await geometryChunks(outDir);
  // Install-precached is NOT the same as booted: the worker warms the geometry
  // codec into Cache Storage at install, while index.html must still reference
  // neither chunk, so neither is downloaded or parsed by the editor's boot.
  const html = await readFile(join(outDir, 'index.html'), 'utf8');
  expect(html, 'The on-demand Agent segment leaked into the boot graph.').not.toContain(agentChunk);
  expect(html, 'The geometry codec leaked into the boot graph; it is parsed on first use.')
    .not.toContain(geometryChunk);

  const errors = collectBrowserErrors(page);
  const provider = await routeGeometryProvider(page);
  const agentChunkRequests: string[] = [];
  const geometryChunkRequests: string[] = [];
  const failedChunkRequests: string[] = [];
  const chunkOf = (url: string): string | null => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/' + agentChunk)) return agentChunk;
    return pathname.endsWith('/' + geometryChunk) ? geometryChunk : null;
  };
  page.on('request', (request) => {
    const chunk = chunkOf(request.url());
    if (chunk === agentChunk) agentChunkRequests.push(request.url());
    if (chunk === geometryChunk) geometryChunkRequests.push(request.url());
  });
  page.on('requestfailed', (request) => {
    if (chunkOf(request.url())) {
      failedChunkRequests.push(`${request.url()} — ${request.failure()?.errorText ?? 'unknown'}`);
    }
  });

  await openAgenticEditor(page);
  await openAsymmetricProDocument(page);
  expect(agentChunkRequests, 'The Agent Run chunk loaded before the Agent surface opened.').toEqual([]);
  expect(
    geometryChunkRequests,
    'The geometry codec loaded before anything asked for geometry — it is a first-use chunk, not a boot chunk.',
  ).toEqual([]);
  const workspace = await openAgentWorkspace(page);
  await expect.poll(() => agentChunkRequests.length).toBe(1);
  // The Agent segment statically imports the geometry chunk, so opening the
  // surface is what warms the codec over the network. Everything after this
  // line runs offline, which is what makes the first execution a real proof.
  await expect
    .poll(() => geometryChunkRequests.length, {
      message: 'Opening the Agent surface never warmed the geometry codec.',
    })
    .toBeGreaterThanOrEqual(1);
  const approve = await prepareGeometryProposal(workspace);
  expect(provider).toEqual({
    outcomes: ['fulfilled'],
    requests: [`${OPENAI_ORIGIN}/v1/responses`],
  });

  const before = await agenticStatus(page);
  const beforeCanvas = await stableCanvasArtifact(page);
  const geometryNotBefore = await page.evaluate(() => Date.now());
  expect(before.document).not.toBeNull();
  expect(before.history.redoCount).toBe(0);

  const warmGeometryRequests = geometryChunkRequests.length;
  await page.context().setOffline(true);
  await approve.click();
  await expect.poll(async () => (await agenticStatus(page)).document?.revision).toBe(before.document!.revision + 1);
  const after = await agenticStatus(page);
  expect(after.document).toMatchObject({
    height: before.document!.width,
    width: before.document!.height,
  });
  expect(after.history).toEqual({ redoCount: 0, undoCount: before.history.undoCount + 1 });
  expect(after.structure).toEqual(before.structure);
  expect(provider).toEqual({
    outcomes: ['fulfilled'],
    requests: [`${OPENAI_ORIGIN}/v1/responses`],
  });
  expect(agentChunkRequests).toHaveLength(1);
  // The geometry transaction ran with the context offline. Neither chunk may
  // have been re-fetched (nothing could have arrived) and neither may have
  // failed — a failure here is the codec being unreachable at first use, the
  // exact defect the `document-geometry-resources` pin exists to prevent.
  expect(geometryChunkRequests).toHaveLength(warmGeometryRequests);
  expect(failedChunkRequests, failedChunkRequests.join('\n')).toEqual([]);
  const afterCanvas = await stableCanvasArtifact(page);
  expect(changedPixelRatio(afterCanvas, beforeCanvas)).toBeGreaterThan(0.01);
  await expect(workspace.getByRole('img', { name: 'After local edit' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);

  // CanvasView captures the exact all-resource checkpoint synchronously before
  // it starts the tiled recovery save. A post-geometry tiled record is therefore
  // an observable lower bound: once it commits, the matching raw checkpoint and
  // its retained History backups already exist. Poll that product-owned record
  // instead of racing the autosave debounce on a busy build-backed browser.
  await expect.poll(
    () => recoveryCheckpointMatches(page, {
      height: after.document!.height,
      layerCount: after.structure.layerCount,
      maskCount: after.structure.maskCount,
      name: after.document!.name,
      notBefore: geometryNotBefore,
      revision: after.document!.revision,
      width: after.document!.width,
    }),
    { message: 'The post-geometry recovery checkpoint did not become durable.', timeout: 30_000 },
  ).toBe(true);
  await loseAndRestoreWebGlContext(page);
  const restored = await agenticStatus(page);
  expect(restored).toEqual(after);
  expectCanvasEqual(await stableCanvasArtifact(page), afterCanvas);

  for (let cycle = 0; cycle < 2; cycle += 1) {
    await page.locator('#canvas-workspace').focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await agenticStatus(page)).document?.revision).toBe(before.document!.revision);
    const undone = await agenticStatus(page);
    expect(undone.document).toMatchObject({ height: before.document!.height, width: before.document!.width });
    expect(undone.history).toEqual({ redoCount: 1, undoCount: before.history.undoCount });
    expectCanvasEqual(await stableCanvasArtifact(page), beforeCanvas);

    await page.locator('#canvas-workspace').focus();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(async () => (await agenticStatus(page)).document?.revision).toBe(after.document!.revision);
    expect(await agenticStatus(page)).toEqual(after);
    expectCanvasEqual(await stableCanvasArtifact(page), afterCanvas);
  }
  expect(provider).toEqual({
    outcomes: ['fulfilled'],
    requests: [`${OPENAI_ORIGIN}/v1/responses`],
  });

  const evidencePath = testInfo.outputPath('geometry-lazy-offline-context-replay.json');
  await writeFile(evidencePath, JSON.stringify({
    after,
    agentChunk,
    agentChunkRequests,
    before,
    canvasHashes: { after: afterCanvas.hash, before: beforeCanvas.hash },
    contextEvents: await page.evaluate(() => (
      (window as GeometryContextProofWindow).__geometryLazyContextProof?.events ?? []
    )),
    failedChunkRequests,
    geometryChunk,
    geometryChunkRequests,
    provider,
    warmGeometryRequests,
  }, null, 2));
  await testInfo.attach('geometry-lazy-offline-context-replay', {
    contentType: 'application/json',
    path: evidencePath,
  });
  errors.assertClean();
});
