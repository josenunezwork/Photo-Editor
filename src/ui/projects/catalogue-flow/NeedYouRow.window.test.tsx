// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REVIEW_WINDOW_THRESHOLD } from '@/ui/projects/project-methods-lazy/projectMethodReviewWindow';
import { NEED_YOU_REASON_COPY, type NeedYouReasonKind } from './needYouCopy';
import type { NeedYouHeldPhoto, NeedYouPhotoRef } from './needYouGroups';
import { NeedYouRow } from './NeedYouRow';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const photo = (id: string): NeedYouPhotoRef => ({ id });

function heldOf(reason: NeedYouReasonKind, count: number): NeedYouHeldPhoto<NeedYouPhotoRef>[] {
  return Array.from({ length: count }, (_, index) => ({
    ref: photo(`${reason}-${index}`),
    reason,
    ordinal: index,
  }));
}

function createSizedScrollHost(width = 1360, height = 760) {
  const scrollHost = document.createElement('div');
  scrollHost.style.overflowY = 'auto';
  Object.defineProperty(scrollHost, 'clientWidth', { configurable: true, value: width });
  Object.defineProperty(scrollHost, 'clientHeight', { configurable: true, value: height });
  document.body.append(scrollHost);
  return scrollHost;
}

function installTilesGeometry(scrollHost: HTMLElement, listWidth = 1320, hostHeight = 760) {
  const protoRect = HTMLElement.prototype.getBoundingClientRect;
  const protoClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      if ((this as HTMLElement).dataset?.needYouTiles !== undefined) return listWidth;
      if (this === scrollHost) return 1360;
      return 0;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function getRect() {
    if ((this as HTMLElement).dataset?.needYouTiles !== undefined) {
      const top = 60 + 48 - scrollHost.scrollTop;
      return { top, left: 40, bottom: top + 30_000, right: 40 + listWidth, width: listWidth, height: 30_000, x: 40, y: top, toJSON: () => ({}) };
    }
    if (this === scrollHost) {
      return { top: 60, left: 40, bottom: 60 + hostHeight, right: 1400, width: 1360, height: hostHeight, x: 40, y: 60, toJSON: () => ({}) };
    }
    return protoRect.call(this);
  };
  return () => {
    HTMLElement.prototype.getBoundingClientRect = protoRect;
    if (protoClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', protoClientWidth);
  };
}

describe('NeedYouRow tile windowing', () => {
  it('windows an expanded reason line above 48 photos and swaps tiles on scroll', async () => {
    const scrollHost = createSizedScrollHost(1360, 760);
    const restoreGeometry = installTilesGeometry(scrollHost, 1320, 760);

    try {
      const renderTile = vi.fn((ref: NeedYouPhotoRef) => <div data-testid={`tile-${ref.id}`}>{ref.id}</div>);
      render(
        <NeedYouRow
          held={heldOf('tone-check', 200)}
          onFixWithAsk={vi.fn()}
          onLeaveOut={vi.fn()}
          onUseOriginals={vi.fn()}
          renderTile={renderTile}
        />,
        { container: scrollHost },
      );

      // Collapsed by default: zero tiles mounted.
      expect(renderTile).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: `Show photos: ${NEED_YOU_REASON_COPY['tone-check'].label}` }));

      const tilesHost = scrollHost.querySelector<HTMLElement>('[data-need-you-tiles="tone-check"]')!;
      const initialTiles = [...tilesHost.querySelectorAll<HTMLElement>('[data-need-you-tile]')];
      expect(initialTiles.length).toBeGreaterThan(0);
      expect(initialTiles.length).toBeLessThan(60);
      expect(initialTiles[0]!.dataset.needYouTile).toBe('tone-check-0');
      expect(Number.parseFloat(tilesHost.style.paddingBottom)).toBeGreaterThan(2000);
      expect(tilesHost.style.paddingTop).toBe('');

      // Scroll halfway down: early tiles unmount, middle tiles mount, top padding reserves space.
      scrollHost.scrollTop = 4000;
      fireEvent.scroll(scrollHost);
      await waitFor(() => {
        expect(tilesHost.querySelector('[data-need-you-tile="tone-check-0"]')).toBeNull();
      });
      const midTiles = [...tilesHost.querySelectorAll<HTMLElement>('[data-need-you-tile]')];
      expect(midTiles.length).toBeGreaterThan(0);
      expect(midTiles.length).toBeLessThan(60);
      expect(Number.parseFloat(tilesHost.style.paddingTop)).toBeGreaterThan(2000);
    } finally {
      restoreGeometry();
    }
  });

  it('windows an expanded set-aside line above 48 photos and leaves <= 48 photos unwindowed', () => {
    const scrollHost = createSizedScrollHost(1360, 760);
    const restoreGeometry = installTilesGeometry(scrollHost, 1320, 760);

    try {
      const setAside = Array.from({ length: 120 }, (_, i) => photo(`aside-${i}`));
      const small = heldOf('would-enlarge', REVIEW_WINDOW_THRESHOLD);
      render(
        <NeedYouRow
          held={small}
          onFixWithAsk={vi.fn()}
          onLeaveOut={vi.fn()}
          onPutBack={vi.fn()}
          onUseOriginals={vi.fn()}
          renderTile={ref => <div data-testid={`tile-${ref.id}`}>{ref.id}</div>}
          setAside={setAside}
        />,
        { container: scrollHost },
      );

      // Small reason line (48 photos === threshold): mounts all 48 without padding.
      fireEvent.click(screen.getByRole('button', { name: `Show photos: ${NEED_YOU_REASON_COPY['would-enlarge'].label}` }));
      const smallHost = scrollHost.querySelector<HTMLElement>('[data-need-you-tiles="would-enlarge"]')!;
      expect(smallHost.querySelectorAll('[data-need-you-tile]')).toHaveLength(REVIEW_WINDOW_THRESHOLD);
      expect(smallHost.style.paddingTop).toBe('');
      expect(smallHost.style.paddingBottom).toBe('');

      // Large set-aside line (120 photos > threshold): windowed with bottom padding.
      fireEvent.click(screen.getByRole('button', { name: 'Show photos: You set aside' }));
      const asideHost = scrollHost.querySelector<HTMLElement>('[data-need-you-tiles="set-aside"]')!;
      const mountedAside = asideHost.querySelectorAll('[data-need-you-tile]');
      expect(mountedAside.length).toBeGreaterThan(0);
      expect(mountedAside.length).toBeLessThan(60);
      expect(Number.parseFloat(asideHost.style.paddingBottom)).toBeGreaterThan(1000);
    } finally {
      restoreGeometry();
    }
  });
});
