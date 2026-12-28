import { expect, it } from 'vitest';
import { MANUAL_PAGES } from './manualPages';

const files = Object.keys(import.meta.glob('/docs/manual/*.md', { query: '?raw' })).map((path) => path.split('/').at(-1)!.replace('.md', ''));

it('finds every page of the manual through its first page', () => {
  expect(MANUAL_PAGES.map(({ id }) => id).sort()).toEqual(files.filter((id) => id !== 'README').sort());
  expect(MANUAL_PAGES.every(({ text }) => text.length > 500)).toBe(true);
});
