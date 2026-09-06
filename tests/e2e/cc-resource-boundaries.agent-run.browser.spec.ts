import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';

import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';
import { agentRunLocalPlannerConsentSentenceV1 } from '@/ui/automation/agentRun/workspace/copy';

import { CC_INITIAL_REQUEST, acceptCcRegion, drawCcRegion, importCcFixture, installCcNativeRecorder,
  openCcLocalWorkspace, readCcDocument, readCcNativeOracle, requestCcAudition, restoreCcNativeRecorder } from './cc-fixtures';
import { creativeRegionPixelFixtureV1 } from './creative-region-fixtures';
import { collectBrowserErrors, mainCanvas, openFreshEditor } from './helpers';

interface GlObjectCounts { textures: number; framebuffers: number; texturesCreated: number; texturesDeleted: number }
interface NativeMetadata { width: number; height: number; storage: string; sourceLayerId: string | null; byteLength: number }
interface ResourceFaultEvidence {
  mode: string; copies: number; copyResults: boolean[]; installedChecks: number; targetId: string | null;
  allocatedAtCopy: Array<{ color: boolean; mask: boolean } | null>;
  targetAbsent: boolean | null; observedTextureHandles: number; driverTexturesStillLive: number;
}
interface ResourceEvidenceWindow extends Window {
  __ccGlCounts?: () => GlObjectCounts;
  __ccNativeMetadata?: { records: NativeMetadata[]; restore: () => void };
  __ccResourceFault?: { observed: () => ResourceFaultEvidence; restore: () => void };
  __ccPublicationRecorder?: { entries: string[]; restore: () => void };
}

/** Count actual driver object ownership; this does not estimate total VRAM. */
async function countGlObjectsFromBoot(page: Page, forceRgba8 = false) {
  await page.addInitScript(({ force }) => {
    const prototype = WebGL2RenderingContext.prototype;
    const textures = new Set<WebGLTexture>();
    const framebuffers = new Set<WebGLFramebuffer>();
    let texturesCreated = 0;
    let texturesDeleted = 0;
    const createTexture = prototype.createTexture;
    const deleteTexture = prototype.deleteTexture;
    const createFramebuffer = prototype.createFramebuffer;
    const deleteFramebuffer = prototype.deleteFramebuffer;
    prototype.createTexture = function () {
      const result = createTexture.call(this);
      if (result) { textures.add(result); texturesCreated += 1; }
      return result;
    };
    prototype.deleteTexture = function (texture) {
      const result = deleteTexture.call(this, texture);
      if (texture && textures.delete(texture)) texturesDeleted += 1;
      return result;
    };
    prototype.createFramebuffer = function () {
      const result = createFramebuffer.call(this);
      if (result) framebuffers.add(result);
      return result;
    };
    prototype.deleteFramebuffer = function (framebuffer) {
      const result = deleteFramebuffer.call(this, framebuffer);
      if (framebuffer) framebuffers.delete(framebuffer);
      return result;
    };
    // Hide only the capability declaration before createGL chooses its formats.
    // All subsequent allocations, shaders, rendering and readback are real WebGL.
    if (force) {
      const getExtension = prototype.getExtension;
      prototype.getExtension = function (this: WebGL2RenderingContext, name: string) {
        return name === 'EXT_color_buffer_float' ? null : getExtension.call(this, name);
      } as typeof prototype.getExtension;
    }
    (window as ResourceEvidenceWindow).__ccGlCounts = () => ({ textures: textures.size,
      framebuffers: framebuffers.size, texturesCreated, texturesDeleted });
  }, { force: forceRgba8 });
}

async function glCounts(page: Page) {
  return page.evaluate(() => {
    const read = (window as ResourceEvidenceWindow).__ccGlCounts;
    if (!read) throw new Error('GL object counting was not installed before boot.');
    return read();
  });
}

async function nativeMetadata(page: Page) {
  await page.evaluate(async () => {
    const target = window as ResourceEvidenceWindow;
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const original = Compositor.prototype.captureCreativeNativeSnapshot;
    const records: NativeMetadata[] = [];
    Compositor.prototype.captureCreativeNativeSnapshot = function (...args) {
      const result = original.apply(this, args);
      if (result && records.length < 32) records.push({ width: result.width, height: result.height,
        storage: result.storage, sourceLayerId: args[1] ?? null, byteLength: result.data.byteLength });
      return result;
    };
    target.__ccNativeMetadata = { records, restore: () => {
      Compositor.prototype.captureCreativeNativeSnapshot = original;
      delete target.__ccNativeMetadata;
    } };
  });
}

