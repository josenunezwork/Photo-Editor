import { createHash } from 'node:crypto';

import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';

export interface CanaryStatus {
  activeLayer: {
    blendMode: string;
    effectCount: number;
    hasMask: boolean;
    id: string;
    locked: boolean;
    name: string;
    opacity: number;
    parentId: string | null;
    styleCount: number;
    type: string;
    visible: boolean;
  } | null;
  activeTool: string;
  document: { height: number; name: string; revision: number; width: number } | null;
  effectComparison: { active: boolean; enabled: boolean; peek: boolean; split: number };
  experienceMode: 'essentials' | 'pro';
  history: { redoCount: number; undoCount: number };
  selection: { active: boolean; bounds: { h: number; w: number; x: number; y: number } | null; feather: number; height: number; width: number } | null;
  structure: { effectCount: number; layerCount: number; maskCount: number };
  viewport: { panX: number; panY: number; zoom: number };
}

interface AutomationWindow extends Window {
  gimpshopAutomation?: { getStatus: () => CanaryStatus };
}

export interface BrowserErrorCollector {
  assertClean: () => void;
}

export interface CanvasArtifact {
  bytes: Buffer;
  hash: string;
  height: number;
  pixels: Uint8Array;
  width: number;
}

export function collectBrowserErrors(page: Page): BrowserErrorCollector {
  const errors: string[] = [];

  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push('console: ' + message.text());
    }
  });
  page.on('pageerror', (error) => {
    errors.push('pageerror: ' + error.message);
  });

  return {
    assertClean: () => expect(errors, errors.join('\n')).toEqual([]),
  };
}

export async function openFreshEditor(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.clear();
  });
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean((window as AutomationWindow).gimpshopAutomation))).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');
  // IMP8 PM-first shell: every boot lands on the Project Hub (`hubOpen` initial
  // true), a full-bleed sibling layer inside the always-mounted #canvas-workspace.
  // The shell root carries `data-hub-open` so tests can assert the mode directly.
  await expectProjectHub(page);
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
}

export async function expectProjectHub(page: Page): Promise<void> {
  // The hub is the landing surface of the always-mounted #canvas-workspace, not a
  // route: the workspace stays visible and the hub renders as a full-bleed sibling
  // of the WebGL canvas inside it. Both must be present whenever the hub is open.
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect(page.locator('#project-hub')).toBeVisible();
}

export async function getStatus(page: Page): Promise<CanaryStatus> {
  return page.evaluate(() => {
    const api = (window as AutomationWindow).gimpshopAutomation;

    if (!api) {
      throw new Error('The GIMPshop automation bridge is not ready.');
    }

    return api.getStatus();
  });
}

export function mainCanvas(page: Page): Locator {
  return page.locator('#canvas-workspace > canvas[data-effect-comparison-active]');
}

/** Bounds every condition-wait helper below. A timeout, never a delay. */
const SETTLE_TIMEOUT_MS = 10_000;

/**
 * Waits for the page to actually be visually settled, rather than sleeping a
 * guessed number of milliseconds.
 *
 * Three real signals, in order:
 *  1. two animation frames — the compositor's render effect draws on rAF, so
 *     two frames guarantee at least one full pass over the newest state;
 *  2. `document.fonts.ready` — text metrics are final;
 *  3. no *finite* CSS transition or animation is still running. Indefinite
 *     animations (spinners, pulses) are excluded on purpose: they never finish,
 *     and a screenshot helper must not block on them.
 *
 * Step 3 is polled through Playwright's retrying `expect.poll`, so a slow
 * machine waits longer instead of racing a fixed delay, and a page that never
 * settles fails with a named error instead of a silent flake downstream.
 */
export async function settleRender(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    });
    await document.fonts.ready;
  });

  await expect
    .poll(
      () => page.evaluate(() => new Promise<number>((resolve) => {
        // Sample on a frame boundary so a transition that starts on this
        // commit is already registered when it is counted.
        window.requestAnimationFrame(() => {
          resolve(document.getAnimations().filter((animation) => animation.playState === 'running'
            && animation.effect?.getComputedTiming().iterations !== Infinity).length);
        });
      })),
      {
        message: 'CSS transitions/animations never finished; the page is not visually settled.',
        timeout: SETTLE_TIMEOUT_MS,
      },
    )
    .toBe(0);
}

