// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import { AGENT_RUN_PROFILE } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_RUN_RECEIPT_FILENAME,
  agentRunReceiptJsonV1,
  buildAgentRunReceiptV1,
  type AgentRunReceiptV1,
} from '@/lib/automation/agent/run/agentRunReceipt';
import { copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { downloadBlob } from '@/lib/export/encode';
import { RECEIPT_FEEDBACK_COPY } from '@/ui/automation/agentRun/workspace/copy';

import { useAgentRunReceiptActions } from './useAgentRunReceiptActions';

vi.mock('@/lib/clipboard/clipboardText', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/clipboard/clipboardText')>(),
  copyTextToClipboard: vi.fn(),
}));
vi.mock('@/lib/export/encode', () => ({ downloadBlob: vi.fn() }));

function deferredCopy() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function receiptFor(status = 'agent-completed'): AgentRunReceiptV1 {
  const receipt = buildAgentRunReceiptV1({
    model: 'local-planner-v1',
    profile: AGENT_RUN_PROFILE,
    budget: AGENT_RUN_OPERATIONAL_BUDGET,
    counts: { turns: 1, mutations: 0, visualObservations: 0 },
    terminal: { stage: 'finished', status },
    journal: [],
    readResults: [],
  });
  if (!receipt) throw new Error('Receipt fixture is invalid.');
  return receipt;
}

