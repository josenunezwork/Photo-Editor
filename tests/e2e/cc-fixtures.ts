import { createHash } from 'node:crypto';

import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';

import { creativeRegionPixelFixtureV1 } from './creative-region-fixtures';
import { getStatus, mainCanvas } from './helpers';

export type CcFixtureSize = 'interaction' | 'full';

/** Replicate CC2's source pixels; this wrapper owns no independent color pattern. */
export function ccSourceFixture(size: CcFixtureSize = 'interaction', opaque = true) {
  const source = creativeRegionPixelFixtureV1();
  const width = size === 'full' ? 1600 : 384;
  const height = size === 'full' ? 1000 : 240;
  const sourcePixels = opaque ? source.opaqueRgba8 : source.nonOpaqueRgba8;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.floor(y * source.height / height);
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.floor(x * source.width / width);
      const sourceOffset = (sourceY * source.width + sourceX) * 4;
      data.set(sourcePixels.subarray(sourceOffset, sourceOffset + 4), (y * width + x) * 4);
    }
  }
  const image = new PNG({ width, height });
  image.data.set(data);
  const png = PNG.sync.write(image);
  return { width, height, data, png, opaque };
}

/** Fixture import uses the mounted editor's real PNG pipeline, never a store write. */
export async function importCcFixture(
  page: Page,
  name: string,
  options: { size?: CcFixtureSize; opaque?: boolean } = {},
) {
  const fixture = ccSourceFixture(options.size, options.opaque ?? true);
  const transfer = await page.evaluateHandle(({ bytes, filename }) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(bytes)], filename, { type: 'image/png' }));
    return data;
  }, { bytes: Array.from(fixture.png), filename: `${name}.png` });
  try {
    const workspace = page.locator('#canvas-workspace');
    await workspace.dispatchEvent('dragover', { dataTransfer: transfer });
    await workspace.dispatchEvent('drop', { dataTransfer: transfer });
  } finally {
    await transfer.dispose();
  }
  await expect.poll(async () => {
    const state = await readCcDocument(page);
    if (!state || state.layers.length !== 1) return null;
    const layer = state.layers[0]!;
    return {
      width: state.width, height: state.height, undo: state.undo, redo: state.redo,
      selection: state.selection, type: layer.type, opaque: layer.opaque,
      sourceWidth: layer.sourceWidth, sourceHeight: layer.sourceHeight,
      parent: layer.parentId, visible: layer.visible, locked: layer.locked,
      opacity: layer.opacity, blend: layer.blendMode, effects: layer.effects.length,
      hasMask: layer.hasMask,
    };
  }).toEqual({
    width: fixture.width, height: fixture.height, undo: 0, redo: 0,
    selection: false, type: 'raster', opaque: fixture.opaque,
    sourceWidth: fixture.width, sourceHeight: fixture.height,
    parent: null, visible: true, locked: false, opacity: 1, blend: 'normal', effects: 0,
    hasMask: false,
  });
  const state = await readCcDocument(page);
  expect(state).not.toBeNull();
  if (fixture.opaque) {
    // The positive input must survive the actual decoder/upload/readback path.
    // Negative transparent inputs can legitimately quantize RGB under alpha.
    expect(state!.layers[0]!.sourceHash).toBe(ccBytesHash(fixture.data));
  }
  return state!;
}

