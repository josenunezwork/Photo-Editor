import { describe, expect, it } from 'vitest';

import { encodePixelsToBlob } from './exportEncoders';
import { type PassportRenderJob, renderPassportOutputPixels } from './passportRender';
import { PASSPORT_PPI, PASSPORT_RULES } from './passportRules';

const US = PASSPORT_RULES.us;

function job(change: Partial<PassportRenderJob>): PassportRenderJob {
  return {
    sourceOffsetX: 0,
    sourceOffsetY: 0,
    fullSourceWidth: 400,
    fullSourceHeight: 200,
    quarterTurns: 0,
    straightenDeg: 0,
    crop: { x: 0, y: 0, width: 200, height: 200 },
    widthMm: US.widthMm,
    heightMm: US.heightMm,
    ppi: PASSPORT_PPI,
    ...change,
  };
}

/** A clear picture with a red square in its top left corner. */
function redCorner() {
  const data = new Uint8Array(400 * 200 * 4);
  for (let y = 0; y < 80; y += 1) {
    for (let x = 0; x < 80; x += 1) data.set([220, 30, 30, 255], (y * 400 + x) * 4);
  }
  return { width: 400, height: 200, data };
}

describe('passport photo files', () => {
  it('writes the exact size and 300 pixels per inch into the file', async () => {
    const photo = await renderPassportOutputPixels(redCorner(), job({}));
    expect([photo.width, photo.height]).toEqual([600, 600]);
    const jpeg = new DataView(await (await encodePixelsToBlob(photo, { format: 'jpeg', quality: 0.95, resolution: PASSPORT_PPI })).arrayBuffer());
    // The first block of a JPEG names the unit (1 is an inch) and the pixels in it.
    expect([jpeg.getUint16(2), jpeg.getUint8(13), jpeg.getUint16(14)]).toEqual([0xffe0, 1, 300]);
  });

  it('turns the photo the way the window shows it, with white where it is clear', async () => {
    const turned = await renderPassportOutputPixels(redCorner(), job({ quarterTurns: 1, ppi: 100 }));
    const at = (x: number, y: number) => [...turned.data.subarray((y * turned.width + x) * 4, (y * turned.width + x) * 4 + 4)];
    expect(at(0, 0)).toEqual([255, 255, 255, 255]);
    const [red, green] = at(turned.width - 10, 10);
    expect(red).toBeGreaterThan(200);
    expect(green).toBeLessThan(50);
  });
});
