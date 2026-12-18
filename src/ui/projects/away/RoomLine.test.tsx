// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { ROOM_LIMIT_BYTES, type RoomState } from './room';
import { RoomLine, useRoom } from './RoomLine';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

const initialStoreState = useAutomationJobsStore.getState();

afterEach(() => {
  cleanup();
  useAutomationJobsStore.setState({
    hydrationState: initialStoreState.hydrationState,
    jobs: initialStoreState.jobs,
  });
});

function state(overrides: Partial<RoomState> = {}): RoomState {
  return {
    leftBytes: ROOM_LIMIT_BYTES,
    fits: null,
    showFits: false,
    full: false,
    waiting: 0,
    others: [],
    othersBytes: 0,
    ...overrides,
  };
}

function lookRecord(overrides: {
  id: string;
  projectId: string;
  createdAt?: number;
  status?: AutomationJobRecord['status'];
  processed: number;
  bytes: number;
  storageFull?: boolean;
}): AutomationJobRecord {
  return {
    id: overrides.id,
    status: overrides.status ?? 'running',
    createdAt: overrides.createdAt ?? 1_000,
    updatedAt: overrides.createdAt ?? 1_000,
    plan: {
      kind: 'project-method-v1',
      target: { kind: 'project', projectId: overrides.projectId },
      projectMethod: { targets: [] },
    },
    batchSummary: {
      total: 2_000,
      completed: overrides.processed,
      processed: overrides.processed,
      skipped: 0,
      exported: 0,
      nextOrdinal: overrides.processed,
      activeOrdinal: null,
      activeTimeMs: null,
      resumeSafety: 'safe',
      candidateStorageBytes: overrides.bytes,
    },
    ...(overrides.storageFull
      ? { methodHold: { kind: 'storage-full', ordinal: overrides.processed, heldByOtherJobs: 0, neededBytes: 3 * MIB, at: 2_000 } }
      : {}),
  } as unknown as AutomationJobRecord;
}

