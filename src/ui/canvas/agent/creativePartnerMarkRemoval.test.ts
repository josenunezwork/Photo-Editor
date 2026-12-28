import { afterEach, assert, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createBlankDocument, createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { commitMarkRemovalKeep, createCreativePartnerKeepGuardV1 } from './creativePartnerKeepCommits';
import { layMarkRemovalUnderLooks, markRemovalLayer } from './creativePartnerMarkRemoval';

function setup() {
  useEditorStore.getState().setDocument(createBlankDocument(320, 280, 'Shop photo'));
  const { document, history } = useEditorStore.getState();
  const rgba = Uint8Array.of(255, 255, 255, 255);
  const patch = { x: 294, y: 253, width: 1, height: 1, rgba, core: Uint8Array.of(1) };
  const graph: CreativeAssignmentGraphV1 = {
    version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), regions: [], protection: null,
    operations: [{ kind: 'mark-removal', retouchPermille: 800, scope: { kind: 'whole-photo' }, instanceId: 'mark' }],
  };
  const resident = new Map<string, Uint8Array>();
  const bridge = {
    installLayerPixelsChecked: vi.fn((layer: Layer, _width: number, _height: number, pixels: Uint8Array) => {
      resident.set(layer.id, pixels.slice());
      return true;
    }),
    disposeLayer: vi.fn((id: string) => { resident.delete(id); }),
  };
  useEditorStore.setState({ resourceBridge: bridge as unknown as LayerResourceBridge });
  const renderer = {
    isContextLost: () => false,
    layerResourceAbsent: (id: string) => !resident.has(id),
    captureLayerResourceWitness: (id: string) => resident.has(id) ? { id } : null,
    layerResourceWitnessMatches: ({ id }: { id: string }) => resident.has(id),
  } as unknown as Compositor;
  return { document: document!, history, graph, patch, pixels: rgba, renderer, bridge, resident };
}

afterEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().setDocument(null);
});

const guardFor = (f: ReturnType<typeof setup>, sourceCurrent: () => boolean) => createCreativePartnerKeepGuardV1({ document: f.document,
  history: f.history, bridge: f.bridge as unknown as LayerResourceBridge, renderer: f.renderer, sourceCurrent });

it('publishes a bounded editable layer in one command and undoes its resource and model exactly', () => {
  const fixture = setup();
  const { document, history, resident, bridge } = fixture;
  const kept = commitMarkRemovalKeep({ ...fixture, bridge: bridge as unknown as LayerResourceBridge, guard: guardFor(fixture, () => true) });
  expect(kept.code).toBe('committed');
  const live = useEditorStore.getState();
  expect(live.history.undoStack).toHaveLength(history.undoStack.length + 1);
  expect(live.document?.layers[0]).toEqual(document.layers[0]);
  const layer = live.document?.layers.at(-1);
  assert(layer, 'Keep publishes the repair layer');
  expect(layer.offset).toEqual({ x: 294, y: 253 });
  expect(resident.get(layer.id)).toEqual(fixture.pixels);
  live.history.undoStack.at(-1)!.undo();
  expect(useEditorStore.getState().document).toBe(document);
  expect(resident.size).toBe(0);
});

it('disposes the provisional layer if the reviewed frame becomes stale during installation', () => {
  const fixture = setup();
  const { document, history, resident, bridge } = fixture;
  const kept = commitMarkRemovalKeep({ ...fixture, bridge: bridge as unknown as LayerResourceBridge, guard: guardFor(fixture, () => resident.size === 0) });
  expect(bridge.installLayerPixelsChecked).toHaveBeenCalledOnce();
  expect(kept).toEqual({ code: 'refused' });
  expect(useEditorStore.getState().document).toBe(document);
  expect(useEditorStore.getState().history).toBe(history);
  expect(resident.size).toBe(0);
});

it('lays a removal over the photo and under the looks of the same draft, and leaves the photo itself alone', () => {
  const layer = createRasterLayer({ name: 'Photo', width: 4, height: 4 });
  const photo = { ...createDocument({ name: 'cup', width: 4, height: 4 }), layers: [layer] };
  const look = { id: 'blur', type: 'gaussian-blur' as const, enabled: true, opacity: 1, params: { stdDevX: 4, stdDevY: 4 } };
  const drafted = { ...photo, layers: [{ ...layer, effects: [look] }] };
  const patch = markRemovalLayer({ x: 1, y: 1, width: 2, height: 2, rgba: new Uint8ClampedArray(16) } as never);
  const { layers } = layMarkRemovalUnderLooks(drafted, photo, patch)!;
  expect(layers.map(each => each.id).slice(0, 2)).toEqual([layer.id, patch.id]);
  expect([layers[0]!.effects, layers[2]!.effects]).toEqual([[], [look]]);
  // The patch was made under a look the photo has already: a draft that changes that look cannot take it.
  expect(layMarkRemovalUnderLooks(photo, drafted, patch)).toBeNull();
});
