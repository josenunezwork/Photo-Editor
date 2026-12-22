import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import * as matte from '@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte';
import { cutTileSubject } from '@/ui/automation/agentRun/creative/partner/askSetTilePure';
import { applyAskSetFullSizeToActiveDocument } from './askSetFullSizeKeep';
import { renderSetTilePreviewInWorker } from './askSetWorkerOps';

vi.mock('@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte', async original => {
  const actual = await original<typeof matte>();
  return { ...actual, releaseBackdropInMatte: vi.fn(actual.releaseBackdropInMatte) };
});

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

async function keep(checks: { hasFace: boolean; faceUnchecked?: boolean }) {
  const { rgba, alpha } = photo();
  useEditorStore.getState().setDocument(createDocument({ name: 'Photo', width: SIZE, height: SIZE,
    layers: [createRasterLayer({ name: 'Photo', width: SIZE, height: SIZE })] }));
  let kept = null as Uint8Array | null;
  const renderer = {
    readCompositePixelsSrgb: () => ({ width: SIZE, height: SIZE, data: rgba }),
    captureCompositeSample: () => ({ width: SIZE, height: SIZE, data: rgba }),
    uploadPixelsToLayer: (_id: string, _w: number, _h: number, pixels: Uint8Array) => { kept = pixels.slice(); },
    uploadMaskDataTopDown: vi.fn(), resources: { ensureLayerTexture: vi.fn(), dispose: vi.fn() }, invalidate: () => undefined,
  } as unknown as Compositor;
  await applyAskSetFullSizeToActiveDocument(renderer, { label: 'Cut out', operations: [], backgroundFill: fill,
    cutout: { workingWidth: SIZE, workingHeight: SIZE, workingAlpha: alpha, seed: null, seedGrid: null, details: null,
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
      const pixels = await keep(checks);
      expect(matte.releaseBackdropInMatte).not.toHaveBeenCalled();
      expect(pixels[at(161, 120) * 4 + 3]).toBeGreaterThan(0);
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
