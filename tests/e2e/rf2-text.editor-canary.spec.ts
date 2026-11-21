import { readFile } from 'node:fs/promises';

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';

import {
  canvasArtifact,
  collectBrowserErrors,
  getStatus,
  mainCanvas,
  openFreshEditor,
  settleRender,
  sha256,
} from './helpers';

import type { TextParagraph, TextRun } from '@/model/Layer';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';

interface TextContentSnapshot {
  readonly content: string;
  readonly paragraphs?: readonly TextParagraph[];
  readonly runs?: readonly TextRun[];
  readonly x: number;
  readonly y: number;
}

interface TextStateSnapshot {
  readonly documentId: string;
  readonly history: { readonly redoCount: number; readonly undoCount: number };
  readonly offset: { readonly x: number; readonly y: number };
  readonly revision: number;
  readonly text: TextContentSnapshot;
}

interface NativeInputEventRecord {
  readonly inputType: string;
  readonly isComposing: boolean;
  readonly target: string;
  readonly type: 'beforeinput' | 'input';
}

interface ProjectManifestLayer {
  readonly paragraphs?: readonly TextParagraph[];
  readonly runs?: readonly TextRun[];
  readonly text?: TextContentSnapshot;
}

interface ProjectManifest {
  readonly layers: readonly ProjectManifestLayer[];
}

interface TextLayerRasterWitness {
  readonly height: number;
  readonly hash: string;
  readonly id: string;
  readonly width: number;
}

type Rf2Window = Window & {
  __rf2TextInputEvents?: NativeInputEventRecord[];
  __rf2TextInputEventsInstalled?: boolean;
};

async function seedStyledText(page: Page, content: string, paragraphs?: readonly TextParagraph[], withoutBackground = false): Promise<void> {
  await page.evaluate(async ({ content, paragraphs, withoutBackground: removeBackground }) => {
    const api = window.gimpshopAutomation;
    if (!api) throw new Error('The automation bridge is not ready.');
    await api.createBlankDocument({ width: 640, height: 320 });
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const store = module.useEditorStore.getState();
    store.setHubOpen(false);
    store.addTextLayer({
      boxHeight: 140,
      boxWidth: 540,
      content,
      fontSize: 30,
      name: 'RF2 styled headline',
      position: { x: 24, y: 28 },
    });
    const layer = module.useEditorStore.getState().document?.layers.find((candidate) => candidate.text);
    if (!layer?.text) throw new Error('The seeded styled text layer was not created.');
    store.setTextContent(layer.id, {
      paragraphs,
      runs: [
        { end: 2, start: 0, style: { bold: true, color: '#ff304f' } },
        { end: 4, start: 2, style: { italic: true, color: '#55d6be' } },
      ],
    });
    if (removeBackground) {
      const background = module.useEditorStore.getState().document?.layers.find((candidate) => !candidate.text);
      if (background) {
        store.setActiveLayer(background.id);
        store.deleteActiveLayer();
        store.setActiveLayer(layer.id);
      }
    }
  }, { content, paragraphs, withoutBackground });
  await settleRender(page);
  await expect.poll(async () => (await page.locator('#canvas-workspace').boundingBox())?.height ?? 0).toBeGreaterThan(100);
}

async function fitWholeDocument(page: Page): Promise<void> {
  const fitButtons = page.locator('button[aria-label="Fit on screen"]');
  for (let index = 0; index < await fitButtons.count(); index += 1) {
    const button = fitButtons.nth(index);
    if (await button.isVisible()) {
      await expect(button).toBeEnabled();
      await button.click();
      await settleRender(page);
      return;
    }
  }
  throw new Error('The visible Fit on screen action was not available.');
}