describe('RoomLine', () => {
  it('renders nothing when 400 more results fit or neither showFits nor full is set', () => {
    const { container } = render(
      <RoomLine
        room={state({ fits: 400, showFits: false, full: false })}
        projectName={() => 'Spring catalogue'}
        onMakeRoom={vi.fn()}
      />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('renders the fits line when fewer than 200 more results fit, with no percent or bar', () => {
    const { container } = render(
      <RoomLine
        room={state({ fits: 140, showFits: true, full: false, leftBytes: 420 * MIB })}
        projectName={() => null}
        onMakeRoom={vi.fn()}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Room for about 140 more results on this device.');
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.textContent).not.toContain('%');
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('names another project alongside the fits line when another project holds most of the room', () => {
    const onOpenProject = vi.fn();
    render(
      <RoomLine
        room={state({
          fits: 140,
          showFits: true,
          full: false,
          leftBytes: 420 * MIB,
          others: [{ projectId: 'proj-spring', bytes: Math.round(2.1 * GIB) }],
          othersBytes: Math.round(2.1 * GIB),
        })}
        projectName={id => (id === 'proj-spring' ? 'Spring catalogue' : null)}
        onMakeRoom={vi.fn()}
        onOpenProject={onOpenProject}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Room for about 140 more results on this device.');
    expect(screen.getByText('Results waiting in “Spring catalogue” are using 2.1 GB.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open “Spring catalogue”' }));
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('proj-spring');
  });

  it('renders the paused state and calls onMakeRoom when Make Room… is clicked', () => {
    const onMakeRoom = vi.fn();
    render(
      <RoomLine
        room={state({ full: true, showFits: false, waiting: 1_240, leftBytes: 0 })}
        projectName={() => null}
        onMakeRoom={onMakeRoom}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(
      'Paused: this device has no room for more results. Nothing was dropped.',
    );
    expect(screen.getByText('1,240 results are waiting.')).toBeTruthy();
    expect(screen.getByText('In Review you can clear the results of runs that were stopped. Nothing kept is touched.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Make Room…' }));
    expect(onMakeRoom).toHaveBeenCalledTimes(1);
  });

  it('names the largest other project and lets the person open it', () => {
    const onOpenProject = vi.fn();
    const names: Record<string, string> = {
      'proj-spring': 'Spring catalogue',
      'proj-summer': 'Summer catalogue',
      'proj-winter': 'Winter catalogue',
    };
    const { rerender } = render(
      <RoomLine
        room={state({
          full: true,
          waiting: 400,
          others: [{ projectId: 'proj-spring', bytes: Math.round(2.1 * GIB) }],
          othersBytes: Math.round(2.1 * GIB),
        })}
        projectName={id => names[id] ?? null}
        onMakeRoom={vi.fn()}
        onOpenProject={onOpenProject}
      />,
    );
    expect(screen.getByText('Results waiting in “Spring catalogue” are using 2.1 GB.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open “Spring catalogue”' }));
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('proj-spring');

    rerender(
      <RoomLine
        room={state({
          full: true,
          waiting: 400,
          others: [
            { projectId: 'proj-spring', bytes: Math.round(2.1 * GIB) },
            { projectId: 'proj-summer', bytes: Math.round(0.8 * GIB) },
            { projectId: 'proj-winter', bytes: Math.round(0.5 * GIB) },
          ],
          othersBytes: Math.round(3.4 * GIB),
        })}
        projectName={id => names[id] ?? null}
        onMakeRoom={vi.fn()}
        onOpenProject={onOpenProject}
      />,
    );
    expect(screen.getByText('Results waiting in “Spring catalogue” and 2 other projects are using 3.4 GB.')).toBeTruthy();
  });
});

describe('RoomLine finish', () => {
  it('cuts a very long project name inside the Open button, and keeps all of it in the button’s name', () => {
    const long = 'Spring catalogue '.repeat(12).trim().slice(0, 200).padEnd(200, 'x');
    expect(long).toHaveLength(200);
    const onOpenProject = vi.fn();
    render(
      <RoomLine
        room={state({ full: true, waiting: 400, others: [{ projectId: 'proj-long', bytes: 2 * GIB }], othersBytes: 2 * GIB })}
        projectName={() => long}
        onMakeRoom={vi.fn()}
        onOpenProject={onOpenProject}
      />,
    );
    const open = screen.getByRole('button', { name: `Open “${long}”` });
    const label = [...open.querySelectorAll('*')].find(element => [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.includes(long)));
    expect(label, 'the label is wrapped, not a bare text node of the button').toBeTruthy();
    expect(label!.className.split(/\s+/u)).toEqual(expect.arrayContaining(['truncate', 'max-w-[16rem]']));
    fireEvent.click(open);
    expect(onOpenProject).toHaveBeenCalledExactlyOnceWith('proj-long');
  });

  it('marks the pause with the alert glyph, and leaves no empty spacer when nothing waits', () => {
    const { container } = render(
      <RoomLine room={state({ full: true, waiting: 0 })} projectName={() => null} onMakeRoom={vi.fn()} />,
    );
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Paused: this device has no room for more results. Nothing was dropped.');
    expect(status.previousElementSibling?.getAttribute('data-project-line-glyph')).toBe('alert');
    expect(status.previousElementSibling?.getAttribute('class')).toContain('text-warn');
    const makeRoom = screen.getByRole('button', { name: 'Make Room…' });
    expect([...makeRoom.parentElement!.children]).toEqual([makeRoom]);
    expect(makeRoom.className.split(/\s+/u)).toContain('ml-auto');
    expect([...container.querySelectorAll('span')].filter(span => span.childNodes.length === 0)).toEqual([]);
  });
});

describe('useRoom', () => {
  it('stays away until the jobs store is hydrated, then reports live and storage-paused runs', () => {
    const running = lookRecord({ id: 'run-1', projectId: 'proj-a', processed: 1_200, bytes: 1_200 * 3 * MIB });
    useAutomationJobsStore.setState({ hydrationState: 'loading', jobs: [running] });

    const { result, rerender } = renderHook(
      ({ projectId, runJobId }: { projectId: string; runJobId: string | null }) => useRoom(projectId, runJobId),
      { initialProps: { projectId: 'proj-a', runJobId: 'run-1' as string | null } },
    );
    expect(result.current.showFits).toBe(false);
    expect(result.current.full).toBe(false);
    expect(result.current.fits).toBeNull();

    useAutomationJobsStore.setState({ hydrationState: 'ready', jobs: [running] });
    rerender({ projectId: 'proj-a', runJobId: 'run-1' });
    expect(result.current.showFits).toBe(true);
    expect(result.current.fits).toBe(165);

    // When the run pauses for room, callers whose live runJob became null still see the paused state.
    const paused = lookRecord({
      id: 'run-1',
      projectId: 'proj-a',
      status: 'paused',
      processed: 1_240,
      bytes: Math.round(3.9 * GIB),
      storageFull: true,
    });
    useAutomationJobsStore.setState({ hydrationState: 'ready', jobs: [paused] });
    rerender({ projectId: 'proj-a', runJobId: null });
    expect(result.current.full).toBe(true);
    expect(result.current.showFits).toBe(false);
    expect(result.current.waiting).toBe(1_240);

    // A newer finished run supersedes an older paused-for-room run so stale pauses do not reappear.
    const finished = lookRecord({
      id: 'run-2',
      projectId: 'proj-a',
      createdAt: 5_000,
      status: 'succeeded',
      processed: 50,
      bytes: 150 * MIB,
    });
    useAutomationJobsStore.setState({ hydrationState: 'ready', jobs: [finished, paused] });
    rerender({ projectId: 'proj-a', runJobId: null });
    expect(result.current.full).toBe(false);
    expect(result.current.showFits).toBe(false);
  });
});
