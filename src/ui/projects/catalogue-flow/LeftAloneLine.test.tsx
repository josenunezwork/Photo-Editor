// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BAND_LINE, GHOST, SECONDARY, TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { LeftAloneLine, leftAloneLineShows, type LeftAloneLineProps } from './LeftAloneLine';
import { LEFT_ALONE_COPY as COPY } from './leftAloneCopy';
import { LEFT_ALONE_LINE_HEIGHT } from './lookProposalLayout';

afterEach(cleanup);

function line(change: Partial<LeftAloneLineProps> = {}) {
  const props: LeftAloneLineProps = { leftAlone: 0, selected: 0, selectedWithResult: 0, showing: false, total: 200, variant: 'under-strip',
    onLeaveAlone: vi.fn(), onShow: vi.fn(), onShowAll: vi.fn(), onUseOnThese: vi.fn(), ...change };
  const view = render(<LeftAloneLine {...props} />);
  return { props, view };
}
const text = () => screen.getByRole('status').textContent;
/** Visible labels, left to right. */
const labels = () => screen.queryAllByRole('button').map(button => button.textContent);
/** Accessible names, left to right. */
const names = () => screen.queryAllByRole('button').map(button => button.getAttribute('aria-label'));

it('renders nothing with nothing selected and nothing left alone', () => {
  const { view } = line();
  expect(view.container.innerHTML).toBe('');
  expect(leftAloneLineShows({ leftAlone: 0, selected: 0 })).toBe(false);
  cleanup();
  expect(line({ variant: 'compact' }).view.container.innerHTML).toBe('');
  cleanup();
  // A grid still narrowed after the last photo was brought back has no line either; the page resets the filter.
  expect(line({ showing: true }).view.container.innerHTML).toBe('');
});

it('counts a selection and offers to leave exactly those photos alone', () => {
  const { props } = line({ selected: 36, leftAlone: 12 });
  expect(text()).toBe('36 selected.');
  expect(labels()).toEqual(['Leave Alone (36)']);
  expect(names()).toEqual(['Leave Alone (36)']);
  fireEvent.click(screen.getByRole('button', { name: 'Leave Alone (36)' }));
  expect(props.onLeaveAlone).toHaveBeenCalledTimes(1);
  expect(props.onShow).not.toHaveBeenCalled();
});

it('says which selected photos stay as they are, and counts only the rest on the button', () => {
  line({ selected: 36, selectedWithResult: 4 });
  expect(text()).toBe('36 selected. 4 already have a result and stay as they are.');
  expect(labels()).toEqual(['Leave Alone (32)']);
  cleanup();
  line({ selected: 2, selectedWithResult: 1 });
  expect(text()).toBe('2 selected. 1 already has a result and stays as it is.');
  expect(labels()).toEqual(['Leave Alone (1)']);
  cleanup();
  // Nothing it could act on: the sentence stays, the button does not.
  line({ selected: 3, selectedWithResult: 3 });
  expect(text()).toBe('3 selected. 3 already have a result and stay as they are.');
  expect(labels()).toEqual([]);
});

it('is one button on the selection bar, which already counts the selection', () => {
  const { props } = line({ variant: 'bar', selected: 36 });
  expect(labels()).toEqual(['Leave Alone']);
  expect(names()).toEqual(['Leave Alone (36)']);
  fireEvent.click(screen.getByRole('button'));
  expect(props.onLeaveAlone).toHaveBeenCalledTimes(1);
  cleanup();
  // It acts on fewer than are selected: then it counts, and its tip says why.
  line({ variant: 'bar', selected: 36, selectedWithResult: 4 });
  expect(labels()).toEqual(['Leave Alone (32)']);
  expect(screen.getByRole('button').title).toBe('36 selected. 4 already have a result and stay as they are.');
  cleanup();
  for (const nothing of [{ selected: 3, selectedWithResult: 3 }, { leftAlone: 4 }, { selected: 2, leftAlone: 2, showing: true }]) {
    expect(line({ variant: 'bar', ...nothing }).view.container.innerHTML).toBe('');
    cleanup();
  }
});

