import { expect, test, type Page } from '@playwright/test';

import { UNSUPPORTED_OPEN_FILE_MESSAGE, unsupportedDropMessage } from '@/ui/canvas/hooks/openImportCopy';

import { collectBrowserErrors, libraryApi, openFreshEditor } from './helpers';

async function editorState(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const state = useEditorStore.getState();
    return { id: state.document?.id, revision: state.document?.revision, history: state.history.undoStack.length, layerCount: state.document?.layers.length ?? 0, name: state.document?.name ?? null };
  });
}

async function dropFiles(page: Page, files: ReadonlyArray<{ name: string; type: string; bytes: number[] }>): Promise<void> {
  const transfer = await page.evaluateHandle((items) => {
    const data = new DataTransfer();
    for (const item of items) data.items.add(new File([Uint8Array.from(item.bytes)], item.name, { type: item.type }));
    return data;
  }, files);
  try { await page.locator('#canvas-workspace').dispatchEvent('dragover', { dataTransfer: transfer }); await page.locator('#canvas-workspace').dispatchEvent('drop', { dataTransfer: transfer }); } finally { await transfer.dispose(); }
}

async function pngBytes(page: Page): Promise<number[]> {
  return page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2;
    canvas.getContext('2d')?.fillRect(0, 0, 2, 2);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return Array.from(new Uint8Array(await blob!.arrayBuffer()));
  });
}

test('UX12 drop/import outcomes preserve the active document and report each refusal once', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);

  await libraryApi(page).createBlankDocument(16, 16, 'Active source');
  await page.getByRole('button', { name: 'Continue editing Active source (unsaved changes)' }).click();
  const before = await editorState(page);
  const png = await pngBytes(page);
  await dropFiles(page, [{ bytes: png, name: 'new tab.png', type: 'image/png' }, { bytes: [1, 2, 3], name: 'notes.txt', type: 'text/plain' }]);
  await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(2);
  await expect(page.getByText(unsupportedDropMessage(1), { exact: true })).toHaveCount(1);
  // The new tab is published first; the source then pages to local storage and
  // the dropped photo decodes before it becomes the active document.
  await expect.poll(() => editorState(page)).toMatchObject({ history: before.history, layerCount: 1, name: 'new tab' });
  await dropFiles(page, [{ bytes: [1, 2, 3], name: 'unsupported.txt', type: 'text/plain' }]);
  await expect(page.getByText(UNSUPPORTED_OPEN_FILE_MESSAGE, { exact: true })).toHaveCount(1);
  const beforeRefusal = await editorState(page);
  await page.locator('#canvas-workspace input[type="file"][accept*=".gimpshoproj"]').setInputFiles({ name: 'corrupt.png', mimeType: 'image/png', buffer: Buffer.from([1, 2, 3]) });
  await expect(page.getByRole('alert').filter({ hasText: 'corrupt.png' })).toHaveCount(1);
  expect(await editorState(page)).toEqual(beforeRefusal);
  await expect(page.getByRole('tablist', { name: 'Open document tabs' }).getByRole('tab')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Active source, unsaved changes', exact: true }).click();
  // Switching back reloads the source's paged pixels before it publishes.
  await expect.poll(() => editorState(page)).toEqual(before);

  browserErrors.assertClean();
});
