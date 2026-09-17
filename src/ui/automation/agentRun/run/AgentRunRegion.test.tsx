// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  AGENT_WORKSPACE_DEFAULT_WIDTH,
  useAgentWorkspaceStore,
} from '@/lib/shell/agentWorkspaceLayout';
import {
  AgentRunLedgerRegion,
  AgentRunRegion,
} from '@/ui/automation/agentRun/run/AgentRunRegion';
import { AGENT_RUN_DECISION_REGION_SUMMARY_COPY } from '@/ui/automation/agentRun/workspace/copy';

beforeEach(() => {
  useAgentWorkspaceStore.setState({
    ledgerHost: null,
    ledgerOpen: false,
    open: false,
    width: AGENT_WORKSPACE_DEFAULT_WIDTH,
  });
});

afterEach(() => {
  cleanup();
});

describe('AgentRunRegion', () => {
  it('names itself from the shared region label and labels its own landmark', () => {
    render(
      <AgentRunRegion region="stream">
        <p>live</p>
      </AgentRunRegion>,
    );

    const region = document.querySelector('[data-agent-run-region="stream"]');
    if (!region) throw new Error('Expected the stream region');
    expect(
      screen.getByRole('heading', { level: 2, name: 'Watch' }).id,
    ).toBe('agent-run-region-stream-heading');
    expect(region.getAttribute('aria-labelledby')).toBe(
      'agent-run-region-stream-heading',
    );
  });

  /*
   * OAS M6 (root's review, finding 5) — the intake region hides its heading
   * (the header one line above already titles the surface) but stays named,
   * so `aria-labelledby` resolves and the summary is the first visible line.
   */
  it('keeps the region named when the heading is visually hidden', () => {
    render(<AgentRunRegion headingHidden region="intake" summary="Say what you want." />);
    const region = screen.getByRole('region', { name: 'Agent Run' });
    const heading = screen.getByRole('heading', { level: 2, name: 'Agent Run' });
    expect(heading.className).toContain('sr-only');
    expect(region.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(screen.getByText('Say what you want.')).toBeTruthy();
  });

  it('renders an explicit heading and a wrapping summary instead of the default label', () => {
    render(
      <AgentRunRegion
        heading="Decide"
        region="decision"
        summary={AGENT_RUN_DECISION_REGION_SUMMARY_COPY}
      />,
    );

    const summary = screen.getByText(
      AGENT_RUN_DECISION_REGION_SUMMARY_COPY,
    );
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Decide');
    // Truncation is a bug, not a style: a region summary must never be
    // clipped mid-word the way the old dock group headers were.
    expect(summary.className).not.toContain('truncate');
  });

  it('keeps the region mounted with an elided body when every child is null', () => {
    const { container } = render(
      <AgentRunRegion region="decision">{null}</AgentRunRegion>,
    );

    const region = container.querySelector('[data-agent-run-region="decision"]');
    if (!region) throw new Error('Expected the decision region');
    const body = region.lastElementChild;
    if (!body) throw new Error('Expected the region body');
    expect(screen.getByRole('heading', { level: 2, name: 'Decide' })).toBeTruthy();
    expect(body.childElementCount).toBe(0);
    // `empty:hidden` collapses the 16 px body padding without unmounting the
    // region, so the column's structure never changes shape mid-run.
    expect(body.className).toContain('empty:hidden');
  });

  it('places one control beside the heading when a header slot is given', () => {
    render(
      <AgentRunRegion
        headerSlot={<button type="button">Details</button>}
        region="intake"
      />,
    );

    expect(screen.getByRole('button', { name: 'Details' })).toBeTruthy();
  });
});

describe('AgentRunLedgerRegion', () => {
  it('renders in place when no shell has registered a drawer host', () => {
    const { container } = render(
      <AgentRunLedgerRegion>
        <p>receipt</p>
      </AgentRunLedgerRegion>,
    );

    const inline = container.querySelector('[data-agent-run-ledger="inline"]');
    if (!inline) throw new Error('Expected the inline ledger');
    expect(inline.textContent).toBe('receipt');
  });

  it("portals into the shell's drawer host once one is registered", () => {
    const host = document.createElement('div');
    host.id = 'ledger-host';
    document.body.append(host);
    useAgentWorkspaceStore.setState({ ledgerHost: host });

    const { container } = render(
      <AgentRunLedgerRegion>
        <p>receipt</p>
      </AgentRunLedgerRegion>,
    );

    expect(container.querySelector('[data-agent-run-ledger="inline"]')).toBeNull();
    const drawer = host.querySelector('[data-agent-run-ledger="drawer"]');
    if (!drawer) throw new Error('Expected the drawer ledger');
    expect(drawer.textContent).toBe('receipt');

    cleanup();
    host.remove();
  });

  it('keeps portaled ledger content inside whatever automation boundary hosts the drawer', () => {
    // A React portal moves the DOM node out of its ancestor chain even though
    // the React tree is unchanged, and `isAutomationWorkspaceTarget` walks the
    // DOM with `closest()`. The receipt tail and run history are written under
    // AgentRunWorkspace's own boundary; the shell has to re-establish one on
    // the drawer or they lose it, and the editor's global keymap stays live
    // over them. Nothing about this is visible to a render assertion.
    const host = document.createElement('div');
    host.setAttribute('data-automation-workspace-host', 'true');
    document.body.append(host);
    useAgentWorkspaceStore.setState({ ledgerHost: host });

    render(
      <AgentRunLedgerRegion>
        <button type="button">Copy receipt</button>
      </AgentRunLedgerRegion>,
    );

    const copy = screen.getByRole('button', { name: 'Copy receipt' });
    expect(copy.closest('[data-automation-workspace-host]')).toBe(host);

    cleanup();
    host.remove();
  });

  it('keeps every ledger child in one drawer, in render order', () => {
    const host = document.createElement('div');
    document.body.append(host);
    useAgentWorkspaceStore.setState({ ledgerHost: host });

    render(
      <>
        <AgentRunLedgerRegion>
          <p>receipt</p>
        </AgentRunLedgerRegion>
        <AgentRunLedgerRegion>
          <p>history</p>
        </AgentRunLedgerRegion>
      </>,
    );

    expect(
      [...host.querySelectorAll('[data-agent-run-ledger="drawer"]')].map(
        (node) => node.textContent,
      ),
    ).toEqual(['receipt', 'history']);

    cleanup();
    host.remove();
  });
});
