import { readFile } from 'node:fs/promises';

import { expect, test, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { PROJECT_AUTOMATION_LOCAL_COPY } from '@/ui/automation/projectMission/projectAutomationWorkspaceCopy';

import {
  collectBrowserErrors,
  dropImagePngsOnto,
  getStatus,
  libraryApi,
  openFreshEditor,
} from './helpers';
import { createRegionSuggestionArtifactV1 } from '@/lib/automation/spatial/regionSuggestion';
import {
  parseRegionSuggestionCompanionRequest,
  regionSuggestionCompanionEvidence,
  type RegionSuggestionCompanionRequestV1,
} from '@/lib/automation/provider/regionSuggestionCompanion';

async function openProjectDetail(page: Page, name: string): Promise<Locator> {
  const project = await libraryApi(page).createProject(name);
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  const section = page.locator('[data-hub-section="projects"]');
  await expect(section).toBeVisible();
  await section.locator(`[data-project-card="${project.id}"]`).click();
  const detail = page.locator(`[data-project-detail="${project.id}"]`);
  await expect(detail).toBeVisible();
  return detail;
}

async function openAutomation(page: Page, detail: Locator): Promise<Locator> {
  const trigger = detail.locator('[data-project-automation-open="true"]');
  await expect(trigger).toBeVisible();
  await trigger.click();
  const planner = page.getByRole('dialog', { name: 'Automate Project' });
  await expect(planner).toBeVisible();
  await planner.getByRole('button', { name: PROJECT_AUTOMATION_LOCAL_COPY.providerPlanning }).click();
  return planner;
}

async function chooseContentAwareFill(local: Locator): Promise<void> {
  const treatment = local.getByRole('radio', { name: /Content-Aware Fill/ });
  await expect(treatment).toBeVisible();
  await expect(treatment).not.toBeChecked();
  await treatment.check();
  await expect(treatment).toBeChecked();
}

/** Optional provider suggestions remain deliberately hidden until the operator opens this disclosure. */
async function openOptionalRegionSuggestions(local: Locator): Promise<void> {
  const summary = local.getByText('Help Me Locate Regions With Gemini…', { exact: true });
  await expect(summary).toBeVisible();
  await summary.click();
  await expect(summary.locator('..')).toHaveAttribute('open', '');
}

async function expectRegionOverlayInsideImageFrame(local: Locator): Promise<void> {
  const mask = local.getByLabel('Draw treatment regions on the exact local preview');
  const overlay = mask.locator('span').first();
  const imageFrame = await mask.getByAltText('Exact local source preview').evaluate((image) => {
    const box = image.parentElement?.getBoundingClientRect();
    if (!box || !(image as HTMLImageElement).naturalWidth || !(image as HTMLImageElement).naturalHeight) return null;
    const scale = Math.min(box.width / (image as HTMLImageElement).naturalWidth, box.height / (image as HTMLImageElement).naturalHeight);
    const width = (image as HTMLImageElement).naturalWidth * scale;
    const height = (image as HTMLImageElement).naturalHeight * scale;
    return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, right: box.left + (box.width + width) / 2, bottom: box.top + (box.height + height) / 2 };
  });
  const overlayBox = await overlay.boundingBox();
  expect(imageFrame, 'the exact source frame should be measurable').not.toBeNull();
  expect(overlayBox, 'the authored region overlay should be rendered').not.toBeNull();
  if (!imageFrame || !overlayBox) return;
  const tolerance = 2;
  expect(overlayBox.x).toBeGreaterThanOrEqual(imageFrame.left - tolerance);
  expect(overlayBox.y).toBeGreaterThanOrEqual(imageFrame.top - tolerance);
  expect(overlayBox.x + overlayBox.width).toBeLessThanOrEqual(imageFrame.right + tolerance);
  expect(overlayBox.y + overlayBox.height).toBeLessThanOrEqual(imageFrame.bottom + tolerance);
}

async function decodeImagePng(page: Page, image: Locator): Promise<ReturnType<typeof PNG.sync.read>> {
  const source = await image.getAttribute('src');
  expect(source, 'the image should expose a reviewable PNG URL').toBeTruthy();
  if (!source) throw new Error('missing PNG URL');
  const bytes = await page.evaluate(async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`PNG fetch failed: ${response.status}`);
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  }, source);
  return PNG.sync.read(Buffer.from(bytes));
}

/**
 * Source and result URLs are committed asynchronously. Waiting for decoding,
 * rather than merely for the img element to mount, keeps the interaction that
 * follows bound to the current local source.
 */
async function expectLoadedImage(
  image: Locator,
  dimensions?: Readonly<{ width: number; height: number }>,
): Promise<void> {
  await expect(image).toBeVisible();
  await expect.poll(
    () => image.evaluate((element, expected) => {
      const source = element as HTMLImageElement;
      return source.complete
        && source.naturalWidth > 0
        && source.naturalHeight > 0
        && (!expected
          || (source.naturalWidth === expected.width
            && source.naturalHeight === expected.height));
    }, dimensions),
    { timeout: 6_000 },
  ).toBe(true);
}

/** Reacquire the action after local source readiness in case React replaced it. */
async function addRegionWhenReady(local: Locator): Promise<void> {
  const addRegion = local.getByRole('button', { name: 'Add Region', exact: true });
  await expect(addRegion).toBeVisible();
  await expect(addRegion).toBeEnabled();
  await addRegion.click();
}

/** A visible decoded result plus the restored label proves preview work committed and settled. */
async function expectLocalPreviewCommitted(local: Locator): Promise<void> {
  await expectLoadedImage(local.getByAltText('Reviewed local treatment result'));
  await expect(local.getByRole('button', { name: 'Preview Local Result', exact: true })).toHaveCount(1);
}

/** An odd-width, high-contrast source exercises the R8 mask upload alignment in real WebGL. */
async function dropOddWidthBlurFixture(page: Page, target: Locator, name: string): Promise<void> {
  const dataTransfer = await page.evaluateHandle(async (fileName) => {
    const canvas = document.createElement('canvas');
    canvas.width = 17;
    canvas.height = 17;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D fixture context unavailable');
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        const bright = (x + y) % 2 === 0;
        context.fillStyle = bright ? '#f2f7ff' : '#14243e';
        context.fillRect(x, y, 1, 1);
      }
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG fixture encoding failed');
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], fileName, { type: 'image/png' }));
    return transfer;
  }, name);
  await target.dispatchEvent('dragover', { dataTransfer });
  await target.dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
}

/** Two shapes prove percentage drafts are copied without pretending to localize content. */
async function dropDifferentlyShapedPngs(page: Page, target: Locator, names: readonly [string, string]): Promise<void> {
  const transfer = await page.evaluateHandle(async (fileNames) => {
    const dataTransfer = new DataTransfer();
    const dimensions: readonly (readonly [number, number])[] = [[16, 16], [31, 9]];
    for (let index = 0; index < dimensions.length; index += 1) {
      const [width, height] = dimensions[index]!;
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('2D fixture context unavailable');
      context.fillStyle = index === 0 ? '#d92626' : '#265ed9';
      context.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG fixture encoding failed');
      dataTransfer.items.add(new File([blob], fileNames[index]!, { type: 'image/png' }));
    }
    return dataTransfer;
  }, names);
  await target.dispatchEvent('dragover', { dataTransfer: transfer });
  await target.dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
}

function pngPixel(image: ReturnType<typeof PNG.sync.read>, x: number, y: number): [number, number, number, number] {
  const offset = (y * image.width + x) * 4;
  return [image.data[offset] ?? 0, image.data[offset + 1] ?? 0, image.data[offset + 2] ?? 0, image.data[offset + 3] ?? 0];
}

