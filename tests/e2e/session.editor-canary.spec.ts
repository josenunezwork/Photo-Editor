import { CLOSE_DOCUMENT_DIALOG_COPY } from '@/ui/dialogs/CloseDocumentDialog.copy';
import { openCompactLayerPanelDocument } from './compact-editor-fixtures';
import {
  GPU_PHASE_TIMEOUT_MS,
} from './editor-canary-fixtures';

import { expect, test } from '@playwright/test';
import { LAYER_DUPLICATE_COPY } from '@/ui/dialogs/layerDuplicateCopy';
import { LAYER_FIND_TOOLS_COPY } from '@/ui/panels/layerFindTools';

import {
  canvasArtifact,
  collectBrowserErrors,
  expectCanvasArtifactsEqual,
  getStatus,
  openFreshEditor,
  openLayeredSample,
  settleRender,
} from './helpers';

test('layer panel multi-select uses real modifiers, keyboard extension, and one native batch drag', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openCompactLayerPanelDocument(page);

  const list = page.getByRole('treegrid', { name: 'Layers' });
  const headline = list.getByRole('row', { name: 'Editable headline text', exact: true });
  const hero = list.getByRole('row', { name: 'Hero glass card', exact: true });
  const blooms = list.getByRole('row', { name: 'Screen light blooms', exact: true });
  const annotation = list.getByRole('row', { name: 'Annotation dots', exact: true });
  const layerRows = page.locator('[role="row"][data-layer-id]');
  const headlineRow = page.locator('[role="row"][data-layer-name="Editable headline text"]');
  const annotationRow = page.locator('[role="row"][data-layer-name="Annotation dots"]');
  const selectedNames = async () => layerRows.evaluateAll((rows) => (
    rows
      .filter((row) => row.getAttribute('aria-selected') === 'true')
      .map((row) => row.getAttribute('aria-label'))
  ));

  await expect(list).toHaveAttribute('aria-multiselectable', 'true');
  await headline.click();
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text']);

  // These are Playwright/CDP-backed modifier inputs. No DOM click or drag
  // event is synthesized from page.evaluate.
  await hero.click({ modifiers: ['Shift'] });
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  await expect(hero).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Hero glass card']);

  await hero.focus();
  await hero.press('Shift+ArrowDown');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('tabindex', '0');
  expect(await selectedNames()).toEqual([
    'Editable headline text',
    'Hero glass card',
    'Screen light blooms',
  ]);

  await hero.click({ modifiers: ['Meta'] });
  await expect(hero).toHaveAttribute('aria-selected', 'false');
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  await hero.focus();
  await hero.press('Control+Space');
  expect(await selectedNames()).toEqual([
    'Editable headline text',
    'Hero glass card',
    'Screen light blooms',
  ]);
  await hero.press('Control+Space');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  const opacitySlider = page.getByRole('slider', { name: 'Opacity for 2 selected layers', exact: true });
  // The readout beside this slider is a pointer affordance now, not a second slider: the
  // pair used to publish two adjacent focusable controls with one name (h4-3). The slider
  // carries the value for assistive technology; the readout carries it on screen.
  const opacityReadout = page.locator('[data-scrub-readout="Opacity for 2 selected layers"]');
  await expect(opacitySlider).toHaveAttribute('aria-valuetext', 'Mixed');
  await expect(opacityReadout).toHaveText('Mixed');
  await expect(opacityReadout).toHaveAttribute('aria-hidden', 'true');
  await opacitySlider.focus();
  const beforeOpacity = Number(await opacitySlider.getAttribute('aria-valuenow'));
  await opacitySlider.press('ArrowLeft');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect(opacitySlider).toHaveAttribute('aria-valuenow', (beforeOpacity - 1).toString());
  await expect(opacitySlider).toHaveAttribute('aria-valuetext', (beforeOpacity - 1).toString() + '%');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo Change layer opacity/ }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);
  await expect(opacitySlider).toHaveAttribute('aria-valuenow', beforeOpacity.toString());
  await expect(opacitySlider).toHaveAttribute('aria-valuetext', 'Mixed');
  await expect(opacityReadout).toHaveText('Mixed');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  const order = async () => layerRows.evaluateAll((rows) => (
    rows.map((row) => row.getAttribute('aria-label'))
  ));
  expect(await order()).toEqual([
    'Cinematic grade',
    'Live design stack',
    'Annotation dots',
    'Editable headline text',
    'Hero glass card',
    'Screen light blooms',
    'Base gradient plate',
  ]);
  expect((await getStatus(page)).history.undoCount).toBe(0);

  const sourceBox = await headline.boundingBox();
  const targetBox = await annotation.boundingBox();
  if (!sourceBox || !targetBox) {
    throw new Error('Layer rows must have mounted bounds before native drag input.');
  }

  await headline.dragTo(annotation, {
    sourcePosition: { x: Math.min(80, sourceBox.width - 4), y: sourceBox.height / 2 },
    targetPosition: { x: Math.min(80, targetBox.width - 4), y: 2 },
  });
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect.poll(order).toEqual([
    'Cinematic grade',
    'Live design stack',
    'Editable headline text',
    'Screen light blooms',
    'Annotation dots',
    'Hero glass card',
    'Base gradient plate',
  ]);
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo Reorder layer/ }).click();
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  await expect.poll(order).toEqual([
    'Cinematic grade',
    'Live design stack',
    'Annotation dots',
    'Editable headline text',
    'Hero glass card',
    'Screen light blooms',
    'Base gradient plate',
  ]);
  await expect(headline).toHaveAttribute('aria-selected', 'true');
  await expect(blooms).toHaveAttribute('aria-selected', 'true');
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);

  await expect(headline.getByRole('button', { name: 'Hide 2 selected layers' })).toBeVisible();
  await headline.click({ button: 'right' });
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);
  await expect(headlineRow).toHaveAttribute('tabindex', '0');
  await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Duplicate 2 Selected Layers', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete 2 Selected Layers', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Hide 2 Selected Layers', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Lock 2 Selected Layers', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Groups', exact: true }).hover();
  await expect(page.getByRole('menuitem', { name: 'Group 2 Selected Layers', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await headline.click({ button: 'right' });
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="menu"]') !== null)).toBe(true);
  await page.getByRole('menuitem', { name: 'Hide 2 Selected Layers', exact: true }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  expect(await selectedNames()).toEqual(['Editable headline text', 'Screen light blooms']);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo Hide layer/ }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(0);

  await annotation.click({ button: 'right' });
  expect(await selectedNames()).toEqual(['Annotation dots']);
  await expect(annotationRow).toHaveAttribute('tabindex', '0');
  await expect(page.getByRole('menuitem', { name: 'Rename', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Duplicate', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Hide', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Lock', exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Groups', exact: true }).hover();
  await expect(page.getByRole('menuitem', { name: 'Group layer', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="menu"]') !== null)).toBe(true);
  await page.keyboard.press('Escape');

  const group = list.getByRole('row', { name: 'Live design stack', exact: true });
  await group.getByRole('button', { name: 'Collapse group' }).click();
  await expect(annotation).toHaveCount(0);
  const visibleTabStops = page.locator('[role="row"][data-layer-id][tabindex="0"]');
  await expect(visibleTabStops).toHaveCount(1);
  await visibleTabStops.first().focus();
  await expect(visibleTabStops.first()).toBeFocused();
  await group.getByRole('button', { name: 'Expand group' }).click();
  await expect(annotation).toBeVisible();
  await expect(annotation).toHaveAttribute('tabindex', '0');

  // UX10 C1: a seven-layer stack keeps search behind Find Layers; revealing it focuses the search box.
  await page.getByRole('button', { name: LAYER_FIND_TOOLS_COPY.reveal, exact: true }).click();
  const layerSearch = page.getByRole('searchbox', { name: 'Search layers' });
  await expect(layerSearch).toBeFocused();
  await layerSearch.fill('Hero glass card');
  await expect(annotation).toHaveCount(0);
  await expect(visibleTabStops).toHaveCount(1);
  await visibleTabStops.first().focus();
  await expect(visibleTabStops.first()).toBeFocused();
  await layerSearch.fill('');
  await expect(annotation).toBeVisible();
  await expect(annotation).toHaveAttribute('tabindex', '0');
  browserErrors.assertClean();
});

test('document tabs preserve layered pixels and require confirmation before closing dirty work', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await settleRender(page);

  const sample = await canvasArtifact(page, testInfo, 'tabs-layered-sample');
  const tabs = page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab');
  await expect(tabs).toHaveCount(1);
  await expect(page.getByRole('tab', { name: 'Layered sample project' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Create a new blank document tab' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Untitled');
  await expect(tabs).toHaveCount(2);
  await expect(page.getByRole('tab', { name: 'Untitled, unsaved changes' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Add raster layer' }).click();
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(2);
  await settleRender(page);
  const blank = await canvasArtifact(page, testInfo, 'tabs-new-blank');
  expect(blank.hash).not.toBe(sample.hash);

  await page.getByRole('tab', { name: 'Layered sample project' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Layered sample project');
  await settleRender(page);
  const restoredSample = await canvasArtifact(page, testInfo, 'tabs-restored-layered-sample');
  expectCanvasArtifactsEqual(restoredSample, sample, { maxChangedPixelRatio: 0.005, maxChannelDelta: 3 });

  await page.getByRole('tab', { name: 'Untitled, unsaved changes' }).click();
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Untitled');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  // Closing a dirty tab now routes through the themed Radix CloseDocumentDialog
  // (the former native window.confirm was removed). Cancelling keeps the tab; the
  // dialog is activated by keyboard because Radix absorbs the first synthetic
  // pointer event that arrives while the dialog is still animating in.
  await page.getByRole('button', { name: 'Close Untitled, unsaved changes' }).click();
  const firstCloseDialog = page.getByRole('alertdialog', { name: 'Close Document' });
  await expect(firstCloseDialog).toBeVisible();
  await expect(firstCloseDialog.getByRole('button', { name: CLOSE_DOCUMENT_DIALOG_COPY.saveCopy, exact: true })).toBeVisible();
  await expect(firstCloseDialog).toContainText('Untitled');
  await firstCloseDialog.getByRole('button', { name: 'Cancel', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(firstCloseDialog).toBeHidden();
  await expect(tabs).toHaveCount(2);

  await page.getByRole('button', { name: 'Close Untitled, unsaved changes' }).click();
  const secondCloseDialog = page.getByRole('alertdialog', { name: 'Close Document' });
  await expect(secondCloseDialog).toBeVisible();
  await expect(secondCloseDialog).toContainText('Unsaved changes will be lost');
  await secondCloseDialog.getByRole('button', { name: 'Close without saving' }).focus();
  await page.keyboard.press('Enter');
  await expect(secondCloseDialog).toBeHidden();
  await expect(tabs).toHaveCount(1);
  await expect.poll(async () => (await getStatus(page)).document?.name, { timeout: 30_000 }).toBe('Layered sample project');
  await expect(tabs.first()).toBeFocused();
  browserErrors.assertClean();
});

test('an exact raw checkpoint restores WebGL pixels and GPU-backed history after context loss', async ({ page }, testInfo) => {
  // The restore re-uploads eight layers' raw checkpoint through SwiftShader:
  // CI run 35181774551 was 105 s into this journey when the 10 s poll cut it.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  await page.getByRole('button', { name: 'Layer', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Duplicate Layer…' }).click();
  await page.getByRole('dialog', { name: 'Duplicate Layer' }).getByRole('button', { name: 'Duplicate', exact: true }).click();
  const duplicateReview = page.getByRole('dialog', { name: 'Duplicate Layer' });
  await duplicateReview.getByRole('button', { name: LAYER_DUPLICATE_COPY.done, exact: true }).press('Enter');
  await expect(duplicateReview).toBeHidden();
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(8);
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(1);
  await settleRender(page);
  const beforeLoss = await canvasArtifact(page, testInfo, 'raw-checkpoint-before-context-loss');

  // CanvasView snapshots after 2.5 seconds of committed-state quiet. Keep a
  // small margin so this exercises the exact all-resource checkpoint path.
  await page.waitForTimeout(3_100);
  const extensionAvailable = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    return Boolean(gl?.getExtension('WEBGL_lose_context'));
  });
  expect(extensionAvailable).toBe(true);

  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_lose_context');

    if (!canvas || !extension) {
      reject(new Error('WEBGL_lose_context is unavailable.'));
      return;
    }

    canvas.addEventListener('webglcontextlost', () => {
      canvas.addEventListener('webglcontextrestored', () => resolve(), { once: true });
      window.setTimeout(() => extension.restoreContext(), 100);
    }, { once: true });
    extension.loseContext();
  }));

  // The restored native context precedes CanvasView's replacement renderer.
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((settle) => {
    const fallback = window.setTimeout(() => settle(false), 100);
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: {
        kind: 'status',
        ownerToken: 'raw-checkpoint-status',
        settle: (value: { rendererHealthy: boolean }) => {
          window.clearTimeout(fallback);
          settle(value.rendererHealthy);
        },
      },
    }));
  })), { timeout: GPU_PHASE_TIMEOUT_MS }).toBe(true);

  await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 15_000 });
  await expect
    .poll(async () => (await getStatus(page)).structure.layerCount, { timeout: GPU_PHASE_TIMEOUT_MS })
    .toBe(8);
  await expect
    .poll(async () => (await getStatus(page)).history.undoCount, { timeout: GPU_PHASE_TIMEOUT_MS })
    .toBe(1);
  await settleRender(page);
  const afterRestore = await canvasArtifact(page, testInfo, 'raw-checkpoint-after-context-restore');
  expectCanvasArtifactsEqual(afterRestore, beforeLoss, { maxChangedPixelRatio: 0.001, maxChannelDelta: 2 });

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(7);
  await expect.poll(async () => (await getStatus(page)).history.redoCount).toBe(1);
  browserErrors.assertClean();
});

