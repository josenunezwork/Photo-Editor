import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { showsMoreThanAsked } from './markedPhotoRequest';

const SIZE = 900;
const picture = (role: 'source' | 'mask', paint: (x: number, y: number) => readonly number[]): GeneralImageAsset => {
  const rgba = new Uint8Array(SIZE * SIZE * 4);
  for (let at = 0; at < SIZE * SIZE; at += 1) rgba.set(paint(at % SIZE, Math.floor(at / SIZE)), at * 4);
  return { id: role, name: role, role, ...encodeGeneralImagePixels(SIZE, SIZE, rgba)! };
};
const maskOf = (side: number) => picture('mask', (x, y) => Math.max(Math.abs(x - SIZE / 2), Math.abs(y - SIZE / 2)) < side / 2 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
const source = picture('source', (x, y) => [x * 255 / SIZE, y * 255 / SIZE, 0, 255]), small = maskOf(120), large = maskOf(850);
const request = (mask: GeneralImageAsset): GeneralImageServiceRequest => ({
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Change it', source, mask, maxCostMicros: 500_000,
  imageService: { provider: 'openai', model: 'image', maxCostMicrosPerCall: 500_000, executionRevision: 'openai-image-reference-png-v5' },
});
const asked = (mask: GeneralImageAsset): GeneralImageServiceRequest => ({ ...request(mask), markedPhotoShare: 1 });
const outbound = (mask: GeneralImageAsset): GeneralImageServiceRequest => ({ ...request(mask), markedPhoto: { share: 1, photo: source, transform: null } });

describe('a mask the worker changed', () => {
  it('stops a call that would now show the whole photo where the page planned a crop', () => {
    expect(showsMoreThanAsked(asked(small), outbound(large), small)).toBe(true);
  });
  it('lets a call go that is still a crop, that the page already asked about, or that marks nothing', () => {
    expect(showsMoreThanAsked(asked(small), outbound(maskOf(100)), small)).toBe(false);
    expect(showsMoreThanAsked(asked(large), outbound(maskOf(840)), large)).toBe(false);
    expect(showsMoreThanAsked(asked(small), outbound(small), small)).toBe(false);
    expect(showsMoreThanAsked(request(small), request(large), small)).toBe(false);
  });
});
