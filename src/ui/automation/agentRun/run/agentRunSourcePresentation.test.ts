import { describe, expect, it } from 'vitest';

import { presentAgentRunSourceV1 } from './agentRunSourcePresentation';

describe('presentAgentRunSourceV1', () => {
  it.each([
    ['local planner', 'local-planner', null, 'local', 'On-device'],
    ['Gemini companion', 'gemini', 'companion', 'provider', 'Gemini companion'],
    ['hosted Gemini', 'gemini', 'hosted', 'provider', 'Hosted Gemini'],
    ['unavailable Gemini', 'gemini', null, 'provider', 'Gemini unavailable'],
    ['direct OpenAI', 'openai-browser', null, 'direct-provider', 'OpenAI (your API key)'],
    ['direct Gemini', 'gemini-browser', null, 'direct-provider', 'Gemini (your API key)'],
  ] as const)('projects %s truthfully', (_caseName, runSource, providerVariant, kind, sourceLabel) => {
    expect(presentAgentRunSourceV1({ runSource, providerVariant })).toMatchObject({
      kind,
      providerVariant,
      sourceLabel,
    });
  });

  it('does not mutate a null transport variant into local for browser providers', () => {
    for (const runSource of ['openai-browser', 'gemini-browser'] as const) {
      const presentation = presentAgentRunSourceV1({ runSource, providerVariant: null });
      expect(presentation.kind).not.toBe('local');
      expect(presentation.sourceLabel).not.toBe('On-device');
      expect(presentation.kind).toBe('direct-provider');
      if (presentation.kind === 'direct-provider')
        expect(presentation.directTransferSentence).toMatch(/directly from this browser/u);
    }
  });
});
