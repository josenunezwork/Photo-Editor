// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { ProjectMethodNeedCheckGroups } from './ProjectMethodNeedCheckGroups';
import { PROJECT_METHOD_STORAGE_RELEASE_COPY as RELEASE_COPY } from './projectMethodStorageFullCopy';

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

const project: LibraryProject = {
  id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b'].map(id => ({
    id, title: `Photo ${id}`, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` },
  })),
};
const HELD = 1_982_909_180;
const full = PROJECT_METHOD_COPY.storageLimit(HELD);
const rows: ProjectMethodResultRow[] = ['a', 'b'].map((id, ordinal) => ({ ordinal, documentRefId: id, state: 'needs-check', reason: full }));
const base = { jobId: 'job', project, rows, terminal: true, busy: false, connected: false };

it('offers a sized Free… first in the storage-full group and calls it once per click', () => {
  const onFree = vi.fn();
  render(<ProjectMethodNeedCheckGroups {...base} storageRelease={{ bytes: HELD, runs: 2, pending: false, onFree }} />);
  const button = screen.getByRole('button', { name: 'Free 1.8 GB from 2 stopped runs' });
  expect(button.getAttribute('data-project-method-group-action')).toBe('free-stopped-runs');
  expect(button.getAttribute('title')).toBe(RELEASE_COPY.freeHelp);
  // First action in its group's row.
  const row = button.parentElement!;
  expect(row.querySelector('button')).toBe(button);
  fireEvent.click(button);
  expect(onFree).toHaveBeenCalledTimes(1);
});

it('shows no Free… when stopped runs hold nothing, and a disabled Freeing… while it runs', () => {
  const { rerender } = render(<ProjectMethodNeedCheckGroups {...base} storageRelease={{ bytes: 0, runs: 0, pending: false, onFree: vi.fn() }} />);
  expect(screen.queryByRole('button', { name: /^Free / })).toBeNull();
  rerender(<ProjectMethodNeedCheckGroups {...base} storageRelease={{ bytes: HELD, runs: 2, pending: true, onFree: vi.fn() }} />);
  expect((screen.getByRole('button', { name: RELEASE_COPY.freeing }) as HTMLButtonElement).disabled).toBe(true);
});

it('never offers Free… on another group', () => {
  const other = rows.map(row => ({ ...row, reason: PROJECT_METHOD_COPY.unavailableSource }));
  render(<ProjectMethodNeedCheckGroups {...base} rows={other} storageRelease={{ bytes: HELD, runs: 2, pending: false, onFree: vi.fn() }} />);
  expect(screen.queryByRole('button', { name: /^Free / })).toBeNull();
});

it('words the size the way the storage-limit reason does', () => {
  expect(RELEASE_COPY.free(HELD, 1)).toBe('Free 1.8 GB from 1 stopped run');
  expect(full).toContain('1.8 GB');
  expect(RELEASE_COPY.free(50 * 1024 ** 2, 3)).toBe('Free 50 MB from 3 stopped runs');
});
