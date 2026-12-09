// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { publishProjectMethodInFlight } from '@/lib/automation/project/jobs/projectMethodTypes';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { fakeRunJob } from './runJobFixture';
import { projectRunTileState, useProjectRunTileState } from './useProjectRunTileState';

const ids = ['a', 'b', 'c'];

beforeEach(() => useAutomationJobsStore.setState({ jobs: [] }));
afterEach(() => { cleanup(); publishProjectMethodInFlight('job-1', null); });

describe('projectRunTileState', () => {
  it('moves one photo through waiting, working and settled', () => {
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 0, activeOrdinal: null })], 'project', 'b')).toBe('waiting');
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 1, activeOrdinal: 1 })], 'project', 'b')).toBe('working');
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 2, activeOrdinal: null })], 'project', 'b')).toBe('settled');
  });

  it('marks the next photo to finish as working when the worker path records no active photo', () => {
    // The parallel worker path stages results in order without ever setting activeOrdinal.
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 1, activeOrdinal: null })], 'project', 'b')).toBe('working');
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 1, activeOrdinal: null })], 'project', 'c')).toBe('waiting');
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 1, activeOrdinal: null })], 'project', 'a')).toBe('settled');
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 0, activeOrdinal: null }, 'queued')], 'project', 'a')).toBe('waiting');
  });

  it('is none without a live run, for another project or for a photo outside the run', () => {
    expect(projectRunTileState([], 'project', 'a')).toBe('none');
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 3, activeOrdinal: null }, 'succeeded')], 'project', 'a')).toBe('none');
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 0, activeOrdinal: null })], 'other', 'a')).toBe('none');
    expect(projectRunTileState([fakeRunJob(ids, { nextOrdinal: 0, activeOrdinal: null })], 'project', 'z')).toBe('none');
  });

  it('follows the store as a job advances', () => {
    let seen = '';
    function Probe() { seen = useProjectRunTileState('project', 'b'); return null; }
    render(<Probe />);
    expect(seen).toBe('none');
    act(() => useAutomationJobsStore.setState({ jobs: [fakeRunJob(ids, { nextOrdinal: 0, activeOrdinal: 0 })] }));
    expect(seen).toBe('waiting');
    act(() => useAutomationJobsStore.setState({ jobs: [fakeRunJob(ids, { nextOrdinal: 1, activeOrdinal: 1 })] }));
    expect(seen).toBe('working');
    act(() => useAutomationJobsStore.setState({ jobs: [fakeRunJob(ids, { nextOrdinal: 3, activeOrdinal: null }, 'succeeded')] }));
    expect(seen).toBe('none');
  });

  it('re-renders only the tiles whose state changed when one of 500 settles', () => {
    const many = Array.from({ length: 500 }, (_, index) => `p${index}`);
    const renders = new Map<string, number>();
    function Probe({ id }: { id: string }) { useProjectRunTileState('project', id); renders.set(id, (renders.get(id) ?? 0) + 1); return null; }
    useAutomationJobsStore.setState({ jobs: [fakeRunJob(many, { nextOrdinal: 10, activeOrdinal: 10 })] });
    render(<>{many.map(id => <Probe key={id} id={id} />)}</>);
    expect([...renders.values()].every(count => count === 1)).toBe(true);
    act(() => useAutomationJobsStore.setState({ jobs: [fakeRunJob(many, { nextOrdinal: 11, activeOrdinal: 11 })] }));
    const rerendered = [...renders].filter(([, count]) => count > 1).map(([id]) => id).sort();
    expect(rerendered).toEqual(['p10', 'p11']);
  });

  it('shows every photo the run in this tab is making as working, and the rest as waiting', () => {
    const jobs = [fakeRunJob(['a', 'b', 'c', 'd', 'e'], { nextOrdinal: 1, activeOrdinal: null })];
    const inFlight = () => ({ nextOrdinal: 1, ordinals: [1, 2, 3] });
    expect(['a', 'b', 'c', 'd', 'e'].map(id => projectRunTileState(jobs, 'project', id, inFlight)))
      .toEqual(['settled', 'working', 'working', 'working', 'waiting']);
    // The commit lands before the stored record refreshes: the photo reads settled, never back to waiting.
    const committed = () => ({ nextOrdinal: 2, ordinals: [2, 3] });
    expect(['a', 'b', 'c', 'd', 'e'].map(id => projectRunTileState(jobs, 'project', id, committed)))
      .toEqual(['settled', 'settled', 'working', 'working', 'waiting']);
    // Between windows nothing is being made, so nothing says working.
    expect(projectRunTileState(jobs, 'project', 'b', () => ({ nextOrdinal: 1, ordinals: [] }))).toBe('waiting');
  });

  it('leaves no photo working after a stop, and a resumed run shows only what it is making', () => {
    const ids5 = ['a', 'b', 'c', 'd', 'e'];
    const states = (jobs: ReturnType<typeof fakeRunJob>[]) => ids5.map(id => projectRunTileState(jobs, 'project', id));
    publishProjectMethodInFlight('job-1', { nextOrdinal: 1, ordinals: [1, 2, 3] });
    expect(states([fakeRunJob(ids5, { nextOrdinal: 1, activeOrdinal: null })])).toEqual(['settled', 'working', 'working', 'working', 'waiting']);
    // Stop: the run removes its entry and the paused job is no longer live.
    publishProjectMethodInFlight('job-1', null);
    expect(states([fakeRunJob(ids5, { nextOrdinal: 1, activeOrdinal: null }, 'paused')])).toEqual(['none', 'none', 'none', 'none', 'none']);
    // Resume: the run starts from none being made, then publishes each photo as its worker starts.
    publishProjectMethodInFlight('job-1', { nextOrdinal: 1, ordinals: [] });
    expect(states([fakeRunJob(ids5, { nextOrdinal: 1, activeOrdinal: null })])).toEqual(['settled', 'waiting', 'waiting', 'waiting', 'waiting']);
    publishProjectMethodInFlight('job-1', { nextOrdinal: 1, ordinals: [1, 2] });
    expect(states([fakeRunJob(ids5, { nextOrdinal: 1, activeOrdinal: null })])).toEqual(['settled', 'working', 'working', 'waiting', 'waiting']);
  });

  it('re-renders only the tiles whose state changed when photos start and settle', () => {
    const many = Array.from({ length: 200 }, (_, index) => `p${index}`);
    const renders = new Map<string, number>();
    function Probe({ id }: { id: string }) { useProjectRunTileState('project', id); renders.set(id, (renders.get(id) ?? 0) + 1); return null; }
    useAutomationJobsStore.setState({ jobs: [fakeRunJob(many, { nextOrdinal: 10, activeOrdinal: null })] });
    publishProjectMethodInFlight('job-1', { nextOrdinal: 10, ordinals: [10, 11] });
    render(<>{many.map(id => <Probe key={id} id={id} />)}</>);
    act(() => publishProjectMethodInFlight('job-1', { nextOrdinal: 11, ordinals: [11, 12, 13] }));
    const rerendered = [...renders].filter(([, count]) => count > 1).map(([id]) => id).sort();
    expect(rerendered).toEqual(['p10', 'p12', 'p13']);
  });
});
