import { describe, expect, it } from 'vitest';

import { ASK_COPY } from './askCopy';
import { askSendKind } from './askSendKind';
import { askSubmitLabel } from './askSubmitLabel';

describe('askSendKind', () => {
  it('names each of the four sends from its button name', () => {
    expect(askSendKind(ASK_COPY.submit)).toBe('show');
    expect(askSendKind(ASK_COPY.submitEngine)).toBe('engine');
    expect(askSendKind(ASK_COPY.steer)).toBe('steer');
    expect(askSendKind(ASK_COPY.answer)).toBe('reply');
  });

  it('gives the four names four different kinds', () => {
    const kinds = [ASK_COPY.submit, ASK_COPY.submitEngine, ASK_COPY.steer, ASK_COPY.answer].map(askSendKind);
    expect(new Set(kinds).size).toBe(4);
  });

  it('covers every name askSubmitLabel can return', () => {
    const kinds = new Set<string>();
    for (const route of ['device', 'engine', null] as const) for (const needsAnswer of [false, true]) for (const steer of [false, true]) {
      kinds.add(askSendKind(askSubmitLabel({ route, needsAnswer, steer })));
    }
    for (const engineOpen of ['express', 'review', 'setup', 'hub-photo'] as const) {
      expect(askSendKind(askSubmitLabel({ route: 'engine', needsAnswer: false, steer: false, engineOpen }))).toBe('engine');
    }
    expect([...kinds].sort()).toEqual(['engine', 'reply', 'show', 'steer']);
  });

  it('draws the plain arrow for a name it does not know', () => {
    expect(askSendKind('Something Else')).toBe('show');
    expect(askSendKind('')).toBe('show');
  });
});
