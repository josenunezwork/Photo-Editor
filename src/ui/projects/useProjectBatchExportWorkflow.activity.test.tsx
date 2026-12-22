// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ProjectExportDeps, ProjectExportWriter } from '@/lib/library/batchExport';
import {
  PROJECT_EXPORTS_IN_FLIGHT_KEY,
  projectExportReceiptStatus,
  readProjectExportActivity,
  recordProjectExportReceipt,
  type ProjectExportReceipt,
} from '@/lib/library/projectExportActivity';
import { fakeLocks } from '@/test/fakeLocks';
import { openProjectHub } from '@/lib/shell/projectHub';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_EXPORT_ACTIVITY_COPY as EXPORT_COPY } from '@/ui/hub/projectExportActivityCopy';
import { RecentsSection } from '@/ui/hub/RecentsSection';
import { TooltipProvider } from '@/ui/primitives';

import { createProjectExportRecordHold } from './projectBatchExportRecords';
import { useProjectBatchExportWorkflow } from './useProjectBatchExportWorkflow';

vi.mock('@/lib/library/projectExportActivity', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/library/projectExportActivity')>();
  return { ...actual, recordProjectExportReceipt: vi.fn(actual.recordProjectExportReceipt) };
});
vi.mock('@/lib/shell/projectHub', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/shell/projectHub')>();
  return { ...actual, openProjectHub: vi.fn(actual.openProjectHub) };
});

const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

function setup(count: number) {
  const documents = refs(count);
  const project: LibraryProject = { id: 'library-project-cat', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents };
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id,
    cullRequest: null, projectAutomationProjectId: null });
  const hook = renderHook(() => useProjectBatchExportWorkflow('detail', project.id));
  return { project, documents, hook };
}
const file = () => new File(['x'], 'x.png');
const zip = (): { kind: 'zip'; open: () => Promise<ProjectExportWriter> } => ({
  kind: 'zip', open: async (): Promise<ProjectExportWriter> => ({ write: async () => true, finish: async () => true }),
});

beforeEach(() => {
  localStorage.clear();
  vi.mocked(recordProjectExportReceipt).mockClear();
  vi.mocked(openProjectHub).mockClear();
});
afterEach(() => { cleanup(); Reflect.deleteProperty(navigator, 'locks'); });

it('keeps a completed export reachable from Recents after the project view unmounts', async () => {
  const { project, documents, hook } = setup(3);
  let outcome: Awaited<ReturnType<typeof hook.result.current.run>> = null;
  await act(async () => {
    outcome = await hook.result.current.run(project, 'All photos', documents,
      { resolveFile: async () => file(), delivery: zip() }, { current: () => true });
  });
  const { current: _current, ...returned } = outcome!;
  // The returned outcome is unchanged by the receipt.
  expect(returned).toEqual({ summary: { total: 3, succeeded: 3, failed: [] }, processed: 3, termination: 'completed',
    unrequested: 0, delivery: { kind: 'zip', written: documents.map(ref => ref.id), skipped: [] } });
  hook.unmount();
  expect(recordProjectExportReceipt).toHaveBeenCalledTimes(1);

  render(<TooltipProvider><RecentsSection onOpenFilePicker={vi.fn()} onOpenRecent={vi.fn()} recentAssets={{}} recentPreview={[]} /></TooltipProvider>);
  const row = screen.getByRole('button', { name: EXPORT_COPY.openLabel('Catalogue', 'ZIP sent to Downloads · 3 photos') });
  expect(screen.getByText('ZIP sent to Downloads · 3 photos')).toBeTruthy();
  fireEvent.click(row);
  expect(openProjectHub).toHaveBeenCalledExactlyOnceWith({ section: 'projects', projectId: project.id });
});

