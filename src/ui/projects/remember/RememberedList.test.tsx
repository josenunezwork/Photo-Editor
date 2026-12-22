// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import RememberedListDefault, { RememberedList, type RememberedListProps } from './RememberedList';

afterEach(cleanup);

function list(rows: RememberedListProps['rows']) {
  const props: RememberedListProps = { rows, onShow: vi.fn(), onForget: vi.fn() };
  const view = render(<RememberedList {...props} />);
  return { props, view };
}
const rowTexts = () => screen.getAllByRole('listitem').map(item => item.querySelector('span')?.textContent);
const buttonsOf = (item: HTMLElement) => within(item).queryAllByRole('button').map(button => button.textContent);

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

it('is also the default export, for the seat that loads it on demand', () => {
  expect(RememberedListDefault).toBe(RememberedList);
});
