// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import AutomationJobCriticDisclosure, {
  AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY,
  automationJobCriticDigestCacheKey,
  automationJobCriticRowSummary,
  loadAutomationJobCriticThresholdsV1,
} from './AutomationJobCriticDisclosure';
import { AUTOMATION_JOB_CRITIC_DIGEST_COPY } from './automationJobCriticDigest';
import * as agentEditCriticModule from '@/lib/automation/agent/agentEditCritic';
import { agentCriticRuntimeFromModuleV1 } from '@/lib/automation/agent/review/agentCriticProjectionV1';
import type {
  AutomationJobCriticId,
  AutomationJobItem,
  AutomationJobRecord,
} from '@/lib/automation/project/jobs/types';

afterEach(cleanup);

// cr8a-feed: opening the disclosure now resolves the ledger read and the
// memoised trigger import together. Warming the memo once here keeps every
// case below one microtask flush from its settled render, exactly as it was
// before the thresholds existed — the module promise is memoised, so this is
// also what a second open costs in production.
beforeAll(async () => {
  await loadAutomationJobCriticThresholdsV1();
});

function succeeded(
  ordinal: number,
  deltas: ReadonlyArray<[AutomationJobCriticId, number]> = [],
  notMeasured: readonly AutomationJobCriticId[] = [],
  withReceipt = true,
): AutomationJobItem {
  return {
    jobId: 'job-1',
    ordinal,
    attachmentId: `attachment-${ordinal}`,
    documentRefId: `document-${ordinal}`,
    status: 'succeeded',
    startedAt: 1,
    endedAt: 2,
    exportCount: 1,
    skipReason: null,
    ...(withReceipt
      ? {
        criticReceipt: {
          kind: 'automation-job-critic-v1' as const,
          executionAuthority: 'none' as const,
          deltas: deltas.map(([criticId, deltaBp]) => ({ criticId, deltaBp })),
          notMeasured,
        },
      }
      : {}),
  };
}

function job(overrides: Partial<Pick<AutomationJobRecord, 'id' | 'status' | 'updatedAt'>> = {}) {
  return {
    id: 'job-1',
    status: 'succeeded' as const,
    updatedAt: 100,
    plan: { kind: 'project-batch-v1' } as AutomationJobRecord['plan'],
    batchSummary: { processed: 1 } as AutomationJobRecord['batchSummary'],
    ...overrides,
  };
}

async function openDisclosure(): Promise<void> {
  const details = document.querySelector('details');
  if (!details) throw new Error('expected the disclosure element');
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  // The ledger read and the warmed trigger promise settle on the next turn.
  await act(async () => { await Promise.resolve(); });
}

