// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AskSetCompareView from './AskSetCompareView';
import type { DraftMeasure } from './askSetCompare';
import { ASK_SET_COMPARE_COPY as COPY } from './askSetCopy';
import type { AskSetTileView } from './useAskSetController';

afterEach(cleanup);

function tile(ordinal: number, overrides: Partial<AskSetTileView> = {}): AskSetTileView {
  return {
    id: `t-${ordinal}`, ordinal, name: `product-${ordinal}.jpg`, projectId: 'p', projectRefId: null, tabId: null,
    status: 'ready', beforeUrl: `blob:before-${ordinal}`, afterUrl: `blob:after-${ordinal}`, checked: true, skipped: false,
    isReferenceSource: false, hasFace: false, isBlurry: false, matteConfidence: 'high', warmthScore: 0, brightnessScore: 0.3,
    note: '', busyAction: null, canUndo: false, ...overrides,
  };
}

const onWhite = (fillLongest: number, lightness = 60): DraftMeasure => ({
  plainBackdrop: true, product: { fillLongest, centreX: 0, centreY: 0, groundline: 0.9 }, lightness, lightnessOf: 'product',
});

describe('AskSetCompareView', () => {
  it('badges only the outlier, and its badge opens that draft at 100%', async () => {
    const fills: Record<string, DraftMeasure> = {
      'blob:after-1': onWhite(0.7), 'blob:after-2': onWhite(0.71), 'blob:after-3': onWhite(0.69), 'blob:after-4': onWhite(0.3, 25),
    };
    const measure = vi.fn(async (url: string) => fills[url] ?? null);
    const onInspect = vi.fn();
    const mounted = render(<AskSetCompareView tiles={[1, 2, 3, 4].map(n => tile(n))} disabled={false} onInspect={onInspect} measure={measure} />);

    await screen.findByText(COPY.differs(1, 4), { exact: false });
    const cells = mounted.container.querySelectorAll('[data-ask-set-compare-cell]');
    expect(cells).toHaveLength(4);
    expect(mounted.container.querySelectorAll('[data-ask-set-compare-flagged]')).toHaveLength(1);
    expect([...cells[3]!.querySelectorAll('[data-ask-set-compare-badge]')].map(el => el.textContent)).toEqual([COPY.badge.smaller, COPY.badge.darker]);

    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${COPY.badge.smaller}: inspect #4`, 'u') })[0]!);
    expect(onInspect).toHaveBeenCalledExactlyOnceWith('t-4');
  });

  it('says the set is consistent, and leaves skipped drafts out of the comparison', async () => {
    const measure = vi.fn(async () => onWhite(0.7));
    render(<AskSetCompareView tiles={[tile(1), tile(2), tile(3), tile(4, { skipped: true })]} disabled={false} onInspect={vi.fn()} measure={measure} />);
    await screen.findByText(COPY.consistent(3), { exact: false });
    expect(measure).toHaveBeenCalledTimes(3);
    expect(screen.getByText(COPY.notCompared)).toBeTruthy();
  });

  it('measures a redrawn draft again and never twice for the same thumbnail', async () => {
    const measure = vi.fn(async (_url: string) => onWhite(0.7));
    const tiles = [tile(1), tile(2), tile(3)];
    const mounted = render(<AskSetCompareView tiles={tiles} disabled={false} onInspect={vi.fn()} measure={measure} />);
    await screen.findByText(COPY.consistent(3), { exact: false });
    await act(async () => {
      mounted.rerender(<AskSetCompareView tiles={[tiles[0]!, tiles[1]!, tile(3, { afterUrl: 'blob:after-3b' })]} disabled={false} onInspect={vi.fn()} measure={measure} />);
    });
    await screen.findByText(COPY.consistent(3), { exact: false });
    expect(measure.mock.calls.map(call => call[0])).toEqual(['blob:after-1', 'blob:after-2', 'blob:after-3', 'blob:after-3b']);
  });

  it('finishes measuring when development mode runs its effect twice', async () => {
    const measure = vi.fn(async (_url: string) => onWhite(0.7));
    render(<StrictMode><AskSetCompareView tiles={[tile(1), tile(2), tile(3)]} disabled={false} onInspect={vi.fn()} measure={measure} /></StrictMode>);
    await screen.findByText(COPY.consistent(3), { exact: false });
    expect(new Set(measure.mock.calls.map(call => call[0])).size).toBe(3);
  });

  it('marks drafts that could not be read, and names them in the summary', async () => {
    const measure = vi.fn(async (url: string) => (url === 'blob:after-2' || url === 'blob:after-4' ? null : onWhite(0.7)));
    const mounted = render(<AskSetCompareView tiles={[1, 2, 3, 4, 5].map(n => tile(n))} disabled={false} onInspect={vi.fn()} measure={measure} />);
    await screen.findByText(COPY.consistent(3), { exact: false });
    expect(screen.getByRole('status').textContent).toContain(COPY.unreadable(2).trim());
    expect(screen.getAllByText(COPY.couldntRead)).toHaveLength(2);
    expect(mounted.container.querySelector('[data-ask-set-compare-cell="2"]')!.textContent).toContain(COPY.couldntRead);
    expect(mounted.container.querySelector('[data-ask-set-compare-cell="1"]')!.textContent).not.toContain(COPY.couldntRead);
  });

  it('says none could be read when every measurement fails', async () => {
    const measure = vi.fn(async (_url: string) => null);
    render(<AskSetCompareView tiles={[1, 2, 3, 4].map(n => tile(n))} disabled={false} onInspect={vi.fn()} measure={measure} />);
    await screen.findByText(COPY.noneReadable);
    expect(screen.queryByText(COPY.tooFew, { exact: false })).toBeNull();
  });
});
