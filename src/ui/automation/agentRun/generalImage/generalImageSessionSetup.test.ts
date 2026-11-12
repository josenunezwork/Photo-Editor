// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const token = 'ab'.repeat(32);
const setup = { pairingAddress: 'http://127.0.0.1:48732#' + token, sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted' as const };

async function fresh() {
  vi.resetModules();
  return (await import('./generalImageSessionSetup')).generalImageSessionSetup;
}

afterEach(() => { sessionStorage.clear(); window.history.replaceState(null, '', '/'); });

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
});
