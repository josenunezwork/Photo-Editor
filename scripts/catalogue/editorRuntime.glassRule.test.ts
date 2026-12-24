import { describe, expect, it } from 'vitest';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { decontaminateSubjectForeground, frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { LOCAL_METHOD_PIXEL_OPTIONS } from '@/lib/automation/generalImage/methodLocalPixels';
import { PREPARE_FRAME_OPTIONS, prepareRenderHolds } from './editorRuntime';

// Synthetic scenes only (no photos): a product on a studio sweep, rendered with the options every Prepare render passes.
const W = 320, H = 400, WHITE = [255, 255, 255] as const;
const inside = (x: number, y: number) => Math.abs(x - 160) <= 55 && y >= 70 && y <= 330;
const sweepAt = (base: number, y: number) => base - 5 + Math.round(10 * (y / H));

function scene(pixel: (x: number, y: number, sweep: number) => readonly [number, number, number] | null) {
  const rgba = new Uint8Array(W * H * 4), subjectAlpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x, s = sweepAt(246, y), v = inside(x, y) ? pixel(x, y, s) : null;
    rgba.set(v ?? [s, s, s - 2], i * 4); rgba[i * 4 + 3] = 255;
    subjectAlpha[i] = inside(x, y) ? 255 : 0;
  }
  return { width: W, height: H, rgba, subjectAlpha, sweep: estimateStudioSweepField({ width: W, height: H, data: rgba }), background: WHITE };
}

/** Body pixels (well inside the outline, optionally only where `where` holds) the step moved by `levels` or more. */
function moved(foreground: Uint8Array, rgba: Uint8Array, where: (x: number, y: number) => boolean = () => true, levels = 16) {
  let count = 0, body = 0;
  for (let y = 90; y <= 310; y += 1) for (let x = 120; x <= 200; x += 1) {
    if (!where(x, y)) continue;
    const p = (y * W + x) * 4;
    body += 1;
    if ([0, 1, 2].some((c) => Math.abs(foreground[p + c]! - rgba[p + c]!) >= levels)) count += 1;
  }
  return { count, body };
}

describe('Prepare renders with the glass-only-when-recognised rule', () => {
  it('passes the option the Method passes', () => {
    expect(PREPARE_FRAME_OPTIONS).toEqual(LOCAL_METHOD_PIXEL_OPTIONS);
  });

  it('keeps a pale opaque product (sRGB 236 on a 246 sweep): 0 body pixels moved, where the old rule whitened them', () => {
    const input = scene((_x, _y, s) => [s - 10, s - 10, s - 12]);
    expect(input.sweep).not.toBeNull();
    const before = moved(decontaminateSubjectForeground(input).foreground, input.rgba);
    const prepared = decontaminateSubjectForeground({ ...input, ...PREPARE_FRAME_OPTIONS });
    const after = moved(prepared.foreground, input.rgba);
    console.info(`pale opaque body: ${before.count}/${before.body} moved without the option, ${after.count}/${after.body} with it`);
    expect(before.count).toBeGreaterThan(before.body / 2);
    expect(after.count).toBe(0);
    const framed = frameSubjectOnBackground({ ...input, shadow: 'none', targetSize: { width: 400, height: 400 }, ...PREPARE_FRAME_OPTIONS }, false);
    expect(framed.bodyAltered).toBeUndefined();
    expect(prepareRenderHolds([], framed)).toEqual([]);
  });

  it('still clears backdrop seen through a mug handle gap to within 3 levels of the new background', () => {
    const gap = (x: number, y: number) => Math.abs(x - 160) <= 22 && Math.abs(y - 200) <= 40;
    const input = scene((x, y, s) => gap(x, y) ? [s, s, s - 2] : [200, 96, 50]);
    const out = decontaminateSubjectForeground({ ...input, ...PREPARE_FRAME_OPTIONS });
    let gapPixels = 0, far = 0;
    for (let y = 165; y <= 235; y += 1) for (let x = 143; x <= 177; x += 1) {
      const p = (y * W + x) * 4;
      gapPixels += 1;
      if ([0, 1, 2].some((c) => 255 - out.foreground[p + c]! > 3)) far += 1;
    }
    console.info(`mug gap: ${far}/${gapPixels} pixels more than 3 levels from the new background`);
    expect(far).toBe(0);
    expect(out.bodyAltered).toBeUndefined();
    const body = (100 * W + 160) * 4;
    expect([...out.foreground.slice(body, body + 3)]).toEqual([200, 96, 50]);
  });

  it('still normalises a clear bottle whose rim encloses the backdrop, and a recognised one exactly as before', () => {
    // Backdrop seen through glass, a little darker and greyer than the sweep, inside a dark refractive rim and cap.
    const rim = (x: number, y: number) => Math.abs(x - 160) >= 50 || y <= 75 || y >= 325;
    const cap = (_x: number, y: number) => y <= 110;
    const input = scene((x, y, s) => rim(x, y) || cap(x, y) ? [90, 96, 104] : [s - 6, s - 6, s - 7]);
    const glass = (x: number, y: number) => !rim(x, y) && !cap(x, y);
    // The sweep is near white, so normalising to white moves glass only a few levels: count moves of 4 or more.
    const before = moved(decontaminateSubjectForeground(input).foreground, input.rgba, glass, 4);
    const prepared = decontaminateSubjectForeground({ ...input, ...PREPARE_FRAME_OPTIONS });
    const after = moved(prepared.foreground, input.rgba, glass, 4);
    console.info(`clear bottle body: ${before.count}/${before.body} moved >=4 levels without the option, ${after.count}/${after.body} with it`);
    // The rim and cap ring the see-through body, so it reads as enclosed backdrop and is still cleared, with no hold.
    // (Glass with no contrasting rim cannot be told from the pale opaque product above, and is now kept as shot.)
    expect(before.count).toBe(before.body);
    expect(after.count).toBe(before.count);
    expect(prepared.bodyAltered).toBeUndefined();
    const recognised = { ...input, refractiveTrimap: true };
    const plain = decontaminateSubjectForeground(recognised), opted = decontaminateSubjectForeground({ ...recognised, ...PREPARE_FRAME_OPTIONS });
    expect(Buffer.from(opted.foreground).equals(Buffer.from(plain.foreground))).toBe(true);
    expect(opted.bodyAltered).toBeUndefined();
  });
});

describe('prepareRenderHolds', () => {
  it('adds what the render found, a changed body or old backdrop left in openings, after the outline holds', () => {
    expect(prepareRenderHolds([], {})).toEqual([]);
    expect(prepareRenderHolds(['outline-speck-sets-framing'], { bodyAltered: false })).toEqual(['outline-speck-sets-framing']);
    expect(prepareRenderHolds([], { bodyAltered: true })).toEqual(['product-body-altered']);
    expect(prepareRenderHolds(['outline-speck-sets-framing'], { bodyAltered: true }))
      .toEqual(['outline-speck-sets-framing', 'product-body-altered']);
    expect(prepareRenderHolds([], { backdropInOpenings: 30 })).toEqual(['background-residual']);
  });
});