async function fullDocumentCanvasArtifact(page: Page, testInfo: TestInfo, name: string): Promise<{ hash: string }> {
  const box = await mainCanvas(page).boundingBox();
  if (!box) throw new Error('The main WebGL canvas does not have a visible bounding box.');
  const clip = {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.max(1, Math.floor(box.width)),
    height: Math.max(1, Math.floor(box.height)),
  };
  const style = [
    '#canvas-workspace > canvas.pointer-events-none',
    '#canvas-workspace > [data-canvas-bottom-controls="true"]',
    // UX8: the other floating corner seats and the toast stack's parent (its
    // "N more in Recent notifications" overflow line is outside the live regions).
    '#canvas-workspace [aria-label^="Recent notifications"]',
    '[data-automation-workspace-host="true"]',
    '#canvas-workspace [data-canvas-toast-stack="true"]',
    '#canvas-workspace > div > [aria-live="assertive"][role="alert"]',
    '#canvas-workspace > div > [aria-live="polite"][role="status"]',
  ].join(', ') + ' { visibility: hidden !important; }';
  const capture = async (): Promise<{ bytes: Buffer; hash: string }> => {
    const bytes = await page.screenshot({ animations: 'disabled', clip, style });
    return { bytes, hash: sha256(bytes) };
  };
  let previous = await capture();
  let identicalRuns = 0;
  const deadline = Date.now() + 10_000;
  while (identicalRuns < 2) {
    if (Date.now() > deadline) throw new Error(`The full canvas never settled while capturing "${name}".`);
    await page.evaluate(() => new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    }));
    const current = await capture();
    identicalRuns = current.hash === previous.hash ? identicalRuns + 1 : 0;
    previous = current;
  }
  await testInfo.attach(name + '.png', { body: previous.bytes, contentType: 'image/png' });
  return { hash: previous.hash };
}

async function readTextLayerRasterWitness(page: Page): Promise<TextLayerRasterWitness> {
  return page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const state = module.useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.text);
    const readback = layer && state.resourceBridge?.readLayerPixels?.(layer);
    if (!layer || !readback) throw new Error('The text layer source readback is unavailable.');
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(readback.data));
    const hash = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
    return { height: readback.height, hash, id: layer.id, width: readback.width };
  });
}

async function textState(page: Page): Promise<TextStateSnapshot> {
  return page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const state = module.useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.text);
    if (!state.document || !layer?.text) throw new Error('A text layer is not mounted.');
    return {
      documentId: state.document.id,
      history: { redoCount: state.history.redoStack.length, undoCount: state.history.undoStack.length },
      offset: layer.offset,
      revision: state.document.revision,
      text: layer.text,
    };
  });
}

async function installNativeInputTrace(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as Rf2Window;
    target.__rf2TextInputEvents = [];
    if (target.__rf2TextInputEventsInstalled) return;
    const record = (event: Event) => {
      const native = event as InputEvent;
      const input = event.target;
      target.__rf2TextInputEvents?.push({
        inputType: native.inputType,
        isComposing: native.isComposing,
        target: input instanceof HTMLTextAreaElement ? input.getAttribute('aria-label') ?? 'textarea' : input instanceof HTMLElement ? input.tagName : 'unknown',
        type: event.type as 'beforeinput' | 'input',
      });
    };
    document.addEventListener('beforeinput', record, true);
    document.addEventListener('input', record, true);
    target.__rf2TextInputEventsInstalled = true;
  });
}

async function nativeInputTrace(page: Page): Promise<readonly NativeInputEventRecord[]> {
  return page.evaluate(() => (window as Rf2Window).__rf2TextInputEvents ?? []);
}

async function documentCornerOnScreen(page: Page, x: number, y: number): Promise<{ readonly x: number; readonly y: number }> {
  const workspace = page.locator('#canvas-workspace');
  const box = await workspace.boundingBox();
  const status = await getStatus(page);
  if (!box) throw new Error('Canvas workspace bounds are unavailable.');
  return {
    x: box.x + status.viewport.panX + x * status.viewport.zoom,
    y: box.y + status.viewport.panY + y * status.viewport.zoom,
  };
}