it('counts the photos left alone and offers to show them', () => {
  const { props } = line({ leftAlone: 36 });
  expect(text()).toBe('36 photos are left alone.');
  expect(labels()).toEqual(['Show Them']);
  expect(names()).toEqual(['Show Them (36)']);
  fireEvent.click(screen.getByRole('button', { name: 'Show Them (36)' }));
  expect(props.onShow).toHaveBeenCalledTimes(1);
  cleanup();
  line({ leftAlone: 1 });
  expect(text()).toBe('1 photo is left alone.');
  expect(labels()).toEqual(['Show It']);
  expect(names()).toEqual(['Show It (1)']);
});

it('says so when every photo is left alone', () => {
  line({ leftAlone: 200 });
  expect(text()).toBe('All 200 photos are left alone.');
  expect(labels()).toEqual(['Show Them']);
  cleanup();
  line({ leftAlone: 1, total: 1 });
  expect(text()).toBe('1 photo is left alone.');
  expect(labels()).toEqual(['Show It']);
});

it('offers the way back for all of them, and the whole grid, while it shows the photos left alone', () => {
  const { props } = line({ leftAlone: 36, showing: true });
  expect(text()).toBe('Showing the 36 left alone.');
  expect(labels()).toEqual(['Use the Look on These Too', 'Show All']);
  expect(names()).toEqual(['Use the Look on These Too (36)', 'Show All (200)']);
  fireEvent.click(screen.getByRole('button', { name: 'Use the Look on These Too (36)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Show All (200)' }));
  expect(props.onUseOnThese).toHaveBeenCalledTimes(1);
  expect(props.onShowAll).toHaveBeenCalledTimes(1);
  cleanup();
  // A selection made among them is of photos already left alone: no Leave Alone here.
  line({ leftAlone: 36, showing: true, selected: 3 });
  expect(text()).toBe('Showing the 36 left alone.');
  expect(labels()).toEqual(['Use the Look on These Too', 'Show All']);
  cleanup();
  line({ leftAlone: 1, showing: true });
  expect(text()).toBe('Showing the 1 left alone.');
  expect(labels()).toEqual(['Use the Look on This Too', 'Show All']);
});

it('is one 28 px row of real buttons under the strip, with the sentence as a live region', () => {
  const { view } = line({ leftAlone: 36 });
  const row = view.container.querySelector<HTMLElement>('[data-left-alone-line="under-strip"]')!;
  // The shared band line, and nothing of the line's own: no inline height, no side padding, no pull to the right.
  expect(row.className).toBe(BAND_LINE);
  expect(row.hasAttribute('style')).toBe(false);
  expect(row.querySelector('[style]')).toBeNull();
  expect(row.className).not.toMatch(/\bp[xlr]-/);
  expect(row.lastElementChild!.className).not.toContain('-mr-');
  // The layout sets aside this many pixels for the row; `min-h-7` is the same 28.
  expect(row.classList.contains('min-h-7')).toBe(true);
  expect(LEFT_ALONE_LINE_HEIGHT).toBe(28);
  expect(row.firstElementChild).toBe(screen.getByRole('status'));
  const button = screen.getByRole('button');
  expect(button.tagName).toBe('BUTTON');
  expect(button.getAttribute('type')).toBe('button');
  // The project page's own button recipe is 28 px tall, so the row is no taller than its height.
  expect(button.className).toBe(GHOST);
  cleanup();
  // While the grid shows the photos left alone: the one action is a button, the way back is quiet, in that order.
  line({ leftAlone: 36, showing: true });
  expect(screen.getAllByRole('button').map(control => control.className)).toEqual([SECONDARY, GHOST]);
});

