// @vitest-environment jsdom
/**
 * ADR 0024 amendment follow-up — the receipt surfaces state the partition
 * remainder. The notice is shared between the run surface's receipt tail and
 * the Run History detail (`runLedgerPresentation.tsx`), in the plan card's
 * wording, and it re-checks stored data defensively because a stored receipt
 * is untrusted persisted input.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { buildAgentRunReceiptV1 } from '@/lib/automation/agent/run/agentRunReceipt';
import { RunReceiptTail } from './RunReceiptTail';
import {
  AGENT_RUN_APPROVED_STEPS_ONLY_COPY,
  AGENT_RUN_UNSERVED_HEADING_COPY,
} from '@/ui/automation/agentRun/workspace/copy';
import { UnservedClausesNotice } from './runLedgerPresentation';

const digest = 'a'.repeat(64);

const receiptInput = () => ({
  model: 'agent-local-planner-v1',
  profile: 'agentic-reasoning-v1',
  budget: { maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 },
  counts: { turns: 1, mutations: 0, visualObservations: 0 },
  terminal: { stage: 'finished', status: 'agent-completed' },
  journal: [
    {
      turn: 1, actionId: 'inspect-1', kind: 'execution',
      tool: 'gimpshop.inspect_image', outcome: 'ok', sideEffect: 'none',
      revisionBefore: 3, revisionAfter: 3, summaryCode: 'executed', errorCode: null,
    },
  ],
  readResults: [
    {
      actionId: 'inspect-1',
      observationDigest: digest,
      documentRevision: 3,
      result: {
        version: 'agent-image-inspection-v1', scope: 'document',
        sampleCount: 12, metrics: { contrast: { p01ToP99: 5000 } }, digest,
      },
    },
  ],
  unservedClauses: [
    { text: 'crop it square', reason: 'unsafe-term:crop' },
    { text: 'make it pop', reason: 'unmatched' },
  ],
});

describe('receipt surfaces state the partition remainder (ADR 0024 amendment)', () => {
  afterEach(cleanup);

  it("renders the remainder on the run surface's receipt tail", () => {
    const receipt = buildAgentRunReceiptV1(receiptInput());
    expect(receipt?.unservedClauses).toHaveLength(2);
    render(
      <RunReceiptTail
        journalRunKey="fixture-run"
        copyBusy={false}
        feedback={null}
        hasReceipt
        journal={[]}
        onCopy={() => undefined}
        onDownload={() => undefined}
        receipt={receipt}
        telemetry={null}
        timeline={[]}
      />,
    );
    const notice = screen.getByTestId('agent-run-receipt-unserved');
    expect(notice.textContent).toContain(AGENT_RUN_UNSERVED_HEADING_COPY);
    expect(notice.textContent).toContain('“crop it square”');
    expect(notice.textContent).toContain('needs you (crop is a human step here)');
    expect(notice.textContent).toContain('“make it pop”');
    expect(notice.textContent).toContain('not something the on-device planner knows yet');
    expect(notice.textContent).toContain(AGENT_RUN_APPROVED_STEPS_ONLY_COPY);
  });

  it('renders nothing for a receipt without a remainder', () => {
    const { unservedClauses: _omitted, ...withoutRemainder } = receiptInput();
    const receipt = buildAgentRunReceiptV1(withoutRemainder);
    render(
      <RunReceiptTail
        journalRunKey="fixture-run"
        copyBusy={false}
        feedback={null}
        hasReceipt
        journal={[]}
        onCopy={() => undefined}
        onDownload={() => undefined}
        receipt={receipt}
        telemetry={null}
        timeline={[]}
      />,
    );
    expect(screen.queryByTestId('agent-run-receipt-unserved')).toBeNull();
  });

  it('defensively drops stored entries outside the closed grammar', () => {
    render(
      <UnservedClausesNotice
        testId="stored-run-unserved"
        unservedClauses={[
          { text: 'crop it square', reason: 'unsafe-term:crop' },
          // Out-of-grammar rows a rewritten stored receipt could carry.
          { text: 'smuggled', reason: 'model-authored-reason' },
          { text: '', reason: 'unmatched' },
        ] as never}
      />,
    );
    const notice = screen.getByTestId('stored-run-unserved');
    expect(notice.textContent).toContain('“crop it square”');
    expect(notice.textContent).not.toContain('smuggled');
    expect(notice.getAttribute('data-agent-run-unserved-clauses')).toBe('1');
  });
});
