import { describe, expect, it, vi } from 'vitest';

import { createAgentAutopilotSettlementLatchV1 } from './agentAutopilotSettlementPublication';

describe('Autopilot settlement publication latch', () => {
  it('waits for late native output after Stop has already settled', () => {
    const latch = createAgentAutopilotSettlementLatchV1();
    const publish = vi.fn();

    latch.settle(publish);
    expect(publish).not.toHaveBeenCalled();
    latch.resolveOutput('output-after-stop');

    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith('output-after-stop', false);
  });

  it('publishes when terminal settlement follows an already resolved output', () => {
    const latch = createAgentAutopilotSettlementLatchV1();
    const publish = vi.fn();

    latch.resolveOutput('output-before-terminal');
    expect(publish).not.toHaveBeenCalled();
    latch.settle(publish);

    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith('output-before-terminal', false);
  });

  it('distinguishes resolved no-output from publication still pending', () => {
    const latch = createAgentAutopilotSettlementLatchV1();
    const publish = vi.fn();

    latch.settle(publish);
    expect(publish).not.toHaveBeenCalled();
    latch.resolveOutput(null);

    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith(null, false);
  });

  it('uses only the first settlement and output signals, even through reentrancy', () => {
    const latch = createAgentAutopilotSettlementLatchV1();
    const duplicatePublish = vi.fn();
    const publish = vi.fn(() => {
      latch.resolveOutput('reentrant-output');
      latch.settle(duplicatePublish);
      throw new Error('history unavailable');
    });

    latch.settle(publish);
    latch.settle(duplicatePublish);
    latch.resolveOutput('first-output');
    latch.resolveOutput('second-output');

    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith('first-output', false);
    expect(duplicatePublish).not.toHaveBeenCalled();
  });

  it('keeps task epochs independent when an older task resolves later', () => {
    const older = createAgentAutopilotSettlementLatchV1();
    const newer = createAgentAutopilotSettlementLatchV1();
    const olderPublish = vi.fn();
    const newerPublish = vi.fn();

    older.settle(olderPublish);
    newer.settle(newerPublish);
    newer.resolveOutput('newer-output');
    older.resolveOutput('older-output');

    expect(newerPublish).toHaveBeenCalledOnce();
    expect(newerPublish).toHaveBeenCalledWith('newer-output', false);
    expect(olderPublish).toHaveBeenCalledOnce();
    expect(olderPublish).toHaveBeenCalledWith('older-output', false);
  });

  it('carries late publication uncertainty with the factual output id', () => {
    const latch = createAgentAutopilotSettlementLatchV1();
    const publish = vi.fn();

    latch.settle(publish);
    latch.resolveOutput('possibly-published-output', true);

    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith('possibly-published-output', true);
  });

  it('carries late publication uncertainty when no output id was recoverable', () => {
    const latch = createAgentAutopilotSettlementLatchV1();
    const publish = vi.fn();

    latch.settle(publish);
    latch.resolveOutput(null, true);

    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith(null, true);
  });

  it('retains uncertainty when publication resolves before terminal settlement', () => {
    const latch = createAgentAutopilotSettlementLatchV1();
    const publish = vi.fn();

    latch.resolveOutput('early-uncertain-output', true);
    latch.resolveOutput('duplicate-certain-output', false);
    latch.settle(publish);

    expect(publish).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith('early-uncertain-output', true);
  });
});