async function enterInlineText(page: Page, documentX = 24, documentY = 28): Promise<ReturnType<Page['locator']>> {
  // Use the text box corner, which remains inside the bounded hit target even
  // when the current rasterized glyph starts below the declared text origin.
  const origin = await documentCornerOnScreen(page, documentX, documentY);
  await page.mouse.dblclick(origin.x + 2, origin.y + 2);
  const editor = page.locator('[data-inline-text-editor="true"] textarea');
  await expect(editor).toBeVisible();
  return editor;
}

async function seedAndEnterInline(page: Page, content: string, paragraphs?: readonly TextParagraph[]): Promise<ReturnType<Page['locator']>> {
  await openFreshEditor(page);
  await seedStyledText(page, content, paragraphs);
  return enterInlineText(page);
}

for (const [width, height] of [[1440, 900], [1280, 720]] as const) {
  test(`RF2 text creation and reopening preserve placement and exact Undo at ${width} × ${height}`, async ({ page }) => {
    const browserErrors = collectBrowserErrors(page);
    await page.setViewportSize({ width, height });
    await openFreshEditor(page);
    await page.evaluate(async () => {
      await window.gimpshopAutomation!.createBlankDocument({ width: 640, height: 320 });
      const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
      useEditorStore.getState().setHubOpen(false);
    });
    await page.getByRole('tab', { name: /^Inspector panel/ }).click();
    await page.getByRole('button', { name: /^Text tool/ }).click();
    const defaults = page.getByRole('textbox', { name: textPlacementCopy.newTextDefaults });
    await defaults.fill('Starting caption');
    await fitWholeDocument(page);
    const before = await getStatus(page);
    const target = { x: 100, y: 80 };
    const point = await documentCornerOnScreen(page, target.x, target.y);
    expect(Math.abs(before.viewport.panX) + Math.abs(before.viewport.panY)).toBeGreaterThan(0);
    await page.mouse.click(point.x, point.y);
    const placement = page.getByRole('textbox', { name: textPlacementCopy.placeOnCanvas });
    await expect(placement).toBeFocused();
    await expect(placement).toHaveValue('Starting caption');
    await page.keyboard.type('Country Club');
    await expect(placement).toHaveValue('Country Club');
    expect((await getStatus(page)).history).toEqual(before.history);
    expect((await getStatus(page)).structure.layerCount).toBe(before.structure.layerCount);

    await page.getByRole('button', { name: 'Commit', exact: true }).click();
    await expect(placement).toBeHidden();
    await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);
    const created = await textState(page);
    const createdRaster = await readTextLayerRasterWitness(page);
    expect(created.text.content).toBe('Country Club');
    expect(Math.abs(created.offset.x + created.text.x - target.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(created.offset.y + created.text.y - target.y)).toBeLessThanOrEqual(1);
    expect(created.offset).not.toEqual({ x: created.text.x, y: created.text.y });
    await expect(defaults).toHaveValue('Starting caption');
    const inspector = page.locator('[data-inspector-primary="text"]');
    await expect(inspector.getByText(textPlacementCopy.layerContent, { exact: true })).toBeVisible();
    await expect(inspector.getByRole('textbox', { name: textPlacementCopy.layerContent })).toHaveValue('Country Club');
    await expect(inspector.getByRole('spinbutton', { name: textPlacementCopy.boxX })).toHaveValue(String(created.text.x));
    await expect(inspector.getByRole('spinbutton', { name: textPlacementCopy.boxY })).toHaveValue(String(created.text.y));
    const canvasPosition = page.getByRole('button', { name: new RegExp('^' + textPlacementCopy.canvasPosition) });
    const positionHeading = canvasPosition.getByText(textPlacementCopy.canvasPosition, { exact: true });
    expect(await positionHeading.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await canvasPosition.click();
    await expect(page.getByRole('spinbutton', { name: transformGeometryCopy.x, exact: true })).toHaveValue(String(created.offset.x));
    await expect(page.getByRole('spinbutton', { name: transformGeometryCopy.y, exact: true })).toHaveValue(String(created.offset.y));
    await canvasPosition.click();

    const editOnCanvas = inspector.getByRole('button', { name: textPlacementCopy.editOnCanvas });
    const editor = page.getByRole('textbox', { name: /^Edit text on canvas for / });
    await editOnCanvas.click();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue('Country Club');
    const reopenedPoint = await documentCornerOnScreen(page, created.offset.x + created.text.x, created.offset.y + created.text.y);
    const editorBox = await editor.boundingBox();
    expect(editorBox).not.toBeNull();
    expect(Math.abs(editorBox!.x - reopenedPoint.x)).toBeLessThan(1);
    expect(Math.abs(editorBox!.y - reopenedPoint.y)).toBeLessThan(1);
    await page.keyboard.type('Discard me');
    await expect(editor).toHaveValue('Discard me');
    await editOnCanvas.click();
    await expect(editor).toHaveValue('Discard me');
    expect(await textState(page)).toEqual(created);
    await editor.press('Escape');
    await expect(editor).toBeHidden();
    expect(await textState(page)).toEqual(created);
    expect(await readTextLayerRasterWitness(page)).toEqual(createdRaster);

    const zoom = (await getStatus(page)).viewport.zoom;
    await page.evaluate(async () => {
      const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
      useEditorStore.getState().setViewport({ panX: -2000, panY: -2000 });
    });
    await editOnCanvas.press('Enter');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue('Country Club');
    const workspace = (await page.locator('#canvas-workspace').boundingBox())!;
    const centeredEditor = (await editor.boundingBox())!;
    expect(Math.abs(centeredEditor.x - (workspace.x + workspace.width / 2))).toBeLessThan(1);
    expect(Math.abs(centeredEditor.y - (workspace.y + workspace.height / 2))).toBeLessThan(1);
    expect((await getStatus(page)).viewport.zoom).toBe(zoom);
    await page.keyboard.type('Clubhouse');
    await editor.press('ControlOrMeta+Enter');
    await expect(editor).toBeHidden();
    await expect.poll(async () => (await textState(page)).history.undoCount).toBe(created.history.undoCount + 1);
    expect((await textState(page)).text.content).toBe('Clubhouse');
    expect((await readTextLayerRasterWitness(page)).hash).not.toBe(createdRaster.hash);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await textState(page)).text).toEqual(created.text);
    expect((await textState(page)).offset).toEqual(created.offset);
    expect((await textState(page)).history.undoCount).toBe(created.history.undoCount);
    expect(await readTextLayerRasterWitness(page)).toEqual(createdRaster);
    browserErrors.assertClean();
  });
}

