// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NEED_YOU_COPY, NEED_YOU_REASON_COPY, type NeedYouReasonKind } from './needYouCopy';
import type { NeedYouHeldPhoto, NeedYouPhotoRef } from './needYouGroups';
import { NeedYouRow, type NeedYouRowProps } from './NeedYouRow';

// The row as lines: one per reason, the full tiles behind a chevron, the set-aside line and the closing sentence.

afterEach(cleanup);

const photo = (id: string): NeedYouPhotoRef => ({ id });
const heldOf = (reason: NeedYouReasonKind, count: number, from = 0): NeedYouHeldPhoto<NeedYouPhotoRef>[] =>
  Array.from({ length: count }, (_, index) => ({ ref: photo(`${reason}-${index}`), reason, ordinal: from + index }));
/** Eight photos in reasons of 4, 3 and 1. */
const EIGHT = [...heldOf('tone-check', 4), ...heldOf('would-enlarge', 3, 4), ...heldOf('overlay-text', 1, 7)];
const NINE_REASONS: readonly NeedYouReasonKind[] = [
  'tone-check', 'would-enlarge', 'overlay-text', 'busy-background', 'cropped-at-edge', 'logo-check', 'person-or-animal',
  'multiple-products', 'low-contrast',
];

function mount(props: Partial<NeedYouRowProps<NeedYouPhotoRef>> & Pick<NeedYouRowProps<NeedYouPhotoRef>, 'held'>) {
  const handlers = { onFixWithAsk: vi.fn(), onUseOriginals: vi.fn(), onLeaveOut: vi.fn() };
  const view = render(<NeedYouRow renderTile={ref => <div data-testid={`tile-${ref.id}`} />} {...handlers} {...props} />);
  return { ...view, ...handlers };
}
const lines = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>('[data-need-you-line]')];
const lineOf = (reason: NeedYouReasonKind) => document.querySelector<HTMLElement>(`[data-need-you-line="${reason}"]`)!;
const tiles = () => [...document.querySelectorAll<HTMLElement>('[data-need-you-tile]')].map(tile => tile.dataset.needYouTile);
const label = (reason: NeedYouReasonKind) => NEED_YOU_REASON_COPY[reason].label;

