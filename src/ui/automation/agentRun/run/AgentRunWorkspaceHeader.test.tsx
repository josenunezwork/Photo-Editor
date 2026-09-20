// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AgentRunWorkspaceHeader } from './AgentRunWorkspaceHeader';
import { presentAgentRunSourceV1 } from './agentRunSourcePresentation';

afterEach(cleanup);

describe('AgentRunWorkspaceHeader source locality', () => {
  it.each([
    ['openai-browser', 'OpenAI (your API key)'],
    ['gemini-browser', 'Gemini (your API key)'],
  ] as const)('shows %s as the selected direct-key source', (runSource, sourceLabel) => {
    render(
      <AgentRunWorkspaceHeader
        presentation="workspace"
        providerConnected={false}
        providerChecking={false}
        sourcePresentation={presentAgentRunSourceV1({ providerVariant: null, runSource })}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(sourceLabel);
    expect(screen.getByRole('status').getAttribute('aria-label')).toContain('selected for a reviewed request');
    expect(screen.queryByText('On-device')).toBeNull();
  });

  it('keeps a null ordinary provider transport provider-labelled', () => {
    render(
      <AgentRunWorkspaceHeader
        presentation="workspace"
        providerConnected={false}
        providerChecking={false}
        sourcePresentation={presentAgentRunSourceV1({ providerVariant: null, runSource: 'gemini' })}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Gemini Unavailable');
    expect(screen.queryByText('On-device')).toBeNull();
  });

  it('keeps a disconnected locked hosted route visibly hosted', () => {
    render(
      <AgentRunWorkspaceHeader
        presentation="workspace"
        providerConnected={false}
        providerChecking={false}
        sourcePresentation={presentAgentRunSourceV1({ providerVariant: 'hosted', runSource: 'gemini' })}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Hosted Gemini Unavailable');
    expect(screen.queryByText('Gemini Ready')).toBeNull();
  });
});
