import { automationJobPhotoCountsLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { PNG } from 'pngjs';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { expect, test, type Page } from '@playwright/test';
import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';
import type { LayerOpacityToken } from '@/state/layerOpacityDraft';

import { clickStartMoreOption, collectBrowserErrors, getStatus, libraryApi, mainCanvas, openFreshEditor } from './helpers';

const AUTOMATION_LOCK_NAME = 'gimpshop-automation-execution';
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

interface AutomationLockWindow extends Window {
  __opacityToken?: LayerOpacityToken;
  __automationLockReady?: boolean;
  __releaseAutomationLock?: () => void;
  __automationMutationCalls?: number;
}

interface OrdinaryOpenRaceWindow extends Window {
  __ordinaryOpenDecodeHeld?: boolean;
  __releaseOrdinaryOpenDecode?: () => void;
  __queuedDirectOpenMutationError?: string | null;
  __queuedDirectOpenMutationSettled?: boolean;
  __queuedDomOpenMutationError?: string | null;
  __queuedDomOpenMutationSettled?: boolean;
}

/**
 * Live view of the shared automation Web Lock, as the browser's own lock manager
 * reports it. `pending` counts requests queued behind the current holder, which
 * is the exact, event-driven proof that a mutation has been admitted to the
 * queue but has NOT started — no sleep required to observe it.
 */
async function automationLockState(page: Page): Promise<{ held: boolean; pending: number }> {
  return page.evaluate(async (lockName) => {
    const state = await navigator.locks.query();

    return {
      held: (state.held ?? []).some((lock) => lock.name === lockName),
      pending: (state.pending ?? []).filter((lock) => lock.name === lockName).length,
    };
  }, AUTOMATION_LOCK_NAME);
}

async function installHeldAutomationLock(page: Page): Promise<void> {
  await page.evaluate((lockName) => {
    const lockWindow = window as AutomationLockWindow;
    lockWindow.__automationLockReady = false;
    lockWindow.__releaseAutomationLock = undefined;

    void navigator.locks.request(lockName, { mode: 'exclusive' }, async () => {
      lockWindow.__automationLockReady = true;
      await new Promise<void>((resolve) => {
        lockWindow.__releaseAutomationLock = resolve;
      });
    });
  }, AUTOMATION_LOCK_NAME);

  await expect.poll(() => page.evaluate(() => Boolean((window as AutomationLockWindow).__automationLockReady))).toBe(true);
}

async function releaseHeldAutomationLock(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as AutomationLockWindow).__releaseAutomationLock?.();
  });
}

async function instrumentCreateBlankDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    const apiWindow = window;
    const api = apiWindow.gimpshopAutomation;

    if (!api) {
      throw new Error('The GIMPshop automation bridge is not ready.');
    }

    const original = api.createBlankDocument;
    (window as AutomationLockWindow).__automationMutationCalls = 0;
    api.createBlankDocument = async (payload) => {
      const lockWindow = window as AutomationLockWindow;
      lockWindow.__automationMutationCalls = (lockWindow.__automationMutationCalls ?? 0) + 1;
      return original(payload);
    };
  });
}

test('refuses direct, DOM and recipe edits until a large photo reaches full resolution', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await page.evaluate(() => {
    const state = window as Window & { __fullDecodeHeld?: boolean; __releaseFullDecode?: () => void };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      private readonly decode: boolean;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.decode = String(url).includes('/decode.worker');
      }
      override postMessage(message: unknown, transfer?: Transferable[] | StructuredSerializeOptions): void {
        if (this.decode && (message as { preview?: boolean }).preview === false) {
          state.__fullDecodeHeld = true;
          state.__releaseFullDecode = () => {
            delete state.__releaseFullDecode;
            super.postMessage(message, transfer as StructuredSerializeOptions);
          };
        } else super.postMessage(message, transfer as StructuredSerializeOptions);
      }
    };
  });
  const png = new PNG({ width: 4000, height: 3000 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = (i / 4) % 2 ? 240 : 32;
    png.data[i + 1] = 96; png.data[i + 2] = 160; png.data[i + 3] = 255;
  }
  try {
    await page.locator('#canvas-workspace input[type="file"][accept*=".gimpshop"]').setInputFiles({
      buffer: PNG.sync.write(png), mimeType: 'image/png', name: 'full-resolution-gate.png',
    });
    await expect.poll(() => page.evaluate(() => Boolean((window as Window & { __fullDecodeHeld?: boolean }).__fullDecodeHeld))).toBe(true);
    await expect.poll(async () => (await getStatus(page)).document?.width).toBe(4000);
    const before = await getStatus(page);
    const failures = await page.evaluate(async () => {
      const api = window.gimpshopAutomation!;
      const direct = await api.runEditorCommand({ id: 'editor.layer.duplicate-layer' }).then(() => null, (error: Error) => error.message);
      const recipe = await api.runRecipeJson(JSON.stringify({
        id: 'full-resolution-proof', name: 'Full Resolution Proof', description: 'Keep original pixels.', loop: 'proofing-handoff', tags: [],
        steps: [{ type: 'apply-look-preset', presetId: 'vivid' }],
      })).then(() => null, (error: Error) => error.message);
      const dom = await new Promise<string | null>(resolve => {
        const listener = (event: Event) => {
          const detail = (event as CustomEvent<{ id: string; ok: boolean; error?: string }>).detail;
          if (detail.id !== 'full-resolution-dom') return;
          window.removeEventListener('gimpshop:automation-result', listener);
          resolve(detail.ok ? null : detail.error ?? 'Missing refusal reason.');
        };
        window.addEventListener('gimpshop:automation-result', listener);
        window.dispatchEvent(new CustomEvent('gimpshop:automation-command', { detail: {
          id: 'full-resolution-dom', command: 'run-editor-command', payload: { id: 'editor.layer.duplicate-layer' },
        } }));
      });
      return { direct, recipe, dom };
    });
    expect(failures).toEqual({ direct: FULL_RESOLUTION_COPY.pending, recipe: FULL_RESOLUTION_COPY.pending, dom: FULL_RESOLUTION_COPY.pending });
    const blocked = await getStatus(page);
    expect(blocked.document).toEqual(before.document);
    expect(blocked.history).toEqual(before.history);
    expect(blocked.structure).toEqual(before.structure);
    await page.evaluate(async () => {
      (window as Window & { __releaseFullDecode?: () => void }).__releaseFullDecode?.();
      const { awaitPendingFullResolutionUpgrade } = await import('/src/lib/image/fullResolution.ts');
      await awaitPendingFullResolutionUpgrade(window.gimpshopAutomation!.getStatus().document!.id);
    });
    const result = await page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.layer.duplicate-layer' }));
    expect(result.outcome).toBe('completed');
    expect(result.status.history.undoCount).toBe(before.history.undoCount + 1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount);
  } finally {
    await page.evaluate(() => (window as Window & { __releaseFullDecode?: () => void }).__releaseFullDecode?.());
    browserErrors.assertClean();
  }
});

