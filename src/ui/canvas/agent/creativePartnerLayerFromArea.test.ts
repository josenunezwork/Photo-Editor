import { afterEach, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createBlankDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { proveCreativePartnerKeptLayerFromAreaV1 } from './creativePartnerKeptProof';
import { commitLayerFromAreaKeepV1, splitLayerFromAreaPixelsV1 } from './creativePartnerLayerFromArea';

const W = 6, H = 4;
/** A photo layer with a transparent left column, so alpha is exercised; the mark covers x 2..4 of rows 1..2, soft at x 4. */
function photoPixels(): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let p = 0; p < W * H; p++) data.set([10 + p, 100 + p, 200 - p, p % W === 0 ? 0 : p % W === 1 ? 128 : 255], p * 4);
  return data;
}
function markAlpha(): Uint8Array {
  const mask = new Uint8Array(W * H);
  for (const y of [1, 2]) { mask[y * W + 2] = 255; mask[y * W + 3] = 255; mask[y * W + 4] = 127; mask[y * W + 1] = 200; }
  return mask;
}

function setup(options: Readonly<{ tamper?: boolean }> = {}) {
  useEditorStore.getState().setDocument(createBlankDocument(W, H, 'Shop photo'));
  const { document, history } = useEditorStore.getState();
  const resident = new Map<string, Uint8Array>([[document!.layers[0]!.id, photoPixels()]]);
  const bridge = {
    installLayerPixelsChecked: vi.fn((layer: Layer, _w: number, _h: number, pixels: Uint8Array) => {
      const stored = pixels.slice(); if (options.tamper) stored[stored.length - 1] = 9;
      resident.set(layer.id, stored); return true;
    }),
    disposeLayer: vi.fn((id: string) => { resident.delete(id); }),
    copyLayerChecked: (from: string, to: string) => { const value = resident.get(from); if (!value) return false; resident.set(to, value.slice()); return true; },
    restoreLayerChecked: (from: string, to: string) => { const value = resident.get(from); if (!value) return false; resident.set(to, value.slice()); return true; },
    restoreLayer: (from: string, to: string) => { resident.set(to, resident.get(from)!.slice()); },
    disposeBackup: (id: string) => { resident.delete(id); },
  };
  useEditorStore.setState({ resourceBridge: bridge as unknown as LayerResourceBridge });
  const renderer = {
    isContextLost: () => false,
    layerResourceAbsent: (id: string) => !resident.has(id),
    readLayerPixelsSrgb: (layer: Layer) => { const data = resident.get(layer.id); return data ? { width: W, height: H, data: data.slice() } : null; },
    uploadPixelsToLayer: (id: string, _w: number, _h: number, data: Uint8Array) => { resident.set(id, data.slice()); },
  } as unknown as Compositor;
  const graph = (cut: 0 | 1): CreativeAssignmentGraphV1 => ({ version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
    operations: [{ kind: 'layer-from-area', cut, scope: { kind: 'region', regionId: 'area' }, instanceId: 'layer' }] });
  return { document: document!, history, renderer, bridge, resident, graph, base: document!.layers[0]!.id };
}

afterEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().setDocument(null);
});

