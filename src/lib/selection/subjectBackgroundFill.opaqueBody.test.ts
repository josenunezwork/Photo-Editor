import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { decontaminateSubjectForeground, frameSubjectOnBackground } from './subjectBackgroundFill';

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

  // A dark product with a gap; a dark tag hangs in the gap, and the tag has a small hole of its own. The gap takes the
  // tag and with it every pixel of the hole, and looking for the hole's first pixel then never ended. An endless loop
  // cannot be timed out from inside its own process, so the search runs in a child that is stopped.
  it('ends when a gap has taken every pixel of a smaller one inside it', async () => {
    const contents = `
      import { findEnclosedBackdrop } from '@/lib/selection/subjectBackgroundFill';
      import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
      const n = 240, gap = tagHole => {
        const rgba = new Uint8Array(n * n * 4).fill(255), subjectAlpha = new Uint8Array(n * n);
        const square = (from, to, value) => {
          for (let y = from; y < to; y += 1) for (let x = from; x < to; x += 1) rgba.fill(value, (y * n + x) * 4, (y * n + x) * 4 + 3);
        };
        for (let y = 40; y < 200; y += 1) subjectAlpha.fill(255, y * n + 40, y * n + 200);
        square(40, 200, 40); square(80, 160, 255); square(113, 127, 40);
        if (tagHole) square(117, 122, 255);
        const sweep = estimateStudioSweepField({ width: n, height: n, data: rgba });
        return findEnclosedBackdrop({ width: n, height: n, rgba, subjectAlpha, sweep, reach: 3 });
      };
      const plain = gap(false), holed = gap(true);
      console.log(JSON.stringify({ opened: plain.filter(Boolean).length, same: holed.every((v, i) => v === plain[i]) }));`;
    const bundle = await build({ stdin: { contents, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' });
    const search = promisify(execFile)(process.execPath, ['--input-type=module', '-'], { timeout: 10_000 });
    search.child.stdin!.end(bundle.outputFiles[0]!.text);
    const { opened, same } = JSON.parse((await search).stdout) as { opened: number; same: boolean };
    expect(opened).toBeGreaterThanOrEqual(80 * 80);
    expect(same).toBe(true);
  }, 20_000);
});
