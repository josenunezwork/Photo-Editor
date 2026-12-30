import { beforeEach, expect, it, vi } from 'vitest';

import type { PlatformHost } from '@/lib/platform/host/platformHost';
import { createBlankDocument } from '@/model/Document';

const W = 40, H = 30;
const reads = vi.hoisted(() => ({ count: 0 }));
vi.mock('./area/askAreaPhotoRead', () => ({ readAskAreaPhoto: async () => { reads.count += 1; return { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4) }; } }));
const { findOnPhoto, standsInPhoto } = await import('./namedThingOnPhoto');
const { getPlatformHost, installPlatformHost } = await import('@/lib/platform/host/platformHost');

const box = (share: number) => { const alpha = new Uint8Array(W * H); alpha.fill(255, 0, Math.round(W * H * share)); return alpha; };
const segment = vi.fn();
const host = (available = ['sam31']) => ({ ...getPlatformHost(), models: { status: async () => ({ ok: true, value: { available } }), segment } }) as unknown as PlatformHost;
const answers = (share: number, sure = .95) => ({ ok: true, value: { width: W, height: H, alpha: box(share), named: [{ alpha: box(share), score: sure }] } });
const photo = createBlankDocument(W, H, 'Photo'), signal = new AbortController().signal, looking = vi.fn();

beforeEach(() => { segment.mockReset(); looking.mockClear(); reads.count = 0; });

it('asks for the click where the Mac app is older and knows no names, refuses, or has no finder', async () => {
  segment.mockResolvedValueOnce({ ok: true, value: { width: W, height: H, alpha: box(.1) } });
  expect(await findOnPhoto(photo, 'the spoon', false, signal, looking, host())).toBeNull();
  segment.mockResolvedValue({ ok: false, code: 'invalid' });
  expect(await findOnPhoto(photo, 'the spoon', false, signal, looking, host())).toBeNull();
  segment.mockClear(); looking.mockClear();
  expect(await findOnPhoto(photo, 'the spoon', false, signal, looking, host([]))).toBeNull();
  expect(segment).not.toHaveBeenCalled();
  expect(looking).not.toHaveBeenCalled();
});

it('takes a thing that is nearly all of the photo for the photo, and searches once for one that is not', async () => {
  const web = getPlatformHost(); installPlatformHost(host());
  try {
    segment.mockResolvedValue(answers(.95));
    expect(await standsInPhoto(photo, 'the hall', signal)).toBe(false);
    segment.mockResolvedValue(answers(.2));
    expect(await standsInPhoto(photo, 'the cushion', signal)).toBe(true);
    const before = reads.count;
    expect((await findOnPhoto(photo, 'the cushion', false, signal, looking))?.found).toBe('one');
    expect(reads.count).toBe(before);
  } finally { installPlatformHost(web); }
});