test('holds the editor mutation gate across same-origin pages and releases one queued mutation', async ({ page }) => {
  const pageAErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  const pageB = await page.context().newPage();
  const pageBErrors = collectBrowserErrors(pageB);

  try {
    await openFreshEditor(pageB);
    await installHeldAutomationLock(page);
    await instrumentCreateBlankDocument(pageB);

    const before = await getStatus(pageB);
    expect(before.document).toBeNull();
    expect(before.history.undoCount).toBe(0);

    const mutation = pageB.evaluate(async () => {
      const api = window.gimpshopAutomation;

      if (!api) {
        throw new Error('The GIMPshop automation bridge is not ready.');
      }

      return api.createBlankDocument({
        height: 240,
        name: 'Cross-tab gate proof',
        width: 320,
      });
    });

    await expect.poll(() => pageB.evaluate(() => (window as AutomationLockWindow).__automationMutationCalls ?? 0)).toBe(1);
    await expect.poll(() => automationLockState(pageB)).toEqual({ held: true, pending: 1 });

    // The browser API invocation is queued behind Page A's lock; it must not
    // create a document or revision while the other tab owns the gate. Being
    // `pending` on the lock manager IS that proof, so there is nothing to wait
    // for. Re-reading the lock after the status read closes the window: the
    // request stayed queued for the whole observation.
    const pendingStatus = await getStatus(pageB);
    expect(await automationLockState(pageB)).toEqual({ held: true, pending: 1 });
    expect(pendingStatus.document).toBeNull();
    expect(pendingStatus.history.undoCount).toBe(0);

    await releaseHeldAutomationLock(page);
    const result = await mutation;
    expect(result).toMatchObject({
      document: {
        height: 240,
        name: 'Cross-tab gate proof',
        revision: 1,
        width: 320,
      },
    });

    await expect.poll(async () => (await getStatus(pageB)).document?.revision ?? null).toBe(1);
    expect(await pageB.evaluate(() => (window as AutomationLockWindow).__automationMutationCalls ?? 0)).toBe(1);
    expect((await getStatus(pageB)).history.undoCount).toBe(0);
  } finally {
    await releaseHeldAutomationLock(page).catch(() => undefined);
    await pageB.close();
    pageAErrors.assertClean();
    pageBErrors.assertClean();
  }
});

