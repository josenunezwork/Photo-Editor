import { describe, expect, it } from 'vitest';
import { ASK_COPY } from './askCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';
import { askEngineOpenLabel, askEngineOpenRoute, askEngineOpenTarget } from './askEngineOpenRoute';

describe('askEngineOpenRoute', () => {
  it('starts at once only with a remembered setup and words that need no Send card', () => {
    expect(askEngineOpenRoute(true, false, () => false)).toBe('express');
    expect(askEngineOpenRoute(true, true, () => false)).toBe('express');
    expect(askEngineOpenRoute(true, false, () => true)).toBe('review');
    expect(askEngineOpenRoute(false, true, () => false)).toBe('review');
    expect(askEngineOpenRoute(false, false, () => false)).toBe('setup');
  });

  it('reads the words only when a remembered setup could send them at once', () => {
    let reads = 0;
    askEngineOpenRoute(false, true, () => { reads += 1; return false; });
    askEngineOpenRoute(false, false, () => { reads += 1; return false; });
    expect(reads).toBe(0);
  });

  it('names each route by where the press goes', () => {
    expect(askEngineOpenLabel('express')).toBe(ASK_OFFER_COPY.sendToEngine);
    expect(askEngineOpenLabel('review')).toBe(ASK_OFFER_COPY.reviewInEngine);
    expect(askEngineOpenLabel('setup')).toBe(ASK_COPY.openInEngine);
    expect(askEngineOpenLabel(undefined)).toBe(ASK_COPY.openInEngine);
  });

  it('names a press that stops at the Send card for paid images as a review', () => {
    expect(askEngineOpenLabel(askEngineOpenTarget('express', () => false, true))).toBe(ASK_OFFER_COPY.reviewInEngine);
    expect(askEngineOpenTarget('setup', () => false, true)).toBe('setup');
    expect(askEngineOpenTarget('express', () => true, true)).toBe('hub-photo');
  });

  it('beside a project page a non-setup press opens the page photo, so the button keeps the neutral name', () => {
    expect(askEngineOpenTarget('express', () => true)).toBe('hub-photo');
    expect(askEngineOpenTarget('review', () => true)).toBe('hub-photo');
    expect(askEngineOpenLabel(askEngineOpenTarget('express', () => true))).toBe(ASK_COPY.openInEngine);
    expect(askEngineOpenLabel(askEngineOpenTarget('review', () => true))).toBe(ASK_COPY.openInEngine);
    expect(askEngineOpenTarget('express', () => false)).toBe('express');
    expect(askEngineOpenTarget('review', () => false)).toBe('review');
    let reads = 0;
    expect(askEngineOpenTarget('setup', () => { reads += 1; return true; })).toBe('setup');
    expect(reads).toBe(0);
  });
});
