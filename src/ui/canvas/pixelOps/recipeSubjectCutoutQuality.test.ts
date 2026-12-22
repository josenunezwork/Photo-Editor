import { afterEach, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE } from '@/lib/automation/recipe/executionGate';
import { isolateRecipeSubject } from './recipeSubjectCutout';
import { RECIPE_SUBJECT_CUTOUT_COPY as COPY } from './recipeSubjectCutoutCopy';

const inferred = vi.hoisted(() => ({ alpha: new Uint8Array(), method: 'plain-background' as 'plain-background' | 'contrast', compute: vi.fn() }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  computeSubjectCutout: async (source: unknown) => { inferred.compute(source); return { alpha: inferred.alpha, method: inferred.method }; },
}));
afterEach(() => { useEditorStore.getState().setDocument(null); vi.restoreAllMocks(); inferred.method = 'plain-background'; inferred.compute.mockClear(); });

it('withholds recipe publication for a weak glass contour through real shared grading', async () => {
  const width = 400, height = 300, data = new Uint8Array(width * height * 4).fill(255);
  inferred.alpha = new Uint8Array(width * height);
  for (let y = 20; y < 280; y++) for (let x = 120; x < 280; x++) {
    inferred.alpha[y * width + x] = 255;
    data.set([244, 246, 248, 255], (y * width + x) * 4);
  }
  const layer = createRasterLayer({ width, height, name: 'Glass' });
  const document = createDocument({ width, height, name: 'Glass', layers: [layer], activeLayerId: layer.id });
  const bridge = { createMask: vi.fn(), uploadMaskTopDown: vi.fn(), deleteMask: vi.fn() } as unknown as LayerResourceBridge;
  const refine = vi.fn(async () => inferred.alpha.slice());
  const renderer = { captureCompositeSample: () => ({ width, height, data }), refineSubjectCutoutGpu: refine } as unknown as Compositor;
  useEditorStore.setState({ resourceBridge: bridge });
  useEditorStore.getState().setDocument(document);
  const history = useEditorStore.getState().history;
  expect(await isolateRecipeSubject(() => renderer, undefined, AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE))
    .toEqual({ status: 'needs-check', reason: COPY.unclearEdge });
  expect(refine).not.toHaveBeenCalled();
  expect(bridge.createMask).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(document);
  expect(useEditorStore.getState().history).toBe(history);
});


it('keeps an unguided contrast matte needs-check when selection sampling produces no usable region', async () => {
  const width = 400, height = 300, data = new Uint8Array(width * height * 4).fill(255);
  inferred.alpha = new Uint8Array(width * height); inferred.method = 'contrast';
  for (let y = 60; y < 240; y += 1) for (let x = 120; x < 280; x += 1) {
    inferred.alpha[y * width + x] = 255; data.set([40, 40, 40, 255], (y * width + x) * 4);
  }
  const layer = createRasterLayer({ width, height, name: 'Product' });
  const base = createDocument({ width, height, name: 'Product', layers: [layer], activeLayerId: layer.id });
  const document = { ...base, selection: { id: 'stale-bounds', width, height, data: new Float32Array(width * height).fill(1),
    feather: 0, bounds: { x: 20, y: 20, w: 200, h: 200 } } };
  const bridge = { createMask: vi.fn(), uploadMaskTopDown: vi.fn(), deleteMask: vi.fn() } as unknown as LayerResourceBridge;
  const renderer = { captureCompositeSample: () => ({ width, height, data }), refineSubjectCutoutGpu: async () => inferred.alpha } as unknown as Compositor;
  useEditorStore.setState({ resourceBridge: bridge }); useEditorStore.getState().setDocument(document);
  const history = useEditorStore.getState().history;
  expect(await isolateRecipeSubject(() => renderer, undefined, AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE))
    .toEqual({ status: 'needs-check', reason: COPY.unclearEdge });
  expect(inferred.compute.mock.calls[0]?.[0]).not.toHaveProperty('hint');
  expect(bridge.createMask).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(document);
  expect(useEditorStore.getState().history).toBe(history);
});