/** The cap fixture reuses CC2's asymmetric pattern, with no 12-million-item wire serialization. */
async function importSizedSource(page: Page, width: number, height: number, exactImport = true) {
  const source = creativeRegionPixelFixtureV1();
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const offset = (Math.floor(y * source.height / height) * source.width + Math.floor(x * source.width / width)) * 4;
    png.data.set(source.opaqueRgba8.subarray(offset, offset + 4), (y * width + x) * 4);
  }
  const expectedHash = createHash('sha256').update(png.data).digest('hex');
  const transfer = await page.evaluateHandle(({ bytes, name }) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(bytes)], name, { type: 'image/png' }));
    return data;
  }, { bytes: Array.from(PNG.sync.write(png)), name: `CC resource ${width}x${height}.png` });
  try {
    await page.locator('#canvas-workspace').dispatchEvent('dragover', { dataTransfer: transfer });
    await page.locator('#canvas-workspace').dispatchEvent('drop', { dataTransfer: transfer });
  } finally { await transfer.dispose(); }
  await expect.poll(async () => {
    const state = await sourceSummary(page);
    return state && { width: state.document.width, height: state.document.height };
  }).toEqual({ width, height });
  const imported = (await sourceSummary(page))!;
  if (exactImport) expect(imported.sourceHash).toBe(expectedHash);
  return imported;
}

async function sourceSummary(page: Page) {
  return page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const document = state.document;
    const layer = document?.layers[0];
    if (!document || !layer) return null;
    const pixels = state.resourceBridge?.readLayerPixels?.(layer);
    if (!pixels) return null;
    const owned = new Uint8Array(pixels.data).buffer;
    const sourceHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', owned)))
      .map(value => value.toString(16).padStart(2, '0')).join('');
    return { document, sourceHash, undo: state.history.undoStack.length, redo: state.history.redoStack.length };
  });
}

async function attachJson(testInfo: TestInfo, name: string, value: unknown) {
  const path = testInfo.outputPath(`${name}.json`);
  await writeFile(path, JSON.stringify(value, null, 2));
  await testInfo.attach(`${name}.json`, { path, contentType: 'application/json' });
}

async function backend(page: Page) {
  return mainCanvas(page).evaluate(element => {
    const gl = (element as HTMLCanvasElement).getContext('webgl2');
    if (!gl) throw new Error('The mounted editor did not create WebGL2.');
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    return { version: gl.getParameter(gl.VERSION) as string,
      renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) as string,
      vendor: gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR) as string,
      floatColorDeclared: gl.getExtension('EXT_color_buffer_float') !== null,
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number };
  });
}

test('CC-R1 capacity: exactly 3 MP imports and proves a native regional audition without publishing', async ({ page }, testInfo) => {
  await countGlObjectsFromBoot(page);
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importSizedSource(page, 2000, 1500);
  await openCcLocalWorkspace(page);
  await nativeMetadata(page);
  try {
    const before = await glCounts(page);
    const experience = await requestCcAudition(page);
    expect(await sourceSummary(page)).toEqual(source);
    const captures = await page.evaluate(() => (window as ResourceEvidenceWindow).__ccNativeMetadata!.records);
    expect(captures).toHaveLength(1);
    expect(captures[0]).toMatchObject({ width: 2000, height: 1500, sourceLayerId: source.document.layers[0]!.id });
    expect(captures[0]!.byteLength).toBe(captures[0]!.storage === 'rgba8' ? 12_000_000 : 48_000_000);
    await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
    // Use the normal ring/accept controls while keeping full-size readback in
    // the page. The compact helper deliberately sends all pixels over the wire.
    await experience.getByRole('button', { name: COPY.requestRegion, exact: true }).click();
    await drawCcRegion(page);
    await experience.getByRole('button', { name: COPY.acceptRegion, exact: true }).click();
    await expect(experience.getByText(COPY.regionAccepted, { exact: true })).toBeVisible();
    const correction = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
    await correction.fill(COPY.correctionPlaceholder);
    await correction.press('ControlOrMeta+Enter');
    await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
    const regionalCaptures = await page.evaluate(() => (window as ResourceEvidenceWindow).__ccNativeMetadata!.records);
    expect(regionalCaptures).toHaveLength(5);
    expect(regionalCaptures.slice(1).every(frame => frame.width === 2000 && frame.height === 1500
      && frame.sourceLayerId === null && frame.storage === captures[0]!.storage
      && frame.byteLength === captures[0]!.byteLength)).toBe(true);
    expect(await sourceSummary(page)).toEqual(source);
    await experience.getByRole('button', { name: COPY.cancel, exact: true }).click();
    await expect(experience).toHaveCount(0);
    expect(await sourceSummary(page)).toEqual(source);
    await attachJson(testInfo, 'cc-3mp-native-admission', { captures: regionalCaptures, backend: await backend(page), before, after: await glCounts(page), sourceUnchanged: true, historyCommands: 0,
      proofScope: 'All four production preservation frames are full-size native captures. Independent pixel equation evidence is separate in the compact RGBA8/float fixtures.' });
    errors.assertClean();
  } finally {
    await page.evaluate(() => (window as ResourceEvidenceWindow).__ccNativeMetadata?.restore());
  }
});

