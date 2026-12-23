import { runInThisContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { decontaminateSubjectForeground } from './subjectBackgroundFill';

const W = 320, H = 400, DARK = [47, 72, 88] as const;
const at = (x: number, y: number) => y * W + x;
const box = (x0: number, y0: number, w: number, h: number) => (x: number, y: number) => x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;
type Result = ReturnType<typeof decontaminateSubjectForeground>;
const host = globalThis as { takenPatchRender?: () => Result };
afterEach(() => { delete host.takenPatchRender; });

/** A dark cabinet (x 60-259, y 60-339) from white onto dark, stopped from outside: a loop without end fails here instead of hanging the run. */
function render(paint: (x: number, y: number) => number | null) {
  const rgba = new Uint8Array(W * H * 4).fill(255), subjectAlpha = new Uint8Array(W * H);
  for (let y = 60; y < 340; y += 1) for (let x = 60; x < 260; x += 1) {
    const grey = paint(x, y) ?? 60;
    subjectAlpha[at(x, y)] = 255;
    rgba.set([grey, grey, grey], at(x, y) * 4);
  }
  const sweep = estimateStudioSweepField({ width: W, height: H, data: rgba });
  expect(sweep).not.toBeNull();
  host.takenPatchRender = () => decontaminateSubjectForeground({ width: W, height: H, rgba, subjectAlpha, background: DARK, sweep, glassBodyOnlyWhenRecognised: true });
  const out = runInThisContext('takenPatchRender()', { timeout: 2000 }) as Result;
  return { ...out, shows: (x: number, y: number) => DARK.map((v, c) => Math.round(out.foreground[at(x, y) * 4 + c]! * out.alpha[at(x, y)]! + (1 - out.alpha[at(x, y)]!) * v)) };
}

// The label is of the backdrop's colour and larger than any plate, and its letter too small beside it to tell it from a gap with dust in it.
describe('a letter with a hole in it, on a label of the backdrop\'s colour', () => {
  const label = box(80, 80, 130, 130);

  it('ends, keeps the label and the letter, and counts them for a person to check', () => {
    const letter = box(130, 130, 21, 21), hole = box(137, 137, 7, 7);
    const out = render((x, y) => hole(x, y) ? 255 : letter(x, y) ? null : label(x, y) ? 255 : null);
    expect([out.shows(90, 90), out.shows(132, 132), out.shows(140, 140)]).toEqual([[255, 255, 255], [60, 60, 60], [255, 255, 255]]);
    expect(out.backdropAtEdge!).toBeGreaterThan(100);
  });

  it('does not make the hole a fleck of the product, so a small gap elsewhere still opens', () => {
    const letter = box(128, 128, 18, 32), soft = box(133, 133, 8, 22), hole = box(135, 135, 4, 18);
    const gap = (x: number, y: number) => (x - 150) ** 2 + (y - 280) ** 2 < 81;
    const out = render((x, y) => hole(x, y) || gap(x, y) ? 255 : soft(x, y) ? 235 : letter(x, y) ? null : label(x, y) ? 255 : null);
    expect(out.shows(150, 280)).toEqual([...DARK]);
    expect(out.shows(137, 145)).toEqual([255, 255, 255]);
  });
});
