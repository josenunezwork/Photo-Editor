import { describe, expect, it } from 'vitest';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { askSubmitLabel } from '@/ui/automation/agentRun/creative/partner/askSubmitLabel';

describe('askSubmitLabel', () => {
  it('names the engine only for the engine route', () => {
    expect(askSubmitLabel({ route: 'engine', needsAnswer: false, steer: false })).toBe('Send to Image Engine');
    expect(askSubmitLabel({ route: 'device', needsAnswer: false, steer: false })).toBe('Send');
    // No route named: the same neutral name; nothing says this device for words that may go to the engine.
    expect(askSubmitLabel({ route: null, needsAnswer: false, steer: false })).toBe('Send');
  });
  // The composer's engine press reads the same route-to-name rule as Ask's reply buttons: it never says Send for a
  // press that only opens the Send card, setup, or a project page's photo.
  it('names an engine press by where it lands', () => {
    const engine = (engineOpen: 'express' | 'review' | 'setup' | 'hub-photo') => askSubmitLabel({ route: 'engine', needsAnswer: false, steer: false, engineOpen });
    expect(engine('express')).toBe('Send to Image Engine');
    expect(engine('review')).toBe('Review and Send…');
    expect(engine('setup')).toBe(ASK_COPY.openInEngine);
    expect(engine('hub-photo')).toBe(ASK_COPY.openInEngine);
    // Only the engine route reads it.
    expect(askSubmitLabel({ route: 'device', needsAnswer: false, steer: false, engineOpen: 'review' })).toBe('Send');
    expect(askSubmitLabel({ route: 'engine', needsAnswer: true, steer: false, engineOpen: 'review' })).toBe('Send');
  });
  it('lets a reply or a steer win over the route, under the one name Send', () => {
    expect(askSubmitLabel({ route: 'engine', needsAnswer: true, steer: true })).toBe('Send');
    expect(askSubmitLabel({ route: 'engine', needsAnswer: false, steer: true })).toBe('Send');
    expect(askSubmitLabel({ route: 'device', needsAnswer: true, steer: false })).toBe('Send');
    expect(ASK_COPY.submit).toBe('Send');
  });
});
