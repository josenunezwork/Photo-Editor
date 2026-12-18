// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  it('renders the total heading, one header per group with exactly three counted buttons, no advice paragraph, and tiles via renderTile', () => {
    const handlers = makeHandlers();
    const { container } = render(<NeedYouRow held={EIGHT_HELD} {...handlers} />);

    expect(screen.getByRole('heading', { level: 2, name: '8 need you' })).toBeTruthy();
    expect(container.querySelectorAll('p')).toHaveLength(0);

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
      expect(within(header).getByRole('heading', { level: 3, name: expectedLabels[index]! })).toBeTruthy();
      expect(header.querySelector('[data-project-hold-glyph]')?.getAttribute('data-project-hold-glyph')).toBe(expectedGlyphs[index]);

      const buttons = within(header).getAllByRole('button');
      expect(buttons).toHaveLength(3);
      expect(buttons.map(button => button.textContent)).toEqual([
        NEED_YOU_COPY.fixWithAsk,
        `Use Originals (${count})`,
        `Leave Out (${count})`,
      ]);

      const tiles = groupEl.querySelectorAll('[data-need-you-tile]');
      expect(tiles).toHaveLength(count);
    });

    const firstGroupTiles = [...groups[0]!.querySelectorAll<HTMLElement>('[data-need-you-tile]')];
    expect(firstGroupTiles.map(el => el.dataset.needYouTile)).toEqual(['p1', 'p3', 'p5', 'p7']);
  });

  it('passes the first photo in run order and the reason to Fix with Ask, and all group refs to Use Originals and Leave Out', () => {
    const handlers = makeHandlers();
    const outOfOrder: readonly NeedYouHeldPhoto<StubPhoto>[] = [
      { ref: photo('late'), reason: 'busy-background', ordinal: 9 },
      { ref: photo('first'), reason: 'busy-background', ordinal: 2 },
      { ref: photo('middle'), reason: 'busy-background', ordinal: 5 },
    ];

    render(<NeedYouRow held={outOfOrder} {...handlers} />);

    fireEvent.click(screen.getByRole('button', { name: NEED_YOU_COPY.fixWithAsk }));
    expect(handlers.onFixWithAsk).toHaveBeenCalledTimes(1);
    expect(handlers.onFixWithAsk).toHaveBeenCalledWith(photo('first'), 'busy-background');

    fireEvent.click(screen.getByRole('button', { name: 'Use Originals (3)' }));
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

  it('uses aria-disabled without native disabled and blocks clicks while a decision is being applied', () => {
    const handlers = makeHandlers();
    const held: readonly NeedYouHeldPhoto<StubPhoto>[] = [
      { ref: photo('p1'), reason: 'cropped-at-edge', ordinal: 1 },
      { ref: photo('p2'), reason: 'cropped-at-edge', ordinal: 2 },
    ];

    render(<NeedYouRow held={held} applying {...handlers} />);

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect((button as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(button);
    }

    expect(handlers.onFixWithAsk).not.toHaveBeenCalled();
    expect(handlers.onUseOriginals).not.toHaveBeenCalled();
    expect(handlers.onLeaveOut).not.toHaveBeenCalled();
  });
});
