import { PNG } from 'pngjs';
import { expect, test } from '@playwright/test';

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { RECENTS_SECTION_COPY } from '@/ui/hub/recentsSectionCopy';
import { START_SECTION_COPY } from '@/ui/hub/startSectionCopy';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { PROJECT_CONTEXT_RETURN_COPY } from '@/ui/projects/projectContextReturnCopy';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { assertNoViewportOverflow, collectBrowserErrors, dropImagePngsOnto, getStatus, libraryApi, makeImagePngDataTransfer, openFreshEditor } from './helpers';

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
  test(`photo-first start and illustrated sample at ${viewport.width} × ${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    const hub = page.locator('#project-hub');
    await expect(hub.getByRole('heading', { name: START_SECTION_COPY.dropHeadline })).toBeVisible();
    await expect(hub).toContainText(START_SECTION_COPY.description);
    const open = hub.getByRole('button', { name: 'Open File', exact: true });
    await expect(open).toBeVisible();
    expect(await open.evaluate(element => getComputedStyle(element).height)).toBe('28px');
    // The editor follows the system appearance, and this project runs light:
    // the light theme's `--action` (#316ccc), not the dark one (#0071e3).
    expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: light)').matches)).toBe(true);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await open.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(49, 108, 204)');
    await assertNoViewportOverflow(page);
    const sample = hub.getByRole('button', { name: START_SECTION_COPY.sampleOpen(START_SECTION_COPY.sampleCitrus), exact: true });
    await sample.focus();
    await page.keyboard.press('Enter');
    await expect(hub).toBeHidden();
    await expect.poll(async () => (await getStatus(page)).document?.width).toBe(640);
    await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
    const ask = page.getByRole('button', { name: ASK_ENTRY_COPY.open, exact: true });
    await expect(ask).toBeVisible();
    await ask.click();
    await expect(page.locator('[data-ask-composer="true"]')).toBeVisible();
    await page.getByRole('button', { name: 'Close Ask', exact: true }).click();
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    const feather = page.getByRole('menuitem', { name: /^Feather/u });
    await expect(feather).toHaveAttribute('aria-disabled', 'true');
    await expect(feather).toContainText(FIRST_RUN_EMPTY_COPY.selectionHint);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
    const canvas = page.locator('#canvas-workspace');
    await canvas.focus();
    await page.keyboard.press('m');
    await expect(page.getByRole('button', { name: /^Marquee tool/u })).toHaveAttribute('aria-pressed', 'true');
    const box = await canvas.boundingBox();
    if (!box) throw new Error('Expected a visible canvas');
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('[data-selection-hud="active"]')).toBeVisible();
    errors.assertClean();
  });
}

test('the open hub accepts a photo outside the entry area without duplicate tabs', async ({ page }) => {
  await openFreshEditor(page);
  const target = page.locator('header').first();
  const hub = page.locator('#project-hub');
  const textDrag = await page.evaluateHandle(() => { const data = new DataTransfer(); data.setData('text/plain', 'Just text'); return data; });
  await target.dispatchEvent('dragenter', { dataTransfer: textDrag });
  await expect(page.getByRole('status', { name: 'Drop image or GIMPshop project to open it' })).toBeHidden();
  await textDrag.dispose();
  const transfer = await makeImagePngDataTransfer(page, ['dropped-photo.png']);
  await target.dispatchEvent('dragenter', { dataTransfer: transfer });
  const drop = page.getByRole('status', { name: 'Drop image or GIMPshop project to open it' });
  await expect(drop).toBeVisible();
  await target.dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  await expect(hub).toBeHidden();
  await expect(drop).toBeHidden();
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
  await expect(page.locator('[data-document-tab]')).toHaveCount(1);
});

test('recent projects retain photo entry, thumbnails, edit times and hover actions after reload', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openFreshEditor(page);
  const api = libraryApi(page);
  const created = await api.createProject('Weekend photos');
  await page.locator('[data-hub-nav="projects"]').click();
  const card = page.locator(`[data-project-card="${created.id}"]`);
  await dropImagePngsOnto(page, card, ['weekend.png']);
  await expect(page.locator(`[data-project-card-cover="${created.id}"]`)).toBeVisible();
  await page.reload();
  await expect(card).toBeVisible();
  await expect(page.getByRole('heading', { name: START_SECTION_COPY.recentProjects })).toBeVisible();
  await expect(page.locator('#project-hub').getByRole('button', { name: 'Open File', exact: true })).toHaveCount(1);
  await expect(card).toContainText(PROJECT_CARD_COPY.edited('Just now'));
  await card.hover();
  const open = page.getByRole('button', { name: PROJECT_CARD_COPY.openProject('Weekend photos'), exact: true });
  await expect(open).toHaveCSS('opacity', '1');
  await expect(page.getByRole('button', { name: 'Project actions for Weekend photos', exact: true })).toHaveCSS('opacity', '1');
  await open.click();
  await expect(page.locator(`[data-project-detail="${created.id}"]`)).toBeVisible();
  await assertNoViewportOverflow(page);
});


test('paste opens a clipboard image through the visible photo entry', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 48; canvas.height = 32;
    const painter = canvas.getContext('2d');
    if (!painter) throw new Error('Could not make clipboard fixture');
    painter.fillStyle = '#b07040'; painter.fillRect(0, 0, 48, 32);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Missing clipboard image'))));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  });
  await page.getByRole('button', { name: emptyCanvasActionMeta('paste').ariaLabel, exact: true }).click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(48);
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
});

test('opening from the hub transitions without an empty canvas frame or stage layout jump and upgrades large photos cleanly', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);

  await page.evaluate(() => {
    const observations: { blankFrames: number; widths: number[]; heights: number[] } = {
      blankFrames: 0,
      widths: [],
      heights: [],
    };
    (window as unknown as { __hubTransitionAudit: typeof observations }).__hubTransitionAudit = observations;
    let framesAfterClose = 0;
    const step = () => {
      const hub = document.getElementById('project-hub');
      const workspace = document.getElementById('canvas-workspace');
      if (!hub && workspace) {
        const rect = workspace.getBoundingClientRect();
        observations.widths.push(Math.round(rect.width));
        observations.heights.push(Math.round(rect.height));
        const preview = workspace.querySelector('[data-hub-open-preview="true"]');
        const canvas = workspace.querySelector('canvas');
        if (!preview && (!canvas || canvas.width <= 1 || canvas.height <= 1)) {
          observations.blankFrames += 1;
        }
        framesAfterClose += 1;
        if (framesAfterClose >= 20) return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });

  // Drop a 3000x2400 JPEG (> 2048 px max edge) onto the Hub so progressive preview + full-res swap runs.
  const jpegBytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000;
    canvas.height = 2400;
    const painter = canvas.getContext('2d');
    if (!painter) throw new Error('Missing 2D context');
    painter.fillStyle = '#2d5a7b';
    painter.fillRect(0, 0, 3000, 2400);
    painter.fillStyle = '#e8a855';
    painter.fillRect(600, 480, 1800, 1440);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('Failed to encode JPEG'))), 'image/jpeg', 0.9);
    });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });

  const transfer = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(bytes)], 'large-hub-drop.jpg', { type: 'image/jpeg' }));
    return data;
  }, jpegBytes);
  const hub = page.locator('#project-hub');
  await hub.dispatchEvent('dragenter', { dataTransfer: transfer });
  await hub.dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();

  await expect(hub).toBeHidden();
  await expect(page.getByRole('toolbar', { name: 'Editor tools' })).toBeVisible();
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(3000);
  await expect.poll(async () => (await getStatus(page)).document?.height).toBe(2400);

  // Wait for the progressive full-resolution texture swap to settle and verify no History/dirty mutation.
  await expect.poll(async () => page.evaluate(async () => {
    const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('@/state/editorStore');
    const state = useEditorStore.getState();
    return {
      dirty: state.dirty,
      undoCount: state.history.undoStack.length,
      previewGone: document.querySelector('[data-hub-open-preview="true"]') === null,
    };
  })).toEqual({ dirty: false, undoCount: 0, previewGone: true });

  const audit = await page.evaluate(() => {
    return (window as unknown as { __hubTransitionAudit: { blankFrames: number; widths: number[]; heights: number[] } }).__hubTransitionAudit;
  });
  expect(audit.blankFrames).toBe(0);
  expect(new Set(audit.widths).size).toBe(1);
  expect(new Set(audit.heights).size).toBe(1);
  errors.assertClean();
});

test('an empty project offers the existing file picker where its photos will appear', async ({ page }) => {
  await openFreshEditor(page);
  const created = await libraryApi(page).createProject('First project');
  await page.locator('[data-hub-nav="projects"]').click();
  await page.locator(`[data-project-card="${created.id}"]`).click();
  const empty = page.locator('[data-project-documents-empty="true"]');
  await expect(empty).toBeVisible();
  const continueProject = page.getByRole('button', { name: PROJECT_CONTEXT_RETURN_COPY.continue, exact: true });
  const assistantContext = page.getByRole('button', { name: PROJECT_CONTEXT_RETURN_COPY.title, exact: true });
  await expect(continueProject).toHaveAttribute('aria-disabled', 'true');
  await expect(assistantContext).not.toHaveClass(/(?:^|\s)bg-action(?:\s|$)/u);
  await page.evaluate(() => { Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, value: undefined }); });
  const picker = page.waitForEvent('filechooser');
  await empty.getByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos }).click();
  const chooser = await picker;
  const photo = new PNG({ width: 16, height: 16 });
  photo.data.fill(255);
  await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG.sync.write(photo) });
  await expect(empty).toBeHidden();
  await expect(page.locator('[data-project-doc-grid="true"]')).toBeVisible();
  await expect(continueProject).toHaveAttribute('aria-disabled', 'false');
  await expect(continueProject).toHaveClass(/(?:^|\s)bg-action(?:\s|$)/u);
  await expect(assistantContext).not.toHaveClass(/(?:^|\s)bg-action(?:\s|$)/u);
  await continueProject.click();
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect.poll(async () => (await getStatus(page)).document?.width).toBe(16);
});

test('empty Recents opens the photo picker directly', async ({ page }) => {
  await openFreshEditor(page);
  await page.locator('[data-hub-nav="recents"]').click();
  await page.evaluate(() => { Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, value: undefined }); });
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: RECENTS_SECTION_COPY.startAction, exact: true }).click();
  const chooser = await picker;
  const photo = new PNG({ width: 16, height: 16 });
  photo.data.fill(255);
  await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PNG.sync.write(photo) });
  await expect(page.locator('#project-hub')).toBeHidden();
  await expect.poll(async () => (await getStatus(page)).structure.layerCount).toBe(1);
});
