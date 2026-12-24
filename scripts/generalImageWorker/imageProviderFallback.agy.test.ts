import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createImageProviderFallback, IMAGE_NO_ROOM_COOLDOWN_MS, IMAGE_PROVIDER_COOLDOWN_MS, imageProviderDispatchRefusal } from './imageProviderFallback';
import { ImageServiceFailure, markImageNoRoomRefusal, markImageQuotaRefusal } from './imageServiceFailure';
import { createGeneralImageMixedBackend, type GeneralImageImageService } from './mixedBackend';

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
  return { ...fallback, gemini, later: (ms = IMAGE_PROVIDER_COOLDOWN_MS + 1) => { time += ms; } };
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

  it.each(['sent', 'notSent'] as const)('rests agy for a minute or two when Google has no room (%s), and bills nothing', async dispatch => {
    expect(IMAGE_NO_ROOM_COOLDOWN_MS).toBeGreaterThanOrEqual(60_000);
    expect(IMAGE_NO_ROOM_COOLDOWN_MS).toBeLessThanOrEqual(120_000);
    const full = new ImageServiceFailure('rate', dispatch);
    markImageNoRoomRefusal(full);
    const { service, gemini, refusal: shown, later } = setup({ imageEdit: async () => { throw full; } });
    await expect(service.imageEdit(request('agy'), signal)).rejects.toBe(full);
    expect(imageProviderDispatchRefusal(full)).toEqual(dispatch === 'sent' ? { provider: 'agy', reason: 'no-room' } : undefined);
    expect(shown('gemini')).toEqual({ provider: 'agy', reason: 'no-room' });
    expect(await service.status(signal)).toEqual(descriptors.gemini);
    // Neither the yes given for agy nor that yes with a larger ceiling reaches the billed service.
    for (const maxCostMicros of [1, descriptors.gemini.maxCostMicrosPerCall]) {
      await expect(service.imageEdit({ ...request('agy'), maxCostMicros }, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    }
    expect(gemini).not.toHaveBeenCalled();
    later(IMAGE_NO_ROOM_COOLDOWN_MS + 1);
    expect(await service.status(signal)).toEqual(descriptors.agy);
  });

  it('keeps a running task on exactly the service it was approved for, and changes nothing for a request that names none', async () => {
    let geminiUp = true;
    const refusal = new ImageServiceFailure('rate', 'sent'), agyEdit = vi.fn(async () => { throw refusal; });
    markImageNoRoomRefusal(refusal);
    let time = 0;
    const gemini = vi.fn(async () => ({ pixels: source, summary: 'gemini', measurements: {} }) as never);
    const { service } = createImageProviderFallback(['agy', 'gemini'], provider => provider === 'agy' ? { status: async () => descriptors.agy, imageEdit: agyEdit }
      : { status: async () => { if (!geminiUp) throw new Error('down'); return descriptors.gemini; }, imageEdit: gemini }, () => time);
    // agy is available: only a task already approved for Gemini is told Gemini.
    for (const none of [undefined, null]) expect(await service.status(signal, none)).toEqual(descriptors.agy);
    expect(await service.status(signal, descriptors.gemini)).toEqual(descriptors.gemini);
    // Another price, model or revision is not what was approved.
    for (const other of [{ maxCostMicrosPerCall: 1 }, { model: 'other' }, { executionRevision: 'gemini-r0' }]) {
      const changed = { ...descriptors.gemini, ...other };
      expect(await service.status(signal, changed)).toEqual(descriptors.agy);
      await expect(service.imageEdit({ ...request('gemini'), imageService: changed, maxCostMicros: changed.maxCostMicrosPerCall }, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    }
    // An edit that names no service, or one that is down, goes nowhere.
    await expect(service.imageEdit({ ...request('gemini'), imageService: undefined }, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    geminiUp = false;
    expect(await service.status(signal, descriptors.gemini)).toEqual(descriptors.agy);
    await expect(service.imageEdit(request('gemini'), signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect([agyEdit.mock.calls.length, gemini.mock.calls.length]).toEqual([0, 0]);
    geminiUp = true;
    // While agy rests, a task approved for agy is not told agy, and its yes does not reach Gemini.
    await expect(service.imageEdit(request('agy'), signal)).rejects.toBe(refusal);
    expect(await service.status(signal, descriptors.agy)).toEqual(descriptors.gemini);
    await expect(service.imageEdit(request('agy'), signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect([agyEdit.mock.calls.length, gemini.mock.calls.length]).toEqual([1, 0]);
    time += IMAGE_NO_ROOM_COOLDOWN_MS + 1;
    await service.imageEdit(request('gemini'), signal);
    expect([agyEdit.mock.calls.length, gemini.mock.calls.length]).toEqual([1, 1]);
  });

  it.each([['gemini', 'openai'], ['openai', 'gemini']] as const)('leaves an order without agy as it was at the end of a rest (%s, %s)', async (first, second) => {
    const billed = (provider: 'gemini' | 'openai') => ({ provider, model: `${provider}-image`, maxCostMicrosPerCall: 100, executionRevision: `${provider}-r1` });
    const declined = new ImageServiceFailure('billing', 'sent'), done = { pixels: source, summary: 'done', measurements: {} } as never;
    let time = 0;
    const services = { [first]: { status: vi.fn(async () => billed(first)), imageEdit: vi.fn(async () => done).mockRejectedValueOnce(declined) },
      [second]: { status: vi.fn(async () => billed(second)), imageEdit: vi.fn(async () => done) } };
    const { service } = createImageProviderFallback([first, second], provider => services[provider]!, () => time);
    const edit = (provider: 'gemini' | 'openai') => service.imageEdit({ ...request('gemini'), imageService: billed(provider), maxCostMicros: 100 }, signal);
    const calls = () => [services[first]!.imageEdit.mock.calls.length, services[second]!.imageEdit.mock.calls.length];
    await expect(edit(first)).rejects.toBe(declined);
    time = IMAGE_PROVIDER_COOLDOWN_MS - 1;
    for (const approved of [undefined, billed(first), billed(second)]) expect(await service.status(signal, approved)).toEqual(billed(second));
    await expect(edit(first)).rejects.toMatchObject({ dispatch: 'notSent' });
    await edit(second);
    expect(calls()).toEqual([1, 1]);
    // The rest is over: the first service is current again for everyone, and only its own yes is sent.
    time = IMAGE_PROVIDER_COOLDOWN_MS;
    const asked = services[second]!.status.mock.calls.length;
    for (const approved of [undefined, billed(first), billed(second)]) expect(await service.status(signal, approved)).toEqual(billed(first));
    await expect(edit(second)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(calls()).toEqual([1, 1]);
    await edit(first);
    expect(calls()).toEqual([2, 1]);
    expect(services[second]!.status.mock.calls.length).toBe(asked);
  });

  it('hands the approved service on only when there is one', async () => {
    const status = vi.fn(async () => descriptors.agy), planner = { status: async () => ({}) } as never;
    const backend = createGeneralImageMixedBackend({ planner, imageService: { status, imageEdit: vi.fn() } });
    for (const none of [undefined, null]) await backend.status(signal, none);
    await backend.status(signal, descriptors.gemini);
    expect(status.mock.calls).toEqual([[signal], [signal], [signal, descriptors.gemini]]);
  });

  it('keeps the long rest for a used-up plan', async () => {
    const used = new ImageServiceFailure('rate', 'notSent');
    markImageQuotaRefusal(used);
    const { service, later } = setup({ imageEdit: async () => { throw used; } });
    await expect(service.imageEdit(request('agy'), signal)).rejects.toBe(used);
    later(IMAGE_PROVIDER_COOLDOWN_MS - 1);
    expect(await service.status(signal)).toEqual(descriptors.gemini);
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
