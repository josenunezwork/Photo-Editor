import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { decontaminateSubjectForeground, findEnclosedBackdrop, frameSubjectOnBackground } from './subjectBackgroundFill';

// A reconstruction of the released defect, with no photo: a pale ribbed vase on a studio sweep of nearly its own
// colour. The body's lighter ribs sit within the sweep's tolerance of the backdrop, which is what read as clear glass.
const W = 320, H = 400;
const inside = (x: number, y: number) => Math.abs(x - 160) <= 55 && y >= 70 && y <= 330;

function scene() {
  const rgba = new Uint8Array(W * H * 4), subjectAlpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x, sweep = 226 + Math.round(10 * (y / H));
    // Ribs: bands that alternate between the backdrop's own tone and a little darker.
    const rib = Math.floor(x / 9) % 2 ? sweep - 3 : sweep - 28;
    const v = inside(x, y) ? rib : sweep;
    rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v - 2; rgba[i * 4 + 3] = 255;
    subjectAlpha[i] = inside(x, y) ? 255 : 0;
  }
  return { rgba, subjectAlpha, sweep: estimateStudioSweepField({ width: W, height: H, data: rgba }) };
}

function bodyChanged(foreground: Uint8Array, rgba: Uint8Array): number {
  let changed = 0, body = 0;
  for (let y = 90; y <= 310; y += 1) for (let x = 120; x <= 200; x += 1) {
    const p = (y * W + x) * 4;
    body += 1;
    if (Math.abs(foreground[p]! - rgba[p]!) >= 16) changed += 1;
  }
  return changed / body;
}

describe('an opaque product the colour of its backdrop', () => {
  it('has a sweep model to be confused with', () => { expect(scene().sweep).not.toBeNull(); });

  it('keeps its body when the look runner asks for glass only where glass was recognised', () => {
    const { rgba, subjectAlpha, sweep } = scene();
    const fixed = decontaminateSubjectForeground({ width: W, height: H, rgba, subjectAlpha, sweep, glassBodyOnlyWhenRecognised: true });
    expect(bodyChanged(fixed.foreground, rgba)).toBe(0);
    expect(fixed.bodyAltered).toBeUndefined();
  });

  it('is repainted as backdrop without that option: the defect other callers still pin', () => {
    const { rgba, subjectAlpha, sweep } = scene();
    const old = decontaminateSubjectForeground({ width: W, height: H, rgba, subjectAlpha, sweep });
    expect(bodyChanged(old.foreground, rgba)).toBeGreaterThan(0.2);
  });

  it('carries the guard through the framed render, and recognised glass does not trip it', () => {
    const { rgba, subjectAlpha, sweep } = scene();
    const base = { width: W, height: H, rgba, subjectAlpha, sweep, targetSize: { width: 400, height: 400 }, glassBodyOnlyWhenRecognised: true };
    expect(frameSubjectOnBackground(base, false).bodyAltered).toBeUndefined();
    expect(frameSubjectOnBackground({ ...base, refractiveTrimap: true }, false).bodyAltered).toBeUndefined();
  });
});