test('a real WebGL loss can occur inside the compositor render call stack', async ({ page }) => {
  // The patched render must run once through SwiftShader before the events
  // exist: CI run 35181774551 cut the 10 s events poll at 63 s into this journey.
  test.slow();
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);
  await settleRender(page);
  // The mounted CanvasView keeps this checkpoint path available during restore.
  await page.waitForTimeout(3_100);
  const waitForRenderer = () => expect.poll(() => page.evaluate(() => new Promise<boolean>((settle) => {
    const fallback = window.setTimeout(() => settle(false), 100);
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: {
        kind: 'status',
        ownerToken: 'a180-status',
        settle: (value: { rendererHealthy: boolean }) => {
          window.clearTimeout(fallback);
          settle(value.rendererHealthy);
        },
      },
    }));
  })), { timeout: 30_000 }).toBe(true);

  const waiterLeaseToken = await page.evaluate(async () => {
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const original = Compositor.prototype.render;
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_lose_context');
    if (!canvas || !extension) throw new Error('WEBGL_lose_context is unavailable.');
    const events: string[] = [];
    let waiterSettlements = 0;
    canvas.addEventListener('webglcontextlost', () => {
      events.push('waiter:context-lost');
      window.setTimeout(() => extension.restoreContext(), 100);
    }, { once: true });
    Compositor.prototype.render = function loseContextAfterRender(...args) {
      Compositor.prototype.render = original;
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'status', ownerToken: 'a180-waiter', settle: (value: { waiters: number }) => {
          events.push(value.waiters === 1 ? 'waiter:pending-before-render' : 'waiter:missing-before-render');
        } },
      }));
      const result = original.apply(this, args);
      events.push('waiter:after-original-render');
      extension.loseContext();
      events.push('waiter:after-lose-context-call');
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'status', ownerToken: 'a180-waiter', settle: (value: { proof: boolean; pendingCapture: boolean; waiters: number }) => {
          events.push(value.proof || value.pendingCapture || value.waiters !== 0 ? 'waiter:post-render-protocol-live' : 'waiter:post-render-protocol-revoked');
        } },
      })));
      return result;
    };
    Object.defineProperty(window, '__a180SameStackLoss', {
      configurable: true,
      value: {
        events,
        get waiterSettlements() { return waiterSettlements; },
        restore() {
          Compositor.prototype.render = original;
          delete (window as Window & { __a180SameStackLoss?: unknown }).__a180SameStackLoss;
        },
      },
    });
    const shown = await new Promise<{ code: string; leaseToken?: string }>((settle) => {
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'show', ownerToken: 'a180-waiter', settle },
      }));
    });
    if (shown.code !== 'shown' || !shown.leaseToken) throw new Error('The waiter preview was not shown.');
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'await', ownerToken: 'a180-waiter', leaseToken: shown.leaseToken, settle: (value: unknown) => {
        waiterSettlements += 1;
        events.push(value === null ? 'waiter:null' : 'waiter:frame');
      } },
    }));
    return shown.leaseToken;
  });

  await expect.poll(() => page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { events: string[] } }).__a180SameStackLoss?.events
  )), { timeout: GPU_PHASE_TIMEOUT_MS }).toEqual(expect.arrayContaining([
    'waiter:after-original-render',
    'waiter:after-lose-context-call',
    'waiter:pending-before-render',
    'waiter:null',
    'waiter:post-render-protocol-revoked',
    'waiter:context-lost',
  ]));
  const waiterEvents = await page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { events: string[] } }).__a180SameStackLoss?.events ?? []
  ));
  expect(waiterEvents.indexOf('waiter:null')).toBeLessThan(waiterEvents.indexOf('waiter:context-lost'));
  expect(waiterEvents.indexOf('waiter:post-render-protocol-revoked')).toBeLessThan(
    waiterEvents.indexOf('waiter:context-lost'),
  );
  const waiterOutcome = await page.evaluate(({ token }) => new Promise<unknown>((settle) => {
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'await', ownerToken: 'a180-waiter', leaseToken: token, settle },
    }));
  }), { token: waiterLeaseToken });
  expect(waiterOutcome).toBeNull();
  expect(await page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { waiterSettlements: number } }).__a180SameStackLoss?.waiterSettlements
  ))).toBe(1);
  await waitForRenderer();
  const captureLeaseToken = await page.evaluate(async () => {
    const target = window as Window & { __a180SameStackLoss?: { restore: () => void } };
    target.__a180SameStackLoss?.restore();
    const shown = await new Promise<{ code: string; leaseToken?: string }>((settle) => {
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'show', ownerToken: 'a180-capture', settle },
      }));
    });
    if (shown.code !== 'shown' || !shown.leaseToken) throw new Error('The capture preview was not shown.');
    const frame = await new Promise<object | null>((settle) => {
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'await', ownerToken: 'a180-capture', leaseToken: shown.leaseToken, settle },
      }));
    });
    if (!frame) throw new Error('The restored renderer did not mint a displayed-frame proof.');

    const { Compositor } = await import('/src/engine/Compositor.ts');
    const originalRender = Compositor.prototype.render;
    const originalCapture = Compositor.prototype.captureCompositeSample;
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas-workspace > canvas');
    const gl = canvas?.getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_lose_context');
    if (!canvas || !extension) throw new Error('WEBGL_lose_context is unavailable after restoration.');
    const events: string[] = [];
    let captureCalls = 0;
    let captureSettlements = 0;
    canvas.addEventListener('webglcontextlost', () => {
      events.push('capture:context-lost');
      window.setTimeout(() => extension.restoreContext(), 100);
    }, { once: true });
    Compositor.prototype.captureCompositeSample = function countCapture(...args) {
      captureCalls += 1;
      events.push('capture:readback');
      return originalCapture.apply(this, args);
    };
    Compositor.prototype.render = function loseContextAfterCaptureRepaint(...args) {
      Compositor.prototype.render = originalRender;
      window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'status', ownerToken: 'a180-capture', settle: (value: { proof: boolean; pendingCapture: boolean }) => {
          events.push(value.proof && value.pendingCapture ? 'capture:pending-proof-before-render' : 'capture:missing-before-render');
        } },
      }));
      const result = originalRender.apply(this, args);
      events.push('capture:after-original-render');
      extension.loseContext();
      events.push('capture:after-lose-context-call');
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
        detail: { kind: 'status', ownerToken: 'a180-capture', settle: (value: { proof: boolean; pendingCapture: boolean; waiters: number }) => {
          events.push(value.proof || value.pendingCapture || value.waiters !== 0 ? 'capture:post-render-protocol-live' : 'capture:post-render-protocol-revoked');
        } },
      })));
      return result;
    };
    Object.defineProperty(window, '__a180SameStackLoss', {
      configurable: true,
      value: {
        events,
        get captureCalls() { return captureCalls; },
        get captureSettlements() { return captureSettlements; },
        restore() {
          Compositor.prototype.render = originalRender;
          Compositor.prototype.captureCompositeSample = originalCapture;
          delete (window as Window & { __a180SameStackLoss?: unknown }).__a180SameStackLoss;
        },
      },
    });
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'inspect', ownerToken: 'a180-capture', frame, settle: (value: unknown) => {
        captureSettlements += 1;
        events.push(value === null ? 'capture:null' : 'capture:result');
      } },
    }));
    return shown.leaseToken;
  });

  await expect.poll(() => page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { events: string[] } }).__a180SameStackLoss?.events
  ))).toEqual(expect.arrayContaining([
    'capture:after-original-render',
    'capture:after-lose-context-call',
    'capture:pending-proof-before-render',
    'capture:null',
    'capture:post-render-protocol-revoked',
    'capture:context-lost',
  ]));
  const captureState = await page.evaluate(() => {
    const harness = (window as Window & { __a180SameStackLoss?: {
      captureCalls: number;
      captureSettlements: number;
      events: string[];
    } }).__a180SameStackLoss;
    return harness && {
      captureCalls: harness.captureCalls,
      captureSettlements: harness.captureSettlements,
      events: harness.events,
    };
  });
  expect(captureState?.captureCalls).toBe(0);
  expect(captureState?.captureSettlements).toBe(1);
  expect(captureState?.events.indexOf('capture:null')).toBeLessThan(captureState?.events.indexOf('capture:context-lost') ?? -1);
  const staleCaptureProof = await page.evaluate(({ token }) => new Promise<unknown>((settle) => {
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'await', ownerToken: 'a180-capture', leaseToken: token, settle },
    }));
  }), { token: captureLeaseToken });
  expect(staleCaptureProof).toBeNull();
  await waitForRenderer();
  expect(await page.evaluate(() => (
    (window as Window & { __a180SameStackLoss?: { captureCalls: number; captureSettlements: number } }).__a180SameStackLoss
  ))).toMatchObject({ captureCalls: 0, captureSettlements: 1 });
  await page.evaluate(() => {
    const target = window as Window & { __a180SameStackLoss?: { restore: () => void } };
    target.__a180SameStackLoss?.restore();
  });

  const restored = await page.evaluate(() => new Promise<{ code: string; leaseToken?: string }>((settle) => {
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'show', ownerToken: 'a180-restored', settle },
    }));
  }));
  expect(restored.code).toBe('shown');
  const fresh = await page.evaluate(({ token }) => new Promise<unknown>((settle) => {
    window.dispatchEvent(new CustomEvent('gimpshop:a180-displayed-frame-test', {
      detail: { kind: 'await', ownerToken: 'a180-restored', leaseToken: token, settle },
    }));
  }), { token: restored.leaseToken! });
  expect(fresh).not.toBeNull();
  browserErrors.assertClean();
});

