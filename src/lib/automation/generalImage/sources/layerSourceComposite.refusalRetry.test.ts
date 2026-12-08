import { describe, expect, it, vi } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import type { ResolvedMatte, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { renderLayerSource } from './layerSourceComposite';
import { detectOpenBevelRim } from './bevelRimCleanup';
import { SourceUnavailableError } from './types';
import { DONOR_PHASE_UNVERIFIED, MARK_REMOVAL_NO_SUPPORTED_REMOVAL, MARK_REMOVAL_TOO_LITTLE_CONTEXT, WORKER_SANDBOX_MEMORY_REFUSAL } from './workerRefusalReasons';

const REMOVE_MARK: Source = { op: 'remove-mark', params: {} };
const TRANSPORT = 'The worker connection closed before the reply.';

/** A red mark on paper with a half-mixed rim column the open-edge fit grows into. */
function markedStripe() {
  const width = 40, height = 16;
  const roi = { x: 0, y: 0, width, height };
  const alpha = new Uint8Array(width * height);
  const data = new Uint8Array(alpha.length * 4);
  const paper = [238, 242, 246], ink = [215, 30, 45];
  const mixed = paper.map((value, c) => encodeLinear((SRGB8_TO_LINEAR[value]! + SRGB8_TO_LINEAR[ink[c]!]!) / 2));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      alpha[i] = x >= 10 && x < 18 ? 255 : 0;
      data.set([...(alpha[i] ? ink : x === 18 ? mixed : paper), 255], i * 4);
    }
  }
  const crop: RgbCrop = { ...roi, roi, data };
  const matte: ResolvedMatte = { roi, alpha, band: computeRing(alpha, width, height, DEFAULT_MATTE_BAND_PX), reliable: true, edge: 'open' };
  return { crop, matte };
}

/** A white sticker on ribbed metal with a 2 px dark bevel just outside its matte. */
function bevelSticker() {
  const width = 140, height = 100;
  const roi = { x: 0, y: 0, width, height };
  const alpha = new Uint8Array(width * height);
  const data = new Uint8Array(alpha.length * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const rib = 172 + Math.round(34 * Math.sin((x * Math.PI) / 2));
      const inside = x >= 36 && x < 104 && y >= 30 && y < 70;
      const dist = Math.max(36 - x, x - 103, 30 - y, y - 69);
      const value = inside ? 244 : dist <= 2 ? Math.max(0, rib - (dist === 1 ? 62 : 32)) : rib;
      alpha[i] = inside ? 255 : 0;
      data.set([value, value, value, 255], i * 4);
    }
  }
  const crop: RgbCrop = { ...roi, roi, data };
  const matte: ResolvedMatte = { roi, alpha, band: computeRing(alpha, width, height, DEFAULT_MATTE_BAND_PX), reliable: true, edge: 'open' };
  return { crop, matte };
}

const paint: RunSourceFn = (_source, crop, mask) => {
  const data = crop.data.slice();
  mask.forEach((value, i) => { if (value) data.set([200, 200, 200, 255], i * 4); });
  return { ...crop, data };
};

