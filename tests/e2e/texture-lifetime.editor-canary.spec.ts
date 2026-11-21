import { readFile } from 'node:fs/promises';

import { expect, test, type Locator, type Page } from '@playwright/test';

import { collectBrowserErrors, getStatus, openFreshEditor, settleRender } from './helpers';

test.use({ viewport: { width: 1440, height: 900 } });

async function chooseMenu(page: Page, menu: string, command: string | RegExp): Promise<void> {
  await page.getByRole('button', { name: menu, exact: true }).click();
  await page.getByRole('menuitem', { name: command, exact: typeof command === 'string' }).click();
}

async function applyEffect(page: Page, menu: string, category: string, effect: string): Promise<void> {
  await page.getByRole('button', { name: menu, exact: true }).click();
  await page.getByRole('menuitem', { name: category, exact: true }).hover();
  const entry = page.getByRole('menuitem', { name: effect, exact: true });
  await entry.hover();
  await expect(page.locator('#canvas-workspace')).toHaveAttribute('data-look-preview-active', 'true');
  await settleRender(page);
  await entry.click();
}

async function openFile(
  page: Page,
  openPicker: () => Promise<void>,
  name: string,
  mimeType: string,
  buffer: Buffer,
  documentName = name.replace(/\.[^.]+$/, ''),
): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), openPicker()]);
  await chooser.setFiles({ name, mimeType, buffer });
  await expect.poll(async () => (await getStatus(page)).document?.name).toBe(documentName);
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect(page.locator('[data-document-state="ready"]').first()).toBeVisible();
  await settleRender(page);
}

async function selectTab(tabs: Locator, tab: Locator): Promise<void> {
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(tabs).toHaveAttribute('aria-busy', 'false');
}

test('texture handles survive the edit, save and document tab walk', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const deletedTextureWarnings: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/WebGL:.*\bdeleted (?:texture|object)\b/iu.test(text)) deletedTextureWarnings.push(text);
  });
  await page.addInitScript(() => {
    for (const picker of ['showOpenFilePicker', 'showSaveFilePicker']) {
      Object.defineProperty(window, picker, { configurable: true, value: undefined });
    }
  });
  await openFreshEditor(page);
  const image = await readFile(new URL('../../samples/scene.png', import.meta.url));
  await openFile(page, () => page.getByRole('button', { name: /^Open File/ }).first().click(), 'Texture source.png', 'image/png', image);
  await page.getByRole('treegrid', { name: 'Layers' }).getByRole('row').first().click();
  await page.keyboard.press('ControlOrMeta+j');
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(2);

  await applyEffect(page, 'Filter', 'Blur', 'Gaussian Blur');
  await expect.poll(async () => (await getStatus(page)).structure.effectCount).toBe(1);
  await applyEffect(page, 'Image', 'Tone', 'Exposure');
  await expect.poll(async () => (await getStatus(page)).structure.effectCount).toBe(2);

  const canvas = page.locator('#canvas-workspace');
  await canvas.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await getStatus(page)).structure.effectCount).toBe(1);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await getStatus(page)).structure.effectCount).toBe(2);

  await page.getByRole('button', { name: 'Crop tool, shortcut C' }).click();
  await expect(page.getByLabel('Crop aspect ratio')).toBeVisible();
  await settleRender(page);
  const { viewport, document: before } = await getStatus(page);
  const box = await canvas.boundingBox();
  if (!before || !box) throw new Error('The loaded image must be visible before cropping.');
  const x = box.x + viewport.panX;
  const y = box.y + viewport.panY;
  const width = before.width * viewport.zoom;
  const height = before.height * viewport.zoom;
  await page.mouse.move(x + width * 0.15, y + height * 0.15);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.82, y + height * 0.78, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Apply crop' })).toBeVisible();
  await canvas.press('Enter');
  await expect.poll(async () => (await getStatus(page)).document?.width ?? Infinity).toBeLessThan(before.width);
  const cropped = (await getStatus(page)).document!;

  await chooseMenu(page, 'Image', 'Rotate 90° CW');
  const rotatedSize = { width: cropped.height, height: cropped.width };
  const documentStatus = () => getStatus(page).then(status => status.document);
  await expect.poll(documentStatus).toMatchObject(rotatedSize);
  await settleRender(page);
  await canvas.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(documentStatus).toMatchObject({ width: cropped.width, height: cropped.height });
  await settleRender(page);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(documentStatus).toMatchObject(rotatedSize);
  await settleRender(page);

  await chooseMenu(page, 'File', 'Save Project As…');
  const save = page.getByRole('dialog', { name: 'Save Project As' });
  await save.getByRole('textbox', { name: 'File name' }).fill('Texture copy');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    save.getByRole('button', { name: 'Download Copy', exact: true }).click(),
  ]);
  const archive = await readFile(await download.path());
  await save.getByRole('button', { name: 'Done', exact: true }).click();

  const fromFileMenu = () => chooseMenu(page, 'File', /^Open…(?: |$)/u);
  await openFile(page, fromFileMenu, 'Second image.png', 'image/png', image);
  const tabs = page.getByRole('tablist', { name: 'Open document tabs' });
  const secondTab = tabs.getByRole('tab', { name: /^Second image/u });
  const sourceTabs = tabs.getByRole('tab', { name: /^Texture source/u });
  await selectTab(tabs, sourceTabs.first());
  await selectTab(tabs, secondTab);
  await openFile(page, fromFileMenu, 'Texture copy.gimpshop', 'application/octet-stream', archive, 'Texture source');
  await expect(sourceTabs).toHaveCount(2);
  expect((await getStatus(page)).structure).toMatchObject({ effectCount: 2, layerCount: 2 });
  expect(await documentStatus()).toMatchObject(rotatedSize);
  await selectTab(tabs, secondTab);
  await selectTab(tabs, sourceTabs.last());
  await settleRender(page);

  // A plain single layer is presented from its own texture, which rotation replay replaces.
  await selectTab(tabs, secondTab);
  const singleLayer = (await documentStatus())!;
  const rotatedSingleLayer = { width: singleLayer.height, height: singleLayer.width };
  await chooseMenu(page, 'Image', 'Rotate 90° CW');
  await expect.poll(documentStatus).toMatchObject(rotatedSingleLayer);
  await settleRender(page);
  await canvas.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(documentStatus).toMatchObject({ width: singleLayer.width, height: singleLayer.height });
  await settleRender(page);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(documentStatus).toMatchObject(rotatedSingleLayer);
  await settleRender(page);

  expect(deletedTextureWarnings, 'WebGL must never rebind a retired texture during the editor walk.').toEqual([]);
  errors.assertClean();
});