/**
 * CR8c-wire — the editor seat nobody opted into stays exactly as it was.
 *
 * The Guard is bound to one fact: a session in which the operator explicitly
 * selected and still retains the keyless local planner as the Agent Run source
 * (CR8 §2.1 constraint 1). Nothing else may produce it — not a missing key, not
 * an absent companion, not a default. This is the negative half, on the seat
 * where it matters most: an ordinary editing session that never opens Agent Run
 * at all. `agent-run.browser.spec.ts` holds the positive half, where the choice
 * is made and the same hand edits are measured.
 *
 * The chunk assertion is the load-bearing one. A composite that renders nothing
 * would look identical to one that never mounted, so this watches the network
 * instead: the publication fails closed to `false`, so `editor-coach-lazy` is
 * never asked for and the coach costs this session nothing at all.
 */
test('never mounts the editor Guard for a session that made no keyless choice', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const coachRequests: string[] = [];
  page.on('request', (request) => {
    if (/editor-coach-lazy/u.test(request.url())) coachRequests.push(request.url());
  });

  await openFreshEditor(page);
  await openCompactLayerPanelDocument(page);
  await page
    .getByRole('treegrid', { name: 'Layers' })
    .getByRole('row', { exact: true, name: 'Base gradient plate' })
    .click();
  await settleRender(page);

  const before = await getStatus(page);
  const guard = page.getByRole('group', { exact: true, name: 'Guard' });
  await expect(guard).toHaveCount(0);

  // The same two edits the positive scenario measures: one inert, one that
  // drives every pixel of the plate to an endpoint.
  for (const [index, item] of ['Exposure', 'Threshold'].entries()) {
    await page.getByRole('button', { exact: true, name: 'Image' }).click();
    // The Image menu's op tail is grouped one submenu per registry category;
    // both of these are Tone ops.
    await page.getByRole('menuitem', { exact: true, name: 'Tone' }).click();
    const entry = page.getByRole('menu', { name: 'Tone' }).getByRole('menuitem', { exact: true, name: item });
    await expect(entry).toBeEnabled();
    await entry.click();
    await expect
      .poll(async () => (await getStatus(page)).history.undoCount)
      .toBe(before.history.undoCount + index + 1);
  }
  await settleRender(page);

  await expect(guard).toHaveCount(0);
  expect(coachRequests, 'the coach root is never fetched').toEqual([]);

  browserErrors.assertClean();
});