test('CC-R1 refusal: 3,001,500 pixels never enter native Creative capture or publication', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importSizedSource(page, 2001, 1500);
  await openCcLocalWorkspace(page);
  await nativeMetadata(page);
  try {
    const goal = page.getByRole('textbox', { name: 'Agent Run goal', exact: true });
    await goal.fill(CC_INITIAL_REQUEST);
    await goal.press('ControlOrMeta+Enter');
    // The existing reviewed lane may still propose its ordinary plan. No CC capture/Keep is authorized.
    const consent = page.getByRole('checkbox', { name: agentRunLocalPlannerConsentSentenceV1({ maxTurns: 20, maxMutations: 4 }), exact: true });
    await expect(consent).toBeVisible();
    await expect(consent).not.toBeChecked();
    await expect(page.getByTestId('creative-session-experience')).toHaveCount(0);
    const captures = await page.evaluate(() => (window as ResourceEvidenceWindow).__ccNativeMetadata!.records);
    expect(captures).toEqual([]);
    expect(await sourceSummary(page)).toEqual(source);
    await attachJson(testInfo, 'cc-above-cap-refusal', { width: 2001, height: 1500, captures, sourceUnchanged: true, historyCommands: 0 });
    errors.assertClean();
  } finally {
    await page.evaluate(() => (window as ResourceEvidenceWindow).__ccNativeMetadata?.restore());
  }
});

test('CC-R2 lifetime: repeated actual regional previews and Cancel reach a stable GL object count', async ({ page }, testInfo) => {
  await countGlObjectsFromBoot(page);
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC resource lifetime');
  await openCcLocalWorkspace(page);
  const samples: GlObjectCounts[] = [];
  for (let cycle = 0; cycle < 6; cycle += 1) {
    const experience = await requestCcAudition(page);
    await acceptCcRegion(page);
    const correction = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
    await correction.fill(COPY.correctionPlaceholder);
    await correction.press('ControlOrMeta+Enter');
    await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
    await experience.getByRole('button', { name: COPY.cancel, exact: true }).click();
    await expect(experience).toHaveCount(0);
    expect(await readCcDocument(page)).toEqual(source);
    samples.push(await glCounts(page));
  }
  await attachJson(testInfo, 'cc-preview-cancel-gl-objects', { samples, backend: await backend(page), cycles: 6, historyCommands: 0,
    scope: 'Live WebGL texture/framebuffer objects, not byte-accurate VRAM or JavaScript heap accounting.' });
  const plateau = samples.slice(2).map(({ textures, framebuffers }) => ({ textures, framebuffers }));
  expect(plateau).toEqual(Array.from({ length: 4 }, () => plateau[0]));
  expect(samples[5]!.texturesCreated).toBeGreaterThan(samples[0]!.texturesCreated);
  expect(samples[5]!.texturesDeleted).toBeGreaterThan(samples[0]!.texturesDeleted);
  errors.assertClean();
});

