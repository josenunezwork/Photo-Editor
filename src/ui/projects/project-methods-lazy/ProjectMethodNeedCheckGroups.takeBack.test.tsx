// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMethodScope } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useDecide } from '@/ui/projects/decide/useDecide';
import type { LibraryProject } from '@/lib/library/types';
import { loadFixes } from '@/ui/projects/projectMethodFixes';
import { recordFix, clearFix } from '@/ui/projects/projectMethodFixRecords';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { PROJECT_METHOD_CHECK_SELECTION_COPY as SELECT_COPY } from './projectMethodCheckSelectionCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as DECISION_COPY } from './projectMethodGroupDecisionCopy';
import { PROJECT_METHOD_KEEP_MY_EDIT_COPY as EDITED_COPY } from './projectMethodKeepMyEditCopy';
import { splitNeedCheckDecisions } from './projectMethodNeedCheckModel';
import { useProjectMethodFixes } from './ProjectMethodFixMenu';
import { ProjectMethodNeedCheckGroups, type ProjectMethodNeedCheckGroupsProps } from './ProjectMethodNeedCheckGroups';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const head = (id: string) => ({ headTileDocumentId: `tile-${id}`, revisionAtAdd: null, versionCount: 0 });
const identity = { id: 'shop', createdAt: 1 };

describe('Take back in Fixed by you', () => {
  /** Photos `a` and `b` were both edited by hand after the run. */
  const project: LibraryProject = {
    id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: ['a', 'b'].map(id => ({
      id, title: `Photo ${id}`, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}-edited` },
    })),
  };
  const stale = (ordinal: number, id: string): ProjectMethodResultRow =>
    ({ ordinal, documentRefId: id, state: 'stale', reason: 'This photo changed after the look read it.', recordedHead: head(id) });
  const props: ProjectMethodNeedCheckGroupsProps = {
    jobId: 'job-1', project, rows: [stale(0, 'a'), stale(1, 'b')], terminal: true, busy: false, connected: false,
  };
  const fixedRow = (id: string) => document.querySelector(`[data-project-method-fixed-photo="${id}"]`) as HTMLElement | null;

  it('says so on that row when the ledger cannot be written, and keeps the photo fixed', () => {
    render(<ProjectMethodNeedCheckGroups {...props} />);
    for (const _ of [0, 1]) act(() => { fireEvent.click(screen.getAllByRole('button', { name: 'Keep my edit' })[0]!); });
    expect(fixedRow('a') && fixedRow('b')).toBeTruthy();

    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    act(() => { fireEvent.click(within(fixedRow('a')!).getByRole('button', { name: 'Take back' })); });

    expect(setItem).toHaveBeenCalled();
    expect(within(fixedRow('a')!).getByRole('status').textContent).toBe(EDITED_COPY.takeBackFailed);
    expect(within(fixedRow('b')!).queryByRole('status')).toBeNull();
    const saved = loadFixes(identity);
    expect(saved.ok && saved.fixes.map(fix => fix.ordinal).sort()).toEqual([0, 1]);
  });

  it('clears the message once a take back succeeds', () => {
    render(<ProjectMethodNeedCheckGroups {...props} />);
    for (const _ of [0, 1]) act(() => { fireEvent.click(screen.getAllByRole('button', { name: 'Keep my edit' })[0]!); });
    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    act(() => { fireEvent.click(within(fixedRow('a')!).getByRole('button', { name: 'Take back' })); });
    expect(screen.getByText(EDITED_COPY.takeBackFailed)).toBeTruthy();

    setItem.mockRestore();
    act(() => { fireEvent.click(within(fixedRow('b')!).getByRole('button', { name: 'Take back' })); });
    expect(screen.queryByText(EDITED_COPY.takeBackFailed)).toBeNull();
    expect(fixedRow('b')).toBeNull();
    const saved = loadFixes(identity);
    expect(saved.ok && saved.fixes.map(fix => fix.ordinal)).toEqual([0]);
  });
});

describe('Review’s delivery decisions beside the Fix ledger', () => {
  const ids = ['a', 'b', 'c'] as const;
  const project: LibraryProject = {
    id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: ids.map(id => ({
      id, title: `Photo ${id}`, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` },
    })),
  };
  const rows = ids.map((id, ordinal): ProjectMethodResultRow =>
    ({ ordinal, documentRefId: id, state: 'needs-check', reason: 'Needs check', recordedHead: head(id) }));
  const scope: ProjectMethodScope = {
    versionJson: '{}', proofJson: '{}', projectCreatedAt: project.createdAt,
    targets: rows.map(item => ({ documentRefId: item.documentRefId, sourceJson: '{}', ...item.recordedHead! })),
  };
  let undoCalls = 0;
  function FailingUndoGroups(groupProps: ProjectMethodNeedCheckGroupsProps) {
    const decisions = useDecide(groupProps.project, groupProps.jobId, useAutomationJobsStore(state => state.jobs[0] ?? null));
    const partition = splitNeedCheckDecisions(groupProps.rows, decisions.read, { project: groupProps.project, scope, terminal: groupProps.terminal });
    const store = { ...decisions.store, undo: () => { undoCalls += 1; return { ok: false as const, reason: 'storage' as const }; } };
    return <ProjectMethodNeedCheckGroups {...groupProps} delivery={{ ...decisions, store, scope, partition }} />;
  }
  const confirm = async (count: number) => {
    await act(async () => {
      fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: DECISION_COPY.original(count) }));
    });
  };

  it('offers no answer whose decision could not be saved: another tab is changing the photo', () => {
    const { result } = renderHook(() => useProjectMethodFixes(project, 'undo-job', null, { ok: true, records: new Map() }));
    expect([rows[0]!, { ...rows[0]!, state: 'uncertain' as const, peerBusy: true as const }].map(row => result.current.recordable(row))).toEqual([true, false]);
  });

  it('drops the old Undo alert when a fresh group decision succeeds', async () => {
    useLibraryStore.setState({ projects: [project] });
    useAutomationJobsStore.setState({ jobs: [{ id: 'undo-job', status: 'succeeded', fencingEpoch: 1, plan: { projectMethod: scope } }] as unknown as AutomationJobRecord[] });
    render(<FailingUndoGroups jobId="undo-job" project={project} rows={rows} terminal busy={false} connected={false} />);
    fireEvent.click(screen.getByRole('checkbox', { name: SELECT_COPY.include('Photo c') }));
    fireEvent.click(screen.getByRole('button', { name: SELECT_COPY.delivery('original', 2, 3) }));
    await confirm(2);

    act(() => { fireEvent.click(screen.getByRole('button', { name: DECISION_COPY.undo })); });
    expect(undoCalls).toBe(1);
    expect(screen.getByRole('alert').textContent).toBe(DECISION_COPY.storage);

    fireEvent.click(screen.getByRole('button', { name: DECISION_COPY.original(1) }));
    await confirm(1);
    expect(screen.queryByText(DECISION_COPY.storage)).toBeNull();
    expect(screen.queryByText(DECISION_COPY.undoChanged)).toBeNull();
  });
});

