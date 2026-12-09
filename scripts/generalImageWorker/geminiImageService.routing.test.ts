import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { createGeminiRoutedImageService, GEMINI_IMAGE_LITE_MODEL, type GeminiImageService } from './geminiImageService';
import { ImageServiceFailure } from './imageServiceFailure';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './launcherBackend';

const STRUCTURAL = Object.freeze({ provider: 'gemini' as const, model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' });
const ROUTINE = Object.freeze({ provider: 'gemini' as const, model: GEMINI_IMAGE_LITE_MODEL, maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-v4-lite-v1' });
const signal = () => new AbortController().signal;
const pixel = (role: 'source' | 'mask'): GeneralImageAsset => ({ ...encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!, id: role, name: role, role });
const ok = (label: string) => ({ summary: label } as unknown as GeneralImageServiceResult);

function fakes(routineEdit: GeminiImageService['imageEdit'] = async () => ok('routine')) {
  const routine = { status: vi.fn<() => Promise<typeof ROUTINE | typeof STRUCTURAL>>(async () => ROUTINE), imageEdit: vi.fn<GeminiImageService['imageEdit']>(routineEdit) };
  const structural = { status: vi.fn(async () => STRUCTURAL), imageEdit: vi.fn<GeminiImageService['imageEdit']>(async () => ok('structural')) };
  return { routine, structural, routed: createGeminiRoutedImageService({ routine, structural }) };
}
function request(extra: Partial<GeneralImageServiceRequest> = {}): GeneralImageServiceRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'route', intentEpoch: 0, prompt: 'Reconstruct the panel.', source: pixel('source'), mask: pixel('mask'), maxCostMicros: 400_000, cropOnly: true, quality: 'low', patchKind: 'remove', imageService: STRUCTURAL, ...extra };
}

describe('Gemini image model routing', () => {
  it('surfaces a failed structural catalog lookup as a not-sent model-unavailable failure from status and imageEdit', async () => {
    const { structural, routed } = fakes();
    structural.status.mockRejectedValue(new TypeError('catalog fetch failed'));
    await expect(routed.status(signal())).rejects.toMatchObject({ name: 'ImageServiceFailure', kind: 'model-unavailable', dispatch: 'notSent' });
    // A non-routine request skips Lite and reaches the structural lookup inside imageEdit.
    await expect(routed.imageEdit(request({ patchKind: 'surgical-repair' }), signal())).rejects.toMatchObject({ name: 'ImageServiceFailure', kind: 'model-unavailable', dispatch: 'notSent' });
    expect(structural.imageEdit).not.toHaveBeenCalled();
  });

  it('reports the structural model and ceiling so holds and admission are unchanged', async () => {
    const { routed } = fakes();
    expect(await routed.status(signal())).toMatchObject({ model: STRUCTURAL.model, maxCostMicrosPerCall: STRUCTURAL.maxCostMicrosPerCall });
  });

  it('sends routine 1K removals, clean plates and paste harmonising to Lite with the Lite identity bound', async () => {
    for (const patchKind of ['remove', 'clean-plate', 'paste-harmonize'] as const) {
      const { routine, structural, routed } = fakes();
      expect(await routed.imageEdit(request({ patchKind, taskId: patchKind }), signal())).toMatchObject({ summary: 'routine' });
      expect(routine.imageEdit).toHaveBeenCalledTimes(1);
      expect(routine.imageEdit.mock.calls[0]![0].imageService).toEqual(ROUTINE);
      expect(structural.imageEdit).not.toHaveBeenCalled();
    }
  });

  it('keeps structural repair, additions, relighting, full-frame requests and same-photo donors on Nano Banana 2.1', async () => {
    const cases: Partial<GeneralImageServiceRequest>[] = [
      { patchKind: 'surgical-repair' }, { patchKind: 'add-integrate' }, { patchKind: 'composite-relight' }, { patchKind: 'outpaint-frame' },
      { cropOnly: undefined, quality: undefined },
      { samePhotoReference: {} as NonNullable<GeneralImageServiceRequest['samePhotoReference']> },
    ];
    for (const extra of cases) {
      const { routine, structural, routed } = fakes();
      expect(await routed.imageEdit(request(extra), signal())).toMatchObject({ summary: 'structural' });
      expect(routine.imageEdit).not.toHaveBeenCalled();
      expect(structural.imageEdit.mock.calls[0]![0].imageService).toEqual(STRUCTURAL);
    }
  });

  it('moves a crop Lite cannot carry at 1K (needs 2K) to 2.1 in the same call, since nothing was sent', async () => {
    const { routine, structural, routed } = fakes(async () => { throw new ImageServiceFailure('input', 'notSent', 'The edit cannot fit a crop at the provider’s resolution.', undefined, 'local-mask-required'); });
    expect(await routed.imageEdit(request(), signal())).toMatchObject({ summary: 'structural' });
    expect(routine.imageEdit).toHaveBeenCalledTimes(1);
    expect(structural.imageEdit).toHaveBeenCalledTimes(1);
  });

  it('never re-sends a dispatched Lite failure inside the call; the one retry for that target goes to 2.1', async () => {
    const { routine, structural, routed } = fakes(async () => { throw new ImageServiceFailure('invalid', 'sent', 'Gemini returned no image.'); });
    await expect(routed.imageEdit(request(), signal())).rejects.toMatchObject({ dispatch: 'sent' });
    expect(structural.imageEdit).not.toHaveBeenCalled();
    expect(await routed.imageEdit(request(), signal())).toMatchObject({ summary: 'structural' });
    expect(routine.imageEdit).toHaveBeenCalledTimes(1);
    // A different target in the same task still starts on Lite.
    await routed.imageEdit(request({ targetRegionId: 'other' }), signal()).catch(() => undefined);
    expect(routine.imageEdit).toHaveBeenCalledTimes(2);
  });

  it('falls back to 2.1 when Lite is unavailable in the catalog', async () => {
    const { routine, structural } = fakes();
    routine.status.mockRejectedValue(new Error('Gemini Lite image model is unavailable.'));
    const routed = createGeminiRoutedImageService({ routine, structural });
    expect(await routed.imageEdit(request(), signal())).toMatchObject({ summary: 'structural' });
  });
});

describe('Gemini routed identity', () => {
  it('names a lite-first service in status() and the model actually used in every receipt', async () => {
    const { routine, structural, routed } = fakes();
    const status = await routed.status(signal());
    expect(status).toMatchObject({ provider: 'gemini', model: STRUCTURAL.model, maxCostMicrosPerCall: STRUCTURAL.maxCostMicrosPerCall });
    expect(status.executionRevision).toBe(`${STRUCTURAL.executionRevision}-route-lite-first-v1`);
    const viaLite = await routed.imageEdit(request({ imageService: status }), signal());
    expect(viaLite.pricingBasis).toContain(GEMINI_IMAGE_LITE_MODEL);
    expect(routine.imageEdit.mock.calls[0]![0].imageService).toEqual(ROUTINE);
    const viaStructural = await routed.imageEdit(request({ imageService: status, patchKind: 'surgical-repair' }), signal());
    expect(viaStructural.pricingBasis).toContain('gemini-nano-banana-2.1');
    expect(structural.imageEdit.mock.calls[0]![0].imageService).toEqual(STRUCTURAL);
  });

  it('names Lite on the receipt of a dispatched Lite failure', async () => {
    const { routed } = fakes(async () => { throw new ImageServiceFailure('invalid', 'sent', 'no image', undefined, undefined, { chargedMicros: 41_000, costStatus: 'actual' }); });
    const failure = await routed.imageEdit(request(), signal()).catch((error: unknown) => error) as ImageServiceFailure;
    expect(failure.receipt?.pricingBasis).toContain(GEMINI_IMAGE_LITE_MODEL);
    expect(failure.receipt?.chargedMicros).toBe(41_000);
  });
});

describe('launcher Gemini image route', () => {
  const models = { models: [{ name: 'models/gemini-nano-banana-3' }, { name: 'models/gemini-nano-banana-2.1' }, { name: `models/${GEMINI_IMAGE_LITE_MODEL}` }] };
  const base = ['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000'];
  async function firstModelSent(args: readonly string[], structuralModel = 'gemini-nano-banana-3'): Promise<string | null> {
    let model: string | null = null;
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return Response.json(models);
      model ??= (JSON.parse(String(init.body)) as { model: string }).model;
      return new Response('{}', { status: 500 });
    });
    const backend = createGeneralImageLauncherBackend({ ...generalImageLauncherBackendConfiguration(args), plannerExecutable: '/nonexistent/codex' }, { GEMINI_API_KEY: 'local-test-key' }, 'worker', fetcher);
    const status = await backend.status(signal());
    expect(status.imageService).toMatchObject({ model: structuralModel, maxCostMicrosPerCall: STRUCTURAL.maxCostMicrosPerCall });
    const width = 1400, height = 1000, rgba = new Uint8Array(width * height * 4).fill(200), mask = new Uint8Array(rgba.length);
    for (let y = 450; y < 520; y++) for (let x = 650; x < 740; x++) mask[(y * width + x) * 4 + 3] = 255;
    await backend.imageEdit({ ...request(), source: { ...encodeGeneralImagePixels(width, height, rgba)!, id: 's', name: 's', role: 'source' }, mask: { ...encodeGeneralImagePixels(width, height, mask)!, id: 'm', name: 'm', role: 'mask' }, imageService: status.imageService! }, signal()).catch(() => undefined);
    return model;
  }

  it('sends a default 1K removal to Nano Banana 3, keeps a saved 2.1 choice on 2.1, and routes it to Lite with --gemini-image-model lite-first', async () => {
    expect(await firstModelSent(base)).toBe('gemini-nano-banana-3');
    expect(await firstModelSent([...base, '--gemini-image-model', 'nano-banana-3'])).toBe('gemini-nano-banana-3');
    expect(await firstModelSent([...base, '--gemini-image-model', 'nano-banana-2.1'], 'gemini-nano-banana-2.1')).toBe('gemini-nano-banana-2.1');
    expect(await firstModelSent([...base, '--gemini-image-model', 'lite-first'])).toBe(GEMINI_IMAGE_LITE_MODEL);
    expect(() => generalImageLauncherBackendConfiguration([...base, '--gemini-image-model', 'pro'])).toThrow('--gemini-image-model');
  });
});