function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string'
      ? resolve(reader.result) : reject(new Error('Receipt blob is not text.'));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('useAgentRunReceiptActions', () => {
  it.each(['resolve', 'reject'] as const)(
    'preserves newer Download feedback when an earlier Copy %s settles',
    async (settlement) => {
      const receipt = receiptFor();
      const pending = deferredCopy();
      vi.mocked(copyTextToClipboard).mockReturnValueOnce(pending.promise);
      const runIdRef = { current: 'run-1' };
      const { result } = renderHook(() => useAgentRunReceiptActions(receipt, runIdRef));
      let copying!: Promise<void>;
      act(() => { copying = result.current.copyRunReceipt(); });
      expect(result.current.receiptCopyBusy).toBe(true);
      expect(copyTextToClipboard).toHaveBeenCalledWith(agentRunReceiptJsonV1(receipt));

      act(() => { result.current.downloadRunReceipt(); });
      expect(result.current.receiptFeedback).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
      expect(result.current.receiptCopyBusy).toBe(true);
      await act(async () => { await result.current.copyRunReceipt(); });
      expect(copyTextToClipboard).toHaveBeenCalledOnce();

      await act(async () => {
        if (settlement === 'resolve') pending.resolve();
        else pending.reject(new Error('Earlier copy failed.'));
        await copying;
      });
      expect(result.current.receiptFeedback).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
      expect(result.current.receiptCopyBusy).toBe(false);
      expect(downloadBlob).toHaveBeenCalledOnce();
    },
  );

  it('admits one pending Copy even before rerender and admits another after settlement', async () => {
    const receipt = receiptFor();
    const pending = deferredCopy();
    vi.mocked(copyTextToClipboard).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined);
    const { result } = renderHook(() => useAgentRunReceiptActions(receipt, { current: 'run-1' }));
    let copying!: Promise<void>;
    const copy = result.current.copyRunReceipt;
    act(() => { copying = copy(); void copy(); });
    expect(copyTextToClipboard).toHaveBeenCalledOnce();
    await act(async () => { pending.resolve(); await copying; });
    expect(result.current.receiptFeedback).toBe(RECEIPT_FEEDBACK_COPY['receipt-copied']);
    expect(result.current.receiptCopyBusy).toBe(false);

    await act(async () => { await result.current.copyRunReceipt(); });
    expect(copyTextToClipboard).toHaveBeenCalledTimes(2);
    expect(result.current.receiptFeedback).toBe(RECEIPT_FEEDBACK_COPY['receipt-copied']);
  });

  it('hides published feedback when the receipt changes and does not restore it without a gesture', () => {
    const first = receiptFor();
    const second = receiptFor('agent-no-safe-action');
    const runIdRef = { current: 'run-1' };
    const { result, rerender } = renderHook(
      (receipt: AgentRunReceiptV1 | null) => useAgentRunReceiptActions(receipt, runIdRef),
      { initialProps: first as AgentRunReceiptV1 | null },
    );
    act(() => { result.current.downloadRunReceipt(); });
    expect(result.current.receiptFeedback).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
    rerender(second);
    expect(result.current.receiptFeedback).toBeNull();
    rerender(first);
    expect(result.current.receiptFeedback).toBeNull();
    rerender(null);
    expect(result.current.receiptFeedback).toBeNull();
    expect(downloadBlob).toHaveBeenCalledOnce();
  });

  it.each(['resolve', 'reject'] as const)(
    'retains Copy admission through receipt replacement and silences old %s feedback when that receipt returns',
    async (settlement) => {
      const first = receiptFor();
      const second = receiptFor('agent-no-safe-action');
      const pending = deferredCopy();
      vi.mocked(copyTextToClipboard).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined);
      const runIdRef = { current: 'run-1' };
      const { result, rerender } = renderHook(
        (receipt: AgentRunReceiptV1) => useAgentRunReceiptActions(receipt, runIdRef),
        { initialProps: first },
      );
      let copying!: Promise<void>;
      act(() => { copying = result.current.copyRunReceipt(); });
      rerender(second);
      expect(result.current.receiptCopyBusy).toBe(true);
      await act(async () => { await result.current.copyRunReceipt(); });
      expect(copyTextToClipboard).toHaveBeenCalledOnce();
      rerender(first);
      expect(result.current.receiptCopyBusy).toBe(true);
      await act(async () => {
        if (settlement === 'resolve') pending.resolve();
        else pending.reject(new Error('Old receipt copy failed.'));
        await copying;
      });
      expect(result.current.receiptFeedback).toBeNull();
      expect(result.current.receiptCopyBusy).toBe(false);
      rerender(second);
      await act(async () => { await result.current.copyRunReceipt(); });
      expect(copyTextToClipboard).toHaveBeenLastCalledWith(agentRunReceiptJsonV1(second));
      expect(copyTextToClipboard).toHaveBeenCalledTimes(2);
      expect(result.current.receiptFeedback).toBe(RECEIPT_FEEDBACK_COPY['receipt-copied']);
    },
  );

  it.each(['resolve', 'reject'] as const)(
    'silences pending Copy %s feedback after a live run reset before rerender',
    async (settlement) => {
      const receipt = receiptFor();
      const pending = deferredCopy();
      vi.mocked(copyTextToClipboard).mockReturnValueOnce(pending.promise);
      const runIdRef: { current: string | null } = { current: 'run-1' };
      const { result } = renderHook(() => useAgentRunReceiptActions(receipt, runIdRef));
      let copying!: Promise<void>;
      act(() => { copying = result.current.copyRunReceipt(); });
      runIdRef.current = null;
      await act(async () => {
        if (settlement === 'resolve') pending.resolve();
        else pending.reject(new Error('Reset run copy failed.'));
        await copying;
      });
      expect(result.current.receiptFeedback).toBeNull();
      expect(result.current.receiptCopyBusy).toBe(false);
      expect(copyTextToClipboard).toHaveBeenCalledOnce();
    },
  );

  it.each(['resolve', 'reject'] as const)(
    'lets an admitted Copy %s settle after unmount without another presentation update',
    async (settlement) => {
      const receipt = receiptFor();
      const pending = deferredCopy();
      vi.mocked(copyTextToClipboard).mockReturnValueOnce(pending.promise);
      const observed: Array<{ busy: boolean; feedback: string | null }> = [];
      const { result, unmount } = renderHook(() => {
        const actions = useAgentRunReceiptActions(receipt, { current: 'run-1' });
        observed.push({ busy: actions.receiptCopyBusy, feedback: actions.receiptFeedback });
        return actions;
      });
      const actions = result.current;
      let copying!: Promise<void>;
      act(() => { copying = actions.copyRunReceipt(); });
      expect(result.current.receiptCopyBusy).toBe(true);
      const presentationsBeforeClose = observed.length;
      unmount();
      await act(async () => {
        if (settlement === 'resolve') pending.resolve();
        else pending.reject(new Error('Closed workspace copy failed.'));
        await copying;
      });
      await actions.copyRunReceipt();
      actions.downloadRunReceipt();
      expect(observed).toHaveLength(presentationsBeforeClose);
      expect(copyTextToClipboard).toHaveBeenCalledOnce();
      expect(downloadBlob).not.toHaveBeenCalled();
    },
  );

  it('requests each explicit Download with unchanged exact JSON and filename', async () => {
    const receipt = receiptFor();
    const { result } = renderHook(() => useAgentRunReceiptActions(receipt, { current: null }));
    act(() => { result.current.downloadRunReceipt(); result.current.downloadRunReceipt(); });
    expect(downloadBlob).toHaveBeenCalledTimes(2);
    for (const [blob, filename] of vi.mocked(downloadBlob).mock.calls) {
      expect(filename).toBe(AGENT_RUN_RECEIPT_FILENAME);
      expect(blob.type).toBe('application/json');
      expect(await blobText(blob)).toBe(agentRunReceiptJsonV1(receipt));
    }
    expect(result.current.receiptFeedback).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-requested']);
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  it('retains local Copy and Download failure feedback', async () => {
    const receipt = receiptFor();
    vi.mocked(copyTextToClipboard).mockRejectedValueOnce(null);
    vi.mocked(downloadBlob).mockImplementationOnce(() => { throw new Error('Download failed.'); });
    const { result } = renderHook(() => useAgentRunReceiptActions(receipt, { current: null }));
    await act(async () => { await result.current.copyRunReceipt(); });
    expect(result.current.receiptFeedback).toBe(RECEIPT_FEEDBACK_COPY['receipt-copy-failed']);
    expect(result.current.receiptCopyBusy).toBe(false);
    act(() => { result.current.downloadRunReceipt(); });
    expect(result.current.receiptFeedback).toBe(RECEIPT_FEEDBACK_COPY['receipt-download-failed']);
  });

  it('does not request native work without a receipt', async () => {
    const { result } = renderHook(() => useAgentRunReceiptActions(null, { current: null }));
    await act(async () => { await result.current.copyRunReceipt(); });
    act(() => { result.current.downloadRunReceipt(); });
    expect(copyTextToClipboard).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(result.current.receiptFeedback).toBeNull();
    expect(result.current.receiptCopyBusy).toBe(false);
  });
});