test('RF2 inline styled text uses native input deltas, inherits repeated character styles, and commits one undoable edit', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const editor = await seedAndEnterInline(page, 'aaaa');
  await installNativeInputTrace(page);
  const historyBefore = (await textState(page)).history;

  // The editor selects the seeded content on mount. Collapse and move the caret
  // with Chromium keyboard input, then insert repeated characters at UTF-16 2.
  await editor.press('ArrowRight');
  await editor.press('Home');
  await editor.press('ArrowRight');
  await editor.press('ArrowRight');
  await page.keyboard.type('aa');
  expect(await editor.inputValue()).toBe('aaaaaa');

  // Move to UTF-16 3 and delete one character with the real Delete key. This
  // position distinguishes an exact native splice from a repeated-string guess.
  await editor.press('ArrowLeft');
  await editor.press('Delete');
  expect(await editor.inputValue()).toBe('aaaaa');
  const events = await nativeInputTrace(page);
  expect(events.some((event) => event.type === 'beforeinput' && event.inputType === 'insertText')).toBe(true);
  expect(events.some((event) => event.type === 'input' && event.inputType === 'insertText')).toBe(true);
  expect(events.some((event) => event.type === 'beforeinput' && event.inputType === 'deleteContentForward')).toBe(true);
  expect(events.every((event) => event.target === textPlacementCopy.editLayerOnCanvas('RF2 styled headline'))).toBe(true);

  await page.getByRole('button', { name: 'Commit', exact: true }).click();
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(historyBefore.undoCount + 1);
  const committed = await textState(page);
  expect(committed.text.content).toBe('aaaaa');
  expect(committed.text.runs).toEqual([
    { end: 3, start: 0, style: { bold: true, color: '#ff304f' } },
    { end: 5, start: 3, style: { italic: true, color: '#55d6be' } },
  ]);

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await textState(page)).text.content).toBe('aaaa');
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(historyBefore.undoCount);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await textState(page)).text.content).toBe('aaaaa');
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(historyBefore.undoCount + 1);
  browserErrors.assertClean();
});

