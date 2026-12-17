import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';
import { createRunFinishNotifier } from '@/lib/platform/runFinishNotice';
import { useLibraryStore } from '@/state/libraryStore';
import { createRunFinishWatch, runFinishProjectName } from './AutomationJobCoordinatorProvider';

function job(projectId: string | null): AutomationJobRecord {
  return {
    id: 'job-1', status: 'succeeded', lease: null, outcome: null,
    plan: { target: projectId === null ? { kind: 'attachments' } : { kind: 'project', projectId } },
    batchSummary: { total: 3, completed: 3, processed: 2, skipped: 1, needsCheck: 1, exported: 0, nextOrdinal: 3, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' },
  } as unknown as AutomationJobRecord;
}

afterEach(() => { useLibraryStore.setState({ projects: [] }); });

describe('run finish notice names its project', () => {
  it('reads the name from the library when the run ends, not when it starts', () => {
    useLibraryStore.setState({ projects: [{ id: 'p1', name: 'Old name', createdAt: 1, updatedAt: 1, documents: [] }] });
    const notifier = { notify: vi.fn(() => true), clear: vi.fn() };
    const watch = createRunFinishWatch(() => job('p1'), notifier, (record) => runFinishProjectName(record));
    watch.update('job-1');
    useLibraryStore.setState({ projects: [{ id: 'p1', name: 'Spring catalogue', createdAt: 1, updatedAt: 1, documents: [] }] });
    watch.update(null);
    expect(notifier.notify).toHaveBeenCalledWith('job-1', { kind: 'finished', ready: 2, needsCheck: 1 }, 'Spring catalogue');
  });

  it('gives today\'s title when the project is gone or the run has none', () => {
    expect(runFinishProjectName(job('gone'), [])).toBeNull();
    expect(runFinishProjectName(job(null), [{ id: 'p1', name: 'X' }])).toBeNull();
    const notifier = { notify: vi.fn(() => true), clear: vi.fn() };
    const watch = createRunFinishWatch(() => job('gone'), notifier, (record) => runFinishProjectName(record, []));
    watch.update('job-1');
    watch.update(null);
    expect(notifier.notify).toHaveBeenCalledWith('job-1', { kind: 'finished', ready: 2, needsCheck: 1 });
  });

  it('puts the name in the notice title the person sees', () => {
    const sent = [] as string[];
    const doc = { hidden: true, title: 'GIMPshop Web', addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const notifier = createRunFinishNotifier({ document: doc, permission: () => 'granted', focusWindow: () => undefined,
      createNotice: (title) => { sent.push(title); return { onclick: null, close: () => undefined }; } });
    const watch = createRunFinishWatch(() => job('p1'), notifier, () => 'Spring catalogue');
    watch.update('job-1');
    watch.update(null);
    expect(sent).toEqual(['“Spring catalogue” finished']);
  });
});
