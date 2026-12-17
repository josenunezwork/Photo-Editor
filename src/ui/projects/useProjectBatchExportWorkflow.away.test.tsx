// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { RunFinishNoticeEnvironment, RunNoticePermission } from '@/lib/platform/runFinishNotice';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';

const away = vi.hoisted(() => ({
  hidden: true,
  title: 'GIMPshop Web',
  permission: 'granted' as RunNoticePermission,
  listeners: new Set<() => void>(),
  sent: [] as { title: string; body: string; tag: string; closed: boolean }[],
  requestPermission: 0,
  environments: 0,
}));
vi.mock('@/lib/platform/runWakeLock', () => ({ createRunWakeLock: () => ({ acquire: () => undefined, release: () => undefined }) }));
vi.mock('@/lib/platform/runFinishNotice', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/platform/runFinishNotice')>();
  return {
    ...actual,
    requestRunNoticePermission: async () => { away.requestPermission += 1; return away.permission; },
    browserRunFinishEnvironment: (): RunFinishNoticeEnvironment => {
      away.environments += 1;
      return {
        document: {
          get hidden() { return away.hidden; },
          get title() { return away.title; },
          set title(next: string) { away.title = next; },
          addEventListener: (_type, listener) => { away.listeners.add(listener); },
          removeEventListener: (_type, listener) => { away.listeners.delete(listener); },
        },
        permission: () => away.permission,
        createNotice: (title, options) => {
          const notice = { title, ...options, closed: false };
          away.sent.push(notice);
          return { onclick: null, close: () => { notice.closed = true; } };
        },
        focusWindow: () => undefined,
      };
    },
  };
});

beforeEach(() => {
  Object.assign(away, { hidden: true, title: 'GIMPshop Web', permission: 'granted', sent: [], requestPermission: 0, environments: 0 });
  away.listeners.clear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));
const file = () => new File(['x'], 'photo.png');

function setup(count: number) {
  const documents = refs(count);
  const project: LibraryProject = { id: 'cat', name: 'Spring catalogue', createdAt: 7, updatedAt: 7, documents };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  return { project, documents, hook: renderHook(() => useProjectBatchExportWorkflow('detail', project.id)) };
}

it('marks the title and sends one named notice when an export completes while hidden', async () => {
  const { project, documents, hook } = setup(3);
  await act(async () => { await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(), download: vi.fn() }, { current: () => true }); });
  expect(hook.result.current.view?.phase).toBe('completed');
  expect(away.title).toBe('✓ Done — GIMPshop Web');
  expect(away.sent).toHaveLength(1);
  expect(away.sent[0]).toMatchObject({ title: '“Spring catalogue” export finished', body: '3 photos exported', closed: false });
  expect(away.sent[0]!.tag).toMatch(/^gimpshop-run-export-/u);
  // Coming back clears the mark and closes the notice.
  away.hidden = false;
  for (const listener of [...away.listeners]) listener();
  expect(away.title).toBe('GIMPshop Web');
  expect(away.sent[0]!.closed).toBe(true);
});

it('sends nothing and leaves the title alone while the tab is visible', async () => {
  away.hidden = false;
  const { project, documents, hook } = setup(2);
  await act(async () => { await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(), download: vi.fn() }, { current: () => true }); });
  expect(hook.result.current.view?.phase).toBe('completed');
  expect(away.sent).toHaveLength(0);
  expect(away.title).toBe('GIMPshop Web');
});

it('never asks for permission: without a grant it only marks the title', async () => {
  away.permission = 'default';
  const { project, documents, hook } = setup(2);
  await act(async () => { await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(), download: vi.fn() }, { current: () => true }); });
  expect(away.sent).toHaveLength(0);
  expect(away.requestPermission).toBe(0);
  expect(away.title).toBe('✓ Done — GIMPshop Web');
});

it('names a stopped and an unconfirmed export, and a second attempt replaces the first notice', async () => {
  const { project, documents, hook } = setup(3);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, {
    resolveFile: async (ref: LibraryDocumentRef) => { if (ref.id === 'photo-1') await gate; return file(); }, download: vi.fn() }, { current: () => true }); });
  await waitFor(() => expect(hook.result.current.view?.processed).toBe(1));
  act(() => { hook.result.current.stop(); });
  await act(async () => { release(); await pending; });
  expect(hook.result.current.view?.phase).toBe('stopped');
  expect(away.sent.map(notice => notice.title)).toEqual(['“Spring catalogue” export stopped']);

  await act(async () => {
    await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(), download: vi.fn() },
      { current: () => true }, done => { if (done === 2) throw new Error('lost'); });
  });
  expect(hook.result.current.view?.phase).toBe('unconfirmed');
  expect(away.sent.map(notice => notice.title)).toEqual(['“Spring catalogue” export stopped', '“Spring catalogue” export needs a look']);
  expect(away.sent[0]!.closed).toBe(true);
  expect(away.sent[1]!.closed).toBe(false);
  expect(away.sent[1]!.tag).not.toBe(away.sent[0]!.tag);
  // One notifier for the hook instance, and one done marker.
  expect(away.environments).toBe(1);
  expect(away.title).toBe('✓ Done — GIMPshop Web');
});

it('disposes on unmount: the mark is removed and the notice closed', async () => {
  const { project, documents, hook } = setup(2);
  await act(async () => { await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(), download: vi.fn() }, { current: () => true }); });
  expect(away.title).toBe('✓ Done — GIMPshop Web');
  hook.unmount();
  expect(away.title).toBe('GIMPshop Web');
  expect(away.sent[0]!.closed).toBe(true);
  expect(away.listeners.size).toBe(0);
});
