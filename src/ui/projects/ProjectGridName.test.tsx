// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ProjectGridName } from './ProjectGridTile';

afterEach(cleanup);

it('splits a long name into a truncating head and a fixed last-10 tail, with the whole name as its text', () => {
  const name = '21-4c-horizontal-mailbox-enclosure-for-11-door-high-unit-single.jpg';
  const { container } = render(<ProjectGridName name={name} />);
  const [head, tail] = Array.from(container.querySelectorAll('span span'));
  expect(head!.className).toContain('truncate');
  expect(tail!.className).toContain('shrink-0');
  expect(tail!.textContent).toBe('single.jpg');
  expect(container.textContent).toBe(name);
});

it('keeps the space where the head meets the tail', () => {
  const { container } = render(<ProjectGridName name="Item 1197 Front" />);
  const [head] = Array.from(container.querySelectorAll('span span'));
  expect(head!.textContent).toBe('Item ');
  // jsdom lays nothing out: under nowrap a browser drops this space and shows "Item1197 Front".
  expect(head!.className).toContain('whitespace-pre');
});

it('keeps a short name in one truncating span', () => {
  const { container } = render(<ProjectGridName name="short.jpg" />);
  expect(container.querySelectorAll('span span')).toHaveLength(1);
  expect(container.textContent).toBe('short.jpg');
});