export function ccBytesHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Read-only observations of actual source and mask resources, not fake witness state. */
export async function readCcDocument(page: Page) {
  const snapshot = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const document = state.document;
    if (!document) return null;
    return {
      id: document.id, revision: document.revision, width: document.width, height: document.height,
      selection: document.selection !== null,
      undo: state.history.undoStack.length, redo: state.history.redoStack.length,
      layers: document.layers.map((layer) => {
        const pixels = layer.type === 'raster' ? state.resourceBridge?.readLayerPixels?.(layer) : null;
        const mask = layer.hasMask ? state.resourceBridge?.readMaskPixels?.(layer) : null;
        return {
          id: layer.id, type: layer.type, parentId: layer.parentId,
          visible: layer.visible, locked: layer.locked, opacity: layer.opacity,
          blendMode: layer.blendMode, hasMask: layer.hasMask,
          effects: layer.effects.map((effect) => ({ id: effect.id, type: effect.type, params: effect.params })),
          sourceWidth: pixels?.width ?? null, sourceHeight: pixels?.height ?? null,
          source: pixels ? Array.from(pixels.data) : null,
          opaque: pixels ? pixels.data.every((value, index) => index % 4 !== 3 || value === 255) : null,
          mask: mask ? { width: mask.width, height: mask.height, data: Array.from(mask.data) } : null,
        };
      }),
    };
  });
  if (!snapshot) return null;
  return {
    ...snapshot,
    layers: snapshot.layers.map(({ source, ...layer }) => ({
      ...layer,
      sourceHash: source ? ccBytesHash(Uint8Array.from(source)) : null,
    })),
  };
}

export type CcDocumentEvidence = NonNullable<Awaited<ReturnType<typeof readCcDocument>>>;

/** Positive actionability proof for controls near canvas pointer-capture/phone overlays. */
export async function expectCcHitTarget(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeVisible();
  await expect(locator).toBeEnabled();
  await expect.poll(() => locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return target !== null && (target === element || element.contains(target));
  })).toBe(true);
}

export async function ccNativeUndo(page: Page, expectedUndo: number) {
  // A real click on a nonediting heading leaves the textarea without touching pixels.
  await page.getByTestId('creative-session-experience').getByRole('heading').first().click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(expectedUndo);
}

export async function openCcLocalWorkspace(page: Page) {
  // Existing public shell names have no copy-module exports at this baseline.
  await page.getByRole('button', { name: 'Open Agent Run', exact: true }).click();
  const workspace = page.getByRole('region', { name: 'Interactive Agent Run', exact: true });
  await expect(workspace).toBeVisible();
  const disclosure = workspace.getByTestId('agent-run-source-disclosure');
  await disclosure.locator('summary').click();
  const local = workspace.getByTestId('agent-run-source-local-planner');
  await expect(local).toBeEnabled();
  await local.check();
  await expect(local).toBeChecked();
  await disclosure.locator('summary').click();
  return workspace;
}

/** Normal GoalComposer submission is the host's real entry; no direct session dispatch. */
export const CC_INITIAL_REQUEST = 'Make this feel like the end of a summer evening';

export async function requestCcAudition(page: Page, text = CC_INITIAL_REQUEST) {
  const goal = page.getByRole('textbox', { name: 'Agent Run goal', exact: true });
  await goal.fill(text);
  await goal.press('ControlOrMeta+Enter');
  const experience = page.getByTestId('creative-session-experience');
  await expect(experience).toBeVisible();
  await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
  return experience;
}

/** Draw through the existing canvas tool; callers must first press Mark a Region. */
export async function drawCcRegion(page: Page, input: 'mouse' | 'touch' = 'mouse') {
  const canvas = mainCanvas(page);
  if (input === 'mouse') await canvas.hover();
  const box = await page.locator('#canvas-workspace').boundingBox();
  const status = await getStatus(page);
  if (!box || !status.document) throw new Error('CC region drawing requires the mounted document canvas.');
  const { width, height } = status.document;
  const points = Array.from({ length: 17 }, (_, index) => {
    const angle = index / 16 * Math.PI * 2;
    // Off-center and unequal radii make vertical reversal or a whole-frame mask visible.
    const x = width * (0.38 + 0.19 * Math.cos(angle));
    const y = height * (0.36 + 0.23 * Math.sin(angle));
    return {
      x: box.x + status.viewport.panX + x * status.viewport.zoom,
      y: box.y + status.viewport.panY + y * status.viewport.zoom,
    };
  });
  for (const point of points) {
    expect(await canvas.evaluate((element, p) => {
      const target = document.elementFromPoint(p.x, p.y);
      return target === element;
    }, point), 'a reviewed-region input point is covered by another surface').toBe(true);
  }
  if (input === 'touch') {
    const client = await page.context().newCDPSession(page);
    try {
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points[0]!] });
      for (const point of points.slice(1)) {
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await client.detach();
    }
  } else {
    await page.mouse.move(points[0]!.x, points[0]!.y);
    await page.mouse.down();
    for (const point of points.slice(1)) await page.mouse.move(point.x, point.y);
    await page.mouse.up();
  }
}