test('serializes direct and DOM automation mutations behind an ordinary delayed image open', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  await page.evaluate(async () => {
    const api = window.gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    await api.createBlankDocument({
      height: 32,
      name: 'Ordinary open source',
      width: 32,
    });
  });

  await page.evaluate(() => {
    const testWindow = window as OrdinaryOpenRaceWindow;
    const nativeCreateImageBitmap = window.createImageBitmap.bind(window);
    const NativeDecompressionStream = window.DecompressionStream;
    let releaseDecode: (() => void) | null = null;
    let holdNextDecode = true;

    testWindow.__ordinaryOpenDecodeHeld = false;
    testWindow.__queuedDirectOpenMutationError = null;
    testWindow.__queuedDirectOpenMutationSettled = false;
    testWindow.__queuedDomOpenMutationError = null;
    testWindow.__queuedDomOpenMutationSettled = false;
    testWindow.__releaseOrdinaryOpenDecode = () => releaseDecode?.();
    // Whichever production decoder the open path uses claims the same one-shot
    // hold/release contract: bitmap decoding for browser-normalized sources, and
    // the native inflate stream for exact straight-alpha PNGs.
    const holdDecode = async () => {
      if (!holdNextDecode) return;
      holdNextDecode = false;
      await new Promise<void>((resolve) => {
        releaseDecode = resolve;
        testWindow.__ordinaryOpenDecodeHeld = true;
      });
    };
    window.createImageBitmap = (async (
      ...args: Parameters<typeof window.createImageBitmap>
    ) => {
      await holdDecode();
      return nativeCreateImageBitmap(...args);
    }) as typeof window.createImageBitmap;
    window.DecompressionStream = class extends NativeDecompressionStream {
      constructor(format: CompressionFormat) {
        super(format);
        if (format !== 'deflate') return;
        Object.defineProperty(this, 'readable', {
          value: super.readable.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
            start: holdDecode,
            transform(chunk, controller) { controller.enqueue(chunk); },
          })),
        });
      }
    };
    // Opens now decode in a module worker (src/lib/image/decodeWorkerClient.ts),
    // where neither hook above is visible. Hold the decode request at the worker
    // boundary: the decode is in flight and unanswered until released.
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      private readonly holdsDecode: boolean;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.holdsDecode = String(url).includes('/decode.worker');
      }
      override postMessage(message: unknown, transfer?: Transferable[] | StructuredSerializeOptions): void {
        if (!this.holdsDecode) { super.postMessage(message, transfer as StructuredSerializeOptions); return; }
        void holdDecode().then(() => super.postMessage(message, transfer as StructuredSerializeOptions));
      }
    };
  });

  try {
    await page
      .locator('#canvas-workspace input[type="file"][accept*=".gimpshop"]')
      .setInputFiles({
        buffer: ONE_PIXEL_PNG,
        mimeType: 'image/png',
        name: 'ordinary-delayed-open.png',
      });
    await expect.poll(() => page.evaluate(() =>
      Boolean((window as OrdinaryOpenRaceWindow).__ordinaryOpenDecodeHeld),
    )).toBe(true);

    await page.evaluate(() => {
      const testWindow = window as OrdinaryOpenRaceWindow;
      const api = testWindow.gimpshopAutomation;
      if (!api) throw new Error('The GIMPshop automation bridge is not ready.');

      void api.createBlankDocument({
        height: 18,
        name: 'Queued direct mutation',
        width: 18,
      }).catch((error: unknown) => {
        testWindow.__queuedDirectOpenMutationError = error instanceof Error ? error.message : String(error);
      }).finally(() => {
        testWindow.__queuedDirectOpenMutationSettled = true;
      });

      const commandId = 'ordinary-open-dom-mutation';
      const onResult = (event: Event) => {
        const detail = (event as CustomEvent<Record<string, unknown>>).detail;
        if (detail.id !== commandId) return;
        window.removeEventListener('gimpshop:automation-result', onResult);
        if (detail.ok !== true) {
          testWindow.__queuedDomOpenMutationError = typeof detail.error === 'string'
            ? detail.error
            : 'DOM command failed.';
        }
        testWindow.__queuedDomOpenMutationSettled = true;
      };
      window.addEventListener('gimpshop:automation-result', onResult);
      window.dispatchEvent(new CustomEvent('gimpshop:automation-command', {
        detail: {
          command: 'create-blank-document',
          id: commandId,
          payload: {
            height: 20,
            name: 'Queued DOM mutation',
            width: 20,
          },
        },
      }));
    });

    // The ordinary open holds the same automation Web Lock (useDocumentIO wraps
    // its transition in automationExecutionGate.runExclusive), so both queued
    // mutations must show up as PENDING on that lock. Waiting for that is the
    // real admission signal; neither can have run while it is queued.
    await expect.poll(() => automationLockState(page)).toEqual({ held: true, pending: 2 });
    expect(await page.evaluate(() =>
      Boolean((window as OrdinaryOpenRaceWindow).__queuedDirectOpenMutationSettled),
    )).toBe(false);
    expect(await page.evaluate(() =>
      Boolean((window as OrdinaryOpenRaceWindow).__queuedDomOpenMutationSettled),
    )).toBe(false);
    expect((await getStatus(page)).document?.name).toBe('Ordinary open source');

    await page.evaluate(() => {
      (window as OrdinaryOpenRaceWindow).__releaseOrdinaryOpenDecode?.();
    });
    await expect.poll(() => page.evaluate(() =>
      Boolean((window as OrdinaryOpenRaceWindow).__queuedDirectOpenMutationSettled),
    )).toBe(true);
    await expect.poll(() => page.evaluate(() =>
      Boolean((window as OrdinaryOpenRaceWindow).__queuedDomOpenMutationSettled),
    )).toBe(true);
    expect(await page.evaluate(() =>
      (window as OrdinaryOpenRaceWindow).__queuedDirectOpenMutationError,
    )).toBeNull();
    expect(await page.evaluate(() =>
      (window as OrdinaryOpenRaceWindow).__queuedDomOpenMutationError,
    )).toBeNull();
    await expect.poll(async () => (await getStatus(page)).document?.name ?? null)
      .toBe('Queued DOM mutation');

    const tabs = page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab');
    await expect(tabs).toHaveCount(2);
    await tabs.first().click();
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => (await getStatus(page)).document?.name ?? null)
      .toBe('Ordinary open source');
  } finally {
    await page.evaluate(() => {
      (window as OrdinaryOpenRaceWindow).__releaseOrdinaryOpenDecode?.();
    }).catch(() => undefined);
    browserErrors.assertClean();
  }
});