type Case = { name: string; count: number; deps: () => Omit<ProjectExportDeps, 'resolveFile'> & Partial<Pick<ProjectExportDeps, 'resolveFile'>>;
  onProgress?: (done: number) => void; expected: Omit<ProjectExportReceipt, 'id' | 'at' | 'projectId' | 'projectCreatedAt'>;
  status: string; summary: string; detail: string };
const cases: Case[] = [
  { name: 'complete folder', count: 3, deps: () => ({ delivery: { kind: 'folder', open: async () => ({ write: async () => true }) } }),
    expected: { delivery: 'folder', total: 3, requested: 3, failed: 0, unrequested: 0, outcome: 'completed' },
    status: 'complete', summary: 'Saved to folder · 3 photos', detail: '' },
  { name: '3 of 300 ZIP', count: 300, deps: () => ({ delivery: zip(), resolveFile: async ref => Number(ref.id.slice(6)) < 3 ? file() : null }),
    expected: { delivery: 'zip', total: 300, requested: 3, failed: 0, unrequested: 297, outcome: 'completed' },
    status: 'partial', summary: 'ZIP sent to Downloads · 3 of 300 photos', detail: '297 photos not exported' },
  { name: '3 of 300 downloads', count: 300, deps: () => ({ download: vi.fn(), resolveFile: async ref => Number(ref.id.slice(6)) < 3 ? file() : null }),
    expected: { delivery: 'downloads', total: 300, requested: 3, failed: 297, unrequested: 0, outcome: 'completed' },
    status: 'partial', summary: 'Sent to Downloads · 3 of 300 photos', detail: '297 photos to check' },
  { name: 'stopped folder', count: 3, deps: () => {
    let writes = 0;
    return { delivery: { kind: 'folder', open: async () => ({ write: async () => (writes += 1) < 2 }) } };
  }, expected: { delivery: 'folder', total: 3, requested: 1, failed: 0, unrequested: 2, outcome: 'stopped' },
  status: 'stopped', summary: 'Export stopped · 1 of 3 photos saved', detail: '2 photos not exported' },
  { name: 'unconfirmed downloads', count: 3, deps: () => ({ download: vi.fn() }),
    onProgress: done => { if (done === 2) throw new Error('lost'); },
    expected: { delivery: 'downloads', total: 3, requested: 2, failed: 0, unrequested: 1, outcome: 'unconfirmed' },
    status: 'unconfirmed', summary: 'Export unconfirmed · 2 of 3 photos sent', detail: '1 photo not confirmed' },
  { name: 'failed downloads', count: 3, deps: () => ({ download: vi.fn(), resolveFile: async () => null }),
    expected: { delivery: 'downloads', total: 3, requested: 0, failed: 3, unrequested: 0, outcome: 'completed' },
    status: 'failed', summary: 'Export failed · 0 of 3 photos sent', detail: '3 photos to check' },
];

it.each(cases)('records the exact counts and an honest label: $name', async ({ count, deps, onProgress, expected, status, summary, detail }) => {
  const { project, documents, hook } = setup(count);
  await act(async () => {
    await hook.result.current.run(project, 'All photos', documents,
      { resolveFile: async () => file(), ...deps() } as ProjectExportDeps, { current: () => true }, onProgress);
  });
  const [receipt, ...rest] = readProjectExportActivity();
  expect(rest).toEqual([]);
  expect(receipt).toMatchObject({ ...expected, projectId: project.id, projectCreatedAt: project.createdAt });
  const actualStatus = projectExportReceiptStatus(receipt!);
  expect(actualStatus).toBe(status);
  expect(EXPORT_COPY.summary(receipt!, actualStatus)).toBe(summary);
  expect(EXPORT_COPY.detail(receipt!, actualStatus)).toBe(detail);
  if (status !== 'complete') expect(summary).not.toMatch(/^(ZIP sent to Downloads|Sent to Downloads|Saved to folder) · \d+ photos?$/);
  expect(recordProjectExportReceipt).toHaveBeenCalledTimes(1);
});

