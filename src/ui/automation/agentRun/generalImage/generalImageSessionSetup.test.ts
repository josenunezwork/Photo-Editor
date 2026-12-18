// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const token = 'ab'.repeat(32);
const setup = { pairingAddress: 'http://127.0.0.1:48732#' + token, sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted' as const, allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null };
const withImageService = { ...setup, allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'gemini / image-model' };

async function fresh() {
  vi.resetModules();
  return (await import('./generalImageSessionSetup')).generalImageSessionSetup;
}

afterEach(() => { localStorage.clear(); sessionStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('generalImageSessionSetup (ADR 0097)', () => {
  it('reads a worker token only from an exact #engine= fragment', async () => {
    const { generalImageEngineOfferFromHash } = await import('./generalImageSessionSetup');
    expect(generalImageEngineOfferFromHash('#engine=' + token)).toBe(token);
    for (const hash of ['', '#engine=', '#engine=' + token + '0', '#engine=' + token.toUpperCase(), '#project-hub', '#engine=' + token + '&x=1', '?engine=' + token]) {
      expect(generalImageEngineOfferFromHash(hash)).toBeNull();
    }
  });

  it('keeps a setup across a reload in the same tab and forgets it on clear', async () => {
    const first = await fresh();
    expect(first.get()).toBeNull();
    const heard = vi.fn(); first.subscribe(heard);
    first.set(setup);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(0);
    const reloaded = await fresh();
    expect(reloaded.get()).toEqual(setup);
    reloaded.clear();
    expect((await fresh()).get()).toBeNull();
  });

  it('ignores a stored value that is not a well-formed setup', async () => {
    for (const raw of ['{', 'null', JSON.stringify({ ...setup, pace: 'forever' }), JSON.stringify({ ...setup, sharePreviews: 'yes' }), JSON.stringify({ ...setup, pairingAddress: '' })]) {
      sessionStorage.setItem('gimpshop.generalImage.engine', raw);
      expect((await fresh()).get()).toBeNull();
    }
  });

  it('keeps the image-service choice, its limit and the named service across a reload', async () => {
    (await fresh()).set(withImageService);
    expect((await fresh()).get()).toEqual(withImageService);
  });

  it('reads a value stored before the image-service choice existed without granting consent or opting out', async () => {
    const { allowImageServices: _allow, maxImageCostMicros: _limit, imageServiceName: _name, ...older } = setup;
    sessionStorage.setItem('gimpshop.generalImage.engine', JSON.stringify(older));
    expect((await fresh()).get()).toEqual({ ...older, allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null, imageServiceChoiceUnset: true });
    const { usePaidImageGenerationPreference } = await import('@/lib/shell/paidImageGenerationPreference');
    expect(usePaidImageGenerationPreference.getState().choice).toBeNull();
  });

  it('keeps an explicit profile opt-out across reload and suppresses the remembered grant', async () => {
    const session = await fresh();
    const { usePaidImageGenerationPreference } = await import('@/lib/shell/paidImageGenerationPreference');
    session.set(withImageService);
    const changed = vi.fn();
    session.subscribe(changed);
    usePaidImageGenerationPreference.getState().setChoice(false);
    expect(changed).toHaveBeenCalledOnce();
    expect(session.get()).toEqual(setup);
    const reloaded = await fresh();
    expect(reloaded.get()).toEqual(setup);
    reloaded.clear();
    expect((await import('@/lib/shell/paidImageGenerationPreference')).usePaidImageGenerationPreference.getState().choice).toBe(false);
  });

  it('preserves a legacy off record but does not turn an unavailable service into a profile opt-out', async () => {
    (await fresh()).set({ ...setup, imageServiceChoiceUnset: true });
    expect((await fresh()).get()?.imageServiceChoiceUnset).toBe(true);
    const preference = async () => (await import('@/lib/shell/paidImageGenerationPreference')).usePaidImageGenerationPreference.getState().choice;
    expect(await preference()).toBeNull();
    sessionStorage.setItem('gimpshop.generalImage.engine', JSON.stringify(setup));
    expect((await fresh()).get()).toEqual(setup);
    expect(await preference()).toBe(false);
  });

  it('refuses a stored image-service choice that is not whole, and stores an off choice without a limit', async () => {
    for (const broken of [{ allowImageServices: 'yes' }, { maxImageCostMicros: 0 }, { maxImageCostMicros: -1 }, { maxImageCostMicros: 1.5 }, { imageServiceName: null }, { imageServiceName: '' }]) {
      sessionStorage.setItem('gimpshop.generalImage.engine', JSON.stringify({ ...withImageService, ...broken }));
      expect((await fresh()).get()).toBeNull();
    }
    const store = await fresh();
    store.set({ ...setup, maxImageCostMicros: 2_000_000, imageServiceName: 'gemini / image-model' });
    expect(store.get()).toEqual(setup);
    store.set({ ...withImageService, imageServiceName: '' });
    expect(store.get()).toEqual(setup);
  });

  it('takes an offered token out of the address bar on load, and a real setup replaces the offer', async () => {
    window.history.replaceState(null, '', '/?x=1#engine=' + token);
    const store = await fresh();
    expect(store.getOffer()).toBe(token);
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?x=1');
    expect(store.get()).toBeNull();
    expect((await fresh()).getOffer()).toBe(token);
    const again = await fresh();
    again.set(setup);
    expect(again.getOffer()).toBeNull();
    expect((await fresh()).getOffer()).toBeNull();
  });

  it('leaves any other fragment alone', async () => {
    window.history.replaceState(null, '', '/#project-hub');
    const store = await fresh();
    expect(store.getOffer()).toBeNull();
    expect(window.location.hash).toBe('#project-hub');
  });

  it('drops an older stored setup when a fresh #engine= offer is already stored on load, while preserving a legacy opt-out', async () => {
    const olderSetup = { ...setup, pairingAddress: 'http://127.0.0.1:48732#' + '11'.repeat(32) };
    const freshToken = '22'.repeat(32);
    sessionStorage.setItem('gimpshop.generalImage.engine', JSON.stringify(olderSetup));
    sessionStorage.setItem('gimpshop.generalImage.engineOffer', freshToken);
    const store = await fresh();
    expect(store.getOffer()).toBe(freshToken);
    expect(store.get()).toBeNull();
    expect(sessionStorage.getItem('gimpshop.generalImage.engine')).toBeNull();
    expect(sessionStorage.getItem('gimpshop.generalImage.engineOffer')).toBe(freshToken);
    const { usePaidImageGenerationPreference } = await import('@/lib/shell/paidImageGenerationPreference');
    expect(usePaidImageGenerationPreference.getState().choice).toBe(false);
  });

  it('drops an active setup when offer() or consumeOfferFromLocation() supplies a fresh token', async () => {
    const freshToken = '33'.repeat(32);
    const store = await fresh();
    store.set(withImageService);
    store.offer(freshToken);
    expect(store.getOffer()).toBe(freshToken);
    expect(store.get()).toBeNull();
    expect(sessionStorage.getItem('gimpshop.generalImage.engine')).toBeNull();
    expect(sessionStorage.getItem('gimpshop.generalImage.engineOffer')).toBe(freshToken);

    const linkToken = '44'.repeat(32);
    store.set(withImageService);
    window.history.replaceState(null, '', '/#engine=' + linkToken);
    expect(store.consumeOfferFromLocation()).toBe(true);
    expect(window.location.hash).toBe('');
    expect(store.getOffer()).toBe(linkToken);
    expect(store.get()).toBeNull();
    expect(sessionStorage.getItem('gimpshop.generalImage.engine')).toBeNull();
    expect(sessionStorage.getItem('gimpshop.generalImage.engineOffer')).toBe(linkToken);
  });
});