describe('NeedYouRow lines', () => {

  it('shows three reasons and folds the rest behind "6 More Reasons", then "Show Fewer"', () => {
    // The first reason has two photos, so the row uses lines; the other eight have one each.
    mount({ held: NINE_REASONS.flatMap((reason, index) => heldOf(reason, index === 0 ? 2 : 1, index * 2)) });

    expect(lines().map(line => line.dataset.needYouLine)).toEqual(NINE_REASONS.slice(0, 3));
    const more = document.querySelector<HTMLElement>('[data-need-you-more]')!;
    expect(more.textContent).toBe('6 More Reasons');
    expect(more.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(more);
    expect(lines().map(line => line.dataset.needYouLine)).toEqual(NINE_REASONS);
    expect(document.querySelector<HTMLElement>('[data-need-you-more]')!.textContent).toBe('Show Fewer');

    fireEvent.click(document.querySelector<HTMLElement>('[data-need-you-more]')!);
    expect(lines()).toHaveLength(3);
  });

  it('ends with the set-aside line: Put Back and Fix with Ask, and Leave Out only when its handler is given', () => {
    const onPutBack = vi.fn();
    const onFixSetAsideWithAsk = vi.fn();
    const aside = [photo('aside-0')];
    const first = mount({ held: EIGHT, setAside: aside, onPutBack, onFixSetAsideWithAsk });

    const line = document.querySelector<HTMLElement>('[data-need-you-set-aside]')!;
    expect(line.parentElement!.lastElementChild).toBe(line);
    expect(within(line).getByRole('heading', { level: 3 }).textContent).toBe('You set aside · 1');
    expect(within(line).getAllByRole('button').map(button => button.textContent || button.getAttribute('aria-label')))
      .toEqual(['Put Back', 'Fix with Ask', 'Show photos: You set aside']);
    // A set-aside result is not counted among the photos that need the person, nor drawn as a reason.
    expect(screen.getByRole('heading', { level: 2, name: '8 need you' })).toBeTruthy();
    expect(lines()).toHaveLength(3);

    fireEvent.click(within(line).getByRole('button', { name: 'Put Back' }));
    expect(onPutBack).toHaveBeenCalledExactlyOnceWith(aside);
    fireEvent.click(within(line).getByRole('button', { name: 'Fix with Ask' }));
    expect(onFixSetAsideWithAsk).toHaveBeenCalledExactlyOnceWith(aside[0]);
    expect(first.onFixWithAsk).not.toHaveBeenCalled();

    fireEvent.click(within(line).getByRole('button', { name: 'Show photos: You set aside' }));
    expect(tiles()).toEqual(['aside-0']);
    first.unmount();

    const onLeaveOutSetAside = vi.fn();
    mount({ held: EIGHT, setAside: aside, onPutBack, onFixSetAsideWithAsk, onLeaveOutSetAside });
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-need-you-set-aside]')!).getByRole('button', { name: 'Leave It Out' }));
    expect(onLeaveOutSetAside).toHaveBeenCalledExactlyOnceWith(aside);
  });

  it('keeps the set-aside line out of the fold and draws it alone when nothing else waits', () => {
    const folded = mount({ held: NINE_REASONS.flatMap((reason, index) => heldOf(reason, 2, index * 2)), setAside: [photo('aside-0')], onPutBack: vi.fn() });
    expect(lines()).toHaveLength(3);
    expect(document.querySelector('[data-need-you-set-aside]')).not.toBeNull();
    folded.unmount();

    mount({ held: [], setAside: [photo('aside-0'), photo('aside-1')], onPutBack: vi.fn() });
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    expect(screen.getByRole('region', { name: 'You set aside · 2' })).toBeTruthy();
    expect(document.querySelector<HTMLElement>('[data-need-you-row] [data-need-you-action]')?.textContent).toBe('Put Back');
  });

  it('names the chevron by tooltip and accessible name, never by a native title', () => {
    mount({ held: EIGHT, setAside: [photo('aside-0')], onPutBack: vi.fn() });
    const toggles = [...document.querySelectorAll<HTMLButtonElement>('[data-need-you-toggle]')];
    expect(toggles).toHaveLength(4);
    for (const toggle of toggles) {
      expect(toggle.hasAttribute('title')).toBe(false);
      expect(toggle.getAttribute('aria-label')).toMatch(/^Show photos: /);
      // The tooltip's trigger is the button itself, so it is still a live, focusable button.
      expect(toggle.hasAttribute('data-state')).toBe(true);
      expect(toggle.disabled).toBe(false);
    }
    fireEvent.click(toggles[0]!);
    const open = document.querySelector<HTMLButtonElement>('[data-need-you-toggle][aria-expanded="true"]')!;
    expect(open.getAttribute('aria-label')).toBe(`Hide photos: ${label('tone-check')}`);
    expect(open.hasAttribute('title')).toBe(false);
  });

  it('lets an opened line\'s tiles rise in one after another', () => {
    mount({ held: heldOf('tone-check', 7) });
    fireEvent.click(screen.getByRole('button', { name: `Show photos: ${label('tone-check')}` }));
    const row = document.querySelector<HTMLElement>('[data-need-you-tiles="tone-check"]')!;
    expect(row.parentElement!.classList.contains('mo-reveal')).toBe(true);
    const drawn = [...row.querySelectorAll<HTMLElement>('[data-need-you-tile]')];
    expect(drawn).toHaveLength(7);
    // Every tile carries its place; the stylesheet's `min(var(--mo-i), 5)` is what stops the wait growing.
    expect(drawn.map(tile => tile.classList.contains('mo-reveal'))).toEqual(Array.from({ length: 7 }, () => true));
    expect(drawn.map(tile => tile.style.getPropertyValue('--mo-i'))).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    // The line itself was already there: it does not arrive again.
    expect(lineOf('tone-check').classList.contains('mo-reveal')).toBe(false);
  });

  it('starts what sits under a line under the line\'s words, and adds nothing under a line with no extra', () => {
    mount({
      held: EIGHT,
      renderGroupExtras: group => group.reason === 'would-enlarge' ? { below: <p data-testid="extra-below">Below</p> } : null,
    });
    const seat = screen.getByTestId('extra-below').parentElement!;
    expect(seat.classList.contains('pl-[18px]')).toBe(true);
    expect(seat.parentElement).toBe(document.querySelector('[data-need-you-group="would-enlarge"]'));
    expect(seat.previousElementSibling).toBe(lineOf('would-enlarge'));
    expect(document.querySelectorAll('[data-need-you-below]')).toHaveLength(1);
  });

  it('refuses every decision on every line while one is applying, with the busy title, and leaves the chevrons live', () => {
    const onPutBack = vi.fn();
    const onFixSetAsideWithAsk = vi.fn();
    const onLeaveOutSetAside = vi.fn();
    const handlers = mount({ held: EIGHT, applying: true, setAside: [photo('aside-0')], onPutBack, onFixSetAsideWithAsk, onLeaveOutSetAside });

    const actions = [...document.querySelectorAll<HTMLButtonElement>('[data-need-you-action]')];
    expect(actions).toHaveLength(3 * 3 + 3);
    for (const button of actions) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.disabled).toBe(false);
      expect(button.title).toBe(NEED_YOU_COPY.busyRefusal);
      expect(button.getAttribute('aria-label')).toContain(NEED_YOU_COPY.busyRefusal);
      fireEvent.click(button);
    }
    for (const handler of [handlers.onFixWithAsk, handlers.onUseOriginals, handlers.onLeaveOut, onPutBack, onFixSetAsideWithAsk, onLeaveOutSetAside]) {
      expect(handler).not.toHaveBeenCalled();
    }
    // Looking is not deciding: the photos still open.
    fireEvent.click(screen.getByRole('button', { name: `Show photos: ${label('tone-check')}` }));
    expect(tiles()).toHaveLength(4);
  });

  it('puts the first line\'s Fix with Ask first among the row\'s actions, where the page sends focus', () => {
    mount({ held: EIGHT, setAside: [photo('aside-0')], onPutBack: vi.fn(), renderThumb: ref => <i data-testid={`thumb-${ref.id}`} /> });
    // The page's "go to what needs you": the first `[data-need-you-action]` inside the row.
    const first = document.querySelector<HTMLElement>('[data-need-you-row] [data-need-you-action]')!;
    expect(first.textContent).toBe('Fix First with Ask');
    expect(lineOf('tone-check').contains(first)).toBe(true);
    expect(first.tabIndex).toBe(0);
    first.focus();
    expect(document.activeElement).toBe(first);
  });
});
