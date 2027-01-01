import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cpuBudgetMs } from '@/test/cpuBudget';
import { createGeminiFrameMapping } from './paidFocusWindow';
import {
  canvasTable, GEMINI_IMAGE_DEFAULT_MODEL as NB3, GEMINI_IMAGE_LITE_MODEL as LITE, GEMINI_IMAGE_NANO_BANANA_2_1_MODEL as NB21,
  selectGeminiFullFramePlan, type GeminiFullFramePlan, type GeminiImageModel,
} from './paidImagePlan';

const SIZES = [
  [600, 600], [1000, 750], [1024, 1024], [1025, 1025], [1600, 1600], [2000, 2000], [1600, 2000], [1200, 1600], [1080, 1920],
  [1000, 1500], [1500, 1000], [1600, 1200], [2000, 1600], [1920, 1080],
] as const;
/** The side of a centred square-ish mark, as a share of each side of the photo; 0 is no mask. */
const MARKS = [0, 0.12, 0.35, 0.6, 0.75, 0.95] as const;
const PROMPTS = ['Replace the backdrop.', 'Upscale to crisp detail.'] as const;

function markOf(width: number, height: number, share: number): Uint8Array | null {
  if (share === 0) return null;
  const mask = new Uint8Array(width * height * 4), x0 = Math.round(width * (1 - share) / 2), y0 = Math.round(height * (1 - share) / 2);
  for (let y = y0; y < height - y0; y += 1) mask.fill(255, (y * width + x0) * 4, (y * width + width - x0) * 4);
  return mask;
}
const plan = (width: number, height: number, mask: Uint8Array | null, model: GeminiImageModel, cropOnly = false, prompt: string = PROMPTS[0]) =>
  selectGeminiFullFramePlan(width, height, mask, prompt, 'auto', 'auto', model, null, cropOnly);
const whole = (width: number, height: number, model: GeminiImageModel = NB3) => plan(width, height, null, model)!;
const scaleOf = ({ mapping }: Pick<GeminiFullFramePlan, 'mapping'>) => Math.min(mapping.scaleX, mapping.scaleY);

/** What a whole photo was sent on before every 2K shape could be chosen: 3:2 at 2K where it fits, else the closest 1K shape. */
function before(width: number, height: number): Pick<GeminiFullFramePlan, 'mapping'> | null {
  const { autoFullFrame2K, oneK } = canvasTable(NB3), drift = (canvas: { width: number; height: number }) => Math.abs(Math.log(canvas.width / canvas.height / (width / height)));
  const closest = [...oneK].sort((a, b) => drift(a) - drift(b))[0]!;
  const mapping = createGeminiFrameMapping(width, height, autoFullFrame2K.width, autoFullFrame2K.height) ?? createGeminiFrameMapping(width, height, closest.width, closest.height);
  return mapping && { mapping };
}

describe('the canvas a whole photo is sent on', () => {
  it.each([
    ['square', 1600, 1600, '1:1', 1.28], ['square just over 1024 px', 1025, 1025, '1:1', 1.99], ['4:5', 1600, 2000, '4:5', 1.13],
    ['3:4', 1200, 1600, '3:4', 1.46], ['2:3', 1000, 1500, '2:3', 1.66], ['9:16', 1080, 1920, '9:16', 1.41],
    ['4:3', 1600, 1200, '4:3', 1.46], ['5:4', 2000, 1600, '5:4', 1.13], ['16:9', 1920, 1080, '16:9', 1.41], ['3:2', 1500, 1000, '3:2', 1.66],
  ] as const)('%s goes at 2K in its own shape', (_name, width, height, ratio, scale) => {
    const sent = whole(width, height);
    expect(sent).toMatchObject({ imageSize: '2K', canvas: { ratio }, focus: null });
    expect(scaleOf(sent)).toBeGreaterThanOrEqual(scale);
    // Not stretched by more than the rounding of the canvas table.
    expect(Math.abs(Math.log(sent.mapping.scaleX / sent.mapping.scaleY))).toBeLessThan(0.002);
  });

  it('leaves Nano Banana 2.1 and Lite on the canvases they had', () => {
    expect(whole(1600, 1600, NB21)).toMatchObject({ imageSize: '1K', canvas: { ratio: '1:1' } });
    expect(whole(1600, 1200, NB21)).toMatchObject({ imageSize: '2K', canvas: { ratio: '3:2' } });
    expect(whole(1600, 1600, LITE)).toMatchObject({ imageSize: '1K' });
  });

  it('504 requests: no more of the photo leaves, none is coarser, and only whole photos over 1024 px change', () => {
    const kept = createHash('sha256');
    let requests = 0, changed = 0;
    for (const [width, height] of SIZES) for (const share of MARKS) {
      const mask = markOf(width, height, share);
      for (const model of [NB3, NB21] as const) for (const [prompt, cropOnly] of [[PROMPTS[0], false], [PROMPTS[1], false], [PROMPTS[0], true]] as const) {
        const now = plan(width, height, mask, model, cropOnly, prompt), label = `${width}x${height} mark ${share} ${model} ${prompt} crop ${cropOnly}`;
        requests += 1;
        const reshaped = now !== null && now.focus === null && model === NB3 && !cropOnly && Math.max(width, height) > 1024;
        // A reshaped row still records that it was, and is, the whole photo.
        kept.update(`${label} ${JSON.stringify(reshaped ? { focus: null } : now)}\n`);
        if (!reshaped) continue;
        const old = before(width, height)!;
        expect(scaleOf(now), label).toBeGreaterThanOrEqual(scaleOf(old));
        if (now.canvas.width !== old.mapping.carrierWidth || now.canvas.height !== old.mapping.carrierHeight) changed += 1;
      }
    }
    expect(requests).toBe(504);
    // Recorded on main before this change, by this same loop.
    expect(kept.digest('hex').slice(0, 16)).toBe('cc0d2cfbac9b4412');
    expect(changed).toBe(64);
  }, cpuBudgetMs(120_000));

  it('any shape between the canvases: at most one percent coarser than before, where two shapes fit equally well', () => {
    let least = Infinity;
    for (let width = 700; width <= 2900; width += 1) {
      const old = before(width, 1100), now = whole(width, 1100);
      if (old && now) least = Math.min(least, scaleOf(now) / scaleOf(old));
    }
    expect(least).toBeGreaterThan(0.99);
  });
});