describe('a Take back failure belongs to that one fix', () => {
  const makeProject = (tileA: string): LibraryProject => ({
    id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: ['a', 'b'].map(id => ({
      id, title: `Photo ${id}`, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: id === 'a' ? tileA : `tile-${id}-edited` },
    })),
  });
  const stale = (ordinal: number, id: string): ProjectMethodResultRow =>
    ({ ordinal, documentRefId: id, state: 'stale', reason: 'This photo changed after the look read it.', recordedHead: head(id) });
  const fixedRow = (id: string) => document.querySelector(`[data-project-method-fixed-photo="${id}"]`) as HTMLElement | null;
  /** Keeps photo a, then fails to take it back because storage refuses the write. */
  const keepThenFailTakeBack = () => {
    act(() => { fireEvent.click(screen.getAllByRole('button', { name: EDITED_COPY.keepMyEdit })[0]!); });
    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    act(() => { fireEvent.click(within(fixedRow('a')!).getByRole('button', { name: EDITED_COPY.takeBack })); });
    expect(within(fixedRow('a')!).getByRole('status').textContent).toBe(EDITED_COPY.takeBackFailed);
    setItem.mockRestore();
  };

  it('does not follow the photo when it is edited again and kept again', () => {
    const base: ProjectMethodNeedCheckGroupsProps = {
      jobId: 'job-1', project: makeProject('tile-a-edited-1'), rows: [stale(0, 'a'), stale(1, 'b')], terminal: true, busy: false, connected: false,
    };
    const view = render(<ProjectMethodNeedCheckGroups {...base} />);
    keepThenFailTakeBack();
    view.rerender(<ProjectMethodNeedCheckGroups {...base} project={makeProject('tile-a-edited-2')} />);
    expect(fixedRow('a')).toBeNull();
    act(() => { fireEvent.click(screen.getAllByRole('button', { name: EDITED_COPY.keepMyEdit })[0]!); });
    expect(fixedRow('a')).toBeTruthy();
    expect(within(fixedRow('a')!).queryByRole('status')).toBeNull();
  });

  it('does not show on the same ordinal of another run', () => {
    const project = makeProject('tile-a-edited');
    const rows = [stale(0, 'a')];
    expect(recordFix(identity, {
      jobId: 'job-2', ordinal: 0, kind: 'by-hand',
      recordedHead: { tileDocumentId: 'tile-a', revisionAtAdd: null, versionCount: 0 },
    }, project.documents[0]!)).toBe(true);
    const view = render(<ProjectMethodNeedCheckGroups jobId="job-1" project={project} rows={rows} terminal busy={false} connected={false} />);
    keepThenFailTakeBack();
    view.rerender(<ProjectMethodNeedCheckGroups jobId="job-2" project={project} rows={rows} terminal busy={false} connected={false} />);
    expect(fixedRow('a')).toBeTruthy();
    expect(within(fixedRow('a')!).queryByRole('status')).toBeNull();
  });

  it('does not come back after the fix is cleared elsewhere and the photo is kept again', () => {
    render(<ProjectMethodNeedCheckGroups jobId="job-1" project={makeProject('tile-a-edited')} rows={[stale(0, 'a')]} terminal busy={false} connected={false} />);
    keepThenFailTakeBack();
    act(() => { expect(clearFix(identity, 'job-1', 0)).toBe(true); });
    expect(fixedRow('a')).toBeNull();
    act(() => { fireEvent.click(screen.getByRole('button', { name: EDITED_COPY.keepMyEdit })); });
    expect(within(fixedRow('a')!).queryByRole('status')).toBeNull();
  });
});