it('records one receipt with the settled counts when the person leaves during an export', async () => {
  const { project, documents, hook } = setup(3);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const download = vi.fn();
  const resolveFile = async (ref: LibraryDocumentRef) => { if (ref.id !== 'photo-0') await gate; return file(); };
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, { resolveFile, download }, { current: () => true }); });
  await waitFor(() => expect(download).toHaveBeenCalledTimes(1));
  hook.unmount();
  await act(async () => { release(); await pending; });
  // Departure semantics are unchanged: no further downloads and no returned outcome.
  expect(await pending).toBeNull();
  expect(download).toHaveBeenCalledTimes(1);
  const stored = readProjectExportActivity();
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ delivery: 'downloads', total: 3, requested: 1, failed: 0, unrequested: 2, outcome: 'stopped' });
  expect(recordProjectExportReceipt).toHaveBeenCalledTimes(1);
  // Replaying the same attempt's receipt adds nothing.
  recordProjectExportReceipt(stored[0]!);
  expect(readProjectExportActivity()).toHaveLength(1);
});

it.each([
  { kind: 'folder' as const, requested: 2, summary: 'Export interrupted · 2 of 3 photos saved', detail: '1 photo not confirmed' },
  // A ZIP saves nothing until it is finished, so a closed tab proves no photo.
  { kind: 'zip' as const, requested: 0, summary: 'Export interrupted · 0 of 3 photos sent', detail: '3 photos not confirmed' },
])('keeps a running $kind export ready to read as interrupted, and only its own receipt once it ends', async ({ kind, requested, summary, detail }) => {
  fakeLocks();
  const { project, documents, hook } = setup(3);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const written = vi.fn();
  const writer: ProjectExportWriter = { write: async () => { written(); return true; }, finish: async () => true };
  let pending!: ReturnType<typeof hook.result.current.run>;
  act(() => { pending = hook.result.current.run(project, 'All photos', documents, {
    resolveFile: async ref => { if (ref.id === 'photo-2') await gate; return file(); }, delivery: { kind, open: async () => writer },
  }, { current: () => true }); });
  const running = () => (JSON.parse(localStorage.getItem(PROJECT_EXPORTS_IN_FLIGHT_KEY) ?? '{"exports":[]}') as { exports: ProjectExportReceipt[] }).exports;
  await waitFor(() => { expect(written).toHaveBeenCalledTimes(2); expect(running()[0]).toMatchObject({ delivery: kind, total: 3, requested }); });
  const left = running()[0]!;
  expect(EXPORT_COPY.summary(left, projectExportReceiptStatus(left))).toBe(summary);
  expect(EXPORT_COPY.detail(left, projectExportReceiptStatus(left))).toBe(detail);
  expect(readProjectExportActivity()).toEqual([]);
  await act(async () => { release(); await pending; });
  expect(running()).toEqual([]);
  expect(readProjectExportActivity()).toEqual([expect.objectContaining({ outcome: 'completed', requested: 3 })]);
});

it('keeps one running record for a several-preset batch, claiming no photo, until the batch is settled', async () => {
  fakeLocks();
  const { project, documents, hook } = setup(2);
  const recordHold = createProjectExportRecordHold();
  const running = () => (JSON.parse(localStorage.getItem(PROJECT_EXPORTS_IN_FLIGHT_KEY) ?? '{"exports":[]}') as { exports: ProjectExportReceipt[] }).exports;
  for (let preset = 0; preset < 2; preset += 1) {
    await act(async () => {
      await hook.result.current.run(project, 'All photos', documents, { resolveFile: async () => file(),
        delivery: { kind: 'folder', open: async () => ({ write: async () => true }) } }, { current: () => true }, undefined, recordHold);
    });
    expect(running()).toEqual([expect.objectContaining({ total: 2, requested: 0, unrequested: 2, outcome: 'interrupted' })]);
  }
  recordHold.drop();
  expect(running()).toEqual([]);
});
