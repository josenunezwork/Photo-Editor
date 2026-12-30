import { expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ given: null as { width: number; height: number; rgba: Uint8Array } | null }));
vi.mock('@/ui/canvas/segmentation-lazy/desktopNativeSegmentation', () => ({ nativeSegment: (_model: string, input: NonNullable<typeof fake.given>) => { fake.given = input; return Promise.resolve({ width: 1024, height: 1024, alpha: new Uint8Array(1024 * 1024).fill(7) }); } }));

import { ObjectSegmentationPort } from '@/lib/segmentation/objectSegmentationPort';

import { nativeFinders } from './setCutters';

it('hands the model of the shell the very colors that the worker of a set asked about', async () => {
  const rgba = Uint8Array.from({ length: 1024 * 1024 * 4 }, (_, p) => (p % 4 === 3 ? 255 : (p * 7) % 256)), one = nativeFinders().connect(() => undefined);
  const found = await new ObjectSegmentationPort(one.port).model().segmentObject({ width: 1024, height: 1024, rgba });
  one.disconnect();
  expect([found.alpha[0], fake.given!.width, Buffer.compare(fake.given!.rgba, rgba)]).toEqual([7, 1024, 0]);
});
