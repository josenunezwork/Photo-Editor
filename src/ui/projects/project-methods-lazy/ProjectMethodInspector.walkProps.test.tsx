// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodInspection, ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';

// The pixels themselves are covered by the inspector's own tests; here only what is on screen matters.
vi.mock('./ProjectMethodInspectorViewport', () => ({
  ProjectMethodInspectorViewport: () => <div data-testid="viewport" />,
  ProjectMethodInspectorViewControls: () => null,
  ProjectMethodInspectorReferencePair: () => null,
}));

const { ProjectMethodInspector } = await import('./ProjectMethodInspector');
const { PROJECT_METHOD_INSPECTOR_COPY: COPY } = await import('./projectMethodInspectorCopy');

afterEach(cleanup);

function rasters(result: ProjectMethodInspection['result'] | undefined): ProjectMethodReviewRasters {
  return {
    subscribe: () => () => undefined, snapshot: () => 0, matches: () => true, prefetch: () => undefined, release: () => undefined,
    inspect: async (ordinal: number) => result ? { jobId: 'job-1', ordinal, payloadDigest: 'p', result } : undefined,
  } as unknown as ProjectMethodReviewRasters;
}
const fullResult = { kind: 'full', record: { candidate: { width: 4, height: 4 } } } as unknown as ProjectMethodInspection['result'];
const needsCheck = { kind: 'needs-check', receipt: { failures: [] } } as unknown as ProjectMethodInspection['result'];
const candidate = (deferred: boolean) => ({
  width: 8, height: 8, deferredRaster: deferred ? {} : undefined,
  preview: { width: 4, height: 4, rgba: new Uint8ClampedArray(64) }, source: { width: 4, height: 4, rgba: new Uint8ClampedArray(64) },
  transform: { scale: 1, translateX: 0, translateY: 0 },
}) as unknown as LocalMethodCandidate;

const base = { jobId: 'job-1', plan: {} as AutomationJobPlan, ordinal: 3, title: 'Mug', refresh: 0, ready: true, onClose: () => undefined,
  returnFocus: () => null, onHold: () => undefined };
const labels = { hold: 'Not This One', held: 'Set aside', help: '→ Next · Esc Close' };

function textNodes(): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) out.push(node.textContent ?? '');
  return out;
}

describe('ProjectMethodInspector walk props', () => {
  it('uses the given words for the hold control and the key help, and draws the position', async () => {
    render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} labels={labels} position="Spot check 4 of 13" />);
    expect(await screen.findByRole('button', { name: 'Not This One' })).toBeTruthy();
    expect(screen.getByText('Spot check 4 of 13')).toBeTruthy();
    expect(screen.getAllByText(labels.help).length).toBeGreaterThan(0);
    expect(textNodes().filter(text => /Hold/.test(text))).toEqual([]);
  });

  it('keeps its own words and draws no position without the props', async () => {
    render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} />);
    expect(await screen.findByRole('button', { name: COPY.hold })).toBeTruthy();
    expect(document.querySelector('[data-inspector-position]')).toBeNull();
    expect(document.querySelector('[data-inspector-key-help]')).toBeNull();
    expect(screen.getByText(COPY.help)).toBeTruthy();
  });

  it('reports full-size only when the raster result is full', async () => {
    const onShown = vi.fn();
    render(<ProjectMethodInspector {...base} rasters={rasters(fullResult)} onShown={onShown} />);
    await screen.findByTestId('viewport');
    await waitFor(() => expect(onShown).toHaveBeenCalledWith(3, 'full-size'));
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it('reports draft for a drafted result and full-size for one that was never a draft', async () => {
    const onShown = vi.fn();
    const { unmount } = render(<ProjectMethodInspector {...base} rasters={null} readDraft={async () => candidate(true)} onShown={onShown} />);
    await screen.findByTestId('viewport');
    expect(onShown.mock.calls).toEqual([[3, 'draft']]);
    unmount();
    onShown.mockClear();
    render(<ProjectMethodInspector {...base} rasters={null} readDraft={async () => candidate(false)} onShown={onShown} />);
    await screen.findByTestId('viewport');
    expect(onShown.mock.calls).toEqual([[3, 'full-size']]);
  });

  it('reports nothing for the needs-a-look message or while loading', async () => {
    const onShown = vi.fn();
    const { unmount } = render(<ProjectMethodInspector {...base} rasters={rasters(needsCheck)} onShown={onShown} />);
    await waitFor(() => expect(screen.getByRole('status').textContent).not.toBe(COPY.loading));
    unmount();
    const pending = { ...rasters(fullResult), inspect: () => new Promise<never>(() => undefined) } as unknown as ProjectMethodReviewRasters;
    render(<ProjectMethodInspector {...base} rasters={pending} onShown={onShown} />);
    expect(await screen.findByText(COPY.loading)).toBeTruthy();
    expect(onShown).not.toHaveBeenCalled();
  });
});