it('has a short form for the ready heading: the count and one Show that toggles', () => {
  const { props, view } = line({ leftAlone: 36, variant: 'compact', selected: 5 });
  expect(text()).toBe('36 left alone');
  expect(labels()).toEqual(['Show']);
  expect(names()).toEqual(['Show (36)']);
  const show = screen.getByRole('button', { name: 'Show (36)' });
  expect(show.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(show);
  expect(props.onShow).toHaveBeenCalledTimes(1);
  view.rerender(<LeftAloneLine {...props} showing />);
  expect(screen.getByRole('button', { name: 'Show (36)' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Show (36)' }));
  expect(props.onShowAll).toHaveBeenCalledTimes(1);
  expect(props.onLeaveAlone).not.toHaveBeenCalled();
});

it('says the same words inside the strip, as text-sized controls and no fixed height', () => {
  const { view } = line({ leftAlone: 36, variant: 'in-strip' });
  const row = view.container.querySelector<HTMLElement>('[data-left-alone-line="in-strip"]')!;
  expect(row.style.minHeight).toBe('');
  expect(text()).toBe('36 photos are left alone.');
  expect(names()).toEqual(['Show Them (36)']);
  expect(row.hasAttribute('style')).toBe(false);
  // The page's one in-sentence control: a text link with a focus ring, not a 28 px button and not a dotted underline.
  const link = screen.getByRole('button');
  expect(link.className).toBe(TEXT_LINK);
  expect(link.classList.contains('focus-ring')).toBe(true);
  expect(link.className).not.toContain('min-h-7');
  expect(link.className).not.toContain('decoration-dotted');
  cleanup();
  line({ leftAlone: 36, showing: true, variant: 'in-strip' });
  expect(screen.getAllByRole('button').map(control => control.className)).toEqual([TEXT_LINK, TEXT_LINK]);
});

// Every sentence and label the line can say, over the counts that change its wording.
function everyLine(): string[] {
  const counts = [0, 1, 2, 4, 32, 36, 164, 200];
  const said: string[] = [COPY.showAll, COPY.compactShow, COPY.leaveAloneShort];
  for (const count of counts) {
    said.push(COPY.leaveAlone(count), COPY.show(count), COPY.showing(count), COPY.lookOnThese(count), COPY.compact(count),
      COPY.named(COPY.show(count), count));
    for (const other of counts) said.push(COPY.selected(count, other), COPY.leftAlone(count, other));
  }
  return said;
}

it('never names a group, a share, a time or a word the project screens do not use', () => {
  const banned = ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool', 'computed',
    'generated', 'free', 'confidence', 'shelf', 'stale', 'check', 'busy', 'background', 'plain', 'textured',
    'percent', 'minute', 'second', 'hour'];
  const said = everyLine();
  expect(said.length).toBeGreaterThan(100);
  for (const words of said) {
    expect(words).not.toContain('%');
    for (const word of banned) expect(words.toLowerCase(), `${word} in "${words}"`).not.toMatch(new RegExp(`\\b${word}`));
  }
  // The copy object holds nothing the sweep above does not call.
  expect(Object.keys(COPY).sort()).toEqual(['compact', 'compactShow', 'leaveAlone', 'leaveAloneShort', 'leftAlone', 'lookOnThese', 'named', 'selected', 'show', 'showAll', 'showing']);
});

it('stays out of everything project Ask reads', () => {
  for (const file of ['src/ui/projects/catalogue-flow/catalogueLookProposalCopy.ts', 'src/ui/automation/agentRun/creative/partner/askProjectRestState.ts']) {
    expect(readFileSync(file, 'utf8'), file).not.toMatch(/leftAloneCopy|LeftAloneLine/);
  }
});

it('keeps focus on the line when a press swaps its controls, even after a moment with none', () => {
  const { props, view } = line({ selected: 6, total: 6 });
  const press = screen.getByRole('button', { name: 'Leave Alone (6)' });
  press.focus();
  fireEvent.click(press);
  view.rerender(<LeftAloneLine {...props} selected={0} />);
  expect(document.activeElement).toBe(document.body);
  view.rerender(<LeftAloneLine {...props} leftAlone={6} selected={0} />);
  expect(document.activeElement?.getAttribute('data-left-alone-control')).toBe('show');
});

it('takes no focus nobody left on it', () => {
  const { props, view } = line({ selected: 6, total: 6 });
  view.rerender(<LeftAloneLine {...props} leftAlone={6} selected={0} />);
  expect(document.activeElement).toBe(document.body);
});