export async function acceptCcRegion(page: Page, input: 'mouse' | 'touch' = 'mouse') {
  const experience = page.getByTestId('creative-session-experience');
  const before = await readCcDocument(page);
  const mark = experience.getByRole('button', { name: COPY.requestRegion, exact: true });
  await expectCcHitTarget(mark);
  if (input === 'touch') await mark.tap(); else await mark.click();
  await drawCcRegion(page, input);
  const accept = experience.getByRole('button', { name: COPY.acceptRegion, exact: true });
  await expectCcHitTarget(accept);
  expect(await readCcDocument(page)).toEqual(before);
  // This detached path must never mount the legacy selection-publishing review.
  await expect(page.getByTestId('circle-it-candidate-host')).toHaveCount(0);
  if (input === 'touch') await accept.tap(); else await accept.click();
  await expect(experience.getByText(COPY.regionAccepted, { exact: true })).toBeVisible();
  expect(await readCcDocument(page)).toEqual(before);
}

interface CcNativeObservation {
  sourceLayerId: string | null;
  documentId: string;
  revision: number;
  layers: Array<{ id: string; hasMask: boolean; temperatures: unknown[]; exposures: unknown[] }>;
  width: number;
  height: number;
  storage: 'rgba8' | 'rgba16f-float32';
  origin: string;
  data: Uint8Array | Float32Array;
}

interface CcNativeRecorderWindow extends Window {
  __ccNativeRecorder?: { records: CcNativeObservation[]; overflow: boolean; restore: () => void };
}

/** Root-approved observational wrapper: exact original call/this/return/exception behavior. */
export async function installCcNativeRecorder(page: Page) {
  await page.evaluate(async () => {
    const target = window as CcNativeRecorderWindow;
    if (target.__ccNativeRecorder) throw new Error('CC native recorder already installed.');
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const original = Compositor.prototype.captureCreativeNativeSnapshot;
    const records: CcNativeObservation[] = [];
    const recorder = { records, overflow: false, restore: () => {
      Compositor.prototype.captureCreativeNativeSnapshot = original;
      delete target.__ccNativeRecorder;
    } };
    target.__ccNativeRecorder = recorder;
    Compositor.prototype.captureCreativeNativeSnapshot = function (...args) {
      const result = original.apply(this, args);
      // Observability must not alter a production result, including on recorder overflow.
      try { if (result && (result.storage === 'rgba8' || result.storage === 'rgba16f-float32')) {
        if (result.width * result.height > 100_000 || records.length >= 20) recorder.overflow = true;
        else records.push({ sourceLayerId: args[1] ?? null, documentId: args[0].id, revision: args[0].revision,
          layers: args[0].layers.map(layer => ({ id: layer.id, hasMask: layer.hasMask,
            temperatures: layer.effects.filter(effect => effect.type === 'color-temperature').map(effect => effect.params.temperature),
            exposures: layer.effects.filter(effect => effect.type === 'exposure').map(effect => effect.params.exposure) })),
          width: result.width, height: result.height, storage: result.storage, origin: result.origin, data: result.data.slice() });
      } } catch { recorder.overflow = true; }
      return result;
    };
  });
}

export async function restoreCcNativeRecorder(page: Page) {
  await page.evaluate(() => (window as CcNativeRecorderWindow).__ccNativeRecorder?.restore());
}

