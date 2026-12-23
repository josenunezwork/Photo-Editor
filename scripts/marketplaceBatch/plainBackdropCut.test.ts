import { describe, expect, it } from 'vitest';

import { cutDoubt, cutUsable, measureCut } from './cutConfidence';
import { plainCuts } from './plainBackdropCut';
import { segmentSource, type Raster } from './segmentation';

const W = 480, H = 400;

/** A mug with a handle on a backdrop lit from one corner, too uneven to cut out by color alone. */
function mug(scene: (x: number, y: number) => readonly number[] | null = () => null): { source: Raster; body: Uint8Array } {
  const rgba = new Uint8Array(W * H * 4), body = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ring = Math.hypot(x - 300, y - 200), light = 225 - 70 * Math.hypot(x, y) / Math.hypot(W, H);
    const on = (x > 160 && x < 290 && y > 110 && y < 300) || (x >= 285 && ring > 38 && ring < 58);
    body[y * W + x] = on ? 255 : 0;
    const color = on ? [40 + (x * 3) % 40, 70, 130 + (y % 9)] : scene(x, y) ?? [light, light - 4, light - 10];
    rgba.set([...color.map(Math.round), 255], (y * W + x) * 4);
  }
  return { source: { width: W, height: H, rgba }, body };
}

async function firstCut(source: Raster) {
  const coarse = await segmentSource({ source, alphaMask: null, stem: 'mug', sourceDigest: '0', maskDir: null, cacheDir: '', sam: 'none', textPrompt: '', ports: {}, samLock: work => work() });
  expect(coarse.route).toBe('source-retained');
  return plainCuts(source, coarse, {}).first().coarse;
}

describe('cutting a product off a plain backdrop', () => {
  it('cuts it off an unevenly lit one, leaves the handle open, keeps the product\'s pixels, and asks for a look', async () => {
    const { source, body } = mug(), cut = await firstCut(source);
    expect(cut).toMatchObject({ route: 'edge-bounded-backdrop', status: 'uncertain', reason: 'only one way of cutting it out worked' });
    expect(cut.mask![200 * W + 310]).toBe(0);
    let wrong = 0, changed = 0;
    for (let i = 0; i < body.length; i++) {
      wrong += +((cut.mask![i]! >= 128) !== (body[i] === 255));
      if (cut.mask![i] === 255) changed += +[0, 1, 2].some(c => cut.local!.foreground[i * 4 + c] !== source.rgba[i * 4 + c]);
    }
    expect(wrong).toBeLessThan(400);
    expect(changed).toBe(0);
  });

  it('never trusts a cutout that lost a part, and leaves a room uncut', async () => {
    const { source, body } = mug();
    const lost = Uint8Array.from(body, (value, i) => i % W >= 290 ? 0 : value);
    expect(cutUsable(measureCut(source, body))).toBe(true);
    expect(cutUsable(measureCut(source, lost))).toBe(false);
    // A pale lid, one shade off the backdrop: its cutout may be shown, never passed.
    const pale = mug((x, y) => x > 170 && x < 280 && y > 80 && y <= 110 ? [236, 232, 226] : null);
    expect(cutDoubt(measureCut(pale.source, pale.body))).toEqual(expect.any(String));
    const room = mug((x, y) => y > 290 ? [120 + (x * 7 + y * 13) % 60, 80 + (x * 5) % 40, 50] : x < 90 ? [70, 110, 60 + (y * 3) % 50] : null);
    expect((await firstCut(room.source)).route).toBe('source-retained');
  });

  it('asks for a look at a transparent PNG cut off by its frame, or with backdrop left in a hole', () => {
    const { source, body } = mug(), judge = (rgba: Uint8Array, mask: Uint8Array) =>
      plainCuts({ ...source, rgba }, { route: 'alpha-input', mask, status: 'ok', reason: null, notes: [] }, {}).first().coarse;
    expect(judge(source.rgba, body)).toMatchObject({ status: 'ok', reason: null });
    const cutOff = body.slice(); cutOff[(H - 1) * W + 200] = 255;
    expect(judge(source.rgba, cutOff)).toMatchObject({ status: 'uncertain', reason: 'the cutout touches the edge of the photo' });
    const filled = body.slice(), left = source.rgba.slice();
    for (let i = 0; i < filled.length; i++) if (Math.hypot(i % W - 300, Math.floor(i / W) - 200) <= 38 && !body[i]) { filled[i] = 255; left.set([229, 226, 226, 255], i * 4); }
    expect(judge(left, filled).status).toBe('uncertain');
  });
});
