// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESERVE_LABEL } from '@/ui/projects/projectButtonStyles';
import { NEED_YOU_COPY, NEED_YOU_REASON_COPY } from './needYouCopy';
import type { NeedYouHeldPhoto, NeedYouPhotoRef } from './needYouGroups';
import { NeedYouRow } from './NeedYouRow';

afterEach(cleanup);

interface StubPhoto extends NeedYouPhotoRef {
  readonly title: string;
}

const photo = (id: string, title = `Photo ${id}`): StubPhoto => ({ id, title });

const EIGHT_HELD: readonly NeedYouHeldPhoto<StubPhoto>[] = [
  { ref: photo('p0'), reason: 'overlay-text', ordinal: 0 },
  { ref: photo('p1'), reason: 'cropped-at-edge', ordinal: 1 },
  { ref: photo('p2'), reason: 'busy-background', ordinal: 2 },
  { ref: photo('p3'), reason: 'cropped-at-edge', ordinal: 3 },
  { ref: photo('p4'), reason: 'busy-background', ordinal: 4 },
  { ref: photo('p5'), reason: 'cropped-at-edge', ordinal: 5 },
  { ref: photo('p6'), reason: 'busy-background', ordinal: 6 },
  { ref: photo('p7'), reason: 'cropped-at-edge', ordinal: 7 },
];

function makeHandlers() {
  return {
    onFixWithAsk: vi.fn(),
    onUseOriginals: vi.fn(),
    onLeaveOut: vi.fn(),
    renderTile: (ref: StubPhoto) => <div data-testid={`tile-${ref.id}`}>{ref.title}</div>,
  };
}

