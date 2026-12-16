import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { prepareProjectMethodNativePixels } from '@/lib/automation/project/jobs/projectMethodNativePixels';
import { finishLocalMethodReview, runLocalMethod, type LocalMethodSource } from './methodLocalRunner';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';

// A cabinet on white with one white patch on its door, drawn pixel by pixel; no photo.
const S = 900, BODY = [40, 92, 132] as const, INK = [24, 24, 24] as const;
type Patch = 'none' | 'blank plate' | 'thin plate' | 'printed plate' | 'dusty gap' | 'stray marks';
const inside = (x: number, y: number, x0: number, y0: number, w: number, h: number) => x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;
/** The outline is supplied and covers the whole cabinet, so the render alone decides what each patch is. */
async function source(patch: Patch): Promise<LocalMethodSource> {
  const rgba = new Uint8Array(S * S * 4).fill(255), alpha = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const stray = patch === 'stray marks' && (inside(x, y, 300, 775, 60, 3) || inside(x, y, 500, 775, 60, 3));
    if (stray) rgba.set([208, 208, 208], (y * S + x) * 4);
    if (!stray && !inside(x, y, 250, 150, 400, 600)) continue;
    alpha[y * S + x] = 255;
    const plate = patch !== 'none' && (patch === 'dusty gap' ? inside(x, y, 350, 300, 200, 200) : inside(x, y, 400, 300, 60, patch === 'thin plate' ? 5 : 24));
    const ink = patch === 'printed plate' && inside(x, y, 408, 306, 44, 12) && x % 9 < 3 || patch === 'dusty gap' && plate && x % 37 === 0 && y % 41 === 0;
    if (!stray && (!plate || ink)) rgba.set(ink ? INK : BODY, (y * S + x) * 4);
  }
  return { width: S, height: S, rgba, identity: patch, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    evidence: { width: S, height: S, pixelDigest: await sha256Bytes(rgba), alpha, confidence: 0.99, route: 'sam31-text' } };
}
async function look(background: string, size: number) {
  const catalog = await localMethodCatalog();
  return {
    schema: 'general-image-method-v6', name: 'Studio', purpose: 'Plain background', appliesWhen: 'One complete product', excludes: 'Ambiguous scenes', guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: size, height: size, background, tone: { mode: 'preserve' }, shadow: 'remove' }, limits: catalog.limits, maxEnlargement: 1.25,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.1 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: false },
      ], recipe: { id: 'studio', name: 'Studio', description: 'Local studio', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('background-residual'), scope: 'background', unit: 'channel-rms', required: true, maximum: 8 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ], onCheckFailure: 'needs-check' },
  };
}
const HOLD = ['background-residual:outside-method-threshold'];

describe('old backdrop that would show on the new background', () => {
  it.each([['at full size', undefined], ['already in review', 'review']] as const)('holds a blank plate that may be a gap, %s', async (_when, output) => {
    const method = await look('#2f4858', 900), photo = await source('blank plate');
    const run = output ? await runLocalMethod(method, photo, {}, undefined, undefined, output) : await runLocalMethod(method, photo);
    expect([run.status, run.receipt.failures]).toEqual(['needs-check', HOLD]);
  });

  it('holds in review what shows only at full size, so Keep never finds it first', async () => {
    const method = await look('#2f4858', 900), photo = await source('thin plate');
    const full = await runLocalMethod(method, photo), draft = await runLocalMethod(method, photo, {}, undefined, undefined, 'review');
    expect([full.status, full.receipt.failures, draft.status, draft.receipt.failures]).toEqual(['needs-check', HOLD, 'needs-check', HOLD]);
  });

  it.each(['#ffffff', '#c8c8c8'])('holds stray marks under the product on %s, also where the new colour nearly hides them', async background => {
    const run = await runLocalMethod(await look(background, 900), await source('stray marks'));
    expect([run.status, run.receipt.failures]).toEqual(['needs-check', ['detached-ink-islands']]);
  });

  it.each([
    ['a blank plate where nobody can see it', 'blank plate', '#ffffff'],
    ['a printed plate', 'printed plate', '#2f4858'],
    ['a gap with dust in it', 'dusty gap', '#2f4858'],
    ['a plain cabinet', 'none', '#2f4858'],
  ] as const)('finishes %s, in review and at Keep', async (_name, patch, background) => {
    const method = await look(background, 900), photo = await source(patch);
    const draft = await runLocalMethod(method, photo, {}, undefined, undefined, 'review');
    expect([draft.status, draft.receipt.failures]).toEqual(['review-draft', []]);
    if (draft.status !== 'review-draft') return;
    const kept = await finishLocalMethodReview(draft.candidate, draft.receipt, method.artifact.checks as Parameters<typeof finishLocalMethodReview>[2], {});
    expect([kept.status, kept.receipt.failures]).toEqual(['checks-passed', []]);
  });

  it.each([['blank plate', '#ffffff', 425, 312], ['printed plate', '#2f4858', 404, 303], ['dusty gap', '#2f4858', 450, 400]] as const)(
    'makes the editable pixels of a %s at Keep the ones the preview showed', async (patch, background, x, y) => {
      const run = await runLocalMethod(await look(background, 900), await source(patch));
      if (run.status !== 'checks-passed') throw new Error(run.receipt.failures.join());
      const { preview, transform } = run.candidate, { foreground, alpha } = prepareProjectMethodNativePixels(run.candidate);
      const fill = [1, 3, 5].map(k => parseInt(background.slice(k, k + 2), 16)), i = y * S + x;
      const shown = (Math.round(transform.translateY + (y + 0.5) * transform.scale - 0.5) * preview.width + Math.round(transform.translateX + (x + 0.5) * transform.scale - 0.5)) * 4;
      if (patch !== 'dusty gap') expect([...foreground.slice(i * 4, i * 4 + 3), alpha[i]]).toEqual([255, 255, 255, 1]);
      expect(fill.map((v, c) => alpha[i]! > 0.5 ? foreground[i * 4 + c]! : v)).toEqual([...preview.rgba.slice(shown, shown + 3)]);
    });
});
