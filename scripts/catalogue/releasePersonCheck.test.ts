import { describe, expect, it, vi } from 'vitest';
import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import { bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import { LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';
import { readReleasePerson, releasePersonHoldReason, samSeesPersonOrAnimal, type ReleasePersonPorts } from './releasePersonCheck';

const SIZE = 64;
const source = { width: SIZE, height: SIZE, rgba: new Uint8Array(SIZE * SIZE * 4).fill(255) };
/** A square mask on the 64x64 grid (the working grid equals the source below 768 px). */
function square(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(SIZE * SIZE);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[y * SIZE + x] = 255;
  return mask;
}
const product = square(16, 16, 48, 48);
function ports(people: Uint8Array | null, sam?: boolean | null | 'throws', object = true) {
  const segmentPeople = vi.fn(async () => people);
  const segmentObject = vi.fn(async () => ({ width: SIZE, height: SIZE, alpha: product }));
  const samSeesPerson = vi.fn(async () => { if (sam === 'throws') throw new Error('sam down'); return sam ?? null; });
  const built: ReleasePersonPorts = { segmentPeople, ...(object ? { segmentObject } : {}), ...(sam !== undefined ? { samSeesPerson } : {}) };
  return { built, segmentPeople, segmentObject, samSeesPerson };
}

describe('release person check', () => {
  it('leaves a photo with no person mask untouched and loads nothing else', async () => {
    for (const people of [null, new Uint8Array(SIZE * SIZE)]) {
      const stub = ports(people, false);
      expect(await readReleasePerson(source, stub.built)).toEqual({ verdict: 'clear' });
      expect(stub.segmentPeople).toHaveBeenCalledTimes(1);
      expect(stub.segmentObject).not.toHaveBeenCalled();
      expect(stub.samSeesPerson).not.toHaveBeenCalled();
    }
  });
  it('sets aside a person mask lying on the product when SAM 3.1 confidently sees no person', async () => {
    const stub = ports(square(20, 20, 44, 44), false);
    const reading = await readReleasePerson(source, stub.built);
    expect(reading).toMatchObject({ verdict: 'set-aside', samSeesPerson: false });
    expect(stub.samSeesPerson).toHaveBeenCalledTimes(1);
    expect(releasePersonHoldReason(reading)).toBeNull();
  });
  it('holds a person on the product when SAM sees one, cannot say, fails or is not installed, without the object model', async () => {
    for (const sam of [true, null, 'throws', undefined] as const) {
      const stub = ports(square(20, 20, 44, 44), sam);
      const reading = await readReleasePerson(source, stub.built);
      expect(reading.verdict, String(sam)).toBe('person');
      expect(releasePersonHoldReason(reading)).toBe(LIFESTYLE_SOURCE_HOLD);
      expect(stub.segmentObject).not.toHaveBeenCalled();
    }
  });
  it('holds a person beside the product even when SAM sees none (a hand holding a mug)', async () => {
    const stub = ports(square(0, 0, 30, 64), false);
    expect(await readReleasePerson(source, stub.built)).toMatchObject({ verdict: 'person', samSeesPerson: false });
    expect(stub.segmentObject).toHaveBeenCalledTimes(1);
  });
  it('sets aside a speck off the product only when SAM confidently sees no person', async () => {
    const speck = square(0, 0, 4, 4); // 16 of 4096 pixels: 0.4% of the frame, beside the product
    const stub = ports(speck, false);
    expect(await readReleasePerson(source, stub.built)).toMatchObject({ verdict: 'set-aside', samSeesPerson: false });
    expect(stub.segmentObject).not.toHaveBeenCalled();
    for (const sam of [true, null, undefined] as const) expect((await readReleasePerson(source, ports(speck, sam).built)).verdict).toBe('person');
    // A small hand beside the product (above the speck share) is still held.
    expect((await readReleasePerson(source, ports(square(0, 0, 8, 8), false).built)).verdict).toBe('person');
  });
  it('holds a person mask when the object model is off (no product to measure it against)', async () => {
    const stub = ports(square(20, 20, 44, 44), false, false);
    expect(await readReleasePerson(source, stub.built)).toMatchObject({ verdict: 'person' });
    expect(stub.samSeesPerson).not.toHaveBeenCalled();
  });
  it('holds a photo the check could not read', () => {
    expect(releasePersonHoldReason({ verdict: 'unavailable', error: 'x' })).toBe('person-check-unavailable');
    expect(releasePersonHoldReason(undefined)).toBeNull();
  });
});

describe('SAM 3.1 person or animal question', () => {
  const answer = (masks: { mask: Uint8Array; score: number }[]) => ({ masks: masks.map(entry => ({ alpha8Base64: bytesToBase64(entry.mask), score: entry.score })) });
  const port = (byNoun: Record<string, ReturnType<typeof answer>>) => {
    const segment = vi.fn(async (request: { text?: string }) => byNoun[request.text ?? ''] ?? answer([]));
    return { segment, port: { segment } as unknown as MethodSamPort };
  };
  it('answers true only for a confident person or animal, false when it finds neither', async () => {
    const big = square(0, 0, 32, 32);
    const yes = port({ animal: answer([{ mask: big, score: 0.9 }]) });
    expect(await samSeesPersonOrAnimal(yes.port, source)).toBe(true);
    expect(yes.segment.mock.calls.map(([request]) => request.text)).toEqual(['person', 'animal']);
    expect(await samSeesPersonOrAnimal(port({ person: answer([{ mask: big, score: 0.3 }]) }).port, source)).toBe(false);
    expect(await samSeesPersonOrAnimal(port({}).port, source)).toBe(false);
  });
  it('cannot say when SAM fails', async () => {
    const failing = { segment: async () => { throw new Error('child exited'); } } as unknown as MethodSamPort;
    expect(await samSeesPersonOrAnimal(failing, source)).toBeNull();
  });
});