test('CC-R3 fallback: forced RGBA8 uses real native regional renders and preserves the complement', async ({ page }, testInfo) => {
  await countGlObjectsFromBoot(page, true);
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  // RGBA8 linear-light source storage quantizes its sRGB import; compare later
  // edits against the actual imported source, not an impossible input-byte round trip.
  await importSizedSource(page, 384, 240, false);
  const source = (await readCcDocument(page))!;
  expect(source.layers[0]!.opaque).toBe(true);
  await openCcLocalWorkspace(page);
  await installCcNativeRecorder(page);
  try {
    const experience = await requestCcAudition(page);
    await acceptCcRegion(page);
    const correction = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
    await correction.fill(COPY.correctionPlaceholder);
    await correction.press('ControlOrMeta+Enter');
    await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
    expect(await readCcDocument(page)).toEqual(source);
    await experience.getByRole('button', { name: COPY.keep, exact: true }).click();
    await expect(experience).toHaveAttribute('data-phase', 'kept');
    const kept = (await readCcDocument(page))!;
    const proof = await readCcNativeOracle(page, kept.layers[1]!.mask!);
    expect(proof.storage).toBe('rgba8');
    expect(proof.protectedPixels).toBeGreaterThan(0);
    expect(proof.fractionalPixels).toBeGreaterThan(0);
    expect(proof.fullPixels).toBeGreaterThan(0);
    expect(proof.protectedByteMismatches).toBe(0);
    expect(proof.maxBlendError).toBeLessThanOrEqual(1 / 255);
    expect(kept.undo).toBe(1);
    expect(kept.layers.map(layer => layer.sourceHash)).toEqual([source.layers[0]!.sourceHash, source.layers[0]!.sourceHash]);
    const observedBackend = await backend(page);
    expect(observedBackend.floatColorDeclared).toBe(false);
    await attachJson(testInfo, 'cc-rgba8-real-render', { proof, backend: observedBackend,
      capabilityOverride: 'EXT_color_buffer_float is hidden before createGL; no shader, allocation, pixel or proof result is mocked.' });
    errors.assertClean();
  } finally { await restoreCcNativeRecorder(page); }
});

/** Faults wrap the existing bridge/native witnesses after normal allocation has happened. */
async function installResourceFailure(page: Page, mode: 'after-copy' | 'after-prepare') {
  await mainCanvas(page).evaluate(async (element, faultMode) => {
    const target = window as ResourceEvidenceWindow;
    const gl = (element as HTMLCanvasElement).getContext('webgl2');
    if (!gl) throw new Error('The mounted canvas has no native WebGL2 context.');
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { Compositor } = await import('/src/engine/Compositor.ts');
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge?.copyLayerChecked) throw new Error('The mounted resource bridge has no checked native copy.');
    const originalCopy = bridge.copyLayerChecked;
    const originalCapture = Compositor.prototype.captureLayerResourceWitness;
    const originalMatches = Compositor.prototype.layerResourceWitnessMatches;
    let copies = 0;
    const copyResults: boolean[] = [];
    const allocatedAtCopy: Array<{ color: boolean; mask: boolean } | null> = [];
    let installedChecks = 0;
    let targetId: string | null = null;
    let readResources: ((id: string) => { color: boolean; mask: boolean }) | null = null;
    const textureHandles = new Set<WebGLTexture>();
    const observeResources = (renderer: InstanceType<typeof Compositor>, id: string) => {
      const color = renderer.resources.getTexture(id);
      const mask = renderer.resources.getMask(id);
      if (color) textureHandles.add(color.handle);
      if (mask) textureHandles.add(mask.handle);
      return { color: color !== null, mask: mask !== null };
    };
    let witness: ReturnType<typeof originalCapture> = null;
    bridge.copyLayerChecked = function (sourceId, destinationId) {
      const result = originalCopy.call(this, sourceId, destinationId);
      if (destinationId.startsWith('creative-layer-')) {
        targetId = destinationId;
        copies += 1;
        copyResults.push(result);
        allocatedAtCopy.push(readResources?.(destinationId) ?? null);
        if (faultMode === 'after-copy') throw new Error('CC test fault after successful native correction allocation.');
      }
      return result;
    };
    Compositor.prototype.captureLayerResourceWitness = function (...args) {
      const result = originalCapture.apply(this, args);
      readResources = id => observeResources(this, id);
      if (args[0] === targetId) { witness = result; readResources(targetId); }
      return result;
    };
    Compositor.prototype.layerResourceWitnessMatches = function (value) {
      const result = originalMatches.call(this, value);
      readResources = id => observeResources(this, id);
      if (value === witness && witness !== null) {
        installedChecks += 1;
        if (targetId) readResources(targetId);
        if (faultMode === 'after-prepare' && installedChecks === 2) throw new Error('CC test fault after complete resource preparation, before publication.');
      }
      return result;
    };
    target.__ccResourceFault = { observed: () => {
      const resources = targetId ? readResources?.(targetId) : null;
      return { mode: faultMode, copies, copyResults, allocatedAtCopy, installedChecks, targetId,
        targetAbsent: resources ? !resources.color && !resources.mask : null,
        observedTextureHandles: textureHandles.size,
        driverTexturesStillLive: [...textureHandles].filter(handle => gl.isTexture(handle)).length };
    }, restore: () => {
      bridge.copyLayerChecked = originalCopy;
      Compositor.prototype.captureLayerResourceWitness = originalCapture;
      Compositor.prototype.layerResourceWitnessMatches = originalMatches;
      delete target.__ccResourceFault;
    } };
  }, mode);
}

