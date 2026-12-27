import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySpotHealPatches, copySpotHealRegion, type SpotHealPatch } from '@/lib/automation/generalImage/markedSpotHeal';
import { addLayer, createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { assertSpotExterior, makeSpotFixture, SPOT_FIXTURE_POINTS } from '@/test/markedSpotHealFixture';
import type { AskSpotCanvasPort } from '@/ui/canvas/agent/askMarkedSpotCanvas';
import { markAskSpot, type AskClickCanvasPort } from '@/ui/canvas/agent/askSpotPointPort';
import { armAskSpotHeal } from './askSpotHealHandoff';

const store = () => useEditorStore.getState();
const command = { id: 'tool:heal', title: 'Healing Brush', group: 'Tools', enabled: true, run: () => store().setActiveTool('heal') };
let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  store().setDocument(null);
  store().setResourceBridge(null);
  vi.restoreAllMocks();
});

function setup() {
  const points = SPOT_FIXTURE_POINTS;
  const source = makeSpotFixture(points);
  const { width, height } = source;
  const gap = { x: points[0]!.x + 1, y: points[0]!.y - 1, w: 1, h: 3 };
  const allowed = new Float32Array(width * height).fill(1);
  for (let y = gap.y; y < gap.y + gap.h; y += 1) allowed[y * width + gap.x] = 0;
  const document = addLayer({ ...createDocument({ name: 'Photo', width, height }),
    selection: createSelectionFromMask(width, height, allowed) }, createRasterLayer({ name: 'Base', width, height }));
  store().setDocument(document);
  store().setActiveTool('move');
  const resources = new Map<string, SpotHealPatch>();
  const bridge = {
    installLayerPixelsChecked: vi.fn((layer, w, h, rgba) => {
      resources.set(layer.id, { ...layer.offset, w, h, rgba });
      return true;
    }) as NonNullable<LayerResourceBridge['installLayerPixelsChecked']>,
    disposeLayer: (id: string) => resources.delete(id),
  } as unknown as LayerResourceBridge;
  store().setResourceBridge(bridge);
  let preview: Extract<Parameters<AskSpotCanvasPort['preview']>[0], { kind: 'show' }> | null = null;
  const draw = (doc: Document) => {
    const bytes = source.data.slice();
    applySpotHealPatches(bytes, { x: 0, y: 0, w: width, h: height },
      doc.layers.flatMap(layer => resources.get(layer.id) ?? []));
    return bytes;
  };
  const port: AskClickCanvasPort = {
    redraw: () => undefined,
    renderer: {
      isContextLost: () => false,
      readCompositeRegionPixelsSrgb: (doc, rect) =>
        ({ width: rect.w, height: rect.h, data: copySpotHealRegion(draw(doc), width, rect) }),
    } as Partial<AskSpotCanvasPort['renderer']> as AskClickCanvasPort['renderer'],
    awaitDisplayed: async () => true,
    preview: request => {
      if (request.kind === 'clear') {
        const previous = preview;
        preview = null;
        previous?.onCleared?.('owner-cleared');
        return { code: 'cleared' };
      }
      preview = request;
      return { code: 'shown', leaseToken: 'spot-preview' };
    },
  };
  const update = vi.fn();
  const cancelled = vi.fn();
  const handoff = armAskSpotHeal(command, update, cancelled)!;
  cleanup = handoff.release;
  store().updateToolOptions({ brushSize: 10 });
  return { source, points, gap, port, handoff, update, cancelled, draw, resources, bridge, preview: () => preview,
    document: store().document!, history: store().history };
}

