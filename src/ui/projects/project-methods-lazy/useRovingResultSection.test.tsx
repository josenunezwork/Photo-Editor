// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { afterEach, expect, it } from 'vitest';
import { useRovingResultSection } from './useRovingResultSection';

afterEach(cleanup);

function Section({ ids }: { readonly ids: readonly string[] }) {
  const roving = useRovingResultSection(ids);
  return <>
    <button type="button">before</button>
    <ul onFocus={roving.onFocus}>
      {ids.map(id => <li data-project-method-result={id} key={id} tabIndex={roving.tabIndex(id)}>
        <button tabIndex={roving.tabIndex(id)} type="button">{`keep ${id}`}</button>
        <button tabIndex={roving.tabIndex(id)} type="button">{`hold ${id}`}</button>
      </li>)}
    </ul>
    <button type="button">after</button>
  </>;
}
const card = (id: string) => document.querySelector<HTMLElement>(`[data-project-method-result="${id}"]`)!;
const stops = () => [...document.querySelectorAll<HTMLElement>('li, button')].filter(element => element.tabIndex === 0)
  .map(element => element.dataset.projectMethodResult ?? element.textContent);
const focus = (id: string) => act(() => card(id).focus());

it('starts with the first card as the only tab stop of the section', () => {
  render(<Section ids={['a', 'b', 'c']} />);
  expect(stops()).toEqual(['before', 'a', 'keep a', 'hold a', 'after']);
});

it('follows focus to a card or to a control inside it, and Tab then leaves the section', async () => {
  render(<Section ids={['a', 'b', 'c']} />);
  focus('b');
  expect(stops()).toEqual(['before', 'b', 'keep b', 'hold b', 'after']);
  act(() => card('c').querySelector('button')!.focus());
  expect(stops()).toEqual(['before', 'c', 'keep c', 'hold c', 'after']);
  const user = userEvent.setup();
  await user.tab();
  expect(document.activeElement?.textContent).toBe('hold c');
  await user.tab();
  expect(document.activeElement?.textContent).toBe('after');
  await user.tab({ shift: true });
  expect(document.activeElement?.textContent).toBe('hold c');
});

it('hands the tab stop to the next card when the active one leaves, or the previous one when it was last', () => {
  const view = render(<Section ids={['a', 'b', 'c', 'd']} />);
  focus('b');
  view.rerender(<Section ids={['a', 'c', 'd']} />);
  expect(stops()).toContain('c');
  focus('d');
  view.rerender(<Section ids={['a', 'c']} />);
  expect(stops()).toEqual(['before', 'c', 'keep c', 'hold c', 'after']);
});

it('falls back to the first mounted card when the active card and its neighbours are gone', () => {
  const view = render(<Section ids={['a', 'b', 'c']} />);
  focus('c');
  view.rerender(<Section ids={['x', 'y']} />);
  expect(stops()).toEqual(['before', 'x', 'keep x', 'hold x', 'after']);
  view.rerender(<Section ids={[]} />);
  expect(stops()).toEqual(['before', 'after']);
  view.rerender(<Section ids={['m', 'n']} />);
  expect(stops()).toEqual(['before', 'm', 'keep m', 'hold m', 'after']);
});

it('keeps the active card when the list reorders or grows around it', () => {
  const view = render(<Section ids={['a', 'b', 'c']} />);
  focus('b');
  view.rerender(<Section ids={['z', 'c', 'b', 'a', 'y']} />);
  expect(stops()).toEqual(['before', 'b', 'keep b', 'hold b', 'after']);
});
