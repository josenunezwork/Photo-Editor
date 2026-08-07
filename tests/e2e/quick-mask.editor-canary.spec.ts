import { expect, test, type Page } from '@playwright/test';

import { collectBrowserErrors, libraryApi, openFreshEditor, settleRender } from './helpers';

/**
 * Quick mask browser canaries (IMP19 Lane D).
 *
 * State-level by design, per docs/agents/e2e-discipline.md: pointer-capture
 * paint drags are NOT reliably scriptable, so the routing seam's math and
 * history contract are asserted through the same store/module calls the
 * pointer-up path makes, and the toggle rides the real command surface via
 * the automation bridge. Only the keyboard chord and the overlay-canvas tint
 * probe exercise real browser surfaces.
 */

interface QuickMaskProbeWindow extends Window {
  __quickMaskSelectionBefore?: unknown;
}

async function openQuickMaskFixture(page: Page, name: string): Promise<void> {
  await openFreshEditor(page);
  await libraryApi(page).createBlankDocument(320, 200, name);
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setHubOpen(false);
  });
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  // Gate on quiet ground BEFORE any toggle: document mounted, mode off.
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    return Boolean(state.document) && !state.quickMaskActive;
  })).toBe(true);
  await settleRender(page);
}

function quickMaskActive(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().quickMaskActive;
  });
}

test('quick mask enter/exit is a lossless identity round trip on a feathered selection', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openQuickMaskFixture(page, 'Quick mask round trip');
  const api = libraryApi(page);

  await page.evaluate(async () => {
    const [editor, selectionModule] = await Promise.all([
      import('/src/state/editorStore.ts'),
      import('/src/model/Selection.ts'),
    ]);
    const state = editor.useEditorStore.getState();
    const doc = state.document;

    if (!doc) throw new Error('The quick mask fixture document is missing.');

    // Fractional, feathered coverage: the round trip must preserve it exactly.
    const data = new Float32Array(doc.width * doc.height);

    for (let y = 40; y < 120; y += 1) {
      for (let x = 60; x < 220; x += 1) {
        data[y * doc.width + x] = Math.min(1, (x - 60) / 64 + 0.125);
      }
    }

    state.setSelectionDirect(selectionModule.createSelectionFromMask(doc.width, doc.height, data, 3), 'Quick mask e2e selection');
    (window as QuickMaskProbeWindow).__quickMaskSelectionBefore = editor.useEditorStore.getState().document?.selection ?? null;
  });
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return Boolean(editor.useEditorStore.getState().document?.selection?.bounds);
  })).toBe(true);

  await api.runEditorCommand('editor.select.toggle-quick-mask');
  await expect.poll(() => quickMaskActive(page)).toBe(true);
  expect(await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().document?.selection === (window as QuickMaskProbeWindow).__quickMaskSelectionBefore;
  })).toBe(true);

  await api.runEditorCommand('editor.select.toggle-quick-mask');
  await expect.poll(() => quickMaskActive(page)).toBe(false);
  // The very same Selection object survives the round trip: no conversion,
  // no clone, no quantization — reference identity, pinned.
  expect(await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().document?.selection === (window as QuickMaskProbeWindow).__quickMaskSelectionBefore;
  })).toBe(true);

  browserErrors.assertClean();
});

