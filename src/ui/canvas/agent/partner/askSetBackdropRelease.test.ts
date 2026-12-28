import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import * as matte from '@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte';
import { drawLitScene, LIT_SCENES, PLAIN_SCENES } from '@/lib/marketplace/litBackdropScenes.testFixture';
import { computeSubjectCutout } from '@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal';
import { cutTileSubject } from '@/ui/automation/agentRun/creative/partner/askSetTilePure';
import { applyAskSetFullSizeToActiveDocument } from './askSetFullSizeKeep';
import { renderSetTilePreviewInWorker } from './askSetWorkerOps';

vi.mock('@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte', async original => {
  const actual = await original<typeof matte>();
  return { ...actual, releaseBackdropInMatte: vi.fn(actual.releaseBackdropInMatte) };
});

// The subject model finds no person in a product photo.
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({
  LocalSegmentationRuntime: class {
    initialize = () => Promise.resolve();
    dispose = () => undefined;
    segmentSubjectAndFace = () => Promise.resolve({ face: null, subject: null });
  },
}));

const SIZE = 240;
const fill = { rgb: [255, 255, 255] as const, hex: '#ffffff', label: '', transparent: true, frameSubject: false, margin: 0, shadow: 'none' as const };

/** A clay box on a light backdrop, and a matte that is three pixels too wide on the right. */
function photo() {
  const rgba = new Uint8Array(SIZE * SIZE * 4), alpha = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const i = y * SIZE + x, product = x >= 80 && x < 160 && y >= 70 && y < 180;
    const light = 232 + ((Math.imul(i, 2654435761) >>> 0) % 3);
    rgba.set(product ? [188, 96, 64, 255] : [light, light - 1, light - 3, 255], i * 4);
    alpha[i] = x >= 80 && x < 163 && y >= 70 && y < 180 ? 255 : 0;
  }
  return { rgba, alpha };
}
const at = (x: number, y: number) => y * SIZE + x;

async function keep(checks: { hasFace: boolean; faceUnchecked?: boolean }, { rgba, alpha }: { rgba: Uint8Array; alpha: Uint8Array } = photo(), size = SIZE) {
  useEditorStore.getState().setDocument(createDocument({ name: 'Photo', width: size, height: size,
    layers: [createRasterLayer({ name: 'Photo', width: size, height: size })] }));
  let kept = null as Uint8Array | null;
  const renderer = {
    readCompositePixelsSrgb: () => ({ width: size, height: size, data: rgba }),
    captureCompositeSample: () => ({ width: size, height: size, data: rgba }),
    uploadPixelsToLayer: (_id: string, _w: number, _h: number, pixels: Uint8Array) => { kept = pixels.slice(); },
    uploadMaskDataTopDown: vi.fn(), resources: { ensureLayerSourceTexture: vi.fn(), dispose: vi.fn() }, invalidate: () => undefined,
  } as unknown as Compositor;
  await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Cut out', operations: [], backgroundFill: fill,
    cutout: { workingWidth: size, workingHeight: size, workingAlpha: alpha, seed: null, seedGrid: null, details: null,
      matteConfidence: 'high', sourceBorderContact: 0, ...checks } });
  return kept!;
}

async function preview(checks: { hasFace: boolean; faceUnchecked?: boolean }) {
  const { rgba, alpha } = photo();
  // Node has no canvas to encode the tile with; the matte is settled before that.
  await renderSetTilePreviewInWorker({ width: SIZE, height: SIZE, rgba, cutoutAlpha: alpha, cutoutWidth: SIZE, cutoutHeight: SIZE,
    matteConfidence: 'high', sourceBorderContact: 0, backgroundFill: fill, operations: [], ...checks }).catch(() => null);
}

describe('an Ask set cut-out gives back the backdrop its matte holds', () => {
  const initial = useEditorStore.getState();
  beforeEach(() => { vi.mocked(matte.releaseBackdropInMatte).mockClear(); });
  afterEach(() => useEditorStore.setState(initial, true));

  it('in the tile preview and in the full-size Keep, and keeps the product whole', async () => {
    await preview({ hasFace: false });
    expect(vi.mocked(matte.releaseBackdropInMatte).mock.results.map(({ value }) => value)).toEqual([true]);
    const pixels = await keep({ hasFace: false });
    expect(matte.releaseBackdropInMatte).toHaveBeenCalledTimes(2);
    for (let y = 80; y < 170; y += 1) {
      expect(pixels[at(162, y) * 4 + 3]).toBe(0);
      expect(pixels[at(157, y) * 4 + 3]).toBe(255);
      expect(pixels[at(82, y) * 4 + 3]).toBe(255);
    }
  });

  it.each([['a photo with a face', { hasFace: true }], ['a photo that could not be checked for one', { hasFace: false, faceUnchecked: true }]])(
    'but not from %s', async (_name, checks) => {
      await preview(checks);
      await keep(checks);
      expect(matte.releaseBackdropInMatte).not.toHaveBeenCalled();
    });

  // The cut-out picks its outline first (no hot spot, the handle open, the label whole); the release comes after and must
  // not undo that. Both mugs carry a label in the backdrop's own colour, which colour alone would take for a gap.
  it.each([...LIT_SCENES, ...PLAIN_SCENES].filter(scene => scene.shape === 'mug' && scene.label === 'backdrop').map(scene => [scene.name, scene] as const))(
    'after the hot spot is out, and undoes none of that: %s', async (_name, scene) => {
      const size = 600, drawn = drawLitScene(scene, size);
      const { seed } = await cutTileSubject({ computeSubjectCutout } as unknown as Parameters<typeof cutTileSubject>[0],
        { width: size, height: size, data: drawn.rgba }, 'photo', new AbortController().signal);
      const kept = await keep({ hasFace: seed!.hasFace }, { rgba: drawn.rgba, alpha: seed!.workingAlpha }, size);
      let lost = 0, left = 0;
      for (let i = 0; i < drawn.truth.length; i += 1) {
        if (drawn.truth[i] === 255 && kept[i * 4 + 3]! < 128) lost += 1;
        if (drawn.truth[i] === 0 && kept[i * 4 + 3]! >= 128) left += 1;
      }
      expect(matte.releaseBackdropInMatte).toHaveBeenCalledTimes(1);
      expect(lost).toBeLessThan(60);
      expect(left).toBeLessThan(60);
    });

  it('carries a check that could not run from the cut-out to the kept photo', async () => {
    const { rgba, alpha } = photo();
    const cut = (unchecked: boolean) => cutTileSubject({
      computeSubjectCutout: async (_pixels: unknown, _signal: unknown, _start: unknown, options?: { onFaceUnchecked?: () => void }) => {
        if (unchecked) options?.onFaceUnchecked?.();
        return { alpha, seedAlpha: alpha, method: 'plain-background' };
      },
    } as unknown as Parameters<typeof cutTileSubject>[0], { width: SIZE, height: SIZE, data: rgba }, 'photo', new AbortController().signal);
    expect((await cut(true)).seed).toMatchObject({ hasFace: false, faceUnchecked: true });
    expect((await cut(false)).seed?.faceUnchecked).toBeUndefined();
  });
});
