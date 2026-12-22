import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCanonicalApprovedRegion } from '@/lib/automation/generalImage/pixelLock';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort, GeneralImagePublication } from '@/lib/automation/generalImage/types';
import { issueGeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { createLargeDocumentHost, makeLargeRgba } from '@/test/generalImageNativeCanvasFixture';
import { createGeneralImageKeepAgainCanvas } from './generalImageKeepAgainCanvas';

const signal = new AbortController().signal;
const history = () => useEditorStore.getState().history;
const photo = () => useEditorStore.getState().document!;
function landed(result: GeneralImagePublication) {
  if (result.status !== 'published') throw new Error(`Expected a published Keep, got ${result.status}.`);
  return result;
}

afterEach(() => {
  useEditorStore.getState().clearHistory();
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
});

/** A kept area result on the real canvas host: the left half of the photo repainted under an approved region. */
async function keptArea() {
  const width = 16, height = 12;
  const base = makeLargeRgba(width, height);
  const host = createLargeDocumentHost(width, height, base);
  const keeping = createGeneralImageKeepAgainCanvas(host.port);
  const capture = (await keeping.canvas.capture(signal, { selection: 'ignore', providerTarget: null }))!;
  const bytes = decodeGeneralImagePixels(capture.asset)!.slice();
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i += 1) {
    if (i % width >= width / 2) continue;
    alpha[i] = 255;
    bytes.set([200, 40, 40, 255], i * 4);
  }
  const region = await createCanonicalApprovedRegion(alpha, width, height);
  const canonicalRegionKey = (await keeping.canvas.registerCanonicalRegion!({ binding: capture.binding, region }))!;
  const first = landed(await keeping.canvas.publish({ binding: capture.binding, pixels: encodeGeneralImagePixels(width, height, bytes)!,
    name: 'Repaint the panel', form: 'replacement', areaEdit: true, canonicalRegionKey, signal }));
  return { ...host, base, keeping, first, again: keeping.last()!, sourceKey: capture.sourceKey };
}