describe('refusal retry on the original mask follows the worker refusal table', () => {
  it('retries a transient remove-mark refusal on the grown mask once and delivers the original-mask solve', async () => {
    const { crop, matte } = markedStripe();
    const runSource = vi.fn<RunSourceFn>(paint).mockImplementationOnce(() => {
      throw new SourceUnavailableError('op:remove-mark', TRANSPORT);
    });
    const result = await renderLayerSource(REMOVE_MARK, crop, matte, undefined, runSource, crop, 'none');
    expect(runSource).toHaveBeenCalledTimes(2);
    expect(runSource.mock.calls[0]?.[2][18]).toBe(255);
    expect(runSource).toHaveBeenLastCalledWith(REMOVE_MARK, crop, matte.alpha, matte.band, undefined);
    expect(result.changedPixels).toBeGreaterThan(0);
  });

  it('does not repeat a listed remove-mark refusal of the bevel-rim matte on the edge-less matte', async () => {
    const { crop, matte } = bevelSticker();
    expect(detectOpenBevelRim(crop, matte.alpha, matte.band)).not.toBeNull();
    const runSource = vi.fn<RunSourceFn>(() => {
      throw new SourceUnavailableError('op:remove-mark', MARK_REMOVAL_NO_SUPPORTED_REMOVAL);
    });
    await expect(renderLayerSource(REMOVE_MARK, crop, matte, undefined, runSource, crop, 'none'))
      .rejects.toThrow(MARK_REMOVAL_NO_SUPPORTED_REMOVAL);
    expect(runSource).toHaveBeenCalledTimes(1);
  });

  it('still retries a transient refusal of the bevel-rim matte on the edge-less matte', async () => {
    const { crop, matte } = bevelSticker();
    const runSource = vi.fn<RunSourceFn>(paint).mockImplementationOnce(() => {
      throw new SourceUnavailableError('op:remove-mark', TRANSPORT);
    });
    await renderLayerSource(REMOVE_MARK, crop, matte, undefined, runSource, crop, 'none');
    expect(runSource).toHaveBeenCalledTimes(2);
    expect(runSource).toHaveBeenLastCalledWith(REMOVE_MARK, crop, matte.alpha, matte.band, undefined);
  });

  it('sends a donor with its phase refusal once', async () => {
    const { crop, matte } = markedStripe();
    const runSource = vi.fn<RunSourceFn>(() => { throw new SourceUnavailableError('inpaint:donor', DONOR_PHASE_UNVERIFIED); });
    await expect(renderLayerSource({ inpaint: 'donor' }, crop, matte, undefined, runSource, crop, 'none'))
      .rejects.toThrow(DONOR_PHASE_UNVERIFIED);
    expect(runSource).toHaveBeenCalledTimes(1);
  });

  it('sends a LaMa removal with a listed refusal once', async () => {
    const { crop, matte } = markedStripe();
    const reason = 'LaMa did not change the target pixels.';
    const runSource = vi.fn<RunSourceFn>(() => { throw new SourceUnavailableError('inpaint:lama', reason); });
    await expect(renderLayerSource({ inpaint: 'lama' }, crop, matte, undefined, runSource, crop, 'none')).rejects.toThrow(reason);
    expect(runSource).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['op:remove-mark', REMOVE_MARK],
    ['inpaint:lama', { inpaint: 'lama' } as Source],
  ])('sends a %s removal whose sandbox ran out of memory once', async (kind, source) => {
    const { crop, matte } = markedStripe();
    const runSource = vi.fn<RunSourceFn>(() => { throw new SourceUnavailableError(kind, WORKER_SANDBOX_MEMORY_REFUSAL); });
    await expect(renderLayerSource(source, crop, matte, undefined, runSource, crop, 'none')).rejects.toThrow(WORKER_SANDBOX_MEMORY_REFUSAL);
    expect(runSource).toHaveBeenCalledTimes(1);
  });

  it('still sends an unlisted non-memory reason twice', async () => {
    const { crop, matte } = markedStripe();
    const runSource = vi.fn<RunSourceFn>(() => { throw new SourceUnavailableError('op:remove-mark', 'The local image worker timed out.'); });
    await expect(renderLayerSource(REMOVE_MARK, crop, matte, undefined, runSource, crop, 'none')).rejects.toThrow('timed out');
    expect(runSource).toHaveBeenCalledTimes(2);
  });

  it('keeps a context reason as on main: sent once on the grown mask', async () => {
    const { crop, matte } = markedStripe();
    const runSource = vi.fn<RunSourceFn>(() => { throw new SourceUnavailableError('op:remove-mark', MARK_REMOVAL_TOO_LITTLE_CONTEXT); });
    await expect(renderLayerSource(REMOVE_MARK, crop, matte, undefined, runSource, crop, 'none')).rejects.toThrow(MARK_REMOVAL_TOO_LITTLE_CONTEXT);
    expect(runSource).toHaveBeenCalledTimes(1);
  });
});
