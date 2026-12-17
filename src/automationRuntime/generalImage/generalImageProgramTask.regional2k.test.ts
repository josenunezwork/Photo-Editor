import { describe, expect, it } from 'vitest';
import { REGIONAL_1K_NATIVE_LONG_EDGE, regionalCallStepsUpTo2K } from './generalImageProgramTask';
import { REGIONAL_2K_RESERVATION_MICROS } from './imageRouteAvailability';

const auto = { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' };
function matte(width: number, height: number, box: Readonly<{ x: number; y: number; w: number; h: number }>): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = box.y; y < box.y + box.h; y++) alpha.fill(255, y * width + box.x, y * width + box.x + box.w);
  return alpha;
}

describe('regional 2K step-up for an automatic-size Gemini recipient', () => {
  const large = matte(1300, 1300, { x: 100, y: 100, w: 1100, h: 1100 });
  const small = matte(1300, 1300, { x: 500, y: 500, w: 300, h: 300 });

  it('asks for 2K only when the matte is too large for a native 1K crop and the full 2K reservation fits', () => {
    expect(regionalCallStepsUpTo2K({ imageService: auto, matte: large, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(true);
    expect(regionalCallStepsUpTo2K({ imageService: auto, matte: small, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(false);
    const edge = (long: number) => regionalCallStepsUpTo2K({ imageService: auto, matte: matte(1300, 1300, { x: 0, y: 0, w: long, h: 40 }), width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS });
    expect([edge(REGIONAL_1K_NATIVE_LONG_EDGE), edge(REGIONAL_1K_NATIVE_LONG_EDGE + 1)]).toEqual([false, true]);
  });

  it('keeps the 1K call when less than the 2K reservation remains (e.g. 160,000 left), never a partial 2K reservation', () => {
    expect(regionalCallStepsUpTo2K({ imageService: auto, matte: large, width: 1300, height: 1300, ceiling2KMicros: 160_000 })).toBe(false);
    expect(regionalCallStepsUpTo2K({ imageService: auto, matte: large, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS - 1 })).toBe(false);
  });

  it('steps up the Nano Banana 3 automatic recipient, whose revision carries the -nb3-v1 model suffix', () => {
    const nb3 = { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4-nb3-v1' };
    expect(regionalCallStepsUpTo2K({ imageService: nb3, matte: large, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(true);
    expect(regionalCallStepsUpTo2K({ imageService: nb3, matte: small, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(false);
  });

  it('never steps up a fixed-size, Lite-style or non-Gemini recipient', () => {
    for (const imageService of [
      { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-v4' },
      { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-2k-v4' },
      { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-2k-v4-nb3-v1' },
      { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4-lite-v1' },
      { provider: 'openai', executionRevision: 'openai-image-png-v5' },
      null,
    ]) expect(regionalCallStepsUpTo2K({ imageService, matte: large, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(false);
  });
});
