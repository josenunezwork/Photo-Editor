import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';
import { createRunFinishNotifier } from '@/lib/platform/runFinishNotice';
import { registerExportDepartureGuard } from '@/lib/shell/exportDepartureGuard';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { takeProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import { createRunFinishWatch, openRunFinishProject, runFinishProjectName } from './AutomationJobCoordinatorProvider';

function job(projectId: string | null, status: string, extra: object = {}): AutomationJobRecord {
  return {
    id: 'job-1', status, lease: null, outcome: null,
    plan: { target: projectId === null ? { kind: 'attachments' } : { kind: 'project', projectId } },
    batchSummary: { total: 3, completed: 3, processed: 2, skipped: 1, needsCheck: 1, exported: 0, nextOrdinal: 3, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' },
    ...extra,
  } as unknown as AutomationJobRecord;
}
const project = (id: string) => ({ id, name: 'Spring catalogue', createdAt: 1, updatedAt: 1, documents: [] });

afterEach(() => {
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  useEditorStore.setState({ hubOpen: false });
  takeProjectMethodReview('p1');
  takeProjectMethodReview('p2');
});

function run(record: AutomationJobRecord) {
  const notify = vi.fn(() => true);
  const open = vi.fn();
  const watch = createRunFinishWatch(() => record, { notify, clear: vi.fn() }, (r) => runFinishProjectName(r), open);
  watch.update('job-1');
  watch.update(null);
  return { notify, open };
}

describe('the watch hands the notice a way to open the run', () => {
  it.each([
    ['finished', job('p1', 'succeeded')],
    ['stopped', job('p1', 'cancelled')],
    ['paused', job('p1', 'paused')],
    ['storage-paused', job('p1', 'paused', { methodHold: { kind: 'storage-full' } })],
  ])('passes the project and job for a %s run', (_name, record) => {
    useLibraryStore.setState({ projects: [project('p1')] });
    const { notify, open } = run(record);
    const fourth = (notify.mock.calls[0] as unknown[])[3] as () => void;
    expect(typeof fourth).toBe('function');
    fourth();
    expect(open).toHaveBeenCalledWith('p1', 'job-1');
  });

  it('passes nothing for a run with no project or a deleted project', () => {
    useLibraryStore.setState({ projects: [project('p1')] });
    expect((run(job(null, 'succeeded')).notify.mock.calls[0] as unknown[]).length).toBe(2);
    useLibraryStore.setState({ projects: [] });
    expect((run(job('p1', 'succeeded')).notify.mock.calls[0] as unknown[]).length).toBe(2);
  });
});

describe('the default opener', () => {
  it('opens the project hub on the project and asks for its Review', () => {
    useLibraryStore.setState({ projects: [project('p1')] });
    openRunFinishProject('p1', 'job-1');
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubSection).toBe('projects');
    expect(useLibraryStore.getState().hubProjectId).toBe('p1');
    expect(takeProjectMethodReview('p1')).toBe('job-1');
  });

  it('does nothing when the project was deleted since', () => {
    useLibraryStore.setState({ projects: [] });
    openRunFinishProject('p1', 'job-1');
    expect(useEditorStore.getState().hubOpen).toBe(false);
    expect(takeProjectMethodReview('p1')).toBeNull();
  });

  it('asks first when another project has a running export', () => {
    useLibraryStore.setState({ projects: [project('p1'), project('p2')], hubProjectId: 'p2' });
    useEditorStore.setState({ hubOpen: true });
    const guard = vi.fn();
    const off = registerExportDepartureGuard(guard);
    openRunFinishProject('p1', 'job-1');
    off();
    expect(guard).toHaveBeenCalledTimes(1);
    expect(useLibraryStore.getState().hubProjectId).toBe('p2');
    expect(takeProjectMethodReview('p1')).toBeNull();
  });

  it('queues the Review only once the export prompt is confirmed', () => {
    useLibraryStore.setState({ projects: [project('p1'), project('p2')], hubProjectId: 'p2' });
    useEditorStore.setState({ hubOpen: true });
    let proceed: (() => void) | undefined;
    const off = registerExportDepartureGuard((next) => { proceed = next; });
    openRunFinishProject('p1', 'job-1');
    off();
    expect(takeProjectMethodReview('p1')).toBeNull();
    proceed?.();
    expect(useLibraryStore.getState().hubProjectId).toBe('p1');
    expect(takeProjectMethodReview('p1')).toBe('job-1');
  });

  it('a real click through the notifier lands on the project', () => {
    useLibraryStore.setState({ projects: [project('p1')] });
    const handle = { onclick: null as ((e: Event) => void) | null, close: vi.fn() };
    const notifier = createRunFinishNotifier({
      document: { hidden: true, title: 'T', addEventListener: vi.fn(), removeEventListener: vi.fn() },
      permission: () => 'granted', focusWindow: vi.fn(), createNotice: () => handle,
    });
    const watch = createRunFinishWatch(() => job('p1', 'succeeded'), notifier, (r) => runFinishProjectName(r), openRunFinishProject);
    watch.update('job-1');
    watch.update(null);
    handle.onclick?.(new Event('click'));
    expect(useLibraryStore.getState().hubProjectId).toBe('p1');
    expect(takeProjectMethodReview('p1')).toBe('job-1');
  });
});
