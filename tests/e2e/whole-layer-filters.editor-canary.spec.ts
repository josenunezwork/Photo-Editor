import { expect, test, type Page } from '@playwright/test';

import { collectBrowserErrors, getStatus, openFreshEditor, settleRender } from './helpers';

/**
 * The 22 whole-layer CPU filters live in a Worker (GR1 Lane H). Before that they were behind a
 * first-use `await import()` on the main thread (CS3a-1 bundle repair); they are now behind a
 * first-use `new Worker()`, and the main thread never loads the registry at all. Byte gates prove
 * the bytes left the main graph; only a browser can prove the command still works once they have.
 *
 * This spec asserts the whole boundary, in both directions:
 *  - neither the worker entry nor the filter registry is fetched by an ordinary editor boot, and
 *  - invoking a whole-layer filter constructs the worker and completes the edit, with the document
 *    revision actually advancing and no console error on the way.
 *
 * The worker ENTRY is the direction-2 witness rather than the registry: `new Worker(url)` is a
 * page-initiated request and is therefore reported to `page.on('request')` whatever the build
 * serves; the registry is fetched by the worker thread itself, which is a less dependable thing to
 * assert against across dev and preview servers.
 *
 * `editor.image.equalize` is the command under test because it is the one
 * whole-layer filter that declares no parameters, so it runs headlessly through
 * the automation bridge with no dialog and no `allowUi` grant.
 */

interface RegistryProbeWindow {
  gimpshopAutomation?: {
    runEditorCommand: (request: { id: string }) => Promise<{ outcome: string }>;
  };
}

/**
 * Records every URL the page requests, from before the first navigation.
 *
 * Playwright's request event rather than `performance.getEntriesByType`: the
 * Resource Timing buffer caps at 250 entries by default, and a Vite dev boot
 * requests far more modules than that, so the browser-side probe silently drops
 * exactly the evidence this spec exists to read.
 */
function recordRequests(page: Page): { urls: () => readonly string[] } {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return { urls: () => urls };
}

const REGISTRY_MODULE = 'wholeLayerFilterRegistry';
const WORKER_ENTRY_MODULE = 'wholeLayerFilter.worker';

async function seedGradientDocument(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const api = (window as RegistryProbeWindow & {
      gimpshopAutomation?: { createBlankDocument: (payload: { height: number; name: string; width: number }) => Promise<unknown> };
    }).gimpshopAutomation;

    if (!api) throw new Error('The automation bridge is not ready for the whole-layer filter fixture.');
    await api.createBlankDocument({ height: 8, name: 'Whole-layer filter browser proof', width: 8 });

    const state = editor.useEditorStore.getState();
    const layer = state.document?.layers[0];
    const bridge = state.resourceBridge;
    if (!layer || !bridge) throw new Error('The whole-layer filter backdrop resource is unavailable.');

    // A compressed mid-tone ramp: Equalize is a histogram stretch, so a flat or
    // already-uniform layer would let a broken filter "pass" by doing nothing.
    const pixels = new Uint8Array(8 * 8 * 4);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const offset = (y * 8 + x) * 4;
        const value = 100 + x * 4;
        pixels.set([value, value, value, 255], offset);
      }
    }
    bridge.applyImage(layer.id, 'layer', 8, 8, pixels, 1);
    editor.useEditorStore.getState().setActiveLayer(layer.id);
    editor.useEditorStore.getState().setActiveEditTarget({ kind: 'layer', layerId: layer.id });
    editor.useEditorStore.getState().setExperienceMode('pro');
    editor.useEditorStore.getState().setHubOpen(false);
  });

  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await settleRender(page);
}

test.describe('whole-layer filters load on first use', () => {
  test('an editor boot never fetches the filter worker, and invoking one still applies', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    const requests = recordRequests(page);

    await openFreshEditor(page);
    await seedGradientDocument(page);

    // Direction 1: the eviction is real. A booted editor with a document open has touched neither
    // the worker entry nor the registry. If someone turns CanvasView's `import type` into a value
    // import, or moves the worker construction onto the boot path, this fails long before the byte
    // fence notices.
    expect(
      requests.urls().filter((url) => url.includes(REGISTRY_MODULE) || url.includes(WORKER_ENTRY_MODULE)),
      'the whole-layer filter worker and registry must not be fetched by an ordinary editor boot',
    ).toEqual([]);

    const revisionBefore = (await getStatus(page)).document?.revision ?? null;
    expect(revisionBefore, 'the fixture document must be open before the filter runs').not.toBeNull();

    // Direction 2: the deferred path still completes the edit.
    const result = await page.evaluate(async () => {
      const api = (window as RegistryProbeWindow).gimpshopAutomation;
      if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
      return api.runEditorCommand({ id: 'editor.image.equalize' });
    });

    expect(result.outcome).toBe('completed');

    // The revision is the edit's own witness: `outcome: 'completed'` says the
    // command ran, this says the pixels were actually committed to history.
    await expect.poll(async () => (await getStatus(page)).document?.revision ?? null).not.toBe(revisionBefore);

    // The worker was actually constructed — which is the whole point of the migration. A main
    // thread that quietly went back to running the kernel itself would still advance the revision
    // above and would fail here.
    await expect
      .poll(() => requests.urls().some((url) => url.includes(WORKER_ENTRY_MODULE)))
      .toBe(true);

    await settleRender(page);
    errors.assertClean();
  });
});
