// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENGINE_OFFER_STORAGE_KEY, consumeEngineOfferFromLocation, setEngineLinkTaker, takeEngineLinkArrival, watchEngineLinks } from './engineOffer';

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

describe('watchEngineLinks (ADR 0097, a link opened in a running tab)', () => {
  it('takes the link out of the address bar and gives it to the connection, or keeps it for the tab until that has loaded', () => {
    const arrived = vi.fn(), taker = vi.fn();
    const stop = watchEngineLinks(arrived);
    const openLink = (hash: string) => { window.history.replaceState(null, '', '/?x=1' + hash); window.dispatchEvent(new HashChangeEvent('hashchange')); };
    openLink('#engine=' + token);
    expect(window.location.href.endsWith('/?x=1')).toBe(true);
    expect(sessionStorage.getItem(ENGINE_OFFER_STORAGE_KEY)).toBe(token);
    sessionStorage.clear();
    setEngineLinkTaker(taker);
    openLink('#engine=' + token);
    expect(taker).toHaveBeenCalledExactlyOnceWith(token);
    expect(window.location.hash).toBe('');
    // What becomes of it is the connection's decision, so nothing is stored here.
    expect(sessionStorage.length + localStorage.length).toBe(0);
    expect(arrived).toHaveBeenCalledTimes(2);
    openLink('#project-hub');
    expect(window.location.hash).toBe('#project-hub');
    expect(taker).toHaveBeenCalledOnce();
    expect(arrived).toHaveBeenCalledTimes(2);
    stop(); setEngineLinkTaker(null);
  });
});