test('mounted Adaptive Batch Treatment stays local through inspect, canary, approval, and durable receipts', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  const api = libraryApi(page);
  await page.locator('[data-hub-nav="start"]').click();
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.width ?? null).toBe(1600);

  await api.runEditorCommand('editor.window.toggle-project-panel');
  await expect(page.locator('#project-panel')).toBeVisible();
  const project = await api.createProject('Adaptive mounted project');
  await page.locator(`[data-project-add-document="${project.id}"]`).click();
  await expect.poll(async () => (await api.getProjectAnalytics(project.id)).documentCount).toBe(1);
  await api.createBlankDocument(1600, 1000, 'Adaptive second target');
  await page.locator(`[data-project-add-document="${project.id}"]`).click();
  await expect.poll(async () => (await api.getProjectAnalytics(project.id)).documentCount).toBe(2);
  const sources = (await api.listProjects()).find(candidate => candidate.id === project.id)?.documents;
  expect(sources).toHaveLength(2);
  const activeSource = sources?.find(source => source.title === 'Adaptive second target');
  expect(activeSource).toBeDefined();
  const originalStatus = await getStatus(page);

  // Move from the editor to the project detail without a provider or an
  // automation bridge shortcut. The mounted workflow is reachable only from
  // the real project card and its explicit AI/automation entry point.
  await api.runEditorCommand('editor.window.project-hub');
  await expect(page.locator('#project-hub')).toBeVisible();
  await page.locator('[data-hub-nav="projects"]').click();
  await page.locator(`[data-project-card="${project.id}"]`).click();
  const storedProjects = () => page.evaluate(async () => {
    const { loadProjectsStrict } = await (0, eval)('import("/src/lib/library/libraryDb.ts")') as typeof import('@/lib/library/libraryDb');
    return loadProjectsStrict();
  });
  // Creating the second document replaces the live first one; Project Detail
  // saves that linked session before the inspect-only workflow begins.
  await expect.poll(async () => (await storedProjects()).find(candidate => candidate.id === project.id)?.editingSession)
    .toEqual({ documentIds: [activeSource?.id], activeDocumentId: activeSource?.id });
  const beforeLibrary = await api.getProjectAnalytics(project.id);
  const beforeProjects = await api.listProjects();
  const beforeStoredProjects = await storedProjects();
  await page.getByRole('button', { name: 'Open AI and automation for this project' }).click();
  await expect(page.getByRole('dialog', { name: 'Automate Project' })).toBeVisible();
  await page.getByRole('button', { name: 'Adaptive Batch Treatment…' }).click();
  await expect(page.getByRole('heading', { name: 'Adaptive Batch Treatment' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Queue Automation' })).toHaveCount(0);
  await expect(page.getByLabel('Choose a recipe')).toHaveCount(0);
  // Keep the explicit adaptive route usable in the narrow workspace without
  // reintroducing the ordinary sticky queue control.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Adaptive Batch Treatment' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Queue Automation' })).toHaveCount(0);
  const adaptiveSection = page.getByRole('region', { name: 'Adaptive Batch Treatment' });
  await expect(adaptiveSection).toContainText('Local-only, provider-free active-layer opacity treatment');
  await expect(adaptiveSection).toContainText('No pixels, project files, Library records, or raw goals leave this device.');
  await expect(adaptiveSection).toContainText('Transparent PNG, 1×, “-adaptive” suffix');
  await page.getByRole('button', { name: 'Configure Local Envelope' }).click();

  const targetChecks = adaptiveSection.getByRole('checkbox');
  await expect(targetChecks).toHaveCount(2);
  await targetChecks.nth(1).uncheck();
  await expect(targetChecks.nth(0)).toBeDisabled();
  await expect(adaptiveSection).toContainText('Keep at least one target selected.');
  await targetChecks.nth(1).check();
  await expect(adaptiveSection.locator('#adaptive-canary-source option')).toHaveText(['Untitled', 'Adaptive second target']);

  // The test is explicitly hostile to accidental transport and durable writes.
  // Fetch/XHR are provider/network sentinels; the Library snapshots below are
  // the persisted source of truth before and after the inspect-only stage.
  await page.evaluate(() => {
    const target = window as Window & { __adaptiveNetworkCalls?: number };
    target.__adaptiveNetworkCalls = 0;
    const originalFetch = window.fetch;
    window.fetch = (...args) => {
      target.__adaptiveNetworkCalls = (target.__adaptiveNetworkCalls ?? 0) + 1;
      return originalFetch(...args);
    };
    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = (function (
      this: XMLHttpRequest,
      ...args: Parameters<XMLHttpRequest['open']>
    ) {
      target.__adaptiveNetworkCalls = (target.__adaptiveNetworkCalls ?? 0) + 1;
      return originalOpen.apply(this, args);
    }) as XMLHttpRequest['open'];
  });

  const inspectButton = page.getByRole('button', { name: 'Inspect Test Photo Locally' });
  await expect(inspectButton).toBeEnabled();
  await inspectButton.click();
  await expect(page.getByRole('button', { name: 'Run Disposable Test' })).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { __adaptiveNetworkCalls?: number }).__adaptiveNetworkCalls ?? 0)).toBe(0);
  expect(await api.getProjectAnalytics(project.id)).toEqual(beforeLibrary);
  expect(await api.listProjects()).toEqual(beforeProjects);
  expect(await storedProjects()).toEqual(beforeStoredProjects);
  expect(await getStatus(page)).toMatchObject({
    document: originalStatus.document,
    activeLayer: originalStatus.activeLayer,
    history: originalStatus.history,
    structure: originalStatus.structure,
  });

  // The disposable run must mutate only the transient copy, proving N→N+1
  // and a postcondition while restoring the original editor tab exactly.
  const disposable = page.waitForEvent('download', { timeout: 1_000 }).then(
    () => true,
    () => false,
  );
  await page.getByRole('button', { name: 'Run Disposable Test' }).click();
  await expect(page.getByText('Exact Local Canary Review', { exact: true })).toBeVisible();
  await expect(page.getByAltText('Local canary before preview')).toBeVisible();
  await expect(page.getByAltText('Local canary after preview')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent ?? '')).toContain('Approve & Queue');
  expect(await disposable).toBe(false);
  expect(await page.evaluate(() => (window as Window & { __adaptiveNetworkCalls?: number }).__adaptiveNetworkCalls ?? 0)).toBe(0);
  expect(await api.getProjectAnalytics(project.id)).toEqual(beforeLibrary);
  expect(await storedProjects()).toEqual(beforeStoredProjects);
  expect(await getStatus(page)).toMatchObject({
    document: originalStatus.document,
    activeLayer: originalStatus.activeLayer,
    history: originalStatus.history,
    structure: originalStatus.structure,
  });

  // Approve exactly once. A durable adaptive job is created, and the visible
  // queued receipt must not claim completion before the local runner verifies
  // and exports the target.
  await page.getByRole('button', { name: 'Approve & Queue' }).click();
  await expect(page.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible();
  await expect(page.getByText('Adaptive Batch Treatment queued.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'View Jobs' })).toBeVisible();
  await page.getByRole('button', { name: 'View Jobs' }).click();
  const jobsDialog = page.getByRole('dialog', { name: /Automation Jobs/ });
  await expect(jobsDialog).toBeVisible();
  await expect.poll(async () => jobsDialog.getByText(automationJobPhotoCountsLabel({ processed: 2, skipped: 0 }, false), { exact: true }).count(), { timeout: 60_000 }).toBeGreaterThan(0);
  await expect(jobsDialog).toContainText(/2 processed/);
  // The export count now lives in the job card's progress row (the planner that showed it is replaced by Jobs).
  await expect(jobsDialog).toContainText(/2 browser download requests initiated/);
  expect(await page.evaluate(() => (window as Window & { __adaptiveNetworkCalls?: number }).__adaptiveNetworkCalls ?? 0)).toBe(0);
  expect(await api.getProjectAnalytics(project.id)).toEqual(beforeLibrary);
  expect(await storedProjects()).toEqual(beforeStoredProjects);
  browserErrors.assertClean();
});

test('keeps a queued ordinary open from discarding a document draft started while it waits', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.name ?? null).toBe('Untitled');
  await installHeldAutomationLock(page);

  try {
    await page
      .locator('#canvas-workspace input[type="file"][accept*=".gimpshop"]')
      .setInputFiles({
        buffer: ONE_PIXEL_PNG,
        mimeType: 'image/png',
        name: 'queued-behind-automation.png',
      });
    await expect.poll(async () => {
      const state = await page.evaluate(async (lockName) => {
        const locks = await navigator.locks.query();
        return locks.pending!.some((lock) => lock.name === lockName);
      }, AUTOMATION_LOCK_NAME);
      return state;
    }).toBe(true);

    expect(await page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      const state = useEditorStore.getState();
      if (!state.document) throw new Error('The source document is unavailable.');
      const begun = state.beginLayerOpacityChange(state.document.activeLayerId!);
      if (begun.status !== 'started') throw new Error('The opacity gesture was refused.');
      (window as AutomationLockWindow).__opacityToken = begun.token;
      return useEditorStore.getState().opacityDraft !== null;
    })).toBe(true);

    await releaseHeldAutomationLock(page);
    await expect(page.getByText(LAYER_OPACITY_DRAFT_COPY.blocked, { exact: true }))
      .toBeVisible();
    await expect.poll(async () => (await getStatus(page)).document?.name ?? null)
      .toBe('Untitled');
    await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(1);
    expect(await page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      return useEditorStore.getState().opacityDraft !== null;
    })).toBe(true);
  } finally {
    await releaseHeldAutomationLock(page).catch(() => undefined);
    await page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      const state = useEditorStore.getState();
      const token = (window as AutomationLockWindow).__opacityToken;
      if (token) state.cancelLayerOpacityChange(token);
      delete (window as AutomationLockWindow).__opacityToken;
    }).catch(() => undefined);
    browserErrors.assertClean();
  }
});

