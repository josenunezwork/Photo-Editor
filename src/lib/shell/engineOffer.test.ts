// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ENGINE_OFFER_STORAGE_KEY, consumeEngineOfferFromLocation } from './engineOffer';

const token = '0a'.repeat(32);
afterEach(() => { sessionStorage.clear(); window.history.replaceState(null, '', '/'); });

describe('consumeEngineOfferFromLocation (ADR 0097)', () => {
  it('takes an exact #engine= token out of the address bar and keeps it for the tab', () => {
    window.history.replaceState(null, '', '/?x=1#engine=' + token);
    expect(consumeEngineOfferFromLocation()).toBe(true);
    expect(window.location.hash).toBe('');
    expect(window.location.search).toBe('?x=1');
    expect(sessionStorage.getItem(ENGINE_OFFER_STORAGE_KEY)).toBe(token);
    expect(localStorage.length).toBe(0);
  });

  it('leaves every other fragment alone', () => {
    for (const hash of ['#project-hub', '#engine=' + token + 'f', '#engine=' + token.toUpperCase(), '#engine=']) {
      window.history.replaceState(null, '', '/' + hash);
      expect(consumeEngineOfferFromLocation()).toBe(false);
      expect(window.location.hash).toBe(hash);
      expect(sessionStorage.getItem(ENGINE_OFFER_STORAGE_KEY)).toBeNull();
    }
  });
});