/** Independent equation and exact byte comparison over the frames production actually captured. */
export async function readCcNativeOracle(page: Page, mask: NonNullable<CcDocumentEvidence['layers'][number]['mask']>) {
  return page.evaluate(async (uploadedMask) => {
    const recorder = (window as CcNativeRecorderWindow).__ccNativeRecorder;
    if (!recorder || recorder.overflow) throw new Error('Native observations missing or outside the bounded fixture envelope.');
    const frames = recorder.records.filter(frame => frame.sourceLayerId === null).slice(-4);
    if (frames.length !== 4) throw new Error('The mounted preservation path did not capture all four native frames.');
    const [reference, , revised, candidate] = frames as [CcNativeObservation, CcNativeObservation, CcNativeObservation, CcNativeObservation];
    const { width, height, storage } = reference;
    if (frames.some(frame => frame.width !== width || frame.height !== height || frame.storage !== storage || frame.origin !== 'webgl-lower-left')
      || uploadedMask.width !== width || uploadedMask.height !== height || uploadedMask.data.length !== width * height * 4) {
      throw new Error('Native frame/mask dimensions, precision or origin disagree.');
    }
    const bytes = frames.map(frame => new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength));
    const channelBytes = storage === 'rgba8' ? 1 : 4;
    const scale = storage === 'rgba8' ? 255 : 1;
    let protectedPixels = 0;
    let protectedByteMismatches = 0;
    let fractionalPixels = 0;
    let fullPixels = 0;
    let maxBlendError = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      // The bridge's rendered mask readback is document-upper-left after CC2's
      // upload-row correction. Native color frames remain WebGL-lower-left.
      const maskIndex = ((height - 1 - y) * width + x) * 4;
      const m = uploadedMask.data[maskIndex]! / 255;
      if (m === 0) protectedPixels += 1;
      else if (m === 1) fullPixels += 1;
      else fractionalPixels += 1;
      const offset = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const index = offset + channel;
        if (m === 0) {
          for (let byte = 0; byte < channelBytes; byte += 1) {
            const i = index * channelBytes + byte;
            if (bytes[0]![i] !== bytes[1]![i] || bytes[0]![i] !== bytes[3]![i]) protectedByteMismatches += 1;
          }
        } else {
          const c = reference.data[index]! / scale;
          const r = revised.data[index]! / scale;
          maxBlendError = Math.max(maxBlendError, Math.abs(candidate.data[index]! / scale - (c + m * (r - c))));
        }
      }
    }
    const digest = async (data: Uint8Array | Float32Array) => {
      const owned = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', owned))).map(value => value.toString(16).padStart(2, '0')).join('');
    };
    return { width, height, storage, protectedPixels, protectedByteMismatches, fractionalPixels, fullPixels,
      maxBlendError, bound: storage === 'rgba8' ? 1 / 255 : 2 ** -11,
      referenceHash: await digest(reference.data), candidateHash: await digest(candidate.data),
      frameLayers: frames.map(frame => frame.layers),
      maskCenter: uploadedMask.data[(Math.floor(height * .36) * width + Math.floor(width * .38)) * 4],
      maskFarCorner: uploadedMask.data[(Math.floor(height * .9) * width + Math.floor(width * .9)) * 4] };
  }, mask);
}


