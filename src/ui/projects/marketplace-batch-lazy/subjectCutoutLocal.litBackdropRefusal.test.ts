import { expect, it, vi } from 'vitest';
import { drawLitScene, LIT_SCENES } from '@/lib/marketplace/litBackdropScenes.testFixture';

vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({
  LocalSegmentationRuntime: class {
    initialize = () => Promise.resolve();
    dispose = () => undefined;
    segmentSubjectAndFace = () => Promise.resolve({ face: null, subject: null });
  },
}));
// Every earlier route declines and the scene reader finds several products.
vi.mock('@/lib/marketplace/plainBackgroundCutout', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/marketplace/plainBackgroundCutout')>(), chooseMarketplaceCutout: () => null,
}));
vi.mock('@/lib/marketplace/contrastSubjectCutout', () => ({ contrastSubjectCutout: () => null }));
const scene = vi.hoisted(() => ({ ambiguous: true }));
vi.mock('@/lib/marketplace/busySceneCutout', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/marketplace/busySceneCutout')>(),
  segmentBusySceneSubject: () => (scene.ambiguous ? { status: 'ambiguous', reason: 'more-than-one-product' } : null),
}));
import { computeSubjectCutout } from './subjectCutoutLocal';

it('still refuses a photo of several products, and answers one nobody else could cut out', async () => {
  const drawn = drawLitScene(LIT_SCENES[0]!, 300), reason = vi.fn();
  const run = () => computeSubjectCutout({ width: 300, height: 300, rgba: drawn.rgba, documentId: 'scene' },
    new AbortController().signal, undefined, { litBackdrop: true, onRefusalReason: reason });
  await expect(run()).resolves.toBeNull();
  expect(reason).toHaveBeenLastCalledWith('more-than-one-product');
  scene.ambiguous = false;
  await expect(run()).resolves.toMatchObject({ method: 'plain-background' });
  expect(reason).toHaveBeenLastCalledWith(null);
});
