// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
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

  it('says none could be read when every measurement fails', async () => {
    const measure = vi.fn(async (_url: string) => null);
    render(<AskSetCompareView tiles={[1, 2, 3, 4].map(n => tile(n))} disabled={false} onInspect={vi.fn()} measure={measure} />);
    await screen.findByText(COPY.noneReadable);
    expect(screen.queryByText(COPY.tooFew, { exact: false })).toBeNull();
  });
});
