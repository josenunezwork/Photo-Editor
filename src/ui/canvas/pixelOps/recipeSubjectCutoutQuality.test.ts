import { afterEach, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE } from '@/lib/automation/recipe/executionGate';
import { isolateRecipeSubject } from './recipeSubjectCutout';
import { RECIPE_SUBJECT_CUTOUT_COPY as COPY } from './recipeSubjectCutoutCopy';

const inferred = vi.hoisted(() => ({ alpha: new Uint8Array() }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  computeSubjectCutout: async () => ({ alpha: inferred.alpha, method: 'plain-background' }),
}));
afterEach(() => { useEditorStore.getState().setDocument(null); vi.restoreAllMocks(); });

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
    .toEqual({ status: 'needs-check', reason: COPY.needsCheck });
  expect(refine).not.toHaveBeenCalled();
  expect(bridge.createMask).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(document);
  expect(useEditorStore.getState().history).toBe(history);
});