/** Actual C/I/O/A frames; independent two-region equation, with no preservation claim about C. */
export async function readCcCompositionOracle(page: Page, mask: NonNullable<CcDocumentEvidence['layers'][number]['mask']>) {
  return page.evaluate(async uploadedMask => {
    const recorder = (window as CcNativeRecorderWindow).__ccNativeRecorder;
    if (!recorder || recorder.overflow) throw new Error('Composition observations missing or exceed the bounded recorder.');
    const observed = recorder.records.filter(frame => frame.sourceLayerId === null);
    const frames = observed.slice(-4);
    if (frames.length !== 4) throw new Error('The mounted composition did not capture C/I/O/A.');
    const [reference, inside, outside, candidate] = frames as [CcNativeObservation, CcNativeObservation, CcNativeObservation, CcNativeObservation];
    const { width, height, storage } = reference;
    if (frames.some(frame => frame.width !== width || frame.height !== height || frame.storage !== storage || frame.origin !== 'webgl-lower-left')
      || uploadedMask.width !== width || uploadedMask.height !== height || uploadedMask.data.length !== width * height * 4) {
      throw new Error('Composition frame/mask dimensions, format or orientation disagree.');
    }
    const bytes = [outside, candidate].map(frame => new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength));
    const channelBytes = storage === 'rgba8' ? 1 : 4;
    const scale = storage === 'rgba8' ? 255 : 1;
    let outsidePixels = 0, fullPixels = 0, fractionalPixels = 0, outsideByteMismatches = 0;
    let maxBlendError = 0, maxSampleBound = 0, sampleViolations = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const coverage = uploadedMask.data[((height - 1 - y) * width + x) * 4]! / 255;
      if (coverage === 0) outsidePixels += 1;
      else if (coverage === 1) fullPixels += 1;
      else fractionalPixels += 1;
      for (let channel = 0; channel < 4; channel += 1) {
        const index = (y * width + x) * 4 + channel;
        const o = outside.data[index]! / scale;
        const i = inside.data[index]! / scale;
        const a = candidate.data[index]! / scale;
        if (!Number.isFinite(o) || !Number.isFinite(i) || !Number.isFinite(a)
          || o < 0 || i < 0 || a < 0 || o > 16 || i > 16 || a > 16) {
          throw new Error('Observed value leaves the documented closed composition envelope.');
        }
        if (coverage === 0) {
          for (let byte = 0; byte < channelBytes; byte += 1) {
            const offset = index * channelBytes + byte;
            if (bytes[0]![offset] !== bytes[1]![offset]) outsideByteMismatches += 1;
          }
        } else {
          // Literal binary16 spacing at the next branch-magnitude power of two,
          // with the specified unit-range floor. No imported product evaluator.
          let magnitudeCeiling = 1;
          while (magnitudeCeiling < Math.max(Math.abs(o), Math.abs(i))) magnitudeCeiling *= 2;
          const bound = storage === 'rgba8' ? 1 / 255 : magnitudeCeiling / 2048;
          const error = Math.abs(a - ((1 - coverage) * o + coverage * i));
          maxBlendError = Math.max(maxBlendError, error);
          maxSampleBound = Math.max(maxSampleBound, bound);
          if (error > bound) sampleViolations += 1;
        }
      }
    }
    const digest = async (data: Uint8Array | Float32Array) => {
      const owned = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', owned))).map(value => value.toString(16).padStart(2, '0')).join('');
    };
    return { width, height, storage, outsidePixels, fullPixels, fractionalPixels, outsideByteMismatches,
      maxBlendError, maxSampleBound, sampleViolations, observedCaptureCount: observed.length,
      referenceHash: await digest(reference.data), insideHash: await digest(inside.data), outsideHash: await digest(outside.data), candidateHash: await digest(candidate.data),
      frameLayers: frames.map(frame => frame.layers),
      observedLayers: observed.map(frame => frame.layers),
      maskCenter: uploadedMask.data[(Math.floor(height * .36) * width + Math.floor(width * .38)) * 4],
      maskFarCorner: uploadedMask.data[(Math.floor(height * .9) * width + Math.floor(width * .9)) * 4] };
  }, mask);
}

/** Bounded capture metadata for failure attribution; never includes a rendering action. */
export async function readCcNativeSummary(page: Page) {
  return page.evaluate(() => {
    const recorder = (window as CcNativeRecorderWindow).__ccNativeRecorder;
    if (!recorder) return null;
    return { overflow: recorder.overflow, records: recorder.records.map(record => ({
      sourceLayerId: record.sourceLayerId, documentId: record.documentId, revision: record.revision,
      width: record.width, height: record.height, storage: record.storage, origin: record.origin, layers: record.layers,
    })) };
  });
}
