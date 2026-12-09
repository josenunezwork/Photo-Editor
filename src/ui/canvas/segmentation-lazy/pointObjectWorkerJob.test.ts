import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickObjectAtPoint } from '@/ui/automation/agentRun/creative/partner/area/askAreaSegmentation';
import { admitPointObjectSample, isolatePointForAsk, resetPointObjectSampleForTests } from './pointObjectWorkerJob';

afterEach(() => resetPointObjectSampleForTests());

/** A product photo in miniature: a red box with a pale label on a grey backdrop. */
function productPhoto(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const box = x >= 50 && x < 130 && y >= 30 && y < 110;
      const label = x >= 70 && x < 110 && y >= 55 && y < 85;
      const rgb = label ? [240, 236, 226] : box ? [196, 40, 36] : [128, 128, 132];
      data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * width + x) * 4);
    }
  }
  return data;
}

function boxMatte(width: number, height: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = 30; y < 110; y += 1) alpha.fill(255, y * width + 50, y * width + 130);
  return alpha;
}

describe('the worker pick is the page pick', () => {
  const width = 180, height = 140;
  const cases = [
    { name: 'the whole object', docX: 60, docY: 40, preferWholeSubject: false },
    { name: 'a detail inside it', docX: 90, docY: 70, preferWholeSubject: false },
    { name: 'the backdrop', docX: 10, docY: 10, preferWholeSubject: false },
    { name: 'a subject confirmation', docX: 60, docY: 40, preferWholeSubject: true },
  ];
  it.each(cases)('returns the same mask, value for value, for $name', async ({ docX, docY, preferWholeSubject }) => {
    const data = productPhoto(width, height);
    const computeCutout = vi.fn(async () => ({ alpha: boxMatte(width, height), method: 'contrast' as const }));
    const page = await pickObjectAtPoint({
      sample: { width, height, data: data.slice() }, docWidth: width, docHeight: height, docX, docY,
      documentId: 'photo', signal: new AbortController().signal, computeCutout,
      ...(preferWholeSubject ? { onFallbackRefused: () => undefined } : {}),
    });
    const worker = await isolatePointForAsk({
      sample: { width, height, data: data.slice() }, docWidth: width, docHeight: height, docX, docY,
      documentId: 'photo', preferWholeSubject, excludePeople: false,
    }, new AbortController().signal, computeCutout);
    expect(page).not.toBeNull();
    expect(worker.fellBack).toBe(false);
    expect(Array.from(worker.mask!)).toEqual(Array.from(page!));
  });

  it('reports a click that found nothing, so the page refuses or keeps the same rough spot', async () => {
    const flat = new Uint8Array(width * height * 4).fill(200);
    const noCutout = async () => null;
    const input = { docWidth: width, docHeight: height, docX: 90, docY: 70, documentId: 'flat', excludePeople: false };
    const spot = await isolatePointForAsk({ ...input, sample: { width, height, data: flat }, preferWholeSubject: false },
      new AbortController().signal, noCutout);
    const pageSpot = await pickObjectAtPoint({ ...input, sample: { width, height, data: flat }, signal: new AbortController().signal, computeCutout: noCutout });
    expect(spot.fellBack).toBe(true);
    expect(Array.from(spot.mask!)).toEqual(Array.from(pageSpot!));
  });
});

describe('the pixels the worker holds', () => {
  const job = {
    sampleKey: 'photo:1:1024', docWidth: 2, docHeight: 1, docX: 0, docY: 0, documentId: 'photo',
    preferWholeSubject: false, excludePeople: false,
  };
  it('keeps one photo revision and answers only for its key', () => {
    const sample = { width: 2, height: 1, data: new Uint8Array(8) };
    expect(admitPointObjectSample({ ...job, sample: null })).toBeNull();
    expect(admitPointObjectSample({ ...job, sample })).toBe(sample);
    expect(admitPointObjectSample({ ...job, sample: null })).toBe(sample);
    expect(admitPointObjectSample({ ...job, sampleKey: 'photo:2:1024', sample: null })).toBeNull();
  });
});
