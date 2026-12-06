// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MIDDLE_NAME_TAIL, ProjectMethodMiddleName } from './ProjectMethodMiddleName';

afterEach(cleanup);

it('keeps the end of a long name whole so names that differ at the end stay apart', () => {
  const name = '15-4b-horizontal-mailbox-5-door-high-unit-15-a-doors.jpg';
  const { container } = render(<ProjectMethodMiddleName name={name} />);
  const host = container.querySelector('[data-project-method-middle-name]')!;
  const [head, tail] = Array.from(host.children);
  expect(host.getAttribute('title')).toBe(name);
  expect(host.textContent).toBe(name);
  expect(tail!.textContent).toBe(name.slice(-MIDDLE_NAME_TAIL));
  expect(tail!.className).toMatch(/\bshrink-0\b/);
  expect(head!.className).toMatch(/\btruncate\b/);
});

it('leaves a short name as one truncating span', () => {
  const { container } = render(<ProjectMethodMiddleName name="Shoe.jpg" />);
  const host = container.querySelector('[data-project-method-middle-name]')!;
  expect(host.children).toHaveLength(1);
  expect(host.textContent).toBe('Shoe.jpg');
});