test('keeps a queued ordinary open from discarding an inline text edit started while it waits', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.name ?? null).toBe('Untitled');
  await installHeldAutomationLock(page);

  try {
    await page
      .locator('#canvas-workspace input[type="file"][accept*=".gimpshop"]')
      .setInputFiles({
        buffer: ONE_PIXEL_PNG,
        mimeType: 'image/png',
        name: 'queued-behind-inline-text.png',
      });
    await expect.poll(async () => {
      const state = await page.evaluate(async (lockName) => {
        const locks = await navigator.locks.query();
        return locks.pending!.some((lock) => lock.name === lockName);
      }, AUTOMATION_LOCK_NAME);
      return state;
    }).toBe(true);

    await page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      useEditorStore.getState().setActiveTool('text');
    });
    const canvas = mainCanvas(page);
    const canvasBox = await canvas.boundingBox();
    if (!canvasBox) throw new Error('The editor canvas is unavailable.');
    await canvas.click({
      position: {
        x: canvasBox.width * 0.5,
        y: canvasBox.height * 0.5,
      },
    });
    const inlineEditor = page.getByRole('textbox', { name: /Edit text on canvas for/ });
    await expect(inlineEditor).toBeVisible();
    await inlineEditor.fill('Keep this queued text draft');

    await releaseHeldAutomationLock(page);
    await expect(page.getByText('Finish or cancel the active edit before changing document tabs.', { exact: true }))
      .toBeVisible();
    await expect.poll(async () => (await getStatus(page)).document?.name ?? null)
      .toBe('Untitled');
    await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(1);
    await expect(inlineEditor).toHaveValue('Keep this queued text draft');
  } finally {
    await releaseHeldAutomationLock(page).catch(() => undefined);
    const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
    if (await cancel.isVisible().catch(() => false)) await cancel.click();
    browserErrors.assertClean();
  }
});