describe('NeedYouRow', () => {
  it('renders the total heading, one line per group with its count and exactly three counted buttons, no advice paragraph, and tiles via renderTile behind the chevron', () => {
    const handlers = makeHandlers();
    const { container } = render(<NeedYouRow held={EIGHT_HELD} {...handlers} />);

    expect(screen.getByRole('heading', { level: 2, name: '8 need you' })).toBeTruthy();
    const paragraphs = [...container.querySelectorAll('p')];
    expect(paragraphs.map(el => el.dataset.needYouWaits)).toEqual([]);

    const groups = [...container.querySelectorAll<HTMLElement>('[data-need-you-group]')];
    expect(groups.map(el => el.dataset.needYouGroup)).toEqual([
      'cropped-at-edge',
      'busy-background',
      'overlay-text',
    ]);

    const expectedCounts = [4, 3, 1];
    const expectedGlyphs = ['edge', 'outline', 'text'];
    const expectedLabels = [
      NEED_YOU_REASON_COPY['cropped-at-edge'].label,
      NEED_YOU_REASON_COPY['busy-background'].label,
      NEED_YOU_REASON_COPY['overlay-text'].label,
    ];

    groups.forEach((groupEl, index) => {
      const count = expectedCounts[index]!;
      const header = groupEl.querySelector<HTMLElement>('[data-need-you-group-header]')!;
      expect(header.dataset.needYouLine).toBe(groupEl.dataset.needYouGroup);
      expect(within(header).getByRole('heading', { level: 3, name: `${expectedLabels[index]!} · ${count}` })).toBeTruthy();
      expect(header.querySelector('[data-project-hold-glyph]')?.getAttribute('data-project-hold-glyph')).toBe(expectedGlyphs[index]);

      const buttons = [...header.querySelectorAll<HTMLElement>('[data-need-you-action]')];
      expect(buttons).toHaveLength(3);
      expect(buttons.map(button => button.textContent)).toEqual([
        count > 1 ? NEED_YOU_COPY.fixFirstWithAsk : NEED_YOU_COPY.fixWithAsk,
        count === 1 ? 'Use the Original' : `Use the Originals (${count})`,
        count === 1 ? 'Leave It Out' : `Leave Out (${count})`,
      ]);
      // The line's only other button is the chevron; the tiles wait behind it.
      expect(within(header).getAllByRole('button')).toHaveLength(4);
      expect(groupEl.querySelectorAll('[data-need-you-tile]')).toHaveLength(0);

      fireEvent.click(within(header).getByRole('button', { name: `Show photos: ${expectedLabels[index]!}` }));
      expect(groupEl.querySelectorAll('[data-need-you-tile]')).toHaveLength(count);
      expect(within(groupEl).getAllByTestId(/^tile-/)).toHaveLength(count);
      if (index === 0) {
        const firstGroupTiles = [...groupEl.querySelectorAll<HTMLElement>('[data-need-you-tile]')];
        expect(firstGroupTiles.map(el => el.dataset.needYouTile)).toEqual(['p1', 'p3', 'p5', 'p7']);
      }
    });
  });

  it('passes the first photo in run order and the reason to Fix with Ask, and all group refs to Use Originals and Leave Out', () => {
    const handlers = makeHandlers();
    const outOfOrder: readonly NeedYouHeldPhoto<StubPhoto>[] = [
      { ref: photo('late'), reason: 'busy-background', ordinal: 9 },
      { ref: photo('first'), reason: 'busy-background', ordinal: 2 },
      { ref: photo('middle'), reason: 'busy-background', ordinal: 5 },
    ];

    render(<NeedYouRow held={outOfOrder} {...handlers} />);

    fireEvent.click(screen.getByRole('button', { name: NEED_YOU_COPY.fixFirstWithAsk }));
    expect(handlers.onFixWithAsk).toHaveBeenCalledTimes(1);
    expect(handlers.onFixWithAsk).toHaveBeenCalledWith(photo('first'), 'busy-background');

    fireEvent.click(screen.getByRole('button', { name: 'Use the Originals (3)' }));
    expect(handlers.onUseOriginals).toHaveBeenCalledTimes(1);
    expect(handlers.onUseOriginals).toHaveBeenCalledWith([photo('first'), photo('middle'), photo('late')]);

    fireEvent.click(screen.getByRole('button', { name: 'Leave Out (3)' }));
    expect(handlers.onLeaveOut).toHaveBeenCalledTimes(1);
    expect(handlers.onLeaveOut).toHaveBeenCalledWith([photo('first'), photo('middle'), photo('late')]);
  });

  it('stays hidden with no held photos and reveals groups incrementally as photos become held during a run', () => {
    const handlers = makeHandlers();
    const { container, rerender } = render(<NeedYouRow held={[]} {...handlers} />);
    expect(container.firstChild).toBeNull();

    rerender(<NeedYouRow held={[{ ref: photo('a'), reason: 'would-enlarge', ordinal: 0 }]} {...handlers} />);
    expect(screen.getByRole('heading', { level: 2, name: '1 needs you' })).toBeTruthy();
    expect(container.querySelectorAll('[data-need-you-group]')).toHaveLength(1);
    // One photo is its own tile, with the same three buttons in their counted form.
    expect(screen.getByTestId('tile-a')).toBeTruthy();
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Fix with Ask', 'Use the Original', 'Leave It Out']);

    rerender(
      <NeedYouRow
        held={[
          { ref: photo('a'), reason: 'would-enlarge', ordinal: 0 },
          { ref: photo('b'), reason: 'person-or-animal', ordinal: 1 },
          { ref: photo('c'), reason: 'person-or-animal', ordinal: 2 },
        ]}
        {...handlers}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: '3 need you' })).toBeTruthy();
    const order = [...container.querySelectorAll<HTMLElement>('[data-need-you-group]')].map(el => el.dataset.needYouGroup);
    expect(order).toEqual(['person-or-animal', 'would-enlarge']);
  });

  it('folds the reasons past three behind "3 More Reasons", then "Show Fewer", and holds the button at the wider label\'s width', () => {
    const reasons = ['cropped-at-edge', 'busy-background', 'overlay-text', 'would-enlarge', 'logo-check', 'tone-check'] as const;
    const held: readonly NeedYouHeldPhoto<StubPhoto>[] = reasons.flatMap((reason, index) => [
      { ref: photo(`${reason}-a`), reason, ordinal: index * 2 },
      { ref: photo(`${reason}-b`), reason, ordinal: index * 2 + 1 },
    ]);
    const { container } = render(<NeedYouRow held={held} {...makeHandlers()} />);
    const more = () => container.querySelector<HTMLButtonElement>('[data-need-you-more]')!;
    const label = () => more().querySelector<HTMLElement>('span')!;

    expect(more().textContent).toBe('3 More Reasons');
    expect(NEED_YOU_COPY.moreReasons(1)).toBe('1 More Reason');
    expect(label().className).toBe(RESERVE_LABEL);
    expect(label().dataset.reserve).toBe('Show Fewer');
    expect(container.querySelectorAll('[data-need-you-line]')).toHaveLength(3);

    fireEvent.click(more());
    expect(more().textContent).toBe('Show Fewer');
    expect(label().dataset.reserve).toBe('3 More Reasons');
    expect(container.querySelectorAll('[data-need-you-line]')).toHaveLength(6);

    fireEvent.click(more());
    expect(more().textContent).toBe('3 More Reasons');
  });

  it('uses aria-disabled without native disabled and blocks clicks while a decision is being applied', () => {
    const handlers = makeHandlers();
    const held: readonly NeedYouHeldPhoto<StubPhoto>[] = [
      { ref: photo('p1'), reason: 'cropped-at-edge', ordinal: 1 },
      { ref: photo('p2'), reason: 'cropped-at-edge', ordinal: 2 },
    ];

    render(<NeedYouRow held={held} applying {...handlers} />);

    const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-need-you-action]')];
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.disabled).toBe(false);
      expect(button.title).toBe(NEED_YOU_COPY.busyRefusal);
      fireEvent.click(button);
    }

    expect(handlers.onFixWithAsk).not.toHaveBeenCalled();
    expect(handlers.onUseOriginals).not.toHaveBeenCalled();
    expect(handlers.onLeaveOut).not.toHaveBeenCalled();
  });

  it('refuses Use Originals and Leave Out with decisionsDisabledReason while keeping Fix with Ask and tiles usable', () => {
    const handlers = makeHandlers();
    const held: readonly NeedYouHeldPhoto<StubPhoto>[] = [
      { ref: photo('p1'), reason: 'cropped-at-edge', ordinal: 1 },
      { ref: photo('p2'), reason: 'cropped-at-edge', ordinal: 2 },
    ];

    render(<NeedYouRow held={held} decisionsDisabledReason={NEED_YOU_COPY.runningDecisionsRefusal} {...handlers} />);
    // The reason is on the page, not only in the greyed buttons' tooltips.
    expect(document.querySelector('[data-need-you-title]')?.textContent).toBe(`Needs you${NEED_YOU_COPY.runningDecisionsRefusal}.`);

    const ask = document.querySelector<HTMLButtonElement>('[data-need-you-action="fix-with-ask"]')!;
    const originals = document.querySelector<HTMLButtonElement>('[data-need-you-action="use-originals"]')!;
    const leaveOut = document.querySelector<HTMLButtonElement>('[data-need-you-action="leave-out"]')!;

    expect(ask.getAttribute('aria-disabled')).toBeNull();
    expect(originals.getAttribute('aria-disabled')).toBe('true');
    expect(originals.disabled).toBe(false);
    expect(originals.title).toBe(NEED_YOU_COPY.runningDecisionsRefusal);
    expect(originals.getAttribute('aria-label')).toContain(NEED_YOU_COPY.runningDecisionsRefusal);
    expect(leaveOut.getAttribute('aria-disabled')).toBe('true');
    expect(leaveOut.disabled).toBe(false);
    expect(leaveOut.title).toBe(NEED_YOU_COPY.runningDecisionsRefusal);

    fireEvent.click(originals);
    fireEvent.click(leaveOut);
    expect(handlers.onUseOriginals).not.toHaveBeenCalled();
    expect(handlers.onLeaveOut).not.toHaveBeenCalled();

    fireEvent.click(ask);
    expect(handlers.onFixWithAsk).toHaveBeenCalledExactlyOnceWith(photo('p1'), 'cropped-at-edge');

    fireEvent.click(screen.getByRole('button', { name: `Show photos: ${NEED_YOU_REASON_COPY['cropped-at-edge'].label}` }));
    expect(screen.getAllByTestId(/^tile-/)).toHaveLength(2);
  });

  it('sets the "Opens the first of N in Ask" title on Fix with Ask for multi-photo groups, omits it for groups of one and set-aside photos, and lets busyRefusal win while applying', () => {
    const handlers = makeHandlers();
    const { container, rerender } = render(<NeedYouRow held={EIGHT_HELD} {...handlers} />);

    const croppedBtn = container.querySelector<HTMLButtonElement>('[data-need-you-group="cropped-at-edge"] [data-need-you-action="fix-with-ask"]')!;
    const busyBtn = container.querySelector<HTMLButtonElement>('[data-need-you-group="busy-background"] [data-need-you-action="fix-with-ask"]')!;
    const overlayBtn = container.querySelector<HTMLButtonElement>('[data-need-you-group="overlay-text"] [data-need-you-action="fix-with-ask"]')!;

    expect(croppedBtn.textContent).toBe('Fix First with Ask');
    expect(busyBtn.textContent).toBe('Fix First with Ask');
    expect(overlayBtn.textContent).toBe(NEED_YOU_COPY.fixWithAsk);
    expect(croppedBtn.title).toBe('Opens the first of 4 in Ask');
    expect(busyBtn.title).toBe('Opens the first of 3 in Ask');
    expect(overlayBtn.hasAttribute('title')).toBe(false);

    rerender(<NeedYouRow held={EIGHT_HELD} applying {...handlers} />);
    expect(container.querySelector<HTMLButtonElement>('[data-need-you-group="cropped-at-edge"] [data-need-you-action="fix-with-ask"]')!.title).toBe(NEED_YOU_COPY.busyRefusal);

    // The set-aside row's Fix with Ask is not a need-you group: it carries no group title.
    rerender(<NeedYouRow held={[]} setAside={[photo('s1'), photo('s2'), photo('s3')]} onFixSetAsideWithAsk={vi.fn()} {...handlers} />);
    expect(container.querySelector<HTMLButtonElement>('[data-need-you-action="fix-set-aside-with-ask"]')!.hasAttribute('title')).toBe(false);
  });
});