test('quick mask paint commits one undoable float-composed selection', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openQuickMaskFixture(page, 'Quick mask paint math');
  const api = libraryApi(page);

  await api.runEditorCommand('editor.select.toggle-quick-mask');
  await expect.poll(() => quickMaskActive(page)).toBe(true);

  // Drive the store-level commit exactly as the pointer-up path does: compose
  // a known coverage buffer with the shared commit rule, then publish it as
  // the single 'Quick mask paint' history entry.
  const samples = await page.evaluate(async () => {
    const [editor, quickMask] = await Promise.all([
      import('/src/state/editorStore.ts'),
      import('/src/tools/paint/quickMaskStroke.ts'),
    ]);
    const state = editor.useEditorStore.getState();
    const doc = state.document;

    if (!doc) throw new Error('The quick mask fixture document is missing.');

    const coverage = new Float32Array(doc.width * doc.height);

    for (let y = 10; y < 20; y += 1) {
      for (let x = 10; x < 20; x += 1) {
        coverage[y * doc.width + x] = 1;
      }
    }

    coverage[30 * doc.width + 30] = 0.5;

    const composed = quickMask.composeQuickMaskSelection(
      doc.selection,
      doc.width,
      doc.height,
      coverage,
      1,
      'brush',
      100,
      null,
    );
    state.setSelectionDirect(composed, 'Quick mask paint');

    const next = editor.useEditorStore.getState();
    const selection = next.document?.selection;
    return {
      full: selection?.data[15 * doc.width + 15] ?? null,
      half: selection?.data[30 * doc.width + 30] ?? null,
      untouched: selection?.data[0] ?? null,
      undoLabel: next.history.undoStack[next.history.undoStack.length - 1]?.label ?? null,
    };
  });

  expect(samples.full).toBe(1);
  expect(samples.half).toBeCloseTo(0.5, 6);
  expect(samples.untouched).toBe(0);
  expect(samples.undoLabel).toBe('Quick mask paint');

  // A single undo restores the pre-stroke state (no selection) and must not
  // flip the mode; redo restores the painted coverage.
  const afterUndo = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().undo();
    const state = editor.useEditorStore.getState();
    return { active: state.quickMaskActive, selection: state.document?.selection ?? null };
  });
  expect(afterUndo).toEqual({ active: true, selection: null });

  const afterRedo = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().redo();
    const state = editor.useEditorStore.getState();
    const doc = state.document;
    return {
      active: state.quickMaskActive,
      full: doc?.selection?.data[15 * doc.width + 15] ?? null,
    };
  });
  expect(afterRedo).toEqual({ active: true, full: 1 });

  browserErrors.assertClean();
});

test('Shift+Q toggles quick mask from the keyboard', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openQuickMaskFixture(page, 'Quick mask keyboard');

  await page.keyboard.press('Shift+Q');
  await expect.poll(() => quickMaskActive(page)).toBe(true);

  await page.keyboard.press('Shift+Q');
  await expect.poll(() => quickMaskActive(page)).toBe(false);

  browserErrors.assertClean();
});

test('quick mask tint covers unselected pixels and clears fully selected ones', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openQuickMaskFixture(page, 'Quick mask tint probe');
  const api = libraryApi(page);

  await expect(page.locator('[data-testid="canvas-overlay"]')).toBeAttached();

  const readTintPixel = () => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const doc = state.document;
    const overlay = document.querySelector('[data-testid="canvas-overlay"]') as HTMLCanvasElement | null;
    const context = overlay?.getContext('2d');

    if (!doc || !overlay || !context) return null;

    const dpr = state.canvasSize.dpr || 1;
    const x = Math.round((state.viewport.panX + (doc.width / 2) * state.viewport.zoom) * dpr);
    const y = Math.round((state.viewport.panY + (doc.height / 2) * state.viewport.zoom) * dpr);

    if (x < 0 || y < 0 || x >= overlay.width || y >= overlay.height) return null;

    const pixel = context.getImageData(x, y, 1, 1).data;
    return { r: pixel[0] ?? 0, a: pixel[3] ?? 0 };
  });

  // Nothing selected + quick mask on = the whole document tints red.
  await api.runEditorCommand('editor.select.toggle-quick-mask');
  await expect.poll(() => quickMaskActive(page)).toBe(true);
  await expect.poll(readTintPixel).not.toBeNull();
  await expect.poll(async () => {
    const pixel = await readTintPixel();
    return pixel !== null && pixel.r > 0 && pixel.a > 0;
  }).toBe(true);

  // A fully selected pixel carries no tint at all.
  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().selectAll();
  });
  await expect.poll(async () => {
    const pixel = await readTintPixel();
    return pixel === null ? null : pixel.a;
  }).toBe(0);

  browserErrors.assertClean();
});