test('guided local region cleanup stays local, reviewable, and source-preserving', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region cleanup e2e');
  await dropImagePngsOnto(page, detail, ['local-target.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);

  const api = libraryApi(page);
  const beforeLibrary = await api.listProjects();
  const beforeStatus = await getStatus(page);
  let providerRequests = 0;
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/__gimpshop/local-ai/') || url.toLowerCase().includes('gemini')) {
      providerRequests += 1;
    }
  });

  const planner = await openAutomation(page, detail);
  const markLocally = planner.getByRole('button', { name: 'Mark Regions Locally', exact: true });
  await expect(markLocally).toHaveCount(1);
  await markLocally.click();

  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await expect(local).toBeVisible();
  await expect(local).toContainText('Local Only');
  await expect(local).toContainText('No Provider Upload');
  await expect(local).toContainText('Manual treatment and its reviewed result stay local. No Before/After or example images are needed.');
  await expect(local.getByRole('button', { name: 'Download Approved Copy' })).toHaveCount(0);

  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  const sourceImage = local.getByAltText('Source: local-target');
  await expect(sourceImage).toBeVisible();
  await expect.poll(() => sourceImage.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

  // The region can be added entirely from the keyboard. The default centered
  // rectangle is intentionally deterministic for this tiny local fixture.
  const addRegion = local.getByRole('button', { name: 'Add Region' });
  await addRegion.focus();
  await page.keyboard.press('Enter');
  await expect(local.getByRole('heading', { name: 'Regions (1/8)' })).toBeVisible();
  await expect(local.getByRole('textbox', { name: 'region-1 X' })).toHaveValue('37.5');

  const sourceSnapshot = JSON.stringify(beforeLibrary);
  await chooseContentAwareFill(local);
  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeVisible();
  await expect(local.getByAltText('Reviewed local treatment result')).toBeVisible();

  // The preview uses a disposable transient document. It must return to the
  // source tab (there was no live document before the preview) and must not
  // create history or mutate the Library reference.
  await expect.poll(async () => (await getStatus(page)).document).toBeNull();
  const afterPreviewStatus = await getStatus(page);
  expect(afterPreviewStatus.history).toEqual(beforeStatus.history);
  expect(JSON.stringify(await api.listProjects())).toBe(sourceSnapshot);
  expect(providerRequests).toBe(0);

  // Approval is a separate receipt-bound gate. Revising clears the result but
  // keeps the exact human-authored regions, so a new preview can be requested.
  await expect(local.getByRole('button', { name: 'Approve Result' })).toBeVisible();
  await expect(local.getByRole('button', { name: 'Download Approved Copy' })).toHaveCount(0);
  await local.getByRole('button', { name: 'Revise Regions' }).click();
  await expect(local.getByAltText('Reviewed local treatment result')).toHaveCount(0);
  await expect(local.getByRole('heading', { name: 'Regions (1/8)' })).toBeVisible();

  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expect(local.getByAltText('Reviewed local treatment result')).toBeVisible();
  await local.getByRole('button', { name: 'Approve Result' }).click();
  await expect(local.getByRole('button', { name: 'Result Approved' })).toBeDisabled();
  await expect(local.getByRole('button', { name: 'Download Approved Copy' })).toBeVisible();
  await expect(local.getByRole('button', { name: 'Download Approved Copy' })).toBeEnabled();
  const receiptButton = local.getByRole('button', { name: 'Download Review Receipt' });
  await expect(receiptButton).toBeVisible();
  await expect(local).toContainText('The receipt contains local project/document identifiers and cryptographic binding metadata, but no source pixels, mask bytes, paths, prompts, provider output, credentials, or hidden reasoning.');
  const receiptDownloadPromise = page.waitForEvent('download');
  await receiptButton.click();
  const receiptDownload = await receiptDownloadPromise;
  expect(receiptDownload.suggestedFilename()).toBe('local-target.spatial-cleanup-receipt.json');
  await expect(local.getByText('Receipt download requested.', { exact: false })).toBeVisible();
  const receiptPath = await receiptDownload.path();
  expect(receiptPath).not.toBeNull();
  if (receiptPath) {
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(receipt).sort()).toEqual(['approval', 'disclosures', 'execution', 'kind', 'mask', 'operation', 'source', 'target', 'version'].sort());
    expect(receipt.kind).toBe('spatial-cleanup-local-receipt-export');
    expect(receipt.version).toBe(1);
    expect(receipt).not.toHaveProperty('pixels');
    expect(receipt).not.toHaveProperty('paths');
    expect(receipt).not.toHaveProperty('prompts');
    expect(receipt).not.toHaveProperty('credentials');
    expect(receipt.disclosures).toMatchObject({ sourcePixelsIncluded: false, maskBytesIncluded: false, localPathsIncluded: false, promptsIncluded: false, providerOutputIncluded: false, credentialsIncluded: false, hiddenReasoningIncluded: false });
  }
  await expect(local.getByRole('button', { name: 'Next Photo' })).toHaveCount(0);
  await expect(local.getByText('Download requested.', { exact: true })).toHaveCount(0);
  const downloadPromise = page.waitForEvent('download');
  await local.getByRole('button', { name: /Download (Approved Copy|Again)/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('local-target-cleaned.png');
  await expect(download.failure()).resolves.toBeNull();
  await expect(local.getByText('Download requested. Keep this reviewed copy open until you confirm it saved.', { exact: true })).toBeVisible();
  expect(JSON.stringify(await api.listProjects())).toBe(sourceSnapshot);
  expect(providerRequests).toBe(0);
  browserErrors.assertClean();
});

