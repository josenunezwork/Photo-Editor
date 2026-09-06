// @vitest-environment jsdom
/**
 * Attribution of MCP external-command results.
 *
 * The panel posts an arrival's result back to a local process that an external
 * agent reads, so "which run produced this text" is an outbound-content
 * question, not a cosmetic one. These cases pin the rule: a result is reported
 * only for the run of the arrival that produced it, and every other way the
 * Agent Command result pane can be written reports nothing at all.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationJobCoordinatorProvider } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { MCP_INBOX_POLL_INTERVAL_MS } from '@/lib/automation/agent/mcp/mcpInboxProtocol';
import { OPENAI_AUTOMATION_BROWSER_RUN_EVENT } from '@/lib/automation/provider/openaiBrowser';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { TooltipProvider } from '@/ui/primitives';

const inboxMock = vi.hoisted(() => ({
  fetchAgentCompanionInbox: vi.fn(),
  reportAgentCompanionInboxResult: vi.fn(),
}));

vi.mock('@/lib/automation/agent/mcp/mcpInboxClient', () => inboxMock);

import { AutomationPanel } from './AutomationPanel';

const ARRIVAL_ID = 'ZmFrZS1yZXF1ZXN0LWlkLTAwMQ';
const ARRIVAL_COMMAND_JSON = '{"command":"list-recipes"}';

function snapshot() {
  const receivedAt = Date.now();

  return {
    entries: [{
      command: 'list-recipes',
      commandJson: ARRIVAL_COMMAND_JSON,
      expiresAt: receivedAt + 600_000,
      id: ARRIVAL_ID,
      receivedAt,
    }],
    generatedAt: receivedAt,
  };
}

/**
 * A run summary from the OpenAI AI-edit harness. This is the payload the
 * blocker leaked: it carries provider response ids and the model name, and it
 * reaches the Agent Command result pane without any Run gesture.
 */
function harnessRunDetail() {
  return {
    imageContext: null,
    imageContextError: null,
    imageContextSource: 'none',
    instruction: 'Warm the highlights',
    model: 'gpt-test-model',
    result: {
      executions: [],
      model: 'gpt-test-model',
      outputText: 'done',
      responseIds: ['resp_leaked_identifier'],
      rounds: 1,
      toolCallCount: 0,
    },
    source: 'mock',
    sourceImageName: null,
  };
}

function renderPanel() {
  return render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <EditorCommandRegistryProvider>
          <AutomationJobCoordinatorProvider>
            <AutomationPanel />
          </AutomationJobCoordinatorProvider>
        </EditorCommandRegistryProvider>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

async function renderWithArrival() {
  const view = renderPanel();

  await screen.findByText('External · MCP');
  await act(async () => {
    fireEvent.click(screen.getByText('Load Into Agent Command'));
  });

  return view;
}

function commandTextarea(): HTMLTextAreaElement {
  return screen.getByLabelText('Automation agent command') as HTMLTextAreaElement;
}

async function clickRun() {
  await act(async () => {
    fireEvent.click(screen.getByText('Run Agent Command'));
  });
}

beforeEach(() => {
  inboxMock.fetchAgentCompanionInbox.mockResolvedValue(snapshot());
  inboxMock.reportAgentCompanionInboxResult.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('AutomationPanel MCP arrival reporting', () => {
  it('renders a parked arrival as an external, human-gated card', async () => {
    renderPanel();

    await screen.findByText('External · MCP');
    expect(screen.getByText('list-recipes')).toBeTruthy();
    expect(inboxMock.reportAgentCompanionInboxResult).not.toHaveBeenCalled();
  });

  it('reports the arrival only for the run of that arrival', async () => {
    await renderWithArrival();
    expect(commandTextarea().value).toBe(ARRIVAL_COMMAND_JSON);

    await clickRun();

    await waitFor(() => {
      expect(inboxMock.reportAgentCompanionInboxResult).toHaveBeenCalledTimes(1);
    });
    const report = inboxMock.reportAgentCompanionInboxResult.mock.calls[0]?.[0] as {
      id: string;
      outcome: string;
      resultText: string;
    };
    expect(report.id).toBe(ARRIVAL_ID);
    expect(report.outcome).toBe('completed');
    expect(report.resultText.length).toBeGreaterThan(0);
  });

  it('reports nothing when another feature writes the result pane after a load', async () => {
    await renderWithArrival();

    // No Run gesture. The AI-edit harness writes the result pane on its own,
    // exactly as an in-page `window.gimpshopAutomation` script can.
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(OPENAI_AUTOMATION_BROWSER_RUN_EVENT, { detail: harnessRunDetail() }),
      );
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Automation agent command result')).toBeTruthy();
    });
    expect(inboxMock.reportAgentCompanionInboxResult).not.toHaveBeenCalled();
  });

  it('reports nothing when the operator edits the loaded command and runs something else', async () => {
    await renderWithArrival();

    await act(async () => {
      fireEvent.change(commandTextarea(), { target: { value: '{"command":"get-manifest"}' } });
    });
    await clickRun();

    await waitFor(() => {
      expect(screen.getByLabelText('Automation agent command result')).toBeTruthy();
    });
    expect(inboxMock.reportAgentCompanionInboxResult).not.toHaveBeenCalled();
  });

  it('reports nothing for a run that happens without any arrival loaded', async () => {
    renderPanel();
    await screen.findByText('External · MCP');

    await act(async () => {
      fireEvent.change(commandTextarea(), { target: { value: ARRIVAL_COMMAND_JSON } });
    });
    await clickRun();

    await waitFor(() => {
      expect(screen.getByLabelText('Automation agent command result')).toBeTruthy();
    });
    expect(inboxMock.reportAgentCompanionInboxResult).not.toHaveBeenCalled();
  });

  it('reports nothing once the arrival has left the inbox snapshot', async () => {
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval');
    const view = await renderWithArrival();

    inboxMock.fetchAgentCompanionInbox.mockResolvedValue({ entries: [], generatedAt: Date.now() });
    const pollRegistration = setIntervalSpy.mock.calls.findIndex(
      ([, delay]) => delay === MCP_INBOX_POLL_INTERVAL_MS,
    );
    const poll = setIntervalSpy.mock.calls[pollRegistration]?.[0];
    if (typeof poll !== 'function') {
      throw new Error('Expected the MCP inbox to register its production poll interval');
    }

    // Exercise the exact registered production interval callback instead of
    // idling for a poll period. The card must still disappear before the run.
    await act(async () => {
      poll();
    });
    await waitFor(() => {
      expect(screen.queryByText('External · MCP')).toBeNull();
    });

    await clickRun();

    await waitFor(() => {
      expect(screen.getByLabelText('Automation agent command result')).toBeTruthy();
    });
    expect(inboxMock.reportAgentCompanionInboxResult).not.toHaveBeenCalled();

    view.unmount();
    expect(clearIntervalSpy).toHaveBeenCalledWith(
      setIntervalSpy.mock.results[pollRegistration]?.value,
    );
  });

  it('records a dismissal as dismissed, with no result text', async () => {
    renderPanel();
    await screen.findByText('External · MCP');

    await act(async () => {
      fireEvent.click(screen.getByText('Dismiss'));
    });

    await waitFor(() => {
      expect(inboxMock.reportAgentCompanionInboxResult).toHaveBeenCalledTimes(1);
    });
    expect(inboxMock.reportAgentCompanionInboxResult.mock.calls[0]?.[0]).toEqual({
      id: ARRIVAL_ID,
      outcome: 'dismissed',
    });
  });
});