// The other half of the same step: backdrop seen through a gap the outline closed over (a mug's handle) must still
// be cleared. It matches the backdrop closely and is ringed by product that plainly does not.
describe('backdrop enclosed by a product of another colour', () => {
  const hole = (x: number, y: number) => Math.abs(x - 160) <= 22 && Math.abs(y - 200) <= 40;
  function mug() {
    const rgba = new Uint8Array(W * H * 4), subjectAlpha = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = y * W + x, sweep = 206 + Math.round(10 * (y / H)), body = inside(x, y) && !hole(x, y);
      rgba[i * 4] = body ? 200 : sweep; rgba[i * 4 + 1] = body ? 96 : sweep; rgba[i * 4 + 2] = body ? 50 : sweep - 2; rgba[i * 4 + 3] = 255;
      subjectAlpha[i] = inside(x, y) ? 255 : 0;
    }
    return { rgba, subjectAlpha, sweep: estimateStudioSweepField({ width: W, height: H, data: rgba }) };
  }

  it('is cleared to the new background, the body is kept, and the guard stays quiet', () => {
    const { rgba, subjectAlpha, sweep } = mug();
    expect(sweep).not.toBeNull();
    const out = decontaminateSubjectForeground({ width: W, height: H, rgba, subjectAlpha, sweep, glassBodyOnlyWhenRecognised: true });
    const centre = (200 * W + 160) * 4, body = (100 * W + 160) * 4;
    expect(rgba[centre]!).toBeLessThan(215);
    expect(out.foreground[centre]!).toBeGreaterThanOrEqual(250);
    expect([...out.foreground.slice(body, body + 3)]).toEqual([200, 96, 50]);
    expect(out.bodyAltered).toBeUndefined();
  });

  // A dark product with two openings and a dark mark in each, one with a small hole, and a third opening with nothing in it. An
  // opening takes its mark and with it every pixel of the hole, and looking for the hole's first pixel then never ended. The two
  // may be gaps with tags in them, or a 1 and an 8 on two stickers: both are kept, and hold the photo wherever their old backdrop
  // would show, light grey on white and a faint tint included. An endless loop cannot be timed out from inside its own process,
  // so the renders run in a child that is stopped.
  it('ends when an opening has taken a smaller one whole, and neither erases marks in openings nor passes old backdrop there', async () => {
    const contents = `
      import { decontaminateSubjectForeground, frameSubjectOnBackground, measureBackdropAtEdge } from '@/lib/selection/subjectBackgroundFill';
      import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
      const n = 240, render = (hole, back, background, toneLuts) => {
        const rgba = new Uint8Array(n * n * 4).fill(255), subjectAlpha = new Uint8Array(n * n);
        const square = (left, top, side, value) => {
          for (let y = top; y < top + side; y += 1) for (let x = left; x < left + side; x += 1) rgba.fill(value, (y * n + x) * 4, (y * n + x) * 4 + 3);
        };
        square(0, 0, n, back);
        for (let y = 40; y < 200; y += 1) subjectAlpha.fill(255, y * n + 40, y * n + 200);
        square(40, 40, 160, 40);
        for (const left of [52, 128]) { square(left, 90, 60, back); square(left + 23, 113, 14, 40); }
        square(105, 160, 30, back);
        if (hole) square(156, 117, 5, back);
        const input = { width: n, height: n, rgba, subjectAlpha, sweep: estimateStudioSweepField({ width: n, height: n, data: rgba }), background, toneLuts, glassBodyOnlyWhenRecognised: true };
        const out = decontaminateSubjectForeground(input), framed = frameSubjectOnBackground({ ...input, targetSize: { width: 200, height: 200 } });
        let kept = 0, opened = 0;
        for (const left of [52, 128]) for (let y = 90; y < 150; y += 1) for (let i = y * n + left; i < y * n + left + 60; i += 1) {
          if (out.alpha[i] === 1 && out.foreground[i * 4] === rgba[i * 4]) kept += 1;
        }
        for (let y = 160; y < 190; y += 1) for (let i = y * n + 105; i < y * n + 135; i += 1) if (out.alpha[i] === 0) opened += 1;
        return { kept, opened, leftover: Math.round(out.backdropAtEdge ?? 0), draft: Math.round(measureBackdropAtEdge(input)), prepare: Math.round(framed.backdropInOpenings ?? 0) };
      };
      const dark = [47, 72, 88], white = [255, 255, 255], darker = Uint8Array.from({ length: 256 }, (_, v) => Math.max(0, v - 15));
      console.log(JSON.stringify({ plain: render(false, 255, dark), holed: render(true, 255, dark), grey: render(true, 225, white),
        tint: render(true, 240, [234, 246, 234]), same: render(true, 255, white), toned: render(true, 255, white, [darker, darker, darker]) }));`;
    const bundle = await build({ stdin: { contents, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' });
    const child = promisify(execFile)(process.execPath, ['--input-type=module', '-'], { timeout: 10_000 });
    child.child.stdin!.end(bundle.outputFiles[0]!.text);
    const left = (levels: number) => ({ leftover: levels, draft: levels, prepare: levels }), faces = 2 * 60 * 60, empty = 30 * 30;
    const out = JSON.parse((await child).stdout) as Record<'plain' | 'holed' | 'grey' | 'tint' | 'same' | 'toned', unknown>;
    expect(out.plain).toEqual({ kept: 0, opened: empty, ...left(0) });
    expect(out.holed).toEqual({ kept: faces, opened: empty, ...left(202) });
    expect(out.grey).toEqual({ kept: faces, opened: empty, ...left(29) });
    expect(out.tint).toMatchObject({ kept: faces, ...left(21) });
    expect(out.same).toEqual({ kept: faces, opened: 0, ...left(0) });
    expect(out.toned).toMatchObject(left(15));
  }, 20_000);

  // A gap reads the pale tag in it together with the tag's tiny hole, then takes both. The hole's 20 pixels still count among
  // the bright flecks: they put 31 flecks over the limit, so no small gap is opened. Passing the hole over would open them.
  it('still counts a hole among the flecks after the gap around it took it, if it was read before', () => {
    const n = 700, opened = (flecks: number) => {
      const rgba = new Uint8Array(n * n * 4).fill(255), pixels = new Uint32Array(rgba.buffer), subjectAlpha = new Uint8Array(n * n);
      const rect = (x: number, y: number, w: number, h: number, v: number) => {
        for (let row = y; row < y + h; row += 1) pixels.fill(0xff000000 + v * 0x010101, row * n + x, row * n + x + w);
      };
      for (let y = 40; y < 660; y += 1) subjectAlpha.fill(255, y * n + 40, y * n + 660);
      rect(40, 40, 620, 620, 40);
      rect(100, 100, 60, 60, 255); rect(123, 123, 14, 14, 195); rect(123, 127, 14, 6, 241); rect(125, 129, 10, 2, 255);
      for (let k = 0; k < flecks; k += 1) { const x = 60 + (k % 20) * 28, y = 250 + Math.floor(k / 20) * 14; rect(x, y, 16, 5, 241); rect(x + 2, y + 2, 12, 1, 255); }
      const sweep = estimateStudioSweepField({ width: n, height: n, data: rgba })!;
      return findEnclosedBackdrop({ width: n, height: n, rgba, subjectAlpha, sweep, reach: 3 });
    };
    expect(opened(30)?.[130 * n + 105]).toBeGreaterThan(0);
    expect(opened(31)).toBeNull();
  });
});