/**
 * D8-4 — pressing a tool shortcut leaves focus on the canvas, so the rail
 * button's `aria-pressed` flips silently and the status bar's Tool field
 * re-renders inside a footer that carries no live region: nothing told a
 * keyboard or screen-reader user what B, E or V had just done. The Tool Options
 * identity block is the one display that already rebuilds per tool, so it is
 * the channel, rather than a competing sixth sr-only sentence on the canvas.
 *
 * The half jsdom cannot show is the second one: the announced string derives
 * from the tool alone, so changing an ordinary option must leave the region
 * byte-identical instead of re-announcing over the user's work.
 */
test('a tool shortcut announces the tool it switched to, and an option change stays silent', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await openLayeredSample(page);

  // Quiet ground: the bar is measured by its own ResizeObserver, so let the row
  // settle before the shortcut rather than after it.
  await page.locator('#canvas-workspace').focus();
  await page.keyboard.press('b');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('brush');
  const brushOptions = page.getByRole('region', { exact: true, name: 'Brush tool options' });
  const brushAnnouncement = await brushOptions.locator('[role="status"]').getAttribute('aria-label');
  expect(brushAnnouncement).toContain('Brush');

  await page.keyboard.press('e');
  await expect.poll(async () => (await getStatus(page)).activeTool).toBe('eraser');

  const eraserOptions = page.getByRole('region', { exact: true, name: 'Eraser tool options' });
  const announcement = eraserOptions.locator('[role="status"]');
  // Exactly one, so a tool switch cannot produce two competing sentences.
  await expect(announcement).toHaveCount(1);
  await expect(announcement).toHaveAttribute('aria-live', 'polite');
  await expect(announcement).toHaveAttribute('aria-atomic', 'true');
  // `shortcutAccessibleLabel` builds this sentence, but it lives in
  // `@/lib/shell/keymap`, which imports React and the editor store and cannot be
  // loaded in a Playwright process — so the two facts it joins are asserted
  // rather than the joined string retyped here.
  const announced = await announcement.getAttribute('aria-label');
  expect(announced).toContain('Eraser');
  expect(announced).toContain('E');
  expect(announced, 'the switch must change what the region says').not.toBe(brushAnnouncement);
  const spoken = await announcement.textContent();

  // An unrelated option must not make the region speak again.
  const size = eraserOptions.getByRole('slider', { exact: true, name: 'Brush size' });
  const sizeBefore = await size.getAttribute('aria-valuenow');
  expect(sizeBefore, 'the size slider should report a value').not.toBeNull();
  await size.press('ArrowRight');
  await expect(size).not.toHaveAttribute('aria-valuenow', sizeBefore ?? '');
  await expect(announcement).toHaveAttribute('aria-label', announced ?? '');
  expect(await announcement.textContent()).toBe(spoken);
  browserErrors.assertClean();
});
