// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { fakeRunJob } from './runJobFixture';
import { projectRunTileState, useProjectRunTileState } from './useProjectRunTileState';

const ids = ['a', 'b', 'c'];

beforeEach(() => useAutomationJobsStore.setState({ jobs: [] }));
afterEach(cleanup);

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
});