for (const mode of ['after-copy', 'after-prepare'] as const) {
  test(`CC-R4 atomic failure: ${mode} has real allocation, complete cleanup and no partial Keep`, async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page);
    await openFreshEditor(page);
    const source = await importCcFixture(page, `CC fault ${mode}`);
    await openCcLocalWorkspace(page);
    const experience = await requestCcAudition(page);
    await acceptCcRegion(page);
    const correction = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
    await correction.fill(COPY.correctionPlaceholder);
    await correction.press('ControlOrMeta+Enter');
    await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
    await installResourceFailure(page, mode);
    try {
      await experience.getByRole('button', { name: COPY.keep, exact: true }).click();
      await expect.poll(() => page.evaluate(() => (window as ResourceEvidenceWindow).__ccResourceFault!.observed().targetAbsent)).toBe(true);
      await expect(experience).not.toHaveAttribute('data-phase', 'accepting');
      const observed = await page.evaluate(() => (window as ResourceEvidenceWindow).__ccResourceFault!.observed());
      const after = await readCcDocument(page);
      await attachJson(testInfo, `cc-resource-${mode}`, { observed, phase: await experience.getAttribute('data-phase'),
        keepEnabled: await experience.getByRole('button', { name: COPY.keep, exact: true }).isEnabled(),
        sourceUnchanged: JSON.stringify(after) === JSON.stringify(source), historyCommands: after?.undo ?? null });
      expect(observed.copies).toBe(1);
      expect(observed.copyResults).toEqual([true]);
      expect(observed.allocatedAtCopy).toEqual([{ color: true, mask: false }]);
      expect(observed.targetId).toMatch(/^creative-layer-/);
      expect(observed.targetAbsent).toBe(true);
      expect(observed.observedTextureHandles).toBe(mode === 'after-copy' ? 1 : 2);
      expect(observed.driverTexturesStillLive).toBe(0);
      if (mode === 'after-prepare') expect(observed.installedChecks).toBeGreaterThanOrEqual(2);
      expect(after).toEqual(source);
      await expect(experience).not.toHaveAttribute('data-phase', 'kept');
      await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeDisabled();
      errors.assertClean();
    } finally {
      await page.evaluate(() => (window as ResourceEvidenceWindow).__ccResourceFault?.restore());
    }
  });
}

test('CC-R5 source fence: a real external edit prevents every native Keep publication entry', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const source = await importCcFixture(page, 'CC source comparison sensitivity');
  await openCcLocalWorkspace(page);
  const experience = await requestCcAudition(page);
  await acceptCcRegion(page);
  const correction = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
  await correction.fill(COPY.correctionPlaceholder);
  await correction.press('ControlOrMeta+Enter');
  await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
  await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const original = state.commitDocumentChange;
    const entries: string[] = [];
    const observe: typeof original = function (this: ReturnType<typeof useEditorStore.getState>, ...args) {
      entries.push(args[0]);
      return original.apply(this, args);
    };
    state.commitDocumentChange = observe;
    (window as ResourceEvidenceWindow).__ccPublicationRecorder = { entries, restore: () => {
      if (state.commitDocumentChange === observe) state.commitDocumentChange = original;
      const live = useEditorStore.getState();
      if (live.commitDocumentChange === observe) live.commitDocumentChange = original;
      delete (window as ResourceEvidenceWindow).__ccPublicationRecorder;
    } };
  });
  try {
    await experience.getByRole('heading').first().click();
    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(async () => (await readCcDocument(page))?.selection).toBe(true);
    const edited = (await readCcDocument(page))!;
    expect(edited.layers).toEqual(source.layers);
    await expect(experience).toHaveAttribute('data-phase', 'stale');
    await expect(experience.getByRole('button', { name: COPY.keep, exact: true })).toBeDisabled();
    await correction.press('ControlOrMeta+Enter');
    expect(await readCcDocument(page)).toEqual(edited);
    const entries = await page.evaluate(() => (window as ResourceEvidenceWindow).__ccPublicationRecorder!.entries);
    expect(entries).toEqual([]);
    expect(edited.undo).toBe(source.undo + 1);
    await attachJson(testInfo, 'cc-source-fence-publication', { entries, sourceRevision: source.revision,
      editedRevision: edited.revision, selectionPreserved: true, sourcePixelsUnchanged: true,
      phase: await experience.getAttribute('data-phase'), manualSelectionCommands: 1, creativeCommands: 0, historyCommands: edited.undo });
    errors.assertClean();
  } finally {
    await page.evaluate(() => (window as ResourceEvidenceWindow).__ccPublicationRecorder?.restore());
  }
});
