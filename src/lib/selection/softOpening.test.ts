import { expect, it } from 'vitest';

import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { decontaminateSubjectForeground } from './subjectBackgroundFill';

/** A mug from the side; its edges run over `blur` pixels. `open` shows the ground through the handle, otherwise the handle is solid. */
function mug(blur: number, open: boolean) {
  const n = 300, rgba = new Uint8ClampedArray(n * n * 4).fill(255), subjectAlpha = new Uint8ClampedArray(n * n);
  const rise = (inside: number) => Math.min(1, Math.max(0, 0.5 + inside / blur));
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) {
    const i = y * n + x, body = Math.min(x - 50, 190 - x, y - 60, 240 - y), away = Math.hypot(x - 195, y - 150);
    const handle = open ? Math.min(60 - away, away - 30) : 60 - away, inside = Math.max(body, handle);
    rgba.set([186, 206, 220].map(ground => Math.round(ground + (90 - ground) * rise(inside))), i * 4);
    subjectAlpha[i] = Math.round(255 * rise(Math.max(body, 60 - away)));
  }
  const sweep = estimateStudioSweepField({ width: n, height: n, data: rgba });
  return decontaminateSubjectForeground({ width: n, height: n, rgba, subjectAlpha, sweep, background: [255, 255, 255], glassBodyOnlyWhenRecognised: true });
}

it('counts the old ground in a handle that is out of focus as left over, and a solid one not', () => {
  expect(mug(24, true).backdropInOpenings ?? 0).toBeGreaterThan(0);
  expect(mug(24, false).backdropInOpenings ?? 0).toBe(0);
});
