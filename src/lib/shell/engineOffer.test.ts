// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { ENGINE_OFFER_STORAGE_KEY, consumeEngineOfferFromLocation, takeEngineLinkArrival } from './engineOffer';

const token = '0a'.repeat(32);
afterEach(() => { takeEngineLinkArrival(); sessionStorage.clear(); window.history.replaceState(null, '', '/'); });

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

  it('reports the arrival once, as a flag and never the token (UX10 F2)', () => {
    expect(takeEngineLinkArrival()).toBe(false);
    window.history.replaceState(null, '', '/#engine=' + token);
    consumeEngineOfferFromLocation();
    expect(takeEngineLinkArrival()).toBe(true);
    expect(takeEngineLinkArrival()).toBe(false);
    // A reload of the same tab still holds the stored offer, but nothing arrived by link.
    expect(consumeEngineOfferFromLocation()).toBe(false);
    expect(takeEngineLinkArrival()).toBe(false);
  });

  it('reports no arrival for any other fragment', () => {
    window.history.replaceState(null, '', '/#project-hub');
    consumeEngineOfferFromLocation();
    expect(takeEngineLinkArrival()).toBe(false);
  });
});
