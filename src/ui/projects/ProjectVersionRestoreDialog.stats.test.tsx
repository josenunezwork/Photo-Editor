// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ProjectVersionRestoreDialog } from './ProjectVersionRestoreDialog';

afterEach(cleanup);

const base = { projectId: 'p', ref: { id: 'r', title: 'Shot 3' }, version: { id: 'v' } };
const show = (target: Record<string, unknown>) => render(
  <ProjectVersionRestoreDialog close={vi.fn()} restore={vi.fn()} target={{ ...base, ...target } as never} viewVersions={vi.fn()} />);
const labels = () => Array.from(screen.getByLabelText('Version to restore').querySelectorAll('dt')).map(n => n.textContent);

it('never reads a date or version out of the description text', () => {
  show({ description: 'Version 1 of 1 · “watch-0”' });
  expect(labels()).toEqual(['Photo']);
});

it('shows the saved date from the structured savedAt, in whole', () => {
  const savedAt = Date.UTC(2026, 11, 14, 12, 0, 0);
  show({ description: 'Before retouch · studio copy', savedAt });
  expect(labels()).toEqual(['Photo', 'Version saved']);
  const expected = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(savedAt));
  expect(screen.getByLabelText('Version to restore').textContent).toContain(expected);
});
