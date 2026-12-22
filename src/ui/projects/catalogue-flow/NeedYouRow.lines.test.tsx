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
  it('draws one line per reason with its count, largest first, and keeps the full tiles behind a chevron, one reason open at a time', () => {
    mount({ held: EIGHT });

    expect(lines().map(line => line.dataset.needYouLine)).toEqual(['tone-check', 'would-enlarge', 'overlay-text']);
    expect(lines().map(line => within(line).getByRole('heading', { level: 3 }).textContent)).toEqual([
      `${label('tone-check')} · 4`, `${label('would-enlarge')} · 3`, `${label('overlay-text')} · 1`,
    ]);
    expect(tiles()).toEqual([]);

    const showTone = screen.getByRole('button', { name: `Show photos: ${label('tone-check')}` });
    expect(showTone.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(showTone);
    expect(tiles()).toEqual(['tone-check-0', 'tone-check-1', 'tone-check-2', 'tone-check-3']);
    const hideTone = screen.getByRole('button', { name: `Hide photos: ${label('tone-check')}` });
    expect(hideTone.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(hideTone.getAttribute('aria-controls')!)?.dataset.needYouTiles).toBe('tone-check');

    fireEvent.click(screen.getByRole('button', { name: `Show photos: ${label('would-enlarge')}` }));
    expect(tiles()).toEqual(['would-enlarge-0', 'would-enlarge-1', 'would-enlarge-2']);
    expect(screen.getByRole('button', { name: `Show photos: ${label('tone-check')}` })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: `Hide photos: ${label('would-enlarge')}` }));
    expect(tiles()).toEqual([]);
  });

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

  it('says "1 More Reason" for one folded reason and offers no fold at three', () => {
    const four = mount({ held: (['tone-check', 'would-enlarge', 'overlay-text', 'logo-check'] as const).flatMap((reason, index) => heldOf(reason, 2, index * 2)) });
    expect(document.querySelector('[data-need-you-more]')?.textContent).toBe('1 More Reason');
    four.unmount();
    mount({ held: EIGHT });
    expect(document.querySelector('[data-need-you-more]')).toBeNull();
  });

  it('draws no lines when every reason has one photo: the tiles sit on one line, each with its own three buttons', () => {
    const { onLeaveOut } = mount({ held: [...heldOf('tone-check', 1), ...heldOf('would-enlarge', 1, 1), ...heldOf('overlay-text', 1, 2)] });

    expect(lines()).toEqual([]);
    expect(document.querySelector('[data-need-you-toggle]')).toBeNull();
    const row = document.querySelector<HTMLElement>('[data-need-you-tiles="plain"]')!;
    expect([...row.children].map(cell => cell.querySelector<HTMLElement>('[data-need-you-tile]')?.dataset.needYouTile))
      .toEqual(['tone-check-0', 'would-enlarge-0', 'overlay-text-0']);
    for (const cell of row.children) {
      expect(within(cell as HTMLElement).getAllByRole('button').map(button => button.textContent))
        .toEqual(['Fix with Ask', 'Use the Original', 'Leave It Out']);
    }
    fireEvent.click(within(row.children[1] as HTMLElement).getByRole('button', { name: 'Leave It Out' }));
    expect(onLeaveOut).toHaveBeenCalledExactlyOnceWith([photo('would-enlarge-0')]);
  });

  it('draws six thumbnails and +1 for seven photos, and none without renderThumb', () => {
    const withThumbs = mount({ held: heldOf('tone-check', 7), renderThumb: ref => <i data-testid={`thumb-${ref.id}`} /> });
    const line = lineOf('tone-check');
    expect([...line.querySelectorAll<HTMLElement>('[data-need-you-thumb]')].map(seat => seat.dataset.needYouThumb))
      .toEqual([0, 1, 2, 3, 4, 5].map(index => `tone-check-${index}`));
    expect(within(line).getAllByTestId(/^thumb-/)).toHaveLength(6);
    expect(line.querySelector('[data-need-you-more-thumbs]')?.textContent).toBe('+1');
    withThumbs.unmount();

    mount({ held: heldOf('tone-check', 7) });
    expect(lineOf('tone-check').querySelector('[data-need-you-thumbs]')).toBeNull();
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

  it('does not close with a ready hint (the band\'s Keep already says it), and its count heading is screen-reader only beside a visible title', () => {
    for (const readyCount of [156, 0, undefined]) {
      const view = mount({ held: EIGHT, readyCount });
      expect(document.querySelector('[data-need-you-waits]')).toBeNull();
      expect(document.body.textContent).not.toContain('You can keep the ready ones now.');
      const heading = document.querySelector<HTMLElement>('[data-need-you-heading]')!;
      expect(heading.className).toContain('sr-only');
      const title = document.querySelector<HTMLElement>('[data-need-you-title]')!;
      // With nothing ready there is nothing to keep first, so the title stands alone.
      expect(title.textContent).toBe(readyCount === 0 ? 'Needs you' : 'Needs youDecide these now or after you keep the ready ones.');
      expect(title.className).toContain('text-[12px]');
      expect(title.firstElementChild!.className).toContain('font-medium');
      if (readyCount !== 0) expect(title.lastElementChild!.className).toContain('text-secondary');
      expect(document.querySelector('[data-need-you-row]')?.getAttribute('aria-labelledby')).toBe(heading.id);
      view.unmount();
    }
  });

  it('draws the set-aside flag in the reasons\' own hand, not the icon set\'s', () => {
    mount({ held: EIGHT, setAside: [photo('aside-0')], onPutBack: vi.fn() });
    const heading = within(document.querySelector<HTMLElement>('[data-need-you-set-aside]')!).getByRole('heading', { level: 3 });
    const glyph = heading.querySelector<SVGElement>('svg')!;
    expect(glyph.getAttribute('data-project-line-glyph')).toBe('aside');
    expect(glyph.classList.contains('text-secondary')).toBe(true);
    expect(heading.querySelectorAll('svg')).toHaveLength(1);
    expect(document.querySelector('[data-need-you-row] svg.lucide-flag')).toBeNull();
    // A reason's line keeps its hold glyph; the flag is the set-aside line's alone.
    expect(lineOf('tone-check').querySelector('[data-project-hold-glyph]')).not.toBeNull();
    expect(lineOf('tone-check').querySelector('[data-project-line-glyph]')).toBeNull();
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

  it('says under "Couldn’t prepare" why, that the photos are unchanged and what to do, between the words and the buttons, on no other line', () => {
    mount({ held: [...heldOf('source-unreadable', 3), ...heldOf('tone-check', 2, 3)] });
    const line = lineOf('source-unreadable');
    const note = within(line).getByText(NEED_YOU_COPY.sourceUnreadableNote);
    expect(note.textContent).toBe('These photos could not be read on this device. They are unchanged. Add them to the project again, then run the look again.');
    expect(note.className).toContain('basis-full');
    expect(note.className).toContain('text-[12px]');
    expect(note.className).toContain('text-secondary');
    expect(note.previousElementSibling).toBe(within(line).getByRole('heading', { level: 3 }));
    expect(note.nextElementSibling?.getAttribute('aria-label')).toBe(NEED_YOU_COPY.groupActionsLabel(label('source-unreadable')));
    expect(within(line).getByRole('heading', { level: 3 }).textContent).toBe(`${label('source-unreadable')} · 3`);
    expect(within(lineOf('tone-check')).queryByText(NEED_YOU_COPY.sourceUnreadableNote)).toBeNull();
  });

  it('gives a plain tile\'s extra no indent: no glyph stands over it', () => {
    mount({
      held: [...heldOf('tone-check', 1), ...heldOf('would-enlarge', 1, 1)],
      renderGroupExtras: group => group.reason === 'would-enlarge' ? { below: <p data-testid="extra-below">Below</p> } : null,
    });
    expect(lines()).toEqual([]);
    expect(screen.getByTestId('extra-below').parentElement).toBe(document.querySelector('[data-need-you-group="would-enlarge"]'));
    expect(document.querySelector('[data-need-you-below]')).toBeNull();
  });

  it('draws a reason\'s extras on its own line and under it, and on no other', () => {
    mount({
      held: EIGHT,
      renderGroupExtras: group => group.reason === 'would-enlarge'
        ? { actions: <button type="button" data-testid="extra-action">Extra</button>, below: <p data-testid="extra-below">Below</p> }
        : null,
    });

    const group = document.querySelector<HTMLElement>('[data-need-you-group="would-enlarge"]')!;
    expect(within(lineOf('would-enlarge')).getByTestId('extra-action')).toBeTruthy();
    expect(within(group).getByTestId('extra-below')).toBeTruthy();
    expect(lineOf('would-enlarge').contains(screen.getByTestId('extra-below'))).toBe(false);
    expect(screen.getAllByTestId('extra-action')).toHaveLength(1);
    expect(screen.getAllByTestId('extra-below')).toHaveLength(1);
    // Another surface's buttons come before the reason's own, so a choice that settles the reason sits first.
    expect(within(lineOf('would-enlarge')).getAllByRole('button').map(button => button.textContent).slice(0, 4))
      .toEqual(['Extra', 'Fix First with Ask', 'Use the Originals (3)', 'Leave Out (3)']);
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

  it('draws no string that says Held or Hold', () => {
    const drawn = (value: unknown): string[] => typeof value === 'string' ? [value]
      : typeof value === 'function' ? [String((value as (...args: unknown[]) => unknown)('Label', 3)), String((value as (...args: unknown[]) => unknown)(1, 1))]
        : [];
    const strings = [
      ...Object.values(NEED_YOU_COPY).flatMap(drawn),
      ...Object.values(NEED_YOU_REASON_COPY).map(reason => reason.label),
    ];
    expect(strings.length).toBeGreaterThan(40);
    expect(strings.filter(text => /\bH(eld|old)/i.test(text))).toEqual([]);

    // And the drawn row itself, with every part showing.
    mount({ held: NINE_REASONS.flatMap((reason, index) => heldOf(reason, 2, index * 2)), readyCount: 12, setAside: [photo('aside-0')],
      onPutBack: vi.fn(), onFixSetAsideWithAsk: vi.fn(), onLeaveOutSetAside: vi.fn(), applying: true });
    fireEvent.click(document.querySelector<HTMLElement>('[data-need-you-more]')!);
    const row = document.querySelector<HTMLElement>('[data-need-you-row]')!;
    const said = [row.textContent ?? '', ...[...row.querySelectorAll('[aria-label],[title]')].flatMap(node => [node.getAttribute('aria-label') ?? '', node.getAttribute('title') ?? ''])];
    expect(said.filter(text => /\bH(eld|old)/i.test(text))).toEqual([]);
  });
});