/**
 * Proves a value does NOT change while the page keeps running.
 *
 * The absence of a future update cannot be awaited — there is no signal for
 * "nothing else will happen". This samples across real animation frames instead
 * of sleeping: it is clocked by the page's own render loop (a slow machine
 * therefore observes a LONGER real window, the opposite of a fixed delay), and
 * it fails on the first divergent sample rather than at the end of a guess.
 */
export async function expectStableAcrossFrames<T>(
  page: Page,
  sample: () => Promise<T>,
  options: { frames?: number; message?: string } = {},
): Promise<void> {
  const frames = options.frames ?? 12;
  const baseline = await sample();

  for (let index = 0; index < frames; index += 1) {
    await page.evaluate(() => new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    }));
    expect(
      await sample(),
      options.message ?? `Value changed on frame ${(index + 1).toString()} of ${frames.toString()}.`,
    ).toEqual(baseline);
  }
}

export async function openLayeredSample(page: Page): Promise<void> {
  // The automation bridge arrives with a lazy chunk (IMP13 Lane A), and
  // `getStatus` THROWS while the global is absent — `expect.poll` does not
  // retry a thrown error, so an ungated first call turns a boot race into an
  // instant failure. Specs that boot through `openFreshEditor` are already
  // gated; hosted-access boots through its own route mocks and is not. Gate
  // here so every caller inherits the wait — and gate BEFORE the click, while
  // the page is idle: after the click the document-open work saturates the
  // main thread, and an extra poll's evaluate round-trips + backoff there
  // measurably slowed every serial agent spec (~2 min per file run).
  await expect.poll(() => page.evaluate(() => Boolean((window as AutomationWindow).gimpshopAutomation))).toBe(true);
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(7);
  await expect.poll(async () => (await getStatus(page)).structure.maskCount).toBe(1);
  await settleRender(page);
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Consecutive identical captures required before a frame counts as presented. */
const STABLE_CANVAS_SAMPLES = 2;

/**
 * Captures the canvas crop repeatedly until the composited pixels stop
 * changing, then returns that settled frame.
 *
 * `settleRender` proves the DOM is settled, but it cannot prove the WebGL
 * canvas has *presented* the newest document: the renderer schedules heavy
 * passes on its own frames, so a crop taken immediately after a store update
 * can still show the previous document. The pixels are the only signal that
 * actually covers that, and unlike a fixed delay it stretches on a slow
 * machine instead of failing.
 */
export async function canvasArtifact(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<CanvasArtifact> {
  // Capture a stable center crop through the page compositor. A direct WebGL
  // element screenshot can observe a discarded default framebuffer, while the
  // outer quarters contain timing-dependent toasts, rulers, and action HUDs.
  // Hide presentation-only overlays just for the screenshot so selections,
  // guides, cursors, and a tall stack of transient notification toasts do not
  // become false document-pixel differences.
  const box = await mainCanvas(page).boundingBox();

  if (!box) {
    throw new Error('The main WebGL canvas does not have a visible bounding box.');
  }

  const clip = {
    x: Math.round(box.x + box.width * 0.2),
    y: Math.round(box.y + box.height * 0.25),
    width: Math.max(1, Math.floor(box.width * 0.6)),
    height: Math.max(1, Math.floor(box.height * 0.5)),
  };
  const capture = async (): Promise<{ bytes: Buffer; hash: string }> => {
    const bytes = await page.screenshot({
      animations: 'disabled',
      clip,
      style: [
        '#canvas-workspace > canvas.pointer-events-none',
        '#canvas-workspace > div > [aria-live="assertive"][role="alert"]',
        '#canvas-workspace > div > [aria-live="polite"][role="status"]',
      ].join(', ') + ' { visibility: hidden !important; }',
    });
    return { bytes, hash: sha256(bytes) };
  };

  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  let previous = await capture();
  let identicalRuns = 0;

  while (identicalRuns < STABLE_CANVAS_SAMPLES) {
    if (Date.now() > deadline) {
      throw new Error(
        `The canvas never stopped changing while capturing "${name}"; it is still presenting new frames.`,
      );
    }

    await page.evaluate(() => new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    }));

    const current = await capture();
    identicalRuns = current.hash === previous.hash ? identicalRuns + 1 : 0;
    previous = current;
  }

  const decoded = PNG.sync.read(previous.bytes);
  await testInfo.attach(name + '.png', { body: previous.bytes, contentType: 'image/png' });
  return {
    bytes: previous.bytes,
    hash: previous.hash,
    height: decoded.height,
    pixels: new Uint8Array(decoded.data),
    width: decoded.width,
  };
}

