// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_STARTER_RANKING_WAIT_MS, AskStartingPoints, withAskStarterPlainUrl } from './AskStartingPoints';
import { ASK_MORE_MOODS, ASK_STARTERS, type AskStarter } from './askCopy';
import { ASK_STARTING_POINTS_COPY } from './askStartingPointsCopy';

afterEach(cleanup);
const button = (starter: AskStarter) => <button key={starter.id} type="button" data-ask-starter-tile="featured">{starter.label}</button>;
const moreButton = () => document.querySelector<HTMLButtonElement>('[data-ask-starters-more]');
const moreTiles = () => document.querySelector('[data-ask-starter-tiles="more-moods"]');
const placeholders = () => document.querySelectorAll('[data-ask-starter-placeholder]');

describe('More starting points while the first tiles render', () => {
  it('is not offered while the tiles are still blank, so it cannot restart the render', () => {
    const onMoreMoodsOpenChange = vi.fn();
    // Some starters have no look yet and the ranking is unknown: the grid waits.
    const pending = withAskStarterPlainUrl({}, 'data:plain');
    render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} looks={pending} ranked={undefined}
      onMoreMoodsOpenChange={onMoreMoodsOpenChange} />);
    expect(placeholders().length).toBeGreaterThan(0);
    const more = moreButton();
    if (more) fireEvent.click(more);
    expect(onMoreMoodsOpenChange).not.toHaveBeenCalled();
    expect(moreButton()).toBeNull();
    expect(moreTiles()).toBeNull();
  });

  it('appears once the ranking arrives, and opening it shows the extra tiles and tells the host once', () => {
    const onMoreMoodsOpenChange = vi.fn();
    const pending = withAskStarterPlainUrl({}, 'data:plain');
    const mounted = render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} looks={pending}
      onMoreMoodsOpenChange={onMoreMoodsOpenChange} />);
    expect(moreButton()).toBeNull();
    const ranked = ASK_STARTERS.slice(0, 6).map(starter => starter.text);
    const ready = withAskStarterPlainUrl(Object.fromEntries(ranked.map(text => [text, `data:${text}`])), 'data:plain');
    mounted.rerender(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} looks={ready} ranked={ranked}
      onMoreMoodsOpenChange={onMoreMoodsOpenChange} />);
    expect(placeholders()).toHaveLength(0);
    const more = moreButton()!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.textContent).toBe(ASK_STARTING_POINTS_COPY.moreStartingPoints);
    expect(onMoreMoodsOpenChange).not.toHaveBeenCalled();
    fireEvent.click(more);
    expect(onMoreMoodsOpenChange).toHaveBeenCalledTimes(1);
    expect(onMoreMoodsOpenChange).toHaveBeenCalledWith(true);
    expect(moreButton()!.getAttribute('aria-expanded')).toBe('true');
    expect(moreButton()!.textContent).toBe(ASK_STARTING_POINTS_COPY.fewerStartingPoints);
    const tiles = moreTiles()!;
    expect(tiles).not.toBeNull();
    for (const starter of ASK_MORE_MOODS) expect(tiles.textContent).toContain(starter.label);
  });

  it('comes back when the ranking wait times out', () => {
    vi.useFakeTimers();
    try {
      const onMoreMoodsOpenChange = vi.fn();
      const pending = withAskStarterPlainUrl({}, 'data:plain');
      render(<AskStartingPoints area={false} engineStarters={[]} renderStarter={button} looks={pending}
        onMoreMoodsOpenChange={onMoreMoodsOpenChange} />);
      expect(moreButton()).toBeNull();
      act(() => { vi.advanceTimersByTime(ASK_STARTER_RANKING_WAIT_MS); });
      expect(placeholders()).toHaveLength(0);
      fireEvent.click(moreButton()!);
      expect(onMoreMoodsOpenChange).toHaveBeenCalledTimes(1);
      expect(moreTiles()).not.toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