test('refuses Place as Layer when a draft starts while it waits for the execution gate', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.name ?? null).toBe('Untitled');
  await installHeldAutomationLock(page);

  try {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Place as Layer…', exact: true }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      buffer: ONE_PIXEL_PNG,
      mimeType: 'image/png',
      name: 'queued-place-with-draft.png',
    });
    await expect.poll(async () => {
      const state = await page.evaluate(async (lockName) => {
        const locks = await navigator.locks.query();
        return locks.pending!.some((lock) => lock.name === lockName);
      }, AUTOMATION_LOCK_NAME);
      return state;
    }).toBe(true);

    expect(await page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      const state = useEditorStore.getState();
      if (!state.document) throw new Error('The source document is unavailable.');
      const begun = state.beginLayerOpacityChange(state.document.activeLayerId!);
      if (begun.status !== 'started') throw new Error('The opacity gesture was refused.');
      (window as AutomationLockWindow).__opacityToken = begun.token;
      state.previewLayerOpacity(begun.token, 0.5);
      return useEditorStore.getState().opacityDraft !== null;
    })).toBe(true);

    await releaseHeldAutomationLock(page);
    await expect(page.getByText(LAYER_OPACITY_DRAFT_COPY.blocked, { exact: true }))
      .toBeVisible();
    await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);

    const result = await page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      let state = useEditorStore.getState();
      if (!state.document) throw new Error('The source document is unavailable.');
      const layerId = state.document.activeLayerId!;
      const token = (window as AutomationLockWindow).__opacityToken;
      if (!token) throw new Error('The opacity gesture token is unavailable.');
      state.commitLayerOpacityChange(token);
      delete (window as AutomationLockWindow).__opacityToken;
      useEditorStore.getState().undo();
      state = useEditorStore.getState();
      return {
        draftActive: state.opacityDraft !== null,
        layerCount: state.document?.layers.length ?? 0,
        opacity: state.document?.layers.find((layer) => layer.id === layerId)?.opacity ?? null,
      };
    });
    expect(result).toEqual({
      draftActive: false,
      layerCount: 1,
      opacity: 1,
    });
  } finally {
    await releaseHeldAutomationLock(page).catch(() => undefined);
    browserErrors.assertClean();
  }
});

test('serializes Place as Layer and refuses to publish a decoded layer when a draft starts', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await clickStartMoreOption(page);
  await expect.poll(async () => (await getStatus(page)).document?.name ?? null).toBe('Untitled');
  await page.evaluate(() => {
    const testWindow = window as OrdinaryOpenRaceWindow;
    const nativeCreateImageBitmap = window.createImageBitmap.bind(window);
    const NativeDecompressionStream = window.DecompressionStream;
    let releaseDecode: (() => void) | null = null;
    let holdNextDecode = true;
    testWindow.__ordinaryOpenDecodeHeld = false;
    testWindow.__releaseOrdinaryOpenDecode = () => releaseDecode?.();
    // Whichever production decoder the open path uses claims the same one-shot
    // hold/release contract: bitmap decoding for browser-normalized sources, and
    // the native inflate stream for exact straight-alpha PNGs.
    const holdDecode = async () => {
      if (!holdNextDecode) return;
      holdNextDecode = false;
      await new Promise<void>((resolve) => {
        releaseDecode = resolve;
        testWindow.__ordinaryOpenDecodeHeld = true;
      });
    };
    window.createImageBitmap = (async (
      ...args: Parameters<typeof window.createImageBitmap>
    ) => {
      await holdDecode();
      return nativeCreateImageBitmap(...args);
    }) as typeof window.createImageBitmap;
    window.DecompressionStream = class extends NativeDecompressionStream {
      constructor(format: CompressionFormat) {
        super(format);
        if (format !== 'deflate') return;
        Object.defineProperty(this, 'readable', {
          value: super.readable.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
            start: holdDecode,
            transform(chunk, controller) { controller.enqueue(chunk); },
          })),
        });
      }
    };
    // Opens now decode in a module worker (src/lib/image/decodeWorkerClient.ts),
    // where neither hook above is visible. Hold the decode request at the worker
    // boundary: the decode is in flight and unanswered until released.
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      private readonly holdsDecode: boolean;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.holdsDecode = String(url).includes('/decode.worker');
      }
      override postMessage(message: unknown, transfer?: Transferable[] | StructuredSerializeOptions): void {
        if (!this.holdsDecode) { super.postMessage(message, transfer as StructuredSerializeOptions); return; }
        void holdDecode().then(() => super.postMessage(message, transfer as StructuredSerializeOptions));
      }
    };
  });

  try {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Place as Layer…', exact: true }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      buffer: ONE_PIXEL_PNG,
      mimeType: 'image/png',
      name: 'delayed-place.png',
    });
    await expect.poll(() => page.evaluate(() =>
      Boolean((window as OrdinaryOpenRaceWindow).__ordinaryOpenDecodeHeld),
    )).toBe(true);

    let queuedCommandSettled = false;
    const queuedCommand = libraryApi(page)
      .runEditorCommand('editor.view.fit-on-screen')
      .finally(() => {
        queuedCommandSettled = true;
      });
    // The held "Place as Layer…" decode owns the automation Web Lock, so the
    // editor command must be observable as queued behind it before we can claim
    // it has not run. The lock manager reports that admission directly.
    await expect.poll(() => automationLockState(page)).toEqual({ held: true, pending: 1 });
    expect(queuedCommandSettled).toBe(false);

    await page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      const state = useEditorStore.getState();
      if (!state.document) throw new Error('The source document is unavailable.');
      const begun = state.beginLayerOpacityChange(state.document.activeLayerId!);
      if (begun.status !== 'started') throw new Error('The opacity gesture was refused.');
      (window as AutomationLockWindow).__opacityToken = begun.token;
      state.previewLayerOpacity(begun.token, 0.5);
    });
    await page.evaluate(() => {
      (window as OrdinaryOpenRaceWindow).__releaseOrdinaryOpenDecode?.();
    });

    await queuedCommand;
    await expect(page.getByText(LAYER_OPACITY_DRAFT_COPY.blocked, { exact: true }))
      .toBeVisible();
    const status = await getStatus(page);
    expect(status.document?.name).toBe('Untitled');
    expect(status.activeLayer?.opacity).toBe(0.5);
    expect(status.structure.layerCount).toBe(1);
    expect(status.history.undoCount).toBe(0);
    const result = await page.evaluate(async () => {
      const { useEditorStore } = await import('/src/state/editorStore.ts');
      let state = useEditorStore.getState();
      if (!state.document) throw new Error('The source document is unavailable.');
      const layerId = state.document.activeLayerId!;
      const token = (window as AutomationLockWindow).__opacityToken;
      if (!token) throw new Error('The opacity gesture token is unavailable.');
      state.commitLayerOpacityChange(token);
      delete (window as AutomationLockWindow).__opacityToken;
      useEditorStore.getState().undo();
      state = useEditorStore.getState();
      return {
        draftActive: state.opacityDraft !== null,
        layerCount: state.document?.layers.length ?? 0,
        opacity: state.document?.layers.find((layer) => layer.id === layerId)?.opacity ?? null,
      };
    });
    expect(result).toEqual({
      draftActive: false,
      layerCount: 1,
      opacity: 1,
    });
  } finally {
    await page.evaluate(() => {
      (window as OrdinaryOpenRaceWindow).__releaseOrdinaryOpenDecode?.();
    }).catch(() => undefined);
    browserErrors.assertClean();
  }
});

