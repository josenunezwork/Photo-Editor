// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { RunFinishNoticeEnvironment } from '@/lib/platform/runFinishNotice';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { registerExportDepartureGuard } from '@/lib/shell/exportDepartureGuard';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';

const away = vi.hoisted(() => ({
  sent: [] as { title: string; onclick: (() => void) | null }[],
}));
vi.mock('@/lib/platform/runWakeLock', () => ({ createRunWakeLock: () => ({ acquire: () => undefined, release: () => undefined }) }));
vi.mock('@/lib/platform/runFinishNotice', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/platform/runFinishNotice')>();
  return {
    ...actual,
    browserRunFinishEnvironment: (): RunFinishNoticeEnvironment => ({
      document: { hidden: true, title: 'GIMPshop Web', addEventListener: () => undefined, removeEventListener: () => undefined },
      permission: () => 'granted',
      createNotice: (title) => {
        const notice = { title, onclick: null as (() => void) | null, close: () => undefined };
        away.sent.push(notice);
        return notice;
      },
      focusWindow: () => undefined,
    }),
  };
});

beforeEach(() => { away.sent.length = 0; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));
const file = () => new File(['x'], 'photo.png');
const deps = () => ({ resolveFile: async () => file(), download: vi.fn() });

function setup(count = 2) {
  const documents = refs(count);
  const project: LibraryProject = { id: 'cat', name: 'Spring catalogue', createdAt: 7, updatedAt: 7, documents };
  const other: LibraryProject = { id: 'other', name: 'Other', createdAt: 8, updatedAt: 8, documents: [] };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project, other], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  return { project, documents, hook: renderHook(() => useProjectBatchExportWorkflow('detail', project.id)) };
}
const finish = async (s: ReturnType<typeof setup>, d = deps(), onProgress?: (done: number) => void) =>
  act(async () => { await s.hook.result.current.run(s.project, 'All photos', s.documents, d, { current: () => true }, onProgress); });

it('passes a click function for a completed export, which opens the exported project from the editor', async () => {
  const s = setup();
  await finish(s);
  expect(away.sent[0]!.onclick).toBeTypeOf('function');
  useEditorStore.setState({ hubOpen: false });
  useLibraryStore.setState({ hubSection: 'recents', hubProjectId: null });
  away.sent[0]!.onclick!();
  expect(useEditorStore.getState().hubOpen).toBe(true);
  expect(useLibraryStore.getState().hubSection).toBe('projects');
  expect(useLibraryStore.getState().hubProjectId).toBe('cat');
});

it('opens the exported project from another project page, and after the hook unmounted', async () => {
  const s = setup();
  await finish(s);
  s.hook.unmount();
  useLibraryStore.setState({ hubProjectId: 'other' });
  away.sent[0]!.onclick!();
  expect(useLibraryStore.getState().hubProjectId).toBe('cat');
  expect(useEditorStore.getState().hubOpen).toBe(true);
});

it('gives the stopped and unconfirmed endings a click function too', async () => {
  const s = setup(3);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let pending!: ReturnType<typeof s.hook.result.current.run>;
  act(() => { pending = s.hook.result.current.run(s.project, 'All photos', s.documents, {
    resolveFile: async (ref: LibraryDocumentRef) => { if (ref.id === 'photo-1') await gate; return file(); }, download: vi.fn() }, { current: () => true }); });
  await vi.waitFor(() => expect(s.hook.result.current.view?.processed).toBe(1));
  act(() => { s.hook.result.current.stop(); });
  await act(async () => { release(); await pending; });
  expect(s.hook.result.current.view?.phase).toBe('stopped');
  expect(away.sent.at(-1)!.title).toContain('stopped');
  expect(away.sent.at(-1)!.onclick).toBeTypeOf('function');
  await finish(s, deps(), done => { if (done === 2) throw new Error('lost'); });
  expect(s.hook.result.current.view?.phase).toBe('unconfirmed');
  expect(away.sent.at(-1)!.title).toContain('needs a look');
  expect(away.sent.at(-1)!.onclick).toBeTypeOf('function');
});

it('does nothing but focus when the project was deleted', async () => {
  const s = setup();
  await finish(s);
  useLibraryStore.setState({ projects: [], hubSection: 'recents', hubProjectId: null });
  useEditorStore.setState({ hubOpen: false });
  away.sent[0]!.onclick!();
  expect(useEditorStore.getState().hubOpen).toBe(false);
  expect(useLibraryStore.getState().hubSection).toBe('recents');
  expect(useLibraryStore.getState().hubProjectId).toBeNull();
});

it('asks the departure guard when another export is running', async () => {
  const s = setup();
  await finish(s);
  useLibraryStore.setState({ hubProjectId: 'other' });
  const guard = vi.fn();
  const unregister = registerExportDepartureGuard(guard);
  away.sent[0]!.onclick!();
  unregister();
  expect(guard).toHaveBeenCalledTimes(1);
  expect(useLibraryStore.getState().hubProjectId).toBe('other');
  guard.mock.calls[0]![0]();
  expect(useLibraryStore.getState().hubProjectId).toBe('cat');
});

it('runs the newer notice click, not the older one', async () => {
  const s = setup();
  await finish(s);
  await finish(s);
  expect(away.sent).toHaveLength(2);
  expect(away.sent[1]!.onclick).toBeTypeOf('function');
  useLibraryStore.setState({ hubProjectId: 'other' });
  away.sent[1]!.onclick!();
  expect(useLibraryStore.getState().hubProjectId).toBe('cat');
});
