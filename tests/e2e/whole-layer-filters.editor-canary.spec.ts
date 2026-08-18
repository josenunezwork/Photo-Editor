import { expect, test, type Page } from '@playwright/test';

import { collectBrowserErrors, getStatus, openFreshEditor, settleRender } from './helpers';

/**
 * The 22 whole-layer CPU filters moved behind a first-use `await import()` in
 * `wholeLayerFilterActions.ts` so their ~12 kB gzip of pixel math stops riding
 * the boot path (CS3a-1 bundle repair). Byte gates prove the bytes left the
 * entry chunk; only a browser can prove the command still works once they have.
 *
 * This spec asserts the whole boundary, in both directions:
 *  - the registry module is NOT fetched by an ordinary editor boot, and
 *  - invoking a whole-layer filter fetches it and completes the edit, with the
 *    document revision actually advancing and no console error on the way.
 *
 * `editor.image.equalize` is the command under test because it is the one
 * whole-layer filter that declares no parameters, so it runs headlessly through
 * the automation bridge with no dialog and no `allowUi` grant.
 */

interface RegistryProbeWindow extends Window {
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
  test('an editor boot never fetches the filter registry, and invoking one still applies', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    const requests = recordRequests(page);

    await openFreshEditor(page);
    await seedGradientDocument(page);

    // Direction 1: the eviction is real. A booted editor with a document open
    // has not touched the registry. If someone turns CanvasView's `import type`
    // into a value import, this fails long before the byte fence notices.
    expect(
      requests.urls().filter((url) => url.includes(REGISTRY_MODULE)),
      'the whole-layer filter registry must not be fetched by an ordinary editor boot',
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

    await expect
      .poll(() => requests.urls().some((url) => url.includes(REGISTRY_MODULE)))
      .toBe(true);

    await settleRender(page);
    errors.assertClean();
  });
});
