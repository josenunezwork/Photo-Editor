// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SECTION_HEADING } from '@/ui/projects/projectButtonStyles';
import RememberedListDefault, { RememberedList, type RememberedListProps } from './RememberedList';

afterEach(cleanup);

function list(rows: RememberedListProps['rows']) {
  const props: RememberedListProps = { rows, onShow: vi.fn(), onForget: vi.fn() };
  const view = render(<RememberedList {...props} />);
  return { props, view };
}
const rowTexts = () => screen.getAllByRole('listitem').map(item => item.querySelector('span')?.textContent);
const buttonsOf = (item: HTMLElement) => within(item).queryAllByRole('button').map(button => button.textContent);

it('renders nothing, heading included, when nothing is remembered', () => {
  expect(list([]).view.container.innerHTML).toBe('');
});

it('lists each choice with how many photos it was used on, under its heading', () => {
  list([{ fixId: 'fix-a', choice: 'keep-size', usedOn: 5 }, { fixId: 'fix-b', choice: 'smaller-result', usedOn: 0 }]);
  expect(screen.getByRole('heading', { name: 'Remembered' }).className).toBe(`mb-1 ${SECTION_HEADING}`);
  expect(screen.getByRole('region', { name: 'Remembered' })).toBeTruthy();
  expect(rowTexts()).toEqual(['Small photos keep their own size · used on 5 photos', 'Small photos get a smaller result · not used yet']);
});

it('says "1 photo" for one', () => {
  list([{ fixId: 'fix-a', choice: 'smaller-result', usedOn: 1 }]);
  expect(rowTexts()).toEqual(['Small photos get a smaller result · used on 1 photo']);
});

it('offers Show only for a choice that was used, and Forget for every one', () => {
  list([{ fixId: 'fix-a', choice: 'keep-size', usedOn: 5 }, { fixId: 'fix-b', choice: 'smaller-result', usedOn: 0 }]);
  const [used, unused] = screen.getAllByRole('listitem');
  expect(buttonsOf(used!)).toEqual(['Show', 'Forget']);
  expect(buttonsOf(unused!)).toEqual(['Forget']);
});

it('hands Show and Forget the id of the row that was pressed', () => {
  const { props } = list([{ fixId: 'fix-a', choice: 'keep-size', usedOn: 5 }, { fixId: 'fix-b', choice: 'smaller-result', usedOn: 2 }]);
  const [first, second] = screen.getAllByRole('listitem');
  fireEvent.click(within(second!).getByRole('button', { name: 'Show' }));
  expect(props.onShow).toHaveBeenCalledTimes(1);
  expect(props.onShow).toHaveBeenCalledWith('fix-b');
  expect(props.onForget).not.toHaveBeenCalled();
  fireEvent.click(within(first!).getByRole('button', { name: 'Forget' }));
  expect(props.onForget).toHaveBeenCalledTimes(1);
  expect(props.onForget).toHaveBeenCalledWith('fix-a');
});

it('says which choice each button acts on through the sentence beside it', () => {
  list([{ fixId: 'fix-a', choice: 'keep-size', usedOn: 5 }, { fixId: 'fix-b', choice: 'smaller-result', usedOn: 2 }]);
  const described = new Set<string>();
  for (const item of screen.getAllByRole('listitem')) {
    const sentence = item.querySelector('span')!;
    for (const button of within(item).getAllByRole('button')) expect(button.getAttribute('aria-describedby')).toBe(sentence.id);
    described.add(sentence.id);
  }
  expect(described.size).toBe(2);
});

it('lists Keep Own Size first whatever order the rows arrive in, without changing what it was given', () => {
  const rows = [{ fixId: 'fix-b', choice: 'smaller-result', usedOn: 2 }, { fixId: 'fix-a', choice: 'keep-size', usedOn: 5 }] as const;
  list(rows);
  expect(screen.getAllByRole('listitem').map(item => item.getAttribute('data-remembered-row'))).toEqual(['fix-a', 'fix-b']);
  expect(rows.map(row => row.fixId)).toEqual(['fix-b', 'fix-a']);
});

it('keeps a row on one line: the sentence gives way, the buttons do not', () => {
  list([{ fixId: 'fix-a', choice: 'keep-size', usedOn: 9999 }]);
  const item = screen.getByRole('listitem');
  expect(item.className).toContain('min-h-7');
  expect(item.className).not.toContain('flex-wrap');
  expect(item.querySelector('span')!.className).toContain('truncate');
  for (const button of within(item).getAllByRole('button')) expect(button.className).toContain('shrink-0');
});

it('is also the default export, for the seat that loads it on demand', () => {
  expect(RememberedListDefault).toBe(RememberedList);
});