test('RF2 inspector buffered text uses native keyboard input and preserves paragraph inheritance through split and join', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await seedStyledText(page, 'Alpha\nBeta', [
    { index: 1, style: { align: 'right', spaceAfter: 9 } },
  ]);
  await page.getByRole('tab', { name: /^Inspector panel/ }).click();
  const inspector = page.locator('[data-inspector-primary="text"]').getByRole('textbox', { name: textPlacementCopy.layerContent });
  await expect(inspector).toBeVisible();
  await installNativeInputTrace(page);
  const before = await textState(page);

  // Native Home/ArrowRight positions the caret immediately before the original
  // separator. Enter splits paragraph 0; Backspace joins it again at the known
  // boundary, so the final string is deliberately repeated and unambiguous.
  await inspector.focus();
  await inspector.press('ControlOrMeta+Home');
  for (let index = 0; index < 'Alpha'.length; index += 1) await inspector.press('ArrowRight');
  await inspector.press('Enter');
  expect(await inspector.inputValue()).toBe('Alpha\n\nBeta');
  await inspector.press('Backspace');
  expect(await inspector.inputValue()).toBe('Alpha\nBeta');
  // Joining leaves the caret at the end of the first paragraph. Move through
  // the native textarea caret into the second paragraph before End.
  await inspector.press('ArrowDown');
  await inspector.press('End');
  await page.keyboard.type('!');
  expect(await inspector.inputValue()).toBe('Alpha\nBeta!');
  const events = await nativeInputTrace(page);
  expect(events.some((event) => event.type === 'beforeinput' && event.inputType === 'insertLineBreak')).toBe(true);
  expect(events.some((event) => event.type === 'input' && event.inputType === 'insertLineBreak')).toBe(true);
  expect(events.some((event) => event.type === 'beforeinput' && event.inputType === 'deleteContentBackward')).toBe(true);
  expect(events.every((event) => event.target === textPlacementCopy.layerContent)).toBe(true);

  // The inspector is buffered until its visible field blurs. The document and
  // history therefore remain at the fixture while the draft is active.
  expect((await textState(page)).text).toEqual(before.text);
  await inspector.blur();
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(before.history.undoCount + 1);
  const committed = await textState(page);
  expect(committed.text.content).toBe('Alpha\nBeta!');
  expect(committed.text.paragraphs).toEqual([
    { index: 1, style: { align: 'right', spaceAfter: 9 } },
  ]);

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(before.history.undoCount);
  expect((await textState(page)).text.content).toBe('Alpha\nBeta');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(before.history.undoCount + 1);
  expect((await textState(page)).text.content).toBe('Alpha\nBeta!');
  browserErrors.assertClean();
});

