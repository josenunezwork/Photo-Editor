import { describe, expect, it } from 'vitest';

import { ASK_COPY } from './askCopy';
import { ASK_OFFER_COPY } from './askOfferCopy';
import { askSendKind } from './askSendKind';
import { askSubmitLabel } from './askSubmitLabel';

describe('askSendKind', () => {
  it('names each of the four sends: the engine from its name, the rest from the kind passed beside the one name Send', () => {
    expect(askSendKind(ASK_COPY.submit)).toBe('show');
    expect(askSendKind(ASK_COPY.submitEngine)).toBe('engine');
    expect(askSendKind(ASK_COPY.submit, 'steer')).toBe('steer');
    expect(askSendKind(ASK_COPY.submit, 'reply')).toBe('reply');
  });

  it('keeps the engine kind for every engine name, whatever kind is passed beside it', () => {
    for (const name of [ASK_COPY.submitEngine, ASK_OFFER_COPY.reviewInEngine, ASK_COPY.openInEngine]) {
      for (const words of ['show', 'steer', 'reply'] as const) expect(askSendKind(name, words)).toBe('engine');
    }
  });

  it('gives every name askSubmitLabel returns off the engine the one name Send', () => {
    const names = new Set<string>();
    for (const route of ['device', 'engine', null] as const) for (const needsAnswer of [false, true]) for (const steer of [false, true]) {
      const name = askSubmitLabel({ route, needsAnswer, steer });
      if (askSendKind(name) !== 'engine') names.add(name);
    }
    for (const engineOpen of ['express', 'review', 'setup', 'hub-photo'] as const) {
      expect(askSendKind(askSubmitLabel({ route: 'engine', needsAnswer: false, steer: false, engineOpen }))).toBe('engine');
    }
    expect([...names]).toEqual(['Send']);
  });

  it('draws the plain arrow for a name it does not know', () => {
    expect(askSendKind('Something Else')).toBe('show');
    expect(askSendKind('')).toBe('show');
  });
});