it('splits at half coverage: the new layer holds the photo under the mark, a lift clears exactly those pixels', () => {
  const photo = photoPixels(), mask = markAlpha();
  const lift = splitLayerFromAreaPixelsV1(photo, mask, true)!;
  const inside = [...mask].flatMap((value, pixel) => value >= 128 ? [pixel] : []);
  expect(inside).toEqual([7, 8, 9, 13, 14, 15]);
  for (let pixel = 0; pixel < W * H; pixel++) {
    const chosen = inside.includes(pixel);
    expect([...lift.layer.subarray(pixel * 4, pixel * 4 + 4)]).toEqual(chosen ? [...photo.subarray(pixel * 4, pixel * 4 + 4)] : [0, 0, 0, 0]);
    expect([...lift.remaining!.subarray(pixel * 4, pixel * 4 + 4)]).toEqual(chosen ? [0, 0, 0, 0] : [...photo.subarray(pixel * 4, pixel * 4 + 4)]);
  }
  expect(proveCreativePartnerKeptLayerFromAreaV1({ before: photo, layer: lift.layer, remaining: lift.remaining!, mask, cut: true })).toBe(true);
  const copy = splitLayerFromAreaPixelsV1(photo, mask, false)!;
  expect(copy.remaining).toBeNull();
  expect(proveCreativePartnerKeptLayerFromAreaV1({ before: photo, layer: copy.layer, remaining: photo, mask, cut: false })).toBe(true);
  // A lift proved as a copy, a copy that also cleared, or one changed byte all fail.
  expect(proveCreativePartnerKeptLayerFromAreaV1({ before: photo, layer: lift.layer, remaining: lift.remaining!, mask, cut: false })).toBe(false);
  const off = copy.layer.slice(); off[7 * 4] ^= 1;
  expect(proveCreativePartnerKeptLayerFromAreaV1({ before: photo, layer: off, remaining: photo, mask, cut: false })).toBe(false);
  // A mark over only transparent pixels makes no layer.
  const clear = new Uint8Array(W * H); clear[0] = 255; clear[W] = 255;
  expect(splitLayerFromAreaPixelsV1(photo, clear, false)).toBeNull();
});

it.each([[0, 'Area Copy'], [1, 'Lifted Area']] as const)('cut %i publishes one History command with the new layer selected above the photo, and Undo restores it', (cut, name) => {
  const f = setup();
  const before = f.resident.get(f.base)!.slice();
  const kept = commitLayerFromAreaKeepV1({ document: f.document, history: f.history, renderer: f.renderer, bridge: f.bridge as unknown as LayerResourceBridge,
    graph: f.graph(cut), mask: markAlpha(), cut: cut === 1, isCurrent: () => true });
  if (kept.code !== 'committed') throw new Error(kept.code);
  const live = useEditorStore.getState();
  expect(live.history.undoStack).toHaveLength(f.history.undoStack.length + 1);
  expect(live.document!.layers.map(layer => layer.name)).toEqual([f.document.layers[0]!.name, name]);
  expect(live.document!.activeLayerId).toBe(kept.layerId);
  expect(live.selectedLayerIds).toEqual([kept.layerId]);
  const expected = splitLayerFromAreaPixelsV1(before, markAlpha(), cut === 1)!;
  expect(f.resident.get(kept.layerId)).toEqual(expected.layer);
  expect(f.resident.get(f.base)).toEqual(expected.remaining ?? before);
  expect(kept.compositeMustMatch).toBe(cut === 1);
  useEditorStore.getState().undo();
  expect(useEditorStore.getState().document).toBe(f.document);
  expect(f.resident.get(f.base)).toEqual(before);
  expect(f.resident.has(kept.layerId)).toBe(false);
  useEditorStore.getState().redo();
  expect(f.resident.get(kept.layerId)).toEqual(expected.layer);
  expect(f.resident.get(f.base)).toEqual(expected.remaining ?? before);
});

it.each([0, 1] as const)('cut %i refuses without History when the installed layer does not match the mark, and leaves the photo layer as it was', cut => {
  const f = setup({ tamper: true });
  const before = f.resident.get(f.base)!.slice();
  const kept = commitLayerFromAreaKeepV1({ document: f.document, history: f.history, renderer: f.renderer, bridge: f.bridge as unknown as LayerResourceBridge,
    graph: f.graph(cut), mask: markAlpha(), cut: cut === 1, isCurrent: () => true });
  expect(kept.code).toBe('refused');
  expect(useEditorStore.getState().history).toBe(f.history);
  expect(useEditorStore.getState().document).toBe(f.document);
  expect(f.resident.get(f.base)).toEqual(before);
  expect([...f.resident.keys()]).toEqual([f.base]);
});