export function expectCanvasArtifactsEqual(
  actual: CanvasArtifact,
  expected: CanvasArtifact,
  options: { maxChangedPixelRatio?: number; maxChannelDelta?: number } = {},
): void {
  expect({ width: actual.width, height: actual.height }).toEqual({ width: expected.width, height: expected.height });
  const maxChannelDelta = options.maxChannelDelta ?? 2;
  let changedPixels = 0;
  let largestDelta = 0;

  for (let offset = 0; offset < actual.pixels.length; offset += 4) {
    const delta = Math.max(
      Math.abs((actual.pixels[offset] ?? 0) - (expected.pixels[offset] ?? 0)),
      Math.abs((actual.pixels[offset + 1] ?? 0) - (expected.pixels[offset + 1] ?? 0)),
      Math.abs((actual.pixels[offset + 2] ?? 0) - (expected.pixels[offset + 2] ?? 0)),
      Math.abs((actual.pixels[offset + 3] ?? 0) - (expected.pixels[offset + 3] ?? 0)),
    );
    largestDelta = Math.max(largestDelta, delta);

    if (delta > maxChannelDelta) {
      changedPixels += 1;
    }
  }

  const totalPixels = actual.width * actual.height;
  const changedPixelRatio = totalPixels > 0 ? changedPixels / totalPixels : 0;
  expect(
    changedPixelRatio,
    `${changedPixels.toString()} of ${totalPixels.toString()} pixels changed by more than ${maxChannelDelta.toString()} channels; largest delta ${largestDelta.toString()}`,
  ).toBeLessThanOrEqual(options.maxChangedPixelRatio ?? 0.001);
}

// --- Library / Projects-browser automation surface ------------------------
//
// A serializable mirror of the document-agnostic Library methods the automation
// bridge exposes (see src/automationRuntime/AutomationBridge.tsx). Declared here as
// plain shapes so the e2e build never imports app source, matching the local
// interface pattern in home-library.spec.ts.

export interface LibraryProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  notes: string;
  colorTag: string | null;
  documents: LibraryDocumentSummary[];
}

/**
 * The serializable per-document facts the automation bridge exposes on a project
 * summary (see `librarySummaries.ts`). Note it deliberately carries NO rating /
 * flag / versions fields — those are asserted through the DOM (`data-project-doc-*`)
 * and the version popover, never the bridge, so the IMP9 culling specs read
 * editorial state exactly where a real user sees it.
 */
export interface LibraryDocumentSummary {
  id: string;
  title: string;
  width: number;
  height: number;
  layerCount: number;
  sourceKind: 'handle' | 'snapshot' | 'placeholder';
}

export interface LibraryProjectAnalytics {
  documentCount: number;
  layerCount: number;
  totalPixels: number;
  metadataBytes: number;
  snapshotBytes: number | null;
  lastOpenedAt: number | null;
  openCount: number;
}

interface LibraryAutomationApi {
  createProject: (name: string) => Promise<LibraryProjectSummary>;
  listProjects: () => Promise<LibraryProjectSummary[]>;
  updateProjectMetadata: (
    projectId: string,
    patch: { notes?: string; colorTag?: string | null },
  ) => Promise<LibraryProjectSummary>;
  getProjectAnalytics: (projectId: string) => Promise<LibraryProjectAnalytics>;
  runEditorCommand: (request: { id: string }) => Promise<{ outcome: string }>;
  createBlankDocument: (payload: { width: number; height: number; name?: string }) => unknown;
}