describe('general image Keep Again', () => {
  it('keeps, undoes and keeps again the same pixels, one History command each, and undoes again', async () => {
    const { originalDoc, installedRasters, keeping, first, again } = await keptArea();
    const firstPixels = installedRasters.get(first.layerId)!.data.slice();
    expect(history().undoStack).toHaveLength(1);
    // On the photo already: never applied twice.
    await expect(again.publish()).resolves.toEqual({ status: 'stale' });

    for (let round = 0; round < 2; round += 1) {
      useEditorStore.getState().undo();
      expect(photo()).toBe(originalDoc);
      const [second, pressedTwice] = await Promise.all([again.publish(), again.publish()]);
      expect(pressedTwice).toEqual({ status: 'invalid' });
      const kept = landed(second);
      expect(again.layerId()).toBe(kept.layerId);
      expect(kept.pixelLockVerdict).toMatchObject({ ok: true, outsideChangedPixels: 0 });
      expect(history().undoStack).toHaveLength(1);
      expect(photo().layers).toHaveLength(2);
      expect(installedRasters.get(kept.layerId)!.data).toEqual(firstPixels);
    }
    expect(keeping.last()).toBe(again);
  });

  it('leaves the editor Redo working, and refuses while that Redo has the result back on the photo', async () => {
    const { first, again } = await keptArea();
    useEditorStore.getState().undo();
    useEditorStore.getState().redo();
    expect(photo().layers.map(layer => layer.id)).toContain(first.layerId);
    await expect(again.publish()).resolves.toEqual({ status: 'stale' });
    expect(photo().layers).toHaveLength(2);
    expect(history().undoStack).toHaveLength(1);
  });

  it('keeps again after an edit took the Redo away, but never over a photo whose pixels changed', async () => {
    const { base, again } = await keptArea();
    useEditorStore.getState().undo();
    const before = photo();
    useEditorStore.getState().commitDocumentChange('Rename', before, { ...before, name: 'Renamed' });
    expect(history().redoStack).toHaveLength(0);
    base[0] = base[0]! ^ 0xff;
    await expect(again.publish()).resolves.toEqual({ status: 'stale' });
    expect(history().undoStack).toHaveLength(1);
    expect(again.available()).toBe(true);

    base[0] = base[0]! ^ 0xff;
    const renamed = photo();
    useEditorStore.getState().commitDocumentChange('Rename', renamed, { ...renamed, name: 'Again' });
    landed(await again.publish());
    expect(history().undoStack).toHaveLength(3);
    expect(photo().name).toBe('Again');
  });

  it('answers captures of the re-kept photo with the first Keep’s source key, so the task still knows its result', async () => {
    const { keeping, first, again } = await keptArea();
    useEditorStore.getState().undo();
    const undone = (await keeping.canvas.capture(signal, { selection: 'ignore', providerTarget: null }))!;
    expect(undone.sourceKey).not.toBe(first.sourceKey);
    const second = landed(await again.publish());
    expect(second.sourceKey).not.toBe(first.sourceKey);
    const capture = (await keeping.canvas.capture(signal, { selection: 'ignore', providerTarget: null }))!;
    expect(capture.sourceKey).toBe(first.sourceKey);
  });

  it('repeats a Keep of a capture Ask took itself once that capture is adopted, and only on the photo it was made from', async () => {
    const small = { width: 1, height: 1, rgbaBase64: 'CgAA/w==' };
    const capture = { binding: { documentId: 'photo', revision: 1, generation: 1 }, sourceKey: null, asset: { id: 'source', name: 'photo', role: 'source' as const, ...small } };
    const pixels = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!;
    let asset = capture.asset;
    const host: GeneralImageCanvasPort = { capture: vi.fn(async () => ({ ...capture, asset, binding: { ...capture.binding, generation: 2 } })),
      publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'h', layerId: 'l', form: 'replacement' as const, binding: capture.binding, sourceKey: null })) };
    const keeping = createGeneralImageKeepAgainCanvas(host);
    const request = { binding: capture.binding, pixels, name: 'Upscale', form: 'replacement' as const, signal,
      upscaleKeep: issueGeneralImageUpscaleKeep(capture.binding, capture.asset, pixels) };
    await keeping.canvas.publish(request);
    expect(keeping.last()).toBeNull();
    keeping.adopt(capture, { selection: 'ignore', providerTarget: null });
    await keeping.canvas.publish(request);
    useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'photo' } });
    // No region is involved here, so the pixel comparison alone keeps the result off a photo that changed.
    asset = { ...capture.asset, rgbaBase64: 'CwAA/w==' };
    await expect(keeping.last()!.publish()).resolves.toEqual({ status: 'stale' });
    expect(host.publish).toHaveBeenCalledTimes(2);
    asset = capture.asset;
    await expect(keeping.last()!.publish()).resolves.toMatchObject({ status: 'published' });
  });

  it('holds a result made from a crop to the photo it was kept on, whose other edits the crop cannot show', async () => {
    const width = 64, height = 48;
    const host = createLargeDocumentHost(width, height, makeLargeRgba(width, height));
    const keeping = createGeneralImageKeepAgainCanvas(host.port);
    const areaMask = new Float32Array(width * height);
    for (let y = 8; y < 24; y += 1) areaMask.fill(1, y * width + 8, y * width + 24);
    const capture = (await keeping.canvas.capture(signal, { selection: 'editable', areaMask, areaEdit: true }))!;
    expect(capture.areaEdit).toBeDefined();
    const bytes = decodeGeneralImagePixels(capture.asset)!.slice();
    for (let i = 0; i < bytes.length; i += 4) bytes.set([200, 40, 40, 255], i);
    const request = { binding: capture.binding, pixels: encodeGeneralImagePixels(capture.asset.width, capture.asset.height, bytes)!,
      name: 'Repaint', form: 'replacement' as const, areaEdit: true, canonicalRegionKey: capture.canonicalRegionKey!, signal };
    landed(await keeping.canvas.publish(request));
    const again = keeping.last()!;
    useEditorStore.getState().undo();
    const before = photo();
    // The fixture's pixels never change, so only the document can say the photo was edited outside the crop.
    useEditorStore.getState().commitDocumentChange('Paint elsewhere', before, { ...before, layers: [...before.layers] });
    await expect(again.publish()).resolves.toEqual({ status: 'stale' });
    expect(history().undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(photo()).toBe(before);
    landed(await again.publish());
    expect(history().undoStack).toHaveLength(1);
    expect(photo().layers).toHaveLength(2);
  });

  it('does not call the photo changed when it could not be read, and can be tried again', async () => {
    const small = { width: 1, height: 1, rgbaBase64: 'CgAA/w==' };
    const capture = { binding: { documentId: 'photo', revision: 1, generation: 1 }, sourceKey: null, asset: { id: 'source', name: 'photo', role: 'source' as const, ...small } };
    const host: GeneralImageCanvasPort = { capture: vi.fn(async () => capture),
      publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'h', layerId: 'l', form: 'replacement' as const, binding: capture.binding, sourceKey: null })) };
    const keeping = createGeneralImageKeepAgainCanvas(host);
    keeping.adopt(capture, { selection: 'ignore' });
    await keeping.canvas.publish({ binding: capture.binding, pixels: small, name: 'Edit', form: 'replacement', signal });
    useEditorStore.setState({ document: { ...createBlankDocument(1, 1, 'Photo'), id: 'photo' } });
    vi.mocked(host.capture).mockResolvedValueOnce(null);
    await expect(keeping.last()!.publish()).resolves.toEqual({ status: 'unavailable' });
    await expect(keeping.last()!.publish()).resolves.toMatchObject({ status: 'published' });
  });

  it('is not offered again once a Keep could not be confirmed', async () => {
    const { port, again } = await keptArea();
    useEditorStore.getState().undo();
    expect(port).toBeTruthy();
    vi.spyOn(useEditorStore, 'getState').mockImplementationOnce(() => { throw new Error('lost'); });
    await expect(again.publish()).resolves.toEqual({ status: 'uncertain' });
    expect(again.available()).toBe(false);
    await expect(again.publish()).resolves.toEqual({ status: 'invalid' });
  });
});