describe('AutomationJobCriticDisclosure', () => {
  it('reads no ledger until the disclosure is opened', async () => {
    const listItems = vi.fn(async () => ({ items: [succeeded(0)], corruptCount: 0 }));
    render(<AutomationJobCriticDisclosure job={job()} listItems={listItems} />);

    expect(listItems).not.toHaveBeenCalled();
    expect(screen.getByText(AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.summaryLabel)).toBeTruthy();

    await openDisclosure();
    expect(listItems).toHaveBeenCalledTimes(1);
    expect(listItems).toHaveBeenCalledWith('job-1');
  });

  it('renders the summary, the advisory sentence, and at most eight ranked rows', async () => {
    const items = [
      succeeded(0, [['white-balance-drifted', 400]]),
      succeeded(1, [], ['perceptual-change-large']),
      ...Array.from({ length: 10 }, (_unused, index) => succeeded(index + 2, [['zone-contrast-collapsed', 1_200]])),
    ];
    render(<AutomationJobCriticDisclosure job={job()} listItems={vi.fn(async () => ({ items, corruptCount: 0 }))} />);
    await openDisclosure();

    expect(screen.getByText(
      'Pixel-check summary: 1 of 12 processed targets lacked one or more checks · 11 had measured findings · 0 had none of these measured findings.',
    )).toBeTruthy();
    expect(screen.getByText(AUTOMATION_JOB_CRITIC_DIGEST_COPY.authority)).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
    // Unmeasured first, then the durable ordinal order inside the band.
    expect(screen.getAllByRole('listitem')[0]?.textContent).toContain('Target 2');
    expect(screen.getByText(AUTOMATION_JOB_CRITIC_DIGEST_COPY.overflow(4))).toBeTruthy();
  });

  it('shows the corruption sentence and never claims a clear batch beside it', async () => {
    render(<AutomationJobCriticDisclosure
      job={job()}
      listItems={vi.fn(async () => ({ items: [succeeded(0)], corruptCount: 2 }))}
    />);
    await openDisclosure();

    expect(screen.getByText(AUTOMATION_JOB_CRITIC_DIGEST_COPY.corruption(2))).toBeTruthy();
    expect(screen.queryByText(/completed the eight local checks/)).toBeNull();
  });

  it('states a clear batch when every processed target completed every check', async () => {
    render(<AutomationJobCriticDisclosure
      job={job()}
      listItems={vi.fn(async () => ({ items: [succeeded(0), succeeded(1)], corruptCount: 0 }))}
    />);
    await openDisclosure();

    expect(screen.getByText(
      'Pixel-check summary: all 2 processed targets completed the eight local checks · none of those checks reported a finding.',
    )).toBeTruthy();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });

  it('describes a legacy target with the version sentence rather than inventing a result', async () => {
    render(<AutomationJobCriticDisclosure
      job={job()}
      listItems={vi.fn(async () => ({ items: [succeeded(0, [], [], false)], corruptCount: 0 }))}
    />);
    await openDisclosure();

    expect(screen.getByText(AUTOMATION_JOB_CRITIC_DIGEST_COPY.legacyRow)).toBeTruthy();
  });

  it('caches by job id and update time, and re-reads only when either changes', async () => {
    const listItems = vi.fn(async () => ({ items: [succeeded(0, [['white-balance-drifted', 400]])], corruptCount: 0 }));
    const { rerender } = render(<AutomationJobCriticDisclosure job={job()} listItems={listItems} />);
    await openDisclosure();
    expect(listItems).toHaveBeenCalledTimes(1);

    // An unrelated re-render of the same record reads nothing again.
    rerender(<AutomationJobCriticDisclosure job={job()} listItems={listItems} />);
    await act(async () => undefined);
    expect(listItems).toHaveBeenCalledTimes(1);

    rerender(<AutomationJobCriticDisclosure job={job({ updatedAt: 200 })} listItems={listItems} />);
    await act(async () => undefined);
    expect(listItems).toHaveBeenCalledTimes(2);
    expect(automationJobCriticDigestCacheKey(job())).not.toBe(automationJobCriticDigestCacheKey(job({ updatedAt: 200 })));
  });

  it('ignores an older job read after a new job has shown its Pixel checks', async () => {
    let resolveOld: ((result: { items: AutomationJobItem[]; corruptCount: number }) => void) | undefined;
    const listItems = vi.fn((jobId: string) => jobId === 'job-1'
      ? new Promise<{ items: AutomationJobItem[]; corruptCount: number }>((resolve) => { resolveOld = resolve; })
      : Promise.resolve({ items: [succeeded(0)], corruptCount: 0 }));
    const onDigestLoaded = vi.fn();
    const { rerender } = render(<AutomationJobCriticDisclosure
      job={job()}
      listItems={listItems}
      onDigestLoaded={onDigestLoaded}
    />);
    await openDisclosure();
    expect(listItems).toHaveBeenCalledExactlyOnceWith('job-1');

    rerender(<AutomationJobCriticDisclosure
      job={job({ id: 'job-2', updatedAt: 200 })}
      listItems={listItems}
      onDigestLoaded={onDigestLoaded}
    />);
    await act(async () => { await Promise.resolve(); });
    expect(listItems).toHaveBeenCalledWith('job-2');
    expect(screen.getByText(/all 1 processed target completed the eight local checks/)).toBeTruthy();
    await act(async () => {
      resolveOld?.({ items: [succeeded(0, [['white-balance-drifted', 400]])], corruptCount: 0 });
    });
    expect(screen.getByText(/all 1 processed target completed the eight local checks/)).toBeTruthy();
    expect(screen.queryByText(/1 had measured findings/)).toBeNull();
    expect(onDigestLoaded).not.toHaveBeenCalled();
  });

  it('drops a pending read on close and starts a fresh read on reopen', async () => {
    let resolveFirst: ((result: { items: AutomationJobItem[]; corruptCount: number }) => void) | undefined;
    const listItems = vi.fn()
      .mockImplementationOnce(() => new Promise<{ items: AutomationJobItem[]; corruptCount: number }>((resolve) => {
        resolveFirst = resolve;
      }))
      .mockResolvedValueOnce({ items: [succeeded(0)], corruptCount: 0 });
    const onDigestLoaded = vi.fn();
    render(<AutomationJobCriticDisclosure job={job()} listItems={listItems} onDigestLoaded={onDigestLoaded} />);
    await openDisclosure();
    const details = document.querySelector('details');
    if (!details) throw new Error('expected the disclosure element');
    await act(async () => {
      details.open = false;
      details.dispatchEvent(new Event('toggle'));
    });
    await act(async () => {
      resolveFirst?.({ items: [succeeded(0, [['white-balance-drifted', 400]])], corruptCount: 0 });
    });
    await openDisclosure();
    expect(listItems).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/all 1 processed target completed the eight local checks/)).toBeTruthy();
    expect(onDigestLoaded).not.toHaveBeenCalled();
  });

  it('notifies once per loaded non-clear digest and never for a clear one', async () => {
    const onDigestLoaded = vi.fn();
    const { rerender, unmount } = render(<AutomationJobCriticDisclosure
      job={job()}
      listItems={vi.fn(async () => ({ items: [succeeded(0, [['white-balance-drifted', 400]])], corruptCount: 0 }))}
      onDigestLoaded={onDigestLoaded}
    />);
    await openDisclosure();
    expect(onDigestLoaded).toHaveBeenCalledTimes(1);
    rerender(<AutomationJobCriticDisclosure
      job={job()}
      listItems={vi.fn(async () => ({ items: [succeeded(0, [['white-balance-drifted', 400]])], corruptCount: 0 }))}
      onDigestLoaded={onDigestLoaded}
    />);
    await act(async () => undefined);
    expect(onDigestLoaded).toHaveBeenCalledTimes(1);
    unmount();

    const clearNotify = vi.fn();
    render(<AutomationJobCriticDisclosure
      job={job()}
      listItems={vi.fn(async () => ({ items: [succeeded(0)], corruptCount: 0 }))}
      onDigestLoaded={clearNotify}
    />);
    await openDisclosure();
    expect(clearNotify).not.toHaveBeenCalled();
  });

  it('surfaces a read failure as recoverable copy rather than a broken job card', async () => {
    render(<AutomationJobCriticDisclosure
      job={job()}
      listItems={vi.fn(async () => { throw new Error('ledger unavailable'); })}
    />);
    await openDisclosure();

    expect(screen.getByText(AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.failed)).toBeTruthy();
  });

  it('renders nothing for a job that is not a project batch, or has processed nothing', () => {
    const notABatch = render(<AutomationJobCriticDisclosure
      job={{ ...job(), plan: { kind: 'generic-v1' } as AutomationJobRecord['plan'] }}
      listItems={vi.fn()}
    />);
    expect(notABatch.container.querySelector('details')).toBeNull();
    cleanup();

    // The durable summary already says nothing was processed; no ledger read
    // is needed to discover that there is nothing to disclose.
    const listItems = vi.fn();
    const nothingProcessed = render(<AutomationJobCriticDisclosure
      job={{ ...job(), batchSummary: { processed: 0 } as AutomationJobRecord['batchSummary'] }}
      listItems={listItems}
    />);
    expect(nothingProcessed.container.querySelector('details')).toBeNull();
    expect(listItems).not.toHaveBeenCalled();
  });

  it('reads the same triggers the shared projection adapter would', async () => {
    // The disclosure names the eight constants itself rather than reaching for
    // `agentCriticRuntimeFromModuleV1`, because a dynamic edge from the
    // precached Jobs surface to the projection module cost 2.03 kB of install
    // precache — measured, and what § 6.4 forbids. This is the assertion that
    // keeps the two maps from drifting apart: a threshold renamed, retyped, or
    // mis-keyed on either side fails here.
    expect(await loadAutomationJobCriticThresholdsV1()).toEqual(
      agentCriticRuntimeFromModuleV1(agentEditCriticModule).adapter.thresholdBpByCode,
    );
  });

  it('ranks the findings band by threshold-normalised excess once the triggers load', async () => {
    // cr8a-feed: cr8b shipped this ranking behind an injected optional and no
    // production caller supplied it, so the band kept ordinal order. The
    // disclosure now loads the eight declared triggers on its own memoised
    // dynamic edge, and the same three targets rank differently because of it.
    //
    // Ordinal order is 0, 1, 2 and raw-magnitude order is 2 (1,200), 1 (400),
    // 0 (108) — the false ranking that compares a zone-spread loss against a
    // gray-world ratio movement. Against the shipped triggers (250 bp for the
    // white-balance drift, 1,000 bp for the zone-contrast collapse, 100 bp for
    // the chroma gamut clip) the normalised excesses are 1 → 6,000 bp,
    // 2 → 2,000 bp, 0 → 800 bp, which is a third order again.
    const items = [
      succeeded(0, [['chroma-gamut-clipped', 108]]),
      succeeded(1, [['white-balance-drifted', 400]]),
      succeeded(2, [['zone-contrast-collapsed', 1_200]]),
    ];
    render(<AutomationJobCriticDisclosure job={job()} listItems={vi.fn(async () => ({ items, corruptCount: 0 }))} />);
    await openDisclosure();

    const rows = screen.getAllByRole('listitem').map((row) => row.textContent ?? '');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain(AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.targetLabel(1));
    expect(rows[1]).toContain(AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.targetLabel(2));
    expect(rows[2]).toContain(AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.targetLabel(0));
  });

  it('lists critic ids without severity, persona, or an action affordance', async () => {
    render(<AutomationJobCriticDisclosure
      job={job()}
      listItems={vi.fn(async () => ({ items: [succeeded(0, [['highlight-clipping-introduced', 240]], ['perceptual-change-large'])], corruptCount: 0 }))}
    />);
    await openDisclosure();

    expect(automationJobCriticRowSummary({
      ordinal: 0, category: 'not-fully-measured', legacy: false,
      findings: ['highlight-clipping-introduced'], notMeasured: ['perceptual-change-large'],
    })).toBe('1 of 8 checks not measured: perceptual-change-large · 1 measured finding: highlight-clipping-introduced');
    // Read-only: no keep, put back, retry, or any other control at all.
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/caution|Printer|Keep|Put Back|Retry/);
  });
});