interface LibraryAutomationWindow extends Window {
  gimpshopAutomation?: LibraryAutomationApi;
}

/**
 * Page-scoped accessor for the Library automation methods. Every call re-derives
 * the bridge from `window` INSIDE `page.evaluate` — the callback is serialized and
 * runs in the browser, so it cannot close over any Node-scope value; the throw
 * turns a missing bridge into a clear failure rather than a `undefined` access.
 */
export function libraryApi(page: Page) {
  return {
    createProject: (name: string) =>
      page.evaluate((projectName) => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.createProject(projectName);
      }, name),
    listProjects: () =>
      page.evaluate(() => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.listProjects();
      }),
    updateProjectMetadata: (projectId: string, patch: { notes?: string; colorTag?: string | null }) =>
      page.evaluate((args) => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.updateProjectMetadata(args.projectId, args.patch);
      }, { patch, projectId }),
    getProjectAnalytics: (projectId: string) =>
      page.evaluate((id) => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.getProjectAnalytics(id);
      }, projectId),
    runEditorCommand: (id: string) =>
      page.evaluate((commandId) => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.runEditorCommand({ id: commandId });
      }, id),
    /**
     * Mount a live blank document so the always-mounted `#canvas-workspace` has a
     * real GL document beneath the hub — needed both to make a document "live"
     * (so the cull overlay's pointer-capture seal is actually under test) and to
     * seed the ProjectPanel "Save version" flow.
     */
    createBlankDocument: (width: number, height: number, name?: string) =>
      page.evaluate((payload) => {
        const api = (window as LibraryAutomationWindow).gimpshopAutomation;
        if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
        return api.createBlankDocument(payload);
      }, { height, name, width }),
  };
}

/**
 * Build an in-page {@link DataTransfer} carrying `names.length` distinct real PNG
 * `File`s (each a tiny solid-color square painted through a throwaway 2D canvas —
 * pure decode-side IO, never GL compositing). Returned as a live `JSHandle` so it
 * can be handed straight to Playwright's `dispatchEvent`. Synthetic drops carry no
 * File System Access handle, so ingest deterministically takes the durable
 * snapshot path (`resolveDropSources` → `files.map(...)`), exactly like a
 * Safari/Firefox drop.
 */
export async function makeImagePngDataTransfer(page: Page, names: readonly string[]) {
  return page.evaluateHandle(async (fileNames) => {
    const dataTransfer = new DataTransfer();

    for (let index = 0; index < fileNames.length; index += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 16;
      const context = canvas.getContext('2d');

      if (context) {
        context.fillStyle = `hsl(${((index * 71) % 360).toString()}, 70%, 50%)`;
        context.fillRect(0, 0, 16, 16);
      }

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/png');
      });

      if (blob) {
        dataTransfer.items.add(new File([blob], fileNames[index], { type: 'image/png' }));
      }
    }

    return dataTransfer;
  }, names as string[]);
}

/**
 * Dispatch a real `drop` of `names.length` PNG files onto `target` (the CPU-only
 * bulk-ingest drop pane, `data-project-ingest-drop`). Synthetic DataTransfer is
 * acceptable for the drop gesture itself — the IMP8 real-click rule governs
 * BUTTONS (pointer-capture swallowing), not drag payloads, which cannot be
 * delivered any other way from a test.
 */
export async function dropImagePngsOnto(page: Page, target: Locator, names: readonly string[]): Promise<void> {
  const dataTransfer = await makeImagePngDataTransfer(page, names);
  await target.dispatchEvent('dragover', { dataTransfer });
  await target.dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
}

export async function assertNoViewportOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    body: document.body.scrollWidth - window.innerWidth,
    root: document.documentElement.scrollWidth - window.innerWidth,
  }));

  expect(overflow.body).toBeLessThanOrEqual(0);
  expect(overflow.root).toBeLessThanOrEqual(0);
}
