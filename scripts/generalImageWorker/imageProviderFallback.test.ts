import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageProvider } from '@/lib/automation/generalImage/imageProviderRefusal';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { createImageProviderFallback, imageProviderDispatchRefusal, IMAGE_PROVIDER_COOLDOWN_MS } from './imageProviderFallback';
import { ImageServiceFailure, markImageQuotaRefusal } from './imageServiceFailure';

const signal = new AbortController().signal;
const descriptor = (provider: GeneralImageProvider) => ({ provider, model: provider + '-image', maxCostMicrosPerCall: 100, executionRevision: provider + '-v1' });
const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AAAA/w==' };
const request: GeneralImageServiceRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'image-1', intentEpoch: 0, source, mask: null, prompt: 'Adjust color', maxCostMicros: 100,
  imageService: descriptor('gemini'),
};
const result: GeneralImageServiceResult = { pixels: source, summary: 'Done', measurements: {}, chargedMicros: 100, costStatus: 'upper-bound' };

function setup() {
  let time = 0;
  const adapters = {
    gemini: { status: vi.fn(async () => descriptor('gemini')), imageEdit: vi.fn(async () => result) },
    openai: { status: vi.fn(async () => descriptor('openai')), imageEdit: vi.fn(async () => result) },
  };
  const fallback = createImageProviderFallback(['gemini', 'openai'], provider => adapters[provider], () => time);
  return { ...fallback, ...adapters, advance: (ms: number) => { time += ms; } };
}

describe('ordered image provider dispatch', () => {
  it('requires consent for the new recipient and ceiling before dispatch', async () => {
    const { service, refusal, gemini, openai, advance } = setup();
    const declined = new ImageServiceFailure('billing', 'sent');
    gemini.imageEdit.mockRejectedValueOnce(declined);
    expect(await service.status(signal)).toEqual(descriptor('gemini'));
    await expect(service.imageEdit(request, signal)).rejects.toBe(declined);
    expect(imageProviderDispatchRefusal(declined)).toEqual({ provider: 'gemini', reason: 'billing' });
    expect(openai.imageEdit).not.toHaveBeenCalled();
    const next = await service.status(signal);
    expect(next).toEqual(descriptor('openai'));
    expect(refusal(next.provider)).toEqual({ provider: 'gemini', reason: 'billing' });
    await expect(service.imageEdit(request, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    await expect(service.imageEdit({ ...request, imageService: undefined }, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    await expect(service.imageEdit({ ...request, imageService: next, maxCostMicros: 99 }, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(gemini.imageEdit).toHaveBeenCalledTimes(1);
    expect(openai.imageEdit).not.toHaveBeenCalled();

    const newRequest = { ...request, taskId: 'image-2', imageService: next };
    await expect(service.imageEdit(newRequest, signal)).resolves.toBe(result);
    expect(openai.imageEdit).toHaveBeenCalledExactlyOnceWith(newRequest, signal, undefined);
    advance(IMAGE_PROVIDER_COOLDOWN_MS);
    expect(await service.status(signal)).toEqual(descriptor('gemini'));
    expect(refusal('gemini')).toBeUndefined();
    // The recovered provider needs consent too.
    await expect(service.imageEdit(newRequest, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(gemini.imageEdit).toHaveBeenCalledTimes(1);
    expect(openai.imageEdit).toHaveBeenCalledTimes(1);
  });

  it('cools a confirmed quota refusal and a documented unbilled refusal, then offers no image service', async () => {
    const { service, refusal, gemini, openai } = setup();
    const quota = new ImageServiceFailure('rate', 'sent');
    markImageQuotaRefusal(quota);
    gemini.imageEdit.mockRejectedValueOnce(quota);
    await expect(service.imageEdit(request, signal)).rejects.toBe(quota);
    expect(refusal('openai')).toEqual({ provider: 'gemini', reason: 'quota' });
    const unbilled = new ImageServiceFailure('unknown', 'sent', undefined, undefined, undefined, {
      chargedMicros: 0, costStatus: 'reported', usageStatus: 'not-billed-provider-docs',
    });
    openai.imageEdit.mockRejectedValueOnce(unbilled);
    await expect(service.imageEdit({ ...request, imageService: descriptor('openai') }, signal)).rejects.toBe(unbilled);
    expect(imageProviderDispatchRefusal(unbilled)).toEqual({ provider: 'openai', reason: 'not-billed' });
    await expect(service.status(signal)).rejects.toMatchObject({ kind: 'model-unavailable' });
  });

  it.each([
    new ImageServiceFailure('rate', 'sent'),
    new ImageServiceFailure('billing', 'notSent'),
    new ImageServiceFailure('unknown', 'unknown'),
    new ImageServiceFailure('input', 'sent', undefined, undefined, undefined, {
      chargedMicros: 0, costStatus: 'reported', usageStatus: 'not-billed-provider-docs', upstreamFailure: { blockReason: 'SAFETY' },
    }),
  ])('keeps the route after an ordinary throttle, a local budget refusal, an uncertain send, or a safety block', async failure => {
    const { service, refusal, gemini, openai } = setup();
    gemini.imageEdit.mockRejectedValueOnce(failure);
    await expect(service.imageEdit(request, signal)).rejects.toBe(failure);
    expect(await service.status(signal)).toEqual(descriptor('gemini'));
    expect(refusal('gemini')).toBeUndefined();
    expect(openai.status).not.toHaveBeenCalled();
    expect(openai.imageEdit).not.toHaveBeenCalled();
  });
});