test('RF2 saved styled text keeps runs and paragraphs, then visible editing rerasterizes after reopen', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await seedStyledText(page, 'aaaa\nBeta', [
    { index: 1, style: { align: 'right', spaceAfter: 9 } },
  ], true);
  const before = await textState(page);
  const downloadPromise = page.waitForEvent('download');
  // The Next strip follows the newest edit (a text layer leads to text steps), so Save is taken from the File menu.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Save Project(?!\s*As)/ }).click();
  const download = await downloadPromise;
  const archivePath = testInfo.outputPath('rf2-styled-text.gimpshop');
  await download.saveAs(archivePath);
  expect(await download.failure()).toBeNull();
  const archive = new Uint8Array(await readFile(archivePath));
  const files = unzipSync(archive);
  const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as ProjectManifest;
  const archivedText = manifest.layers.find((layer) => layer.text)?.text;
  expect(archivedText).toBeDefined();
  expect(archivedText?.runs).toEqual(before.text.runs);
  expect(archivedText?.paragraphs).toEqual(before.text.paragraphs);

  await page.locator('input[type="file"][accept*=".gimpshop"]').setInputFiles(archivePath);
  await expect.poll(async () => (await textState(page)).documentId).not.toBe(before.documentId);
  await expect.poll(async () => (await textState(page)).text.content).toBe('aaaa\nBeta');
  await expect.poll(async () => (await textState(page)).text.runs).toEqual(before.text.runs);
  await expect.poll(async () => (await textState(page)).text.paragraphs).toEqual(before.text.paragraphs);
  await settleRender(page);
  await fitWholeDocument(page);
  await canvasArtifact(page, testInfo, 'rf2-styled-text-reopened');
  const reopenedDocument = await fullDocumentCanvasArtifact(page, testInfo, 'rf2-styled-text-reopened-full-canvas');
  const reopenedLayer = await readTextLayerRasterWitness(page);

  const inspector = page.locator('[data-inspector-primary="text"]').getByRole('textbox', { name: textPlacementCopy.layerContent });
  await page.getByRole('tab', { name: /^Inspector panel/ }).click();
  await expect(inspector).toBeVisible();
  await inspector.focus();
  const reopenedContent = await inspector.inputValue();
  await inspector.press('ControlOrMeta+A');
  await inspector.press('ArrowRight');
  expect(await inspector.evaluate((node) => ({
    start: (node as HTMLTextAreaElement).selectionStart,
    end: (node as HTMLTextAreaElement).selectionEnd,
  }))).toEqual({ start: reopenedContent.length, end: reopenedContent.length });
  await page.keyboard.type('!');
  await inspector.blur();
  await expect.poll(async () => (await textState(page)).text.content).toBe('aaaa\nBeta!');
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(1);
  await settleRender(page);
  await fitWholeDocument(page);
  await canvasArtifact(page, testInfo, 'rf2-styled-text-rerasterized');
  const editedDocument = await fullDocumentCanvasArtifact(page, testInfo, 'rf2-styled-text-rerasterized-full-canvas');
  const editedLayer = await readTextLayerRasterWitness(page);
  expect(editedDocument.hash).not.toBe(reopenedDocument.hash);
  expect({ id: editedLayer.id, width: editedLayer.width, height: editedLayer.height })
    .toEqual({ id: reopenedLayer.id, width: reopenedLayer.width, height: reopenedLayer.height });
  expect(editedLayer.hash).not.toBe(reopenedLayer.hash);
  expect((await textState(page)).text.runs).toEqual(before.text.runs);
  expect((await textState(page)).text.paragraphs).toEqual(before.text.paragraphs);
  browserErrors.assertClean();
});

