import { describe, expect, it, vi } from 'vitest';

import { DESKTOP_MAX_SEGMENT_EDGE, DESKTOP_MAX_SEGMENT_MASKS, DESKTOP_MAX_TRANSFER_BYTES } from '@/lib/platform/host/desktopBridgeContract';
import { webPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { SAM_SELECTION_VERSION, type SamSelectionPrompts, type SamSelectionRequest } from '@/lib/segmentation/samSelectionProtocol';
import { DESKTOP_SAM_MAX_EDGE, DESKTOP_SAM_MAX_MASKS, DESKTOP_SAM_MAX_TRANSFER_BYTES, createDesktopSamSelectionClient, desktopSamAvailable, desktopSamPrompts } from './desktopSamSelectionClient';

type Models = NonNullable<PlatformHost['models']>;
const W = 10, H = 4;
const signal = () => new AbortController().signal;
const plane = (fill: number) => new Uint8Array(W * H).fill(fill);
function b64(bytes: Uint8Array): string { return btoa(String.fromCharCode(...bytes)); }
function request(prompts: Partial<SamSelectionPrompts> = {}, size: { width: number; height: number } = { width: W, height: H }): SamSelectionRequest {
  return { version: SAM_SELECTION_VERSION, requestId: 'req1', source: { width: size.width, height: size.height, rgbaBase64: b64(new Uint8Array(size.width * size.height * 4).fill(7)), sha256: 'a'.repeat(64) }, prompts: { foreground: [[0.5, 0.5]], background: [], box: null, ...prompts } };
}
function host(segment: Models['segment'], available: readonly string[] = ['sam31']) {
  const status = vi.fn(async () => ({ ok: true as const, value: { available: available as ('isnet' | 'sam31')[] } }));
  const models = { status, segment } as Models;
  return { ...webPlatformHost, models } satisfies PlatformHost;
}

describe('desktop SAM selection client', () => {
  it('pins its limits to the bridge contract', () => {
    expect([DESKTOP_SAM_MAX_EDGE, DESKTOP_SAM_MAX_MASKS, DESKTOP_SAM_MAX_TRANSFER_BYTES]).toEqual([DESKTOP_MAX_SEGMENT_EDGE, DESKTOP_MAX_SEGMENT_MASKS, DESKTOP_MAX_TRANSFER_BYTES]);
  });

  it('is ready only when the shell lists sam31, and never throws while probing', async () => {
    expect(await desktopSamAvailable(null)).toBe(false);
    expect(await desktopSamAvailable(host(vi.fn()).models)).toBe(true);
    expect(await desktopSamAvailable(host(vi.fn(), ['isnet']).models)).toBe(false);
    expect(await desktopSamAvailable({ status: vi.fn(async () => ({ ok: false as const, error: { code: 'unavailable' as const, message: 'x' } })), segment: vi.fn() } as unknown as Models)).toBe(false);
    expect(await desktopSamAvailable({ status: vi.fn(async () => { throw new Error('gone'); }), segment: vi.fn() } as unknown as Models)).toBe(false);
    expect((await createDesktopSamSelectionClient(host(vi.fn())).status(signal())).state).toBe('ready');
    expect((await createDesktopSamSelectionClient(host(vi.fn(), ['isnet'])).status(signal())).state).toBe('unavailable');
  });

  it('maps normalised points (foreground then background) and the box to whole pixels inside the picture', () => {
    const mapped = desktopSamPrompts({ foreground: [[0.5, 0.5], [1, 1]], background: [[0, 0], [0.26, 0.74]], box: [[0.21, 0.1], [0.79, 1]] }, W, H);
    expect(mapped.points).toEqual([
      { x: 5, y: 2, positive: true }, { x: 9, y: 3, positive: true },
      { x: 0, y: 0, positive: false }, { x: 2, y: 2, positive: false },
    ]);
    expect(mapped.box).toEqual({ x0: 2, y0: 0, x1: 8, y1: 4 });
    // A sliver box on a tiny picture still spans one pixel.
    expect(desktopSamPrompts({ foreground: [], background: [], box: [[0.5, 0.5], [0.51, 0.51]] }, 2, 2).box).toEqual({ x0: 1, y0: 1, x1: 2, y1: 2 });
    expect(desktopSamPrompts({ foreground: [[0.5, 0.5]], background: [], box: null }, W, H)).not.toHaveProperty('box');
  });

  it('sends the decoded pixels, points and box to models.segment and returns four masks in order with scores', async () => {
    const masks = [0.9, 0.7, 0.4, 0.1].map((score, index) => ({ alpha: plane(index * 60), score }));
    const segment = vi.fn<Models['segment']>(async () => ({ ok: true, value: { width: W, height: H, alpha: plane(0), masks } }));
    const response = await createDesktopSamSelectionClient(host(segment)).segment(request({ foreground: [[0.5, 0.5]], background: [[0.1, 0.1]], box: [[0, 0], [0.5, 0.5]] }), signal());
    expect(segment).toHaveBeenCalledOnce();
    const sent = segment.mock.calls[0]![0];
    expect(sent).toMatchObject({ model: 'sam31', width: W, height: H, points: [{ x: 5, y: 2, positive: true }, { x: 1, y: 0, positive: false }], box: { x0: 0, y0: 0, x1: 5, y1: 2 } });
    expect(sent.rgba).toEqual(new Uint8Array(W * H * 4).fill(7));
    expect(response).toMatchObject({ requestId: 'req1', sourceSha256: 'a'.repeat(64), width: W, height: H });
    expect(response.masks.map(mask => mask.score)).toEqual([0.9, 0.7, 0.4, 0.1]);
    expect(response.masks.map(mask => atob(mask.alpha8Base64).charCodeAt(0))).toEqual([0, 60, 120, 180]);
  });

  it('turns a one-alpha reply into one mask', async () => {
    const segment = vi.fn<Models['segment']>(async () => ({ ok: true, value: { width: W, height: H, alpha: plane(255) } }));
    const response = await createDesktopSamSelectionClient(host(segment)).segment(request(), signal());
    expect(response.masks).toHaveLength(1);
    expect(atob(response.masks[0]!.alpha8Base64).charCodeAt(0)).toBe(255);
  });

  it.each([
    ['a refusal', async () => ({ ok: false as const, error: { code: 'unavailable' as const, message: 'no' } })],
    ['a throw', async () => { throw new Error('crashed'); }],
    ['a reply of another size', async () => ({ ok: true as const, value: { width: W + 1, height: H, alpha: new Uint8Array((W + 1) * H) } })],
    ['a mask of the wrong length', async () => ({ ok: true as const, value: { width: W, height: H, alpha: plane(0), masks: [{ alpha: new Uint8Array(3), score: 0.5 }] } })],
  ])('rejects %s', async (_name, answer) => {
    await expect(createDesktopSamSelectionClient(host(vi.fn(answer) as unknown as Models['segment'])).segment(request(), signal())).rejects.toThrow();
  });

  it('refuses a picture past the desktop edge without calling the shell', async () => {
    const segment = vi.fn<Models['segment']>();
    const big = request({}, { width: 1, height: 1 });
    await expect(createDesktopSamSelectionClient(host(segment)).segment({ ...big, source: { ...big.source, width: DESKTOP_SAM_MAX_EDGE + 1 } }, signal())).rejects.toThrow();
    expect(segment).not.toHaveBeenCalled();
  });

  it('leaves saved-method subjects to the paired worker', async () => {
    await expect(createDesktopSamSelectionClient(host(vi.fn())).segmentSubject({} as never, signal())).rejects.toThrow(/paired worker/);
  });
});