test('fails closed when Web Locks are unavailable before app load', async ({ browser, page }) => {
  await openFreshEditor(page);
  const origin = new URL(page.url()).origin + '/';
  const context = await browser.newContext({ viewport: { height: 1000, width: 1440 } });
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'locks', {
      configurable: true,
      get: () => undefined,
    });
  });

  const noLocksPage = await context.newPage();
  const browserErrors = collectBrowserErrors(noLocksPage);

  try {
    await noLocksPage.goto(origin);
    await expect(noLocksPage.locator('#canvas-workspace')).toBeVisible();
    await expect.poll(() => noLocksPage.evaluate(() => Boolean(window.gimpshopAutomation))).toBe(true);

    const status = await getStatus(noLocksPage);
    expect(status.automationExecution).toEqual({ available: false, reason: 'web-locks-missing' });
    expect(status.document).toBeNull();

    const rejection = await noLocksPage.evaluate(async () => {
      const api = window.gimpshopAutomation;

      if (!api) {
        throw new Error('The GIMPshop automation bridge is not ready.');
      }

      try {
        await api.createBlankDocument({ height: 120, name: 'Should not run', width: 120 });
        return null;
      } catch (error) {
        const candidate = error as { code?: unknown; message?: unknown; name?: unknown; reason?: unknown };
        return {
          code: typeof candidate.code === 'string' ? candidate.code : null,
          message: typeof candidate.message === 'string' ? candidate.message : null,
          name: typeof candidate.name === 'string' ? candidate.name : null,
          reason: typeof candidate.reason === 'string' ? candidate.reason : null,
        };
      }
    });

    expect(rejection).toMatchObject({
      code: 'cross_tab_coordination_unavailable',
      name: 'AutomationExecutionUnavailableError',
      reason: 'web-locks-missing',
    });
    expect(rejection?.message).toContain('cross-tab coordination');

    const after = await getStatus(noLocksPage);
    expect(after.document).toBeNull();
    expect(after.history.undoCount).toBe(0);
  } finally {
    browserErrors.assertClean();
    await context.close();
  }
});

