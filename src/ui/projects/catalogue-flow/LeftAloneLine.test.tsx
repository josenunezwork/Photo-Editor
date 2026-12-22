// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LeftAloneLine, type LeftAloneLineProps } from './LeftAloneLine';
import { LEFT_ALONE_COPY as COPY } from './leftAloneCopy';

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

it('counts a selection and offers to leave exactly those photos alone', () => {
  const { props } = line({ selected: 36, leftAlone: 12 });
  expect(text()).toBe('36 selected.');
  expect(labels()).toEqual(['Leave Alone (36)']);
  expect(names()).toEqual(['Leave Alone (36)']);
  fireEvent.click(screen.getByRole('button', { name: 'Leave Alone (36)' }));
  expect(props.onLeaveAlone).toHaveBeenCalledTimes(1);
  expect(props.onShow).not.toHaveBeenCalled();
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
