import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createImageProviderFallback, IMAGE_PROVIDER_COOLDOWN_MS, imageProviderDispatchRefusal } from './imageProviderFallback';
import { ImageServiceFailure, markImageQuotaRefusal } from './imageServiceFailure';
import type { GeneralImageImageService } from './mixedBackend';

const signal = new AbortController().signal;
const descriptors = {
  agy: { provider: 'agy', model: 'gemini-nano-banana-3', maxCostMicrosPerCall: 1, executionRevision: 'agy-r1' },
  gemini: { provider: 'gemini', model: 'gemini-nano-banana-3', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-r1' },
};
const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(1, 1, new Uint8Array(4))! };
const request = (provider: 'agy' | 'gemini'): GeneralImageServiceRequest => ({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, source, mask: null, prompt: 'Edit',
  imageService: descriptors[provider], maxCostMicros: descriptors[provider].maxCostMicrosPerCall });

function setup(agy: Partial<GeneralImageImageService>) {
  let time = 0;
  const gemini = vi.fn(async () => ({ pixels: source, summary: 'gemini', measurements: {} }) as never);
  const services = { agy: { status: async () => descriptors.agy, imageEdit: vi.fn(), ...agy }, gemini: { status: async () => descriptors.gemini, imageEdit: gemini } };
  const fallback = createImageProviderFallback(['agy', 'gemini'], provider => services[provider as 'agy' | 'gemini'], () => time);
  return { ...fallback, gemini, later: () => { time += IMAGE_PROVIDER_COOLDOWN_MS + 1; } };
}

describe('agy before Gemini', () => {
  it('offers Gemini, under its own identity and ceiling, after agy refuses for its limit, and returns to agy later', async () => {
    const refusal = new ImageServiceFailure('rate', 'sent');
    markImageQuotaRefusal(refusal);
    const { service, gemini, refusal: shown, later } = setup({ imageEdit: async () => { throw refusal; } });
    expect(await service.status(signal)).toEqual(descriptors.agy);
    await expect(service.imageEdit(request('agy'), signal)).rejects.toBe(refusal);
    expect(imageProviderDispatchRefusal(refusal)).toEqual({ provider: 'agy', reason: 'quota' });
    expect(await service.status(signal)).toEqual(descriptors.gemini);
    expect(shown('gemini')).toEqual({ provider: 'agy', reason: 'quota' });
    // The consent given for agy never carries over to the billed service.
    await expect(service.imageEdit(request('agy'), signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(gemini).not.toHaveBeenCalled();
    await service.imageEdit(request('gemini'), signal);
    expect(gemini).toHaveBeenCalledOnce();
    later();
    expect(await service.status(signal)).toEqual(descriptors.agy);
  });

  it('moves on when agy is not installed or signed out, and stays with agy after an unusable picture', async () => {
    const missing = setup({ status: async () => { throw new ImageServiceFailure('auth', 'notSent'); } });
    expect(await missing.service.status(signal)).toEqual(descriptors.gemini);
    // Out of its limit before a picture left: nothing was sent, and the next service is offered all the same.
    const early = new ImageServiceFailure('rate', 'notSent');
    markImageQuotaRefusal(early);
    const used = setup({ imageEdit: async () => { throw early; } });
    await expect(used.service.imageEdit(request('agy'), signal)).rejects.toBe(early);
    expect(imageProviderDispatchRefusal(early)).toBeUndefined();
    expect(await used.service.status(signal)).toEqual(descriptors.gemini);
    const broken = setup({ imageEdit: async () => { throw new ImageServiceFailure('invalid', 'sent', undefined, undefined, 'unchecked-send'); } });
    await expect(broken.service.imageEdit(request('agy'), signal)).rejects.toMatchObject({ kind: 'invalid' });
    expect(await broken.service.status(signal)).toEqual(descriptors.agy);
  });
});