test('RF2 quad inline text keeps native selection and caret inside the projected editor geometry', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await seedStyledText(page, 'Quad');
  await page.evaluate(async () => {
    const module = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const state = module.useEditorStore.getState();
    if (!state.document) throw new Error('A document is required for the quad fixture.');
    const layer = state.document.layers.find((candidate) => candidate.text);
    if (!layer) throw new Error('A text layer is required for the quad fixture.');
    state.setDocument({
      ...state.document,
      layers: state.document.layers.map((candidate) => candidate.id === layer.id
        ? {
            ...candidate,
            quad: {
              corners: [
                { x: 0, y: 0 },
                { x: 620, y: 12 },
                { x: 640, y: 320 },
                { x: 18, y: 308 },
              ],
            },
          }
        : candidate),
    }, { dirty: true });
  });
  await settleRender(page);
  await expect.poll(async () => (await page.locator('#canvas-workspace').boundingBox())?.height ?? 0).toBeGreaterThan(100);

  // The quad maps the source text origin slightly down and right in document
  // space; click inside the rendered glyph rather than on the source corner.
  const editor = await enterInlineText(page, 36, 44);
  const projected = page.locator('[data-inline-text-editor="true"] > div').first();
  const transform = await projected.evaluate((node) => getComputedStyle(node).transform);
  expect(transform).toMatch(/^matrix3d\(/);

  await expect(editor).toBeVisible();
  await editor.press('ControlOrMeta+A');
  expect(await editor.evaluate((node) => ({
    start: (node as HTMLTextAreaElement).selectionStart,
    end: (node as HTMLTextAreaElement).selectionEnd,
  }))).toEqual({ start: 0, end: 4 });
  const selection = page.locator('[data-inline-text-layout-preview="true"] span.bg-accent-veil');
  await expect(selection).toHaveCount(1);
  await expect(selection).toBeVisible();

  await editor.press('ArrowRight');
  const caret = page.locator('[data-inline-text-caret="true"]');
  await expect(caret).toBeVisible();
  const caretBox = await caret.boundingBox();
  const editorBox = await editor.boundingBox();
  expect(caretBox).not.toBeNull();
  expect(editorBox).not.toBeNull();
  expect(caretBox!.x).toBeGreaterThanOrEqual(editorBox!.x - 1);
  expect(caretBox!.y).toBeGreaterThanOrEqual(editorBox!.y - 1);
  expect(caretBox!.x + caretBox!.width).toBeLessThanOrEqual(editorBox!.x + editorBox!.width + 1);
  expect(caretBox!.y + caretBox!.height).toBeLessThanOrEqual(editorBox!.y + editorBox!.height + 1);

  await editor.press('Escape');
  await expect(editor).toBeHidden();
  browserErrors.assertClean();
});

async function runProtocolComposition(page: Page, editor: ReturnType<Page['locator']>): Promise<boolean> {
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('Input.imeSetComposition', {
      replacementEnd: 0,
      replacementStart: 0,
      selectionEnd: 1,
      selectionStart: 1,
      text: 'x',
    });
    await client.send('Input.insertText', { text: '漢' });
    return true;
  } catch {
    return false;
  } finally {
    await client.detach().catch(() => undefined);
    await expect(editor).toBeVisible();
  }
}

test('RF2 Chromium IME protocol proof settles provisional composition on blur and cancel', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const editor = await seedAndEnterInline(page, 'aaaa');
  await installNativeInputTrace(page);
  const historyBefore = (await textState(page)).history;
  const supported = await runProtocolComposition(page, editor);
  test.skip(!supported, 'Chromium CDP Input.imeSetComposition is unavailable in this browser.');
  await expect.poll(async () => (await editor.inputValue()).length).toBeGreaterThan(4);
  const composingEvents = await nativeInputTrace(page);
  expect(composingEvents.some((event) => event.type === 'beforeinput' && event.isComposing)).toBe(true);

  // A blur is a real lifecycle boundary. The committed model remains unchanged
  // until the visible Commit control is used after composition has settled.
  await editor.blur();
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(historyBefore.undoCount);
  await page.getByRole('button', { name: 'Commit', exact: true }).click();
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(historyBefore.undoCount + 1);

  const secondEditor = await enterInlineText(page);
  const secondSupported = await runProtocolComposition(page, secondEditor);
  test.skip(!secondSupported, 'Chromium CDP Input.imeSetComposition is unavailable for the second protocol sequence.');
  // Chromium consumes the first Escape to cancel its active composition. The
  // second key reaches the visible editor cancel path after compositionend.
  await secondEditor.press('Escape');
  if (await secondEditor.isVisible()) await secondEditor.press('Escape');
  await expect.poll(async () => (await textState(page)).history.undoCount).toBe(historyBefore.undoCount + 1);
  browserErrors.assertClean();
});