test('preserves correlation-only AI Treatment replay provenance across window and DOM transports', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  const evidence = await page.evaluate(async () => {
    const api = window.gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');

    await api.createBlankDocument({
      height: 24,
      name: 'Replay report transport proof',
      width: 24,
    });

    const plans = await import('/src/lib/automation/project/aiTreatmentPlan.ts');
    const artifact = plans.createAiTreatmentPlanArtifact({
      createdAt: '2026-07-28T12:00:00.000Z',
      goal: 'private-goal-must-not-enter-report',
      modelLabel: 'Local test model',
      projectId: 'private-project-must-not-enter-report',
      projectUpdatedAt: 1,
      providerLabel: 'Local test provider',
      recipeSnapshot: {
        description: 'Verify replay report provenance.',
        id: 'replay-report-transport-proof',
        loop: 'product-cleanup',
        name: 'Replay Report Transport Proof',
        steps: [
          { action: 'denoise', type: 'apply-photo-action' },
          {
            export: { fileSuffix: 'ai-treatment', format: 'png' },
            type: 'export',
          },
        ],
        tags: ['test'],
      },
      selectedProjectRefIds: ['private-target-must-not-enter-report'],
      toolCallSummaries: [
        {
          command: 'run-recipe-json',
          stepCount: 2,
          tool: 'gimpshop.apply_recipe',
        },
      ],
    });
    const artifactJson = plans.serializeAiTreatmentPlanArtifact(artifact);

    const nextReport = () =>
      new Promise<Record<string, unknown>>((resolve) => {
        window.addEventListener(
          'gimpshop:automation-report',
          (event) =>
            resolve((event as CustomEvent<Record<string, unknown>>).detail),
          { once: true },
        );
      });
    const summarize = (detail: Record<string, unknown>) => {
      const provenance =
        detail.provenance && typeof detail.provenance === 'object'
          ? (detail.provenance as Record<string, unknown>)
          : null;
      const result =
        detail.result && typeof detail.result === 'object'
          ? (detail.result as Record<string, unknown>)
          : null;
      return {
        kind: detail.kind,
        planFingerprint: provenance?.planFingerprint,
        provenanceKind: provenance?.kind,
        recipeId: result?.recipeId,
        serialized: JSON.stringify(detail),
        source: detail.source,
      };
    };

    const windowReportPending = nextReport();
    const windowResult = await api.runAiTreatmentArtifact(artifactJson);
    const windowReport = summarize(await windowReportPending);

    const commandId = 'replay-report-dom-proof';
    const domReportPending = nextReport();
    const domResultPending = new Promise<Record<string, unknown>>((resolve) => {
      const onResult = (event: Event) => {
        const detail = (event as CustomEvent<Record<string, unknown>>).detail;
        if (detail.id !== commandId) return;
        window.removeEventListener('gimpshop:automation-result', onResult);
        resolve(detail);
      };
      window.addEventListener('gimpshop:automation-result', onResult);
    });
    window.dispatchEvent(
      new CustomEvent('gimpshop:automation-command', {
        detail: {
          command: 'run-ai-treatment-artifact',
          id: commandId,
          payload: { artifact: artifactJson },
        },
      }),
    );
    const [domReport, domResult] = await Promise.all([
      domReportPending.then(summarize),
      domResultPending,
    ]);

    return {
      artifactJson,
      domReport,
      domResultHasProvenance:
        domResult.result !== null &&
        typeof domResult.result === 'object' &&
        Object.hasOwn(domResult.result, 'provenance'),
      fingerprint: artifact.planFingerprint,
      windowReport,
      windowResultHasProvenance: Object.hasOwn(windowResult, 'provenance'),
    };
  });

  for (const report of [evidence.windowReport, evidence.domReport]) {
    expect(report).toMatchObject({
      kind: 'run',
      planFingerprint: evidence.fingerprint,
      provenanceKind: 'ai-treatment-plan-replay',
      recipeId: 'replay-report-transport-proof',
    });
    expect(report.serialized).not.toContain('private-goal-must-not-enter-report');
    expect(report.serialized).not.toContain(
      'private-project-must-not-enter-report',
    );
    expect(report.serialized).not.toContain(
      'private-target-must-not-enter-report',
    );
  }
  expect(evidence.windowReport.source).toBe('browser-api');
  expect(evidence.domReport.source).toBe('dom-event');
  expect(evidence.windowResultHasProvenance).toBe(false);
  expect(evidence.domResultHasProvenance).toBe(false);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setExperienceMode('pro');
    await window.gimpshopAutomation?.createBlankDocument({
      height: 24,
      name: 'Visible replay inbox proof',
      width: 24,
    });
  });
  await page.getByText('Visible replay inbox proof', { exact: true }).click();
  const automationHeader = page.getByText('Automation', { exact: true });
  await expect(automationHeader).toBeVisible();
  await automationHeader.click();
  await page.getByText('Developer & Agent Integrations', { exact: true }).click();
  const agentCommand = page.getByLabel('Automation agent command');
  await agentCommand.scrollIntoViewIfNeeded();
  await expect(agentCommand).toBeVisible();
  await agentCommand.fill(JSON.stringify({
    command: 'run-ai-treatment-artifact',
    payload: { artifact: evidence.artifactJson },
  }));
  await page.getByRole('button', { name: 'Run Agent Command' }).click();
  const inboxReport = page.getByLabel(
    'Replay Report Transport Proof AI Treatment Plan Replay report',
  );
  await expect(inboxReport).toBeVisible();
  await expect(inboxReport).toHaveValue(/## Replay Provenance/);
  await expect(inboxReport).toHaveValue(new RegExp(evidence.fingerprint));
  await expect(inboxReport).not.toHaveValue(/private-goal-must-not-enter-report/);
  await expect(inboxReport).not.toHaveValue(/private-project-must-not-enter-report/);
  await expect(inboxReport).not.toHaveValue(/private-target-must-not-enter-report/);
  browserErrors.assertClean();
});

test('labels deterministic DOM mock-edit reports with their DOM transport', async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  const evidence = await page.evaluate(async () => {
    const commandId = 'dom-mock-report-source-proof';
    const reportPending = new Promise<Record<string, unknown>>((resolve) => {
      window.addEventListener(
        'gimpshop:automation-report',
        (event) => resolve((event as CustomEvent<Record<string, unknown>>).detail),
        { once: true },
      );
    });
    const resultPending = new Promise<Record<string, unknown>>((resolve) => {
      const onResult = (event: Event) => {
        const detail = (event as CustomEvent<Record<string, unknown>>).detail;
        if (detail.id !== commandId) return;
        window.removeEventListener('gimpshop:automation-result', onResult);
        resolve(detail);
      };
      window.addEventListener('gimpshop:automation-result', onResult);
    });

    window.dispatchEvent(
      new CustomEvent('gimpshop:automation-command', {
        detail: {
          command: 'run-openai-mock-edit',
          id: commandId,
          payload: {
            document: {
              height: 24,
              name: 'DOM mock report source proof',
              width: 24,
            },
            includeImageContext: false,
            instruction: 'Denoise this image.',
            maxRounds: 2,
          },
        },
      }),
    );

    const [report, result] = await Promise.all([reportPending, resultPending]);

    return {
      kind: report.kind,
      resultOk: result.ok,
      source: report.source,
    };
  });

  expect(evidence).toEqual({
    kind: 'run',
    resultOk: true,
    source: 'dom-event',
  });
  browserErrors.assertClean();
});
