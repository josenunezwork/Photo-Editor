// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentStagePortsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { AskExperience } from './AskExperience';
import { ASK_COPY, ASK_REFUSAL_COPY } from './askCopy';

/*
 * Over the real coordinator: after Stop it refuses every new request until Continue, so Ask names Continue and offers
 * nothing it would refuse. A fixture view leaves sending enabled and hides exactly this.
 */

afterEach(cleanup);

function setup() {
  const source = creativeAssignmentSourceFixtureV1();
  const interpret = vi.fn<CreativeAssignmentStagePortsV1['interpret']>((_request, signal) => new Promise(resolve => {
    signal.addEventListener('abort', () => resolve({ code: 'refused', reason: 'cancelled' }));
  }));
  const stages = { observe: async (request: { attempt: { source: unknown } }) => ({ code: 'observed', source: request.attempt.source }), interpret,
    propose: vi.fn(), render: vi.fn(), evaluate: vi.fn(), dismissPreview: vi.fn(), release: vi.fn() } as unknown as CreativeAssignmentStagePortsV1;
  const coverage = { getSnapshot: () => ({ allowanceId: null, status: 'none' as const, requestsSpent: 0, requestsLimit: 0, modelAttemptsSpent: 0, modelAttemptsLimit: 0,
    automaticRevisionsSpent: 0, automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null }),
  admit: () => ({ code: 'admitted' as const }), revoke: vi.fn(), continue: () => ({ code: 'covered' as const }) };
  const { client } = createCreativeAssignmentCoordinatorV1({ sessionId: 'session-1', assignmentId: 'assignment-1', source,
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null }, stages, coverage });
  function Host() {
    const view = useSyncExternalStore(client.subscribe, client.getView);
    return <AskExperience view={view} draft={{ text: '', context: null }} onDraftChange={vi.fn()} onInput={input => client.dispatch(input)} onKeep={vi.fn()}
      presentation="column" activeBody="conversation" onBodyChange={vi.fn()} onShowEditorPanels={vi.fn()} onRequestReview={vi.fn()}
      messages={[{ id: 'request-1', role: 'user', text: 'Make it warmer' }]} />;
  }
  return { client, interpret, Host };
}
const shown = (text: string) => screen.queryAllByText(text).filter(node => !node.closest('.sr-only'));

it('after Stop, points to Continue and offers no Try Again; Continue runs the stopped request', async () => {
  const { client, interpret, Host } = setup();
  render(<Host />);
  act(() => { client.dispatch({ type: 'submit', text: 'Make it warmer', context: client.getView().inputContext }); });
  await waitFor(() => expect(interpret).toHaveBeenCalledTimes(1));
  expect(client.getView().execution).toBe('interpreting');
  act(() => { client.dispatch({ type: 'stop' }); });
  await waitFor(() => expect(client.getView().execution).toBe('stopped'));
  expect(client.dispatch({ type: 'submit', text: 'Make it cooler', context: client.getView().inputContext })).toEqual({ code: 'refused', reason: 'cancelled' });
  expect(shown('Stopped. Choose Continue to go on.')).toHaveLength(1);
  expect(screen.queryByText(ASK_REFUSAL_COPY.cancelled)).toBeNull();
  expect(screen.queryByRole('button', { name: ASK_COPY.tryAgain })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.resume }));
  await waitFor(() => expect(interpret).toHaveBeenCalledTimes(2));
  act(() => { client.dispatch({ type: 'stop' }); });
});