test('serializes a programmatic document mutation behind delayed local transient decode', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region transition barrier e2e');
  await dropImagePngsOnto(page, detail, ['transition-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  const sourceImage = local.getByAltText('Source: transition-target');
  await expectLoadedImage(sourceImage);
  await addRegionWhenReady(local);
  await chooseContentAwareFill(local);

  await page.evaluate(() => {
    const nativeCreateImageBitmap = window.createImageBitmap.bind(window);
    const NativeDecompressionStream = window.DecompressionStream;
    let releaseDecode: (() => void) | null = null;
    let holdNextDecode = true;
    const testWindow = window as Window & {
      __localRegionDecodeHeld?: boolean;
      __releaseLocalRegionDecode?: () => void;
      __queuedTransitionCommandError?: string | null;
      __queuedTransitionCommandSettled?: boolean;
      __queuedDomCommandError?: string | null;
      __queuedDomCommandSettled?: boolean;
    };
    testWindow.__localRegionDecodeHeld = false;
    testWindow.__queuedTransitionCommandError = null;
    testWindow.__queuedTransitionCommandSettled = false;
    testWindow.__queuedDomCommandError = null;
    testWindow.__queuedDomCommandSettled = false;
    testWindow.__releaseLocalRegionDecode = () => releaseDecode?.();
    // Arm only after source loading has settled. Whichever production decoder
    // the preview uses claims the same one-shot hold and release contract.
    const holdDecode = async () => {
      if (!holdNextDecode) return;
      holdNextDecode = false;
      await new Promise<void>((resolve) => {
        releaseDecode = resolve;
        testWindow.__localRegionDecodeHeld = true;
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
        // Exact RGBA8 PNGs await this native inflate stream instead of a bitmap.
        // Keep native decompression and bytes; delay delivery until released.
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

  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expect.poll(() => page.evaluate(() =>
    Boolean((window as Window & { __localRegionDecodeHeld?: boolean }).__localRegionDecodeHeld),
  )).toBe(true);

  await page.evaluate(() => {
    const testWindow = window as Window & {
      gimpshopAutomation?: {
        createBlankDocument: (payload: { height: number; name: string; width: number }) => Promise<unknown>;
      };
      __queuedTransitionCommandError?: string | null;
      __queuedTransitionCommandSettled?: boolean;
      __queuedDomCommandError?: string | null;
      __queuedDomCommandSettled?: boolean;
    };
    const api = testWindow.gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    void api.createBlankDocument({
      height: 18,
      name: 'Queued after local review',
      width: 18,
    }).catch((error: unknown) => {
      testWindow.__queuedTransitionCommandError = error instanceof Error ? error.message : String(error);
    }).finally(() => {
      testWindow.__queuedTransitionCommandSettled = true;
    });
    const commandId = 'local-region-transition-dom-command';
    const onResult = (event: Event) => {
      const detail = (event as CustomEvent<Record<string, unknown>>).detail;
      if (detail.id !== commandId) return;
      window.removeEventListener('gimpshop:automation-result', onResult);
      if (detail.ok !== true) {
        testWindow.__queuedDomCommandError = typeof detail.error === 'string'
          ? detail.error
          : 'DOM command failed.';
      }
      testWindow.__queuedDomCommandSettled = true;
    };
    window.addEventListener('gimpshop:automation-result', onResult);
    window.dispatchEvent(new CustomEvent('gimpshop:automation-command', {
      detail: {
        command: 'create-blank-document',
        id: commandId,
        payload: {
          height: 20,
          name: 'Queued DOM command after local review',
          width: 20,
        },
      },
    }));
  });
  await expect.poll(() => page.evaluate(() =>
    Boolean((window as Window & { __queuedTransitionCommandSettled?: boolean }).__queuedTransitionCommandSettled),
  ), { timeout: 500 }).toBe(false);
  expect(await page.evaluate(() =>
    Boolean((window as Window & { __queuedDomCommandSettled?: boolean }).__queuedDomCommandSettled),
  )).toBe(false);
  expect((await getStatus(page)).document).toBeNull();

  await page.evaluate(() => {
    (window as Window & { __releaseLocalRegionDecode?: () => void }).__releaseLocalRegionDecode?.();
  });
  await expectLocalPreviewCommitted(local);
  await expect.poll(() => page.evaluate(() =>
    Boolean((window as Window & { __queuedTransitionCommandSettled?: boolean }).__queuedTransitionCommandSettled),
  )).toBe(true);
  await expect.poll(() => page.evaluate(() =>
    Boolean((window as Window & { __queuedDomCommandSettled?: boolean }).__queuedDomCommandSettled),
  )).toBe(true);
  expect(await page.evaluate(() =>
    (window as Window & { __queuedTransitionCommandError?: string | null }).__queuedTransitionCommandError,
  )).toBeNull();
  expect(await page.evaluate(() =>
    (window as Window & { __queuedDomCommandError?: string | null }).__queuedDomCommandError,
  )).toBeNull();
  await expect.poll(async () => (await getStatus(page)).document?.name ?? null)
    .toBe('Queued DOM command after local review');
  browserErrors.assertClean();
});

test('final confirmed save finishes with a focused polite completion status', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Final local cleanup e2e');
  await dropImagePngsOnto(page, detail, ['final-target.png']);

  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await local.getByRole('button', { name: 'Add Region' }).click();
  await local.getByRole('radio', { name: /Opaque Cover/ }).check();
  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await local.getByRole('button', { name: 'Approve Result' }).click();
  const downloadPromise = page.waitForEvent('download');
  await local.getByRole('button', { name: 'Download Approved Copy' }).click();
  await downloadPromise;

  const finish = local.getByRole('button', { name: 'Confirmed Saved — Finish', exact: true });
  await expect(finish).toBeVisible();
  await expect(local.getByRole('button', { name: 'Confirmed Saved — Next Photo', exact: true })).toHaveCount(0);
  await finish.click();

  const completion = planner.getByText('Local review complete: 1 download request · 0 skipped.', { exact: true });
  await expect(completion).toBeVisible();
  await expect(completion).toHaveAttribute('aria-live', 'polite');
  await expect(completion).toBeFocused();
  await expect(planner.getByRole('button', { name: 'Return to AI Treatment', exact: true })).toBeVisible();
  browserErrors.assertClean();
});

test('opaque cover applies exact black only inside reviewed regions and exports a V2 receipt', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Opaque cover e2e');
  await dropDifferentlyShapedPngs(page, detail, ['opaque-target.png', 'opaque-next.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(2);

  const api = libraryApi(page);
  const beforeLibrary = JSON.stringify(await api.listProjects());
  const beforeStatus = await getStatus(page);
  let providerRequests = 0;
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/__gimpshop/local-ai/') || url.toLowerCase().includes('gemini')) providerRequests += 1;
  });

  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await expect(local).toContainText('Manual treatment and its reviewed result stay local.');
  await expect(local).not.toContainText('Jobs');
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  const sourceImage = local.getByAltText('Source: opaque-target');
  await expect(sourceImage).toBeVisible();
  await expect.poll(() => sourceImage.evaluate((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
  const sourcePng = await decodeImagePng(page, sourceImage);
  expect({ width: sourcePng.width, height: sourcePng.height }).toEqual({ width: 16, height: 16 });

  await local.getByRole('button', { name: 'Add Region' }).click();
  const opaque = local.getByRole('radio', { name: /Opaque Cover/ });
  const contentAware = local.getByRole('radio', { name: /Content-Aware Fill/ });
  await expect(opaque).not.toBeChecked();
  await expect(contentAware).not.toBeChecked();
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeDisabled();
  await opaque.check();
  await expect(opaque).toBeChecked();
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeEnabled();

  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  const reviewed = local.getByAltText('Reviewed local treatment result');
  await expect(reviewed).toBeVisible();
  const renderedPng = await decodeImagePng(page, reviewed);
  expect({ width: renderedPng.width, height: renderedPng.height }).toEqual({ width: 16, height: 16 });
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      const expected = x >= 6 && x < 10 && y >= 6 && y < 10 ? [0, 0, 0, 255] : pngPixel(sourcePng, x, y);
      expect(pngPixel(renderedPng, x, y), `rendered pixel ${x},${y}`).toEqual(expected);
    }
  }
  await expect.poll(async () => (await getStatus(page)).document).toBeNull();

  // Switching treatment is an explicit new decision: the reviewed output,
  // approval gate, and any download affordance are revoked while coordinates stay.
  await contentAware.check();
  await expect(local.getByAltText('Reviewed local treatment result')).toHaveCount(0);
  await expect(local.getByRole('button', { name: 'Approve Result' })).toHaveCount(0);
  await expect(local.getByRole('button', { name: 'Download Approved Copy' })).toHaveCount(0);
  await expect(local.getByRole('heading', { name: 'Regions (1/8)' })).toBeVisible();
  await opaque.check();
  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expect(local.getByAltText('Reviewed local treatment result')).toBeVisible();
  await local.getByRole('button', { name: 'Approve Result' }).click();
  await expect(local.getByRole('button', { name: 'Result Approved' })).toBeDisabled();

  // The first coordinate keystroke revokes the old reviewed result. An invalid
  // draft must not leave approval or download attached to stale geometry.
  const coordinateX = local.getByRole('textbox', { name: 'region-1 X' });
  const coordinateWidth = local.getByRole('textbox', { name: 'region-1 Width' });
  await coordinateX.click();
  await coordinateX.selectText();
  await page.keyboard.type('40.');
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeDisabled();
  await expect(local.getByAltText('Reviewed local treatment result')).toHaveCount(0);
  await expect(local.getByRole('button', { name: 'Approve Result' })).toHaveCount(0);
  await expect(local.getByRole('button', { name: 'Download Approved Copy' })).toHaveCount(0);
  await coordinateWidth.focus();
  await expect(coordinateX).toHaveAttribute('aria-invalid', 'true');
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeDisabled();
  await coordinateX.click();
  await coordinateX.selectText();
  await page.keyboard.type('40');
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeDisabled();
  await coordinateWidth.focus();
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeEnabled();
  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expect(local.getByAltText('Reviewed local treatment result')).toBeVisible();
  await local.getByRole('button', { name: 'Approve Result' }).click();
  await expect(local.getByRole('button', { name: 'Result Approved' })).toBeDisabled();

  const receiptButton = local.getByRole('button', { name: 'Download Review Receipt' });
  await expect(receiptButton).toBeVisible();
  const receiptDownloadPromise = page.waitForEvent('download');
  await receiptButton.click();
  const receiptDownload = await receiptDownloadPromise;
  expect(receiptDownload.suggestedFilename()).toBe('opaque-target.spatial-treatment-receipt.json');
  const receiptPath = await receiptDownload.path();
  expect(receiptPath).not.toBeNull();
  if (receiptPath) {
    const receiptText = await readFile(receiptPath, 'utf8');
    const receipt = JSON.parse(receiptText) as Record<string, unknown>;
    expect(Object.keys(receipt).sort()).toEqual(['approval', 'disclosures', 'execution', 'kind', 'mask', 'operation', 'source', 'target', 'treatment', 'version'].sort());
    expect(receipt).toMatchObject({ kind: 'spatial-treatment-local-receipt-export', version: 2, treatment: { kind: 'opaque-cover-v1', colorSrgb8: '#000000', alpha: 255 } });
    expect(receipt).not.toHaveProperty('pixels');
    expect(receipt).not.toHaveProperty('paths');
    expect(receipt).not.toHaveProperty('prompts');
    expect(receipt).not.toHaveProperty('credentials');
    expect(receipt).not.toHaveProperty('providerOutput');
    expect(receipt).not.toHaveProperty('hiddenReasoning');
    expect(receipt.disclosures).toMatchObject({ sourcePixelsIncluded: false, maskBytesIncluded: false, localPathsIncluded: false, promptsIncluded: false, providerOutputIncluded: false, credentialsIncluded: false, hiddenReasoningIncluded: false });
  }

  const downloadPromise = page.waitForEvent('download');
  await local.getByRole('button', { name: 'Download Approved Copy' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('opaque-target-covered.png');
  await expect(download.failure()).resolves.toBeNull();
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  if (downloadPath) {
    const downloadedPng = PNG.sync.read(await readFile(downloadPath));
    expect({ width: downloadedPng.width, height: downloadedPng.height }).toEqual({ width: 16, height: 16 });
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        // The corrected X coordinate moves the right edge from 62.5% to 65%.
        const expected = x >= 6 && x < 11 && y >= 6 && y < 10 ? [0, 0, 0, 255] : pngPixel(sourcePng, x, y);
        expect(pngPixel(downloadedPng, x, y), `downloaded pixel ${x},${y}`).toEqual(expected);
      }
    }
  }
  await expect(local.getByText('Download requested. Keep this reviewed copy open until you confirm it saved.', { exact: true })).toBeVisible();
  await expect.poll(async () => (await getStatus(page)).document).toBeNull();
  expect((await getStatus(page)).history).toEqual(beforeStatus.history);
  expect(JSON.stringify(await api.listProjects())).toBe(beforeLibrary);
  expect(await sourceImage.getAttribute('src')).toBeTruthy();
  expect(await decodeImagePng(page, sourceImage).then((image) => Array.from(image.data))).toEqual(Array.from(sourcePng.data));
  expect(providerRequests).toBe(0);
  const nextPhoto = local.getByRole('button', { name: 'Confirmed Saved — Next Photo' });
  await expect(nextPhoto).toBeVisible();
  await nextPhoto.click();
  const handoff = local.getByText('Target 2 of 2: opaque-next. Treatment and regions reset for this photo.', { exact: true });
  await expect(handoff).toBeVisible();
  await expect(handoff).toBeFocused();
  await expect(local.getByRole('button', { name: 'Load Source Locally' })).toBeVisible();
  await expect(local.getByAltText('Reviewed local treatment result')).toHaveCount(0);
  await expect(local.getByRole('button', { name: 'Approve Result' })).toHaveCount(0);
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  const nextSource = local.getByAltText('Source: opaque-next');
  await expect(nextSource).toBeVisible();
  await expect.poll(() => nextSource.evaluate((image) => (image as HTMLImageElement).naturalWidth === 31 && (image as HTMLImageElement).naturalHeight === 9)).toBe(true);
  const draftCard = local.getByRole('region', { name: 'Last Approved Region Draft' });
  await expect(draftCard).toBeVisible();
  await expect(draftCard).toContainText('Previous: opaque-target · 16 × 16 · Opaque Cover. Current: 31 × 9.');
  await expect(draftCard).toContainText('percentage-position drafts, not semantic localization');
  await expect(local.getByRole('radio', { name: /Opaque Cover/ })).not.toBeChecked();
  await draftCard.getByRole('button', { name: 'Reuse as Drafts' }).click();
  await expect(draftCard).toHaveCount(0);
  await expect(local.getByRole('heading', { name: 'Regions (1/8)' })).toBeFocused();
  await expect(local.getByRole('textbox', { name: 'region-1 X' })).toHaveValue('40');
  await expect(local.getByRole('textbox', { name: 'region-1 Y' })).toHaveValue('37.5');
  await expect(local.getByRole('radio', { name: /Opaque Cover/ })).not.toBeChecked();
  await local.getByRole('radio', { name: /Opaque Cover/ }).check();
  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expect(local.getByAltText('Reviewed local treatment result')).toBeVisible();
  await local.getByRole('button', { name: 'Approve Result' }).click();
  const nextReceiptPromise = page.waitForEvent('download');
  await local.getByRole('button', { name: 'Download Review Receipt' }).click();
  const nextReceipt = await nextReceiptPromise;
  expect(nextReceipt.suggestedFilename()).toBe('opaque-next.spatial-treatment-receipt.json');
  const nextReceiptPath = await nextReceipt.path();
  expect(nextReceiptPath).not.toBeNull();
  if (nextReceiptPath) {
    const nextReceiptJson = JSON.parse(await readFile(nextReceiptPath, 'utf8')) as { mask: { height: number; width: number }; target: { displayTitle: string } };
    expect(nextReceiptJson.target.displayTitle).toBe('opaque-next');
    expect(nextReceiptJson.mask).toMatchObject({ width: 31, height: 9 });
  }
  expect(providerRequests).toBe(0);
  await expect.poll(async () => (await getStatus(page)).document).toBeNull();
  browserErrors.assertClean();
});

test('does not carry an approved draft after Skip Target confirms discard', async ({ page }) => {
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Skip downloaded draft e2e');
  await dropImagePngsOnto(page, detail, ['skip-download-one.png', 'skip-download-two.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await local.getByRole('button', { name: 'Add Region' }).click();
  await local.getByRole('radio', { name: /Opaque Cover/ }).check();
  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await local.getByRole('button', { name: 'Approve Result' }).click();
  const downloadPromise = page.waitForEvent('download');
  await local.getByRole('button', { name: 'Download Approved Copy' }).click();
  await downloadPromise;
  await local.getByRole('button', { name: 'Skip Target' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Skip This Target?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Skip Target', exact: true }).click();
  await expect(local).toContainText('Target 2 of 2: skip-download-two');
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expect(local.getByRole('region', { name: 'Last Approved Region Draft' })).toHaveCount(0);
  await expect(local.getByLabel('Draw treatment regions on the exact local preview').locator('span')).toHaveCount(0);
});

test('regional blur stays inside the authored odd-width mask and exports a V3 cosmetic-only receipt', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Regional blur e2e');
  await dropOddWidthBlurFixture(page, detail, 'regional-target.png');
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);

  const api = libraryApi(page);
  const beforeLibrary = JSON.stringify(await api.listProjects());
  const beforeStatus = await getStatus(page);
  let providerRequests = 0;
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/__gimpshop/local-ai/') || url.toLowerCase().includes('gemini')) providerRequests += 1;
  });

  const planner = await openAutomation(page, detail);
  await planner.getByText('Describe the Outcome', { exact: true }).click();
  await planner.getByRole('button', { name: 'Continue' }).click();
  const goalInput = planner.getByLabel('What should change?');
  await goalInput.fill('Blur faces.');
  const advisory = planner.getByRole('heading', { name: 'Regional Blur May Fit' }).locator('..');
  await expect(advisory).toBeVisible();
  await expect(advisory).toContainText('cosmetic only, not secure redaction');
  await advisory.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();

  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  const sourceImage = local.getByAltText('Source: regional-target');
  await expectLoadedImage(sourceImage, { width: 17, height: 17 });
  const sourcePng = await decodeImagePng(page, sourceImage);
  expect({ width: sourcePng.width, height: sourcePng.height }).toEqual({ width: 17, height: 17 });

  const contentAware = local.getByRole('radio', { name: /Content-Aware Fill/ });
  const opaque = local.getByRole('radio', { name: /Opaque Cover/ });
  const blur = local.getByRole('radio', { name: /Regional Blur/ });
  await expect(contentAware).not.toBeChecked();
  await expect(opaque).not.toBeChecked();
  await expect(blur).not.toBeChecked();
  await expect(blur).toHaveAttribute('aria-describedby', 'regional-blur-warning');
  await expect(local.getByText('Regional Blur is cosmetic only, not redaction: details can remain recognizable or recoverable. Use Opaque Cover for sensitive information.', { exact: true })).toBeVisible();
  await expect(local).toContainText('Suggested From Your Local Goal');
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeDisabled();

  await addRegionWhenReady(local);
  await expect(local.getByRole('heading', { name: 'Regions (1/8)' })).toBeVisible();
  await blur.check();
  await expect(blur).toBeChecked();
  await expect(local).toContainText('Fixed full-resolution Gaussian blur is cosmetic only, not secure redaction: details can remain recognizable or recoverable. Use Opaque Cover for sensitive information');
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeEnabled();

  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expectLocalPreviewCommitted(local);
  const reviewed = local.getByAltText('Reviewed local treatment result');
  const renderedPng = await decodeImagePng(page, reviewed);
  expect({ width: renderedPng.width, height: renderedPng.height }).toEqual({ width: 17, height: 17 });
  let changedInside = 0;
  for (let y = 0; y < 17; y += 1) {
    for (let x = 0; x < 17; x += 1) {
      const original = pngPixel(sourcePng, x, y);
      const rendered = pngPixel(renderedPng, x, y);
      const insideAuthoredMask = x >= 6 && x < 11 && y >= 6 && y < 11;
      if (insideAuthoredMask && rendered.some((channel, index) => channel !== original[index])) changedInside += 1;
      if (!insideAuthoredMask) expect(rendered, `unselected rendered pixel ${x},${y}`).toEqual(original);
    }
  }
  expect(changedInside, 'the high-contrast selected footprint should be softened').toBeGreaterThan(0);
  await expect.poll(async () => (await getStatus(page)).document).toBeNull();

  await local.getByRole('button', { name: 'Approve Result' }).click();
  await expect(local.getByRole('button', { name: 'Result Approved' })).toBeDisabled();
  const receiptDownloadPromise = page.waitForEvent('download');
  await local.getByRole('button', { name: 'Download Review Receipt' }).click();
  const receiptDownload = await receiptDownloadPromise;
  expect(receiptDownload.suggestedFilename()).toBe('regional-blur.spatial-treatment-receipt.json');
  const receiptPath = await receiptDownload.path();
  expect(receiptPath).not.toBeNull();
  if (receiptPath) {
    const receipt = JSON.parse(await readFile(receiptPath, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(receipt).sort()).toEqual(['approval', 'disclosures', 'execution', 'kind', 'mask', 'operation', 'source', 'target', 'treatment', 'version'].sort());
    expect(receipt).toMatchObject({
      kind: 'spatial-treatment-local-receipt-export',
      version: 3,
      treatment: { kind: 'regional-gaussian-blur-v1', stdDevXSourcePx: 8, stdDevYSourcePx: 8, kernel: 'gegl-fir-normalized-v1', edgeMode: 'clamp', colorSpace: 'linear-srgb', alphaMode: 'premultiplied', privacyClass: 'cosmetic-only-not-redaction' },
      disclosures: { scope: 'local-human-approved-regional-gaussian-blur', sourcePixelsIncluded: false, maskBytesIncluded: false, localPathFieldsIncluded: false, runtimeIdFieldsIncluded: false, promptFieldsIncluded: false, providerOutputFieldsIncluded: false, credentialFieldsIncluded: false, hiddenReasoningFieldsIncluded: false, secureRedactionClaimed: false, recoveryResistanceVerified: false },
      execution: {
        evidence: {
          outputEncoding: 'png-srgb8',
          unselectedSrgb8Verified: true,
          verificationBasis: 'pre-post-full-resolution-composite-png-decoded-rgba8-v1',
        },
      },
    });
    for (const forbidden of ['pixels', 'paths', 'prompts', 'credentials', 'providerOutput', 'hiddenReasoning']) expect(receipt).not.toHaveProperty(forbidden);
  }

  const downloadPromise = page.waitForEvent('download');
  await local.getByRole('button', { name: 'Download Approved Copy' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('regional-target-blurred.png');
  await expect(download.failure()).resolves.toBeNull();
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  if (downloadPath) {
    const downloadedPng = PNG.sync.read(await readFile(downloadPath));
    expect(Array.from(downloadedPng.data)).toEqual(Array.from(renderedPng.data));
  }
  await expect.poll(async () => (await getStatus(page)).document).toBeNull();
  expect((await getStatus(page)).history).toEqual(beforeStatus.history);
  expect(JSON.stringify(await api.listProjects())).toBe(beforeLibrary);
  expect(Array.from((await decodeImagePng(page, sourceImage)).data)).toEqual(Array.from(sourcePng.data));
  expect(providerRequests).toBe(0);
  await expect(local).not.toContainText('Automation Jobs');
  browserErrors.assertClean();
});

test('refuses to preview until a human-authored region exists', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region precondition e2e');
  await dropImagePngsOnto(page, detail, ['precondition-target.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);
  const beforeLibrary = JSON.stringify(await libraryApi(page).listProjects());
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expect(local.getByAltText('Source: precondition-target')).toBeVisible();
  await expect(local.getByRole('heading', { name: 'Regions (0/8)' })).toBeVisible();
  await expect(local.getByRole('button', { name: 'Preview Local Result' })).toBeDisabled();
  await expect(local.getByAltText('Reviewed local treatment result')).toHaveCount(0);
  await expect(local.getByRole('button', { name: 'Approve Result' })).toHaveCount(0);
  await expect(local.getByRole('button', { name: 'Download Approved Copy' })).toHaveCount(0);
  expect(JSON.stringify(await libraryApi(page).listProjects())).toBe(beforeLibrary);
  browserErrors.assertClean();
});

test('keeps authored region controls and exact-frame overlays stable across resize', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region responsive e2e');
  await dropImagePngsOnto(page, detail, ['responsive-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expect(local.getByAltText('Source: responsive-target')).toBeVisible();
  await local.getByRole('button', { name: 'Add Region' }).click();
  const x = local.getByRole('textbox', { name: 'region-1 X' });
  const y = local.getByRole('textbox', { name: 'region-1 Y' });
  const width = local.getByRole('textbox', { name: 'region-1 Width' });
  const height = local.getByRole('textbox', { name: 'region-1 Height' });
  await expect(x).toHaveValue('37.5');
  await expect(y).toHaveValue('37.5');
  await expect(width).toHaveValue('25');
  await expect(height).toHaveValue('25');
  await expectRegionOverlayInsideImageFrame(local);

  await chooseContentAwareFill(local);
  await page.setViewportSize({ width: 900, height: 820 });
  await expect(x).toHaveValue('37.5');
  await expect(y).toHaveValue('37.5');
  await expect(width).toHaveValue('25');
  await expect(height).toHaveValue('25');
  await expectRegionOverlayInsideImageFrame(local);
  await local.getByRole('button', { name: 'Preview Local Result' }).click();
  await expect(local.getByAltText('Reviewed local treatment result')).toBeVisible();
  browserErrors.assertClean();
});

test('keeps coordinate drafts local, validates on blur, and preserves dimensions', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region coordinate e2e');
  await dropImagePngsOnto(page, detail, ['coordinate-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expectLoadedImage(local.getByAltText('Source: coordinate-target'));
  await addRegionWhenReady(local);
  const x = local.getByRole('textbox', { name: 'region-1 X' });
  const y = local.getByRole('textbox', { name: 'region-1 Y' });
  const width = local.getByRole('textbox', { name: 'region-1 Width' });
  const height = local.getByRole('textbox', { name: 'region-1 Height' });
  await chooseContentAwareFill(local);
  const preview = local.getByRole('button', { name: 'Preview Local Result' });
  await expect(preview).toBeEnabled();

  await x.fill('40.');
  await expect(x).toHaveValue('40.');
  await expect(preview).toBeDisabled();
  await width.focus();
  await expect(x).toHaveAttribute('aria-invalid', 'true');
  await expect(preview).toBeDisabled();
  await expect(local.getByText('Commit or correct every coordinate field before previewing.', { exact: true })).toBeVisible();
  await x.click();
  await x.selectText();
  await page.keyboard.type('40');
  await expect(x).toHaveValue('40');
  // Valid draft text is still non-authoritative until blur/Enter commits it.
  await expect(preview).toBeDisabled();
  await width.focus();
  await expect(x).toHaveAttribute('aria-invalid', 'false');
  await expect(width).toHaveValue('25');
  await expect(preview).toBeEnabled();
  await y.click();
  await y.selectText();
  await page.keyboard.type('40');
  await height.focus();
  await expect(y).toHaveAttribute('aria-invalid', 'false');
  await expect(height).toHaveValue('25');
  await expect(preview).toBeEnabled();
  await x.fill('41');
  await expect(preview).toBeDisabled();
  await x.press('Enter');
  await expect(preview).toBeEnabled();
  expect(dialogs).toEqual([]);
  browserErrors.assertClean();
});

test('offers a clean or confirmed skip and advances in stable target order', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region skip e2e');
  await dropImagePngsOnto(page, detail, ['skip-first.png', 'skip-second.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(2);
  const beforeLibrary = JSON.stringify(await libraryApi(page).listProjects());
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  const skip = local.getByRole('button', { name: 'Skip Target' });
  await expect(skip).toBeVisible();
  await expect(skip).toBeEnabled();
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expect(skip).toBeVisible();
  await expect(skip).toBeEnabled();
  await local.getByRole('button', { name: 'Add Region' }).click();
  await skip.click();
  const confirm = page.getByRole('alertdialog', { name: 'Skip This Target?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Skip Target', exact: true }).click();
  await expect(local).toContainText('Target 2 of 2: skip-second');
  await expect(local.getByRole('button', { name: 'Skip Target' })).toBeVisible();
  await expect(local.getByRole('button', { name: 'Load Source Locally' })).toBeVisible();
  await expect(local.getByAltText('Source: skip-first')).toHaveCount(0);
  expect(JSON.stringify(await libraryApi(page).listProjects())).toBe(beforeLibrary);
  browserErrors.assertClean();
});

test('parent close and Escape both confirm discard while cancel preserves local work', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region close safety e2e');
  await dropImagePngsOnto(page, detail, ['close-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await local.getByRole('button', { name: 'Add Region' }).click();
  const x = local.getByRole('textbox', { name: 'region-1 X' });
  await expect(x).toHaveValue('37.5');

  await planner.getByRole('button', { name: 'Close project automation' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Discard Local Work?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(x).toHaveValue('37.5');

  await page.keyboard.press('Escape');
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(x).toHaveValue('37.5');
  await expect(local.getByRole('heading', { name: 'Regions (1/8)' })).toBeVisible();
  browserErrors.assertClean();
});

test('carries a strict reviewed local goal into optional suggestions without authorizing anything', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  let suggestionPosts = 0;
  let statusChecks = 0;
  let suggestionsReady = false;
  await page.addInitScript(() => {
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<E extends Element>(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return { getAttribute: (name: string) => name === 'content' ? 'playwright-reviewed-goal-carryover' : null } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    statusChecks += 1;
    expect(route.request().method()).toBe('GET');
    expect(route.request().postData()).toBeNull();
    await route.fulfill({ body: JSON.stringify({ model: 'Gemini reviewed-goal test route', provider: 'Gemini', ready: true, regionSuggestionsReady: suggestionsReady }), contentType: 'application/json', status: 200 });
  });
  await page.route('**/__gimpshop/local-ai/region-suggestions', async (route) => {
    suggestionPosts += 1;
    await route.fulfill({ body: JSON.stringify({ ready: false }), contentType: 'application/json', status: 503 });
  });
  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region advisory e2e');
  await dropImagePngsOnto(page, detail, ['advisory-target.png', 'advisory-target-2.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByText('Describe the Outcome', { exact: true }).click();
  await planner.getByRole('button', { name: 'Continue' }).click();
  await expect(planner.getByRole('heading', { name: 'Describe the Outcome' })).toBeVisible();
  await expect(planner.getByRole('heading', { name: 'Gemini Request Preflight' })).toBeVisible();
  const goal = 'Blur faces.';
  const goalInput = planner.getByLabel('What should change?');
  await goalInput.fill(goal);
  const callout = planner.getByRole('heading', { name: 'Regional Blur May Fit' }).locator('..');
  await expect(callout).toBeVisible();
  await expect(callout).toContainText('Regional Blur May Fit');
  await expect(callout.getByRole('button', { name: 'Mark Regions Locally', exact: true })).toBeVisible();
  await expect(callout).not.toContainText(goal);
  await expect(planner.getByLabel('What should change?')).toHaveValue(goal);

  await goalInput.fill('Adjust contrast and saturation.');
  await expect(callout).toHaveCount(0);
  await goalInput.fill('Do not remove the wire.');
  await expect(callout).toHaveCount(0);
  await goalInput.fill(goal);
  await expect(callout).toBeVisible();
  await callout.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await expect(local).toBeVisible();
  await expect(local).toContainText('Target 1 of 2: advisory-target');
  await expect(local.getByRole('heading', { name: 'Optional Region Suggestions' })).toHaveCount(0);
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await openOptionalRegionSuggestions(local);
  const panel = local.getByRole('heading', { name: 'Optional Region Suggestions' }).locator('..');
  await expect(panel).toContainText('Optional region suggestions are unavailable.');
  const checkAgain = panel.getByRole('button', { name: 'Check Again' });
  await expect(checkAgain).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'What should be located?' })).toHaveCount(0);
  suggestionsReady = true;
  await checkAgain.click();
  const query = panel.getByRole('textbox', { name: 'What should be located?' });
  await expect(query).toHaveValue(goal);
  await expect(query).toBeFocused();
  expect(statusChecks).toBeGreaterThanOrEqual(2);
  await expect(panel).toContainText('Carried from your reviewed local goal.');
  await page.setViewportSize({ width: 375, height: 667 });
  await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
  await query.scrollIntoViewIfNeeded();
  await expect(query).toBeVisible();
  const compactTreatment = local.getByRole('radio', { name: /Content-Aware Fill/ });
  await compactTreatment.scrollIntoViewIfNeeded();
  await expect(compactTreatment).toBeVisible();
  expect(await page.locator('html').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.evaluate(() => { document.documentElement.style.zoom = ''; });
  await expect(local.getByRole('radio', { name: /Content-Aware Fill/ })).not.toBeChecked();
  await expect(local.getByRole('radio', { name: /Opaque Cover/ })).not.toBeChecked();
  await expect(local.getByRole('radio', { name: /Regional Blur/ })).not.toBeChecked();
  await expect(panel.getByRole('button', { name: 'Prepare Suggestion Preview' })).toBeEnabled();
  expect(suggestionPosts).toBe(0);
  await panel.getByRole('button', { name: 'Prepare Suggestion Preview' }).click();
  await expect(panel.getByAltText('Exact low-resolution preview that may be sent for region suggestions')).toBeVisible();
  await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
  const compactConsent = panel.getByRole('checkbox');
  await compactConsent.scrollIntoViewIfNeeded();
  await expect(compactConsent).toBeVisible();
  expect(await page.locator('html').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.evaluate(() => { document.documentElement.style.zoom = ''; });
  await expect(compactConsent).not.toBeChecked();
  await compactConsent.check();
  await query.fill('Blur faces now');
  await expect(panel).not.toContainText('Carried from your reviewed local goal.');
  await expect(panel.getByAltText('Exact low-resolution preview that may be sent for region suggestions')).toHaveCount(0);
  await expect(panel.getByRole('checkbox')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Prepare Suggestion Preview' })).toBeEnabled();
  await expect(local.getByText('Reviewed local treatment result')).toHaveCount(0);
  await expect(local).not.toContainText('Automation Jobs');
  expect(suggestionPosts).toBe(0);
  await local.getByRole('button', { name: 'Skip Target' }).click();
  await expect(local).toContainText('Target 2 of 2: advisory-target-2');
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await openOptionalRegionSuggestions(local);
  const nextPanel = local.getByRole('heading', { name: 'Optional Region Suggestions' }).locator('..');
  await expect(nextPanel.getByRole('textbox', { name: 'What should be located?' })).toHaveValue('Blur faces now');
  await expect(nextPanel).not.toContainText('Carried from your reviewed local goal.');
  await expect(nextPanel.getByAltText('Exact low-resolution preview that may be sent for region suggestions')).toHaveCount(0);
  await expect(nextPanel.getByRole('checkbox')).toHaveCount(0);
  await expect(local.getByRole('radio', { name: /Content-Aware Fill/ })).not.toBeChecked();
  await expect(local.getByRole('radio', { name: /Opaque Cover/ })).not.toBeChecked();
  await expect(local.getByRole('radio', { name: /Regional Blur/ })).not.toBeChecked();
  expect(suggestionPosts).toBe(0);
  browserErrors.assertClean();
});

test('keeps the unflagged local lane free of region suggestions and provider posts', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  let suggestionPosts = 0;
  await page.addInitScript(() => {
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<E extends Element>(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return { getAttribute: (name: string) => name === 'content' ? 'playwright-region-suggestion-unflagged' : null } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    await route.fulfill({
      body: JSON.stringify({ model: 'Gemini test route', provider: 'Gemini', ready: true, regionSuggestionsReady: false }),
      contentType: 'application/json',
      status: 200,
    });
  });
  await page.route('**/__gimpshop/local-ai/region-suggestions', async (route) => {
    suggestionPosts += 1;
    await route.fulfill({ body: JSON.stringify({ ready: false }), contentType: 'application/json', status: 503 });
  });

  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region suggestions disabled');
  await dropImagePngsOnto(page, detail, ['unflagged-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await expect(local.getByRole('heading', { name: 'Optional Region Suggestions' })).toHaveCount(0);
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expect(local.getByAltText('Source: unflagged-target')).toBeVisible();
  await openOptionalRegionSuggestions(local);
  const panel = local.getByRole('heading', { name: 'Optional Region Suggestions' }).locator('..');
  await expect(panel).toContainText('Optional region suggestions are unavailable.');
  await expect(panel.getByRole('button', { name: 'Check Again' })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'What should be located?' })).toHaveCount(0);
  expect(suggestionPosts).toBe(0);
  browserErrors.assertClean();
});

test('keeps region suggestions reviewable: exact preview, one consented request, and one ordinary local region', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  let suggestionPosts = 0;
  let sentBody: RegionSuggestionCompanionRequestV1 | null = null;
  await page.addInitScript(() => {
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<E extends Element>(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return { getAttribute: (name: string) => name === 'content' ? 'playwright-region-suggestion-flagged' : null } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    await route.fulfill({
      body: JSON.stringify({ model: 'Gemini region suggestion test route', provider: 'Gemini', ready: true, regionSuggestionsReady: true }),
      contentType: 'application/json',
      status: 200,
    });
  });
  await page.route('**/__gimpshop/local-ai/region-suggestions', async (route) => {
    suggestionPosts += 1;
    const raw = JSON.parse(route.request().postData() ?? '{}') as unknown;
    const parsed = await parseRegionSuggestionCompanionRequest(raw);
    if (!parsed) throw new Error('The intercepted region suggestion request did not satisfy the strict contract.');
    sentBody = parsed;
    const evidence = await regionSuggestionCompanionEvidence(parsed);
    const artifact = await createRegionSuggestionArtifactV1({
      ...parsed.binding,
      preview: evidence.preview,
      queryDigest: evidence.queryDigest,
      model: 'gemini-3.5-flash-lite',
      providerFunctionCall: { id: 'provider-call-e2e-1', responseId: 'provider-response-e2e-1', transport: 'gemini-interactions-v1', idOrigin: 'provider' },
      providerOutcome: { outcome: 'suggestions', suggestions: [
        { label: 'Logo', confidenceBps: 9_200, leftBp: 1_000, topBp: 2_000, rightBp: 2_500, bottomBp: 4_000 },
        { label: 'Corner mark', confidenceBps: 8_100, leftBp: 1_800, topBp: 2_500, rightBp: 3_800, bottomBp: 5_500 },
        { label: 'Footer badge', confidenceBps: 7_700, leftBp: 6_000, topBp: 7_000, rightBp: 8_000, bottomBp: 9_000 },
      ] },
      createdAt: new Date().toISOString(),
    });
    await route.fulfill({ body: JSON.stringify({ artifact }), contentType: 'application/json', status: 200 });
  });

  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region suggestions flagged');
  await dropImagePngsOnto(page, detail, ['flagged-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await expect(local.getByRole('heading', { name: 'Optional Region Suggestions' })).toHaveCount(0);
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expect(local.getByAltText('Source: flagged-target')).toBeVisible();
  await openOptionalRegionSuggestions(local);
  const suggestions = local.getByRole('heading', { name: 'Optional Region Suggestions' });
  await expect(suggestions).toBeVisible();

  const panel = suggestions.locator('..');
  const query = panel.getByRole('textbox', { name: 'What should be located?' });
  await query.fill('remove logos');
  await panel.getByRole('button', { name: 'Prepare Suggestion Preview' }).click();
  const sentPreview = panel.getByAltText('Exact low-resolution preview that may be sent for region suggestions');
  await expect(sentPreview).toBeVisible();
  const displayedDataUrl = await sentPreview.getAttribute('src');
  expect(displayedDataUrl).toMatch(/^data:image\/png;base64,/);
  await expect(panel.getByText('Exact query: “remove logos”', { exact: true })).toBeVisible();
  expect(suggestionPosts).toBe(0);

  const consent = panel.getByRole('checkbox');
  const send = panel.getByRole('button', { name: 'Send One Suggestion Request' });
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  await consent.check();
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => suggestionPosts).toBe(1);
  await expect.poll(() => sentBody !== null).toBe(true);
  expect((sentBody as RegionSuggestionCompanionRequestV1 | null)?.allowRemoteContent).toBe(true);
  expect((sentBody as RegionSuggestionCompanionRequestV1 | null)?.preview.dataUrl).toBe(displayedDataUrl);
  expect((sentBody as RegionSuggestionCompanionRequestV1 | null)?.query).toBe('remove logos');
  await expect(panel).toContainText('Suggestion request sent or may have been sent. Consent is consumed; cancelling cannot retract content.');
  const requestReceipt = panel.getByRole('heading', { name: 'Request Receipt' }).locator('..');
  await expect(requestReceipt).toBeVisible();
  await expect(requestReceipt).toContainText('Portable, unverified correlation evidence only.');
  await expect(requestReceipt).toContainText('does not attest consent, companion origin, or provider execution.');
  expect(suggestionPosts).toBe(1);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => { (window as Window & { __requestReceiptText?: string }).__requestReceiptText = text; return Promise.resolve(); } } });
  });
  await requestReceipt.getByRole('button', { name: 'Copy Request Receipt' }).click();
  await expect(requestReceipt).toContainText('Request receipt copied locally.');
  const copiedReceipt = await page.evaluate(() => (window as Window & { __requestReceiptText?: string }).__requestReceiptText ?? null);
  expect(copiedReceipt).not.toBeNull();
  const receiptDownload = page.waitForEvent('download');
  await requestReceipt.getByRole('button', { name: 'Download Request Receipt' }).click();
  const receiptDownloadEvent = await receiptDownload;
  expect(receiptDownloadEvent.suggestedFilename()).toBe('gimpshop-region-suggestion-request-receipt.json');
  const receiptPath = await receiptDownloadEvent.path();
  expect(receiptPath).not.toBeNull();
  const receiptJson = JSON.parse(await readFile(receiptPath!, 'utf8')) as Record<string, unknown>;
  expect(Object.keys(receiptJson).sort()).toEqual(['createdAt', 'disclosures', 'kind', 'outcome', 'planningProfile', 'preview', 'provider', 'queryDigest', 'version']);
  const receiptText = JSON.stringify(receiptJson);
  expect(receiptText).not.toContain('remove logos');
  expect(receiptText).not.toContain('Logo');
  expect(receiptText).not.toContain('provider-call-e2e-1');
  expect(receiptText).not.toContain('data:image');
  await expect(requestReceipt).toContainText('Request receipt download requested. Confirm it saved.');
  expect(suggestionPosts).toBe(1);
  await expect(panel.getByRole('button', { name: 'Add suggested region: Logo' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Accept All' })).toHaveCount(0);
  await expect(panel.getByLabel('Current proposal review')).toContainText('Proposal 1: Logo');
  await expect(panel.getByLabel('Current proposal review')).toContainText('X 10% · Y 20% · Width 15% · Height 20% · Area 3%');
  await expect(panel.getByRole('button', { name: 'Select proposal 1: Logo' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Review Next' }).click();
  await expect(panel.getByLabel('Current proposal review')).toContainText('Proposal 2: Corner mark');
  await panel.getByRole('button', { name: 'Dismiss' }).click();
  await expect(panel.getByLabel('Current proposal review')).toContainText('Proposal 3: Footer badge');
  await panel.getByRole('button', { name: 'Select proposal 1: Logo' }).click();
  await expect(panel.getByLabel('Current proposal review')).toContainText('Proposal 1: Logo');
  await expect(panel).toContainText('1 of 3 proposals reviewed · 0 added as local drafts.');

  await panel.getByRole('button', { name: 'Add suggested region: Logo' }).click();
  await expect(local.getByRole('heading', { name: 'Regions (1/8)' })).toBeVisible();
  await expect(local.getByRole('textbox', { name: 'region-1 X' })).toHaveValue('10');
  await expect(local.getByRole('textbox', { name: 'region-1 Y' })).toHaveValue('20');
  await expect(local.getByRole('textbox', { name: 'region-1 Width' })).toHaveValue('15');
  await expect(local.getByRole('textbox', { name: 'region-1 Height' })).toHaveValue('20');
  await expect(panel).toContainText('2 of 3 proposals reviewed · 1 added as local drafts.');
  const addedOverlay = panel.getByRole('button', { name: 'Select proposal 1: Logo' });
  await expect(addedOverlay).toBeDisabled();
  await local.getByRole('button', { name: 'Remove region-1' }).click();
  await expect(local.getByRole('heading', { name: 'Regions (0/8)' })).toBeVisible();
  await expect(addedOverlay).toBeEnabled();
  await addedOverlay.press('Enter');
  await expect(panel.getByLabel('Current proposal review')).toContainText('Proposal 1: Logo');
  await panel.getByRole('button', { name: 'Add suggested region: Logo' }).click();
  await expect(local.getByRole('textbox', { name: 'region-1 X' })).toHaveValue('10');
  await expect(panel.getByLabel('Current proposal review')).toContainText('Proposal 3: Footer badge');
  const dismissFinal = panel.getByRole('button', { name: 'Dismiss' });
  await dismissFinal.dispatchEvent('click', { detail: 2 });
  await expect(panel.getByLabel('Current proposal review')).toContainText('Proposal 3: Footer badge');
  await dismissFinal.click();
  const completion = panel.getByText('Every proposal has been reviewed. You can continue editing any local draft or prepare a new preview.', { exact: true });
  await expect(completion).toBeFocused();
  await expect(panel.getByRole('button', { name: 'Review Next' })).toHaveCount(0);
  await expect(panel.getByText('Proposal 2: Corner markDismissed', { exact: true })).toBeVisible();
  await expect(local.getByAltText('Reviewed local treatment result')).toHaveCount(0);
  await expect(local.getByRole('button', { name: 'Approve Result' })).toHaveCount(0);
  await expect(local.getByRole('button', { name: 'Download Approved Copy' })).toHaveCount(0);
  await expect(local).not.toContainText('Automation Jobs');
  expect(suggestionPosts).toBe(1);
  browserErrors.assertClean();
});

test('protects a prepared suggestion draft when closing or skipping the local lane', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  let suggestionPosts = 0;
  await page.addInitScript(() => {
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<E extends Element>(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return { getAttribute: (name: string) => name === 'content' ? 'playwright-region-suggestion-discard' : null } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    await route.fulfill({ body: JSON.stringify({ model: 'Gemini region suggestion test route', provider: 'Gemini', ready: true, regionSuggestionsReady: true }), contentType: 'application/json', status: 200 });
  });
  await page.route('**/__gimpshop/local-ai/region-suggestions', async (route) => {
    suggestionPosts += 1;
    await route.fulfill({ body: JSON.stringify({ ready: false }), contentType: 'application/json', status: 503 });
  });

  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region suggestion discard');
  await dropImagePngsOnto(page, detail, ['discard-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expectLoadedImage(local.getByAltText('Source: discard-target'));
  await openOptionalRegionSuggestions(local);
  const panel = local.getByRole('heading', { name: 'Optional Region Suggestions' }).locator('..');
  const query = panel.getByRole('textbox', { name: 'What should be located?' });
  await query.fill('remove logos from the corner');
  await panel.getByRole('button', { name: 'Prepare Suggestion Preview' }).click();
  await expect(panel.getByAltText('Exact low-resolution preview that may be sent for region suggestions')).toBeVisible();
  expect(suggestionPosts).toBe(0);

  await planner.getByRole('button', { name: 'Close project automation' }).click();
  const closeConfirm = page.getByRole('alertdialog', { name: 'Discard Local Work?' });
  await expect(closeConfirm).toBeVisible();
  await expect(closeConfirm).toContainText('proposals');
  await expect(closeConfirm).toContainText('Content already sent for an optional suggestion cannot be retracted.');
  await closeConfirm.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(query).toHaveValue('remove logos from the corner');
  await expect(panel.getByAltText('Exact low-resolution preview that may be sent for region suggestions')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog', { name: 'Discard Local Work?' })).toBeVisible();
  await page.getByRole('alertdialog', { name: 'Discard Local Work?' }).getByRole('button', { name: 'Keep Editing' }).click();
  await expect(query).toHaveValue('remove logos from the corner');

  await local.getByRole('button', { name: 'Skip Target' }).click();
  const skipConfirm = page.getByRole('alertdialog', { name: 'Skip This Target?' });
  await expect(skipConfirm).toBeVisible();
  await expect(skipConfirm).toContainText('proposals');
  await expect(skipConfirm).toContainText('Content already sent for an optional suggestion cannot be retracted.');
  await skipConfirm.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(query).toHaveValue('remove logos from the corner');
  expect(suggestionPosts).toBe(0);
  browserErrors.assertClean();
});

test('keeps the suggestion request cancelable until response and focuses the accepted X field', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  let suggestionPosts = 0;
  let releaseResponse: (() => void) | null = null;
  let sentBody: RegionSuggestionCompanionRequestV1 | null = null;
  await page.addInitScript(() => {
    const nativeQuerySelector = Document.prototype.querySelector;
    Document.prototype.querySelector = function querySelector<E extends Element>(selectors: string): E | null {
      if (selectors === 'meta[name="gimpshop-local-ai-nonce"]') {
        return { getAttribute: (name: string) => name === 'content' ? 'playwright-region-suggestion-pending' : null } as unknown as E;
      }
      return nativeQuerySelector.call(this, selectors) as E | null;
    };
  });
  await page.route('**/__gimpshop/local-ai/status', async (route) => {
    await route.fulfill({ body: JSON.stringify({ model: 'Gemini region suggestion test route', provider: 'Gemini', ready: true, regionSuggestionsReady: true }), contentType: 'application/json', status: 200 });
  });
  await page.route('**/__gimpshop/local-ai/region-suggestions', async (route) => {
    suggestionPosts += 1;
    const parsed = await parseRegionSuggestionCompanionRequest(JSON.parse(route.request().postData() ?? '{}') as unknown);
    if (!parsed) throw new Error('The intercepted pending request did not satisfy the strict contract.');
    sentBody = parsed;
    await new Promise<void>((resolve) => { releaseResponse = resolve; });
    const evidence = await regionSuggestionCompanionEvidence(parsed);
    const artifact = await createRegionSuggestionArtifactV1({
      ...parsed.binding,
      preview: evidence.preview,
      queryDigest: evidence.queryDigest,
      model: 'gemini-region-suggestion-test',
      providerFunctionCall: { id: 'provider-call-pending-e2e', responseId: 'provider-response-pending-e2e', transport: 'gemini-interactions-v1', idOrigin: 'provider' },
      providerOutcome: { outcome: 'suggestions', suggestions: [{ label: 'Logo', confidenceBps: 9_200, leftBp: 1_000, topBp: 2_000, rightBp: 2_500, bottomBp: 4_000 }] },
      createdAt: new Date().toISOString(),
    });
    await route.fulfill({ body: JSON.stringify({ artifact }), contentType: 'application/json', status: 200 });
  });

  await openFreshEditor(page);
  const detail = await openProjectDetail(page, 'Local region suggestion pending');
  await dropImagePngsOnto(page, detail, ['pending-target.png']);
  const planner = await openAutomation(page, detail);
  await planner.getByRole('button', { name: 'Mark Regions Locally', exact: true }).click();
  const local = planner.getByRole('region', { name: 'Local Region Treatment' });
  await local.getByRole('button', { name: 'Load Source Locally' }).click();
  await expect(local.getByAltText('Source: pending-target')).toBeVisible();
  await openOptionalRegionSuggestions(local);
  const panel = local.getByRole('heading', { name: 'Optional Region Suggestions' }).locator('..');
  await panel.getByRole('textbox', { name: 'What should be located?' }).fill('remove logos');
  await panel.getByRole('button', { name: 'Prepare Suggestion Preview' }).click();
  const preview = panel.getByAltText('Exact low-resolution preview that may be sent for region suggestions');
  const consent = panel.getByRole('checkbox');
  const send = panel.getByRole('button', { name: 'Send One Suggestion Request' });
  await expect(preview).toBeVisible();
  // The displayed preview must finish decoding before consent or send can be enabled.
  await expect.poll(() => preview.evaluate((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
  await expect(consent).toBeEnabled();
  await expect(send).toBeDisabled();
  await consent.check();
  await send.click();
  await expect.poll(() => suggestionPosts).toBe(1);
  await expect.poll(() => sentBody !== null).toBe(true);
  expect((sentBody as RegionSuggestionCompanionRequestV1 | null)?.allowRemoteContent).toBe(true);

  const cancel = panel.getByRole('button', { name: 'Cancel region suggestion request' });
  await expect(cancel).toBeVisible();
  await expect(cancel).toBeFocused();
  expect(releaseResponse).not.toBeNull();
  (releaseResponse as (() => void) | null)?.();
  await expect(panel.getByRole('button', { name: 'Add suggested region: Logo' })).toBeVisible();
  await expect(cancel).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Cancel region suggestion request' })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Add suggested region: Logo' }).click();
  const x = local.getByRole('textbox', { name: 'region-1 X' });
  await expect(x).toHaveValue('10');
  await expect(x).toBeFocused();
  await local.getByRole('button', { name: 'Remove region-1' }).click();
  const reopened = panel.getByLabel('Current proposal review').getByText('Proposal 1: Logo', { exact: true });
  await expect(reopened).toBeFocused();
  await expect(panel.getByRole('button', { name: 'Review Next' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Select proposal 1: Logo' }).press('Enter');
  await panel.getByRole('button', { name: 'Add suggested region: Logo' }).click();
  await expect(local.getByRole('textbox', { name: 'region-1 X' })).toHaveValue('10');
  await expect(local.getByAltText('Reviewed local treatment result')).toHaveCount(0);
  browserErrors.assertClean();
});