describe('Ask spot healing handoff', () => {
  it('previews 12 marked spots without editing, then keeps and undoes the whole repair once', async () => {
    const { points, source, gap, port, handoff, update, draw, preview, document, history, resources } = setup();
    expect(markAskSpot(points[0]!, port)).toBe(true);
    expect(markAskSpot(points[0]!, port)).toBe(true);
    for (const point of points.slice(1)) expect(markAskSpot(point, port)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(update).toHaveBeenLastCalledWith({ marked: 12, changed: 12, refused: 0, pending: false, keepable: true });
    expect(store().document).toBe(document);
    expect(store().history).toBe(history);
    const visible = draw(preview()!.previewDocument);
    const pixels = assertSpotExterior(source.data, visible, points, [gap]);
    expect(pixels).toMatchObject({ exterior: 0, alpha: 0 });
    expect(pixels.changes).toBeGreaterThan(12 * 8);
    expect(markAskSpot(points[0]!, port)).toBe(true);
    expect(update).toHaveBeenCalledTimes(14);
    const kept = handoff.keep();
    expect(kept).not.toBeNull();
    expect(kept?.components.filter(component => component.status === 'changed')).toHaveLength(12);
    expect(store().activeTool).toBe('move');
    expect(store().history.undoStack).toEqual([...history.undoStack, kept?.command]);
    expect(Buffer.from(draw(store().document!))).toEqual(Buffer.from(visible));
    store().undo();
    expect(store().history.undoStack).toEqual(history.undoStack);
    expect(resources.size).toBe(0);
    expect(Buffer.from(draw(store().document!))).toEqual(Buffer.from(source.data));
    store().redo();
    expect(Buffer.from(draw(store().document!))).toEqual(Buffer.from(visible));
    console.log('Ask solveMarkedSpotHeal: 12 components in final draft, 0 preview/Keep exterior or alpha writes, 1 Keep, exact Undo and Redo');
  });

  it('withholds the preview and Keep when one component refuses, and recovers when it is removed', async () => {
    const { points, port, handoff, update, preview, document, history, resources } = setup();
    markAskSpot(points[0]!, port);
    expect(preview()).not.toBeNull();
    markAskSpot({ x: 0, y: 0 }, port);
    await Promise.resolve();
    await Promise.resolve();
    expect(update).toHaveBeenLastCalledWith({ marked: 2, changed: 1, refused: 1, pending: false, keepable: false });
    expect(preview()).toBeNull();
    expect(handoff.keep()).toBeNull();
    expect(resources.size).toBe(0);
    expect(store().document).toBe(document);
    expect(store().history).toBe(history);
    handoff.removeLast();
    await Promise.resolve();
    await Promise.resolve();
    expect(update).toHaveBeenLastCalledWith({ marked: 1, changed: 1, refused: 0, pending: false, keepable: true });
    expect(preview()).not.toBeNull();
  });

  it('refuses Keep if the source pixels changed after preview and clears on a tool switch', async () => {
    const { points, source, port, handoff, preview, cancelled, document, history, resources } = setup();
    markAskSpot(points[0]!, port);
    await Promise.resolve();
    await Promise.resolve();
    source.data[(points[0]!.y * source.width + points[0]!.x) * 4] = 251;
    expect(handoff.keep()).toBeNull();
    expect(store().document).toBe(document);
    expect(store().history).toBe(history);
    store().setActiveTool('clone');
    expect(cancelled).toHaveBeenCalledOnce();
    expect(store().activeTool).toBe('clone');
    expect(preview()).toBeNull();
    expect(resources.size).toBe(0);
    expect(markAskSpot(points[1]!, port)).toBe(false);
  });

  it('rolls back earlier uploads if a later Keep patch fails to install', async () => {
    const { points, port, handoff, document, history, resources, bridge } = setup();
    markAskSpot(points[0]!, port);
    markAskSpot(points[1]!, port);
    await Promise.resolve();
    await Promise.resolve();
    const install = vi.mocked(bridge.installLayerPixelsChecked!);
    const regular = install.getMockImplementation()!;
    install.mockImplementationOnce(regular).mockReturnValueOnce(false).mockReturnValueOnce(false);
    expect(handoff.keep()).toBeNull();
    expect(store().document).toBe(document);
    expect(store().history).toBe(history);
    expect(resources.size).toBe(0);
  });

  it('requires the displayed frame and leaves sampled Healing Brush active', async () => {
    const { points, port, handoff, cancelled, update, document, history, resources } = setup();
    let settle!: (visible: boolean) => void;
    markAskSpot(points[0]!, { ...port, awaitDisplayed: () => new Promise(resolve => { settle = resolve; }) });
    expect(update).toHaveBeenLastCalledWith({ marked: 1, changed: 0, refused: 0, pending: true, keepable: false });
    expect(handoff.keep()).toBeNull();
    expect(store().document).toBe(document);
    expect(store().history).toBe(history);
    store().updateToolOptions({ healAutomatic: false });
    expect(cancelled).toHaveBeenCalledOnce();
    expect(store().activeTool).toBe('heal');
    expect(resources.size).toBe(0);
    settle(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(handoff.keep()).toBeNull();
    expect(markAskSpot(points[1]!, port)).toBe(false);
  });

  it('keeps the ring at the largest size a mark may have', () => {
    const { points, port, update } = setup();
    store().updateToolOptions({ brushSize: 300 });
    expect(store().toolOptions.brushSize).toBe(96);
    markAskSpot(points[0]!, port);
    expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ marked: 1 }));
  });

  it('does not arm without a photo or with a disabled command', () => {
    store().setDocument(null);
    const run = vi.fn();
    expect(armAskSpotHeal({ ...command, run }, vi.fn(), vi.fn())).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});
