// rec-bgrecord fix round 1 (review finding 1), adapted from the reviewer's repro. Synthetic pixels only.
// rec-bgrecord review repro: a backdrop IS found on a light-grey sweep, but its mask disagrees with the person's
// Select Background (IoU 0.817 < 0.9), so the step is decided silently as the whole canvas, offering only
// "same spot" and "the whole photo" (the original ux-findings item 1). ruleUnnamedBackgroundV1 skipped it (before fix round 1) because
// context.backdrop is 'separable', not 'none'.
import { expect, it } from 'vitest';
import { recordedRoleAtlasV1 } from './recordedBackdrop';
import { generalizeSelectionV1 } from './recordedGeneralize';
import type { RecordedRoleSampleV1 } from './recordedRoleAtlas';
import { buildRecordedStepContextV1 } from './recordedStepContext';

const W = 320, H = 240;
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += rnd(); return (s - 3) * Math.SQRT2; };
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const inP = (x: number, y: number) => ((x / W - 0.5) / 0.2) ** 2 + ((y / H - 0.52) / 0.3) ** 2 <= 1;
function make(bg: (x: number, y: number) => readonly number[]): RecordedRoleSampleV1 {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = inP(x, y) ? [28 + 4 * gauss(), 38 + 4 * gauss(), 88 + 4 * gauss()] : bg(x, y);
    data.set([clamp(p[0]!), clamp(p[1]!), clamp(p[2]!), 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
make(() => [196, 196, 198]); // advances the noise stream exactly as the scratch run did
const sweep = make((x, y) => { const r = Math.hypot(x / W - 0.5, y / H - 0.5); const v = 212 - 50 * r * r + 2 * gauss(); return [v, v, v + 2]; });
const DOC = { width: W, height: H, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: W, height: H } }] };

it('Select Background on a vignetted light-grey sweep is never decided silently as the whole canvas', async () => {
  const sel = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sel[y * W + x] = inP(x, y) ? 0 : 1;
  const ctx = buildRecordedStepContextV1(DOC, { width: W, height: H, data: sel }, await recordedRoleAtlasV1(sweep));
  expect(ctx.backdrop).toBe('separable');
  const r = generalizeSelectionV1(ctx.selection, ctx);
  const whole = r.status === 'decided' && r.binding.kind === 'relative-box' && r.binding.of === 'canvas'
    && r.binding.x0 === 0 && r.binding.y0 === 0 && r.binding.x1 === 1 && r.binding.y1 === 1;
  expect({ whole, status: r.status, binding: r.binding, candidates: r.candidates }).toMatchObject({ whole: false });
});

it('the found backdrop is offered first when the step is asked', async () => {
  const sel = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sel[y * W + x] = inP(x, y) ? 0 : 1;
  const ctx = buildRecordedStepContextV1(DOC, { width: W, height: H, data: sel }, await recordedRoleAtlasV1(sweep));
  const r = generalizeSelectionV1(ctx.selection, ctx);
  expect(r.status).toBe('needs-decision');
  expect(r.candidates[0]).toEqual({ kind: 'role', where: { role: 'backdrop' } });
});
