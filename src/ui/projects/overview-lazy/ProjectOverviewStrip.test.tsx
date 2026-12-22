// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { projectOverview } from '@/ui/projects/overview/projectOverview';
import ProjectOverviewStrip, { type ProjectOverviewStripProps } from './ProjectOverviewStrip';

afterEach(cleanup);

const documents = Array.from({ length: 5 }, (_, index) => ({
  id: `p${index.toString()}`, title: 'x', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1,
  source: index === 4 ? { kind: 'placeholder', reason: 'remote-handle' } : { kind: 'snapshot', tileDocumentId: `t${index.toString()}` },
  ...(index === 0 ? { flag: 'reject' } : {}),
}) as LibraryDocumentRef);
const project: LibraryProject = { id: 'p', name: 'p', createdAt: 1, updatedAt: 1, documents };

function show(over: Partial<ProjectOverviewStripProps> = {}, looksKnown = true) {
  const onShow = vi.fn();
  const overview = projectOverview({ documents, lookStates: new Map([['p1', 'kept']]), resolvedStates: new Map([['p1', 'kept']]), fixKinds: new Map(), looksKnown, receipt: null, heads: null });
  render(<ProjectOverviewStrip project={project} overview={overview} receipt={null} jobs={[]} storage={null} away={null} shown="added"
    onShow={onShow} exportRefusal={null} onExportPending={vi.fn()} onOpenRun={vi.fn()} {...over} />);
  return onShow;
}
const stage = (name: string) => screen.getByRole('button', { name });

describe('ProjectOverviewStrip', () => {
  it('names each stage with its count and asks for that stage’s photos', () => {
    const onShow = show();
    expect(['Added: 5', 'Chosen: 4', 'Edited: 1', 'Checked: 1', 'Delivered: 0'].map(name => stage(name).tagName)).toEqual(Array(5).fill('BUTTON'));
    fireEvent.click(stage('Edited: 1'));
    expect(onShow).toHaveBeenLastCalledWith('edited');
    expect(screen.getByText('0 of 4 delivered')).toBeTruthy();
  });

  it('a second press shows every photo again, and an empty stage does nothing', () => {
    const onShow = show({ shown: 'chosen' });
    fireEvent.click(stage('Chosen: 4'));
    expect(onShow).toHaveBeenLastCalledWith('added');
    fireEvent.click(stage('Delivered: 0'));
    expect(onShow).toHaveBeenCalledTimes(1);
  });

  it('shows a dash, not zero, while the look records are unread', () => {
    show({}, false);
    expect(stage('Edited: –')).toBeTruthy();
    expect(stage('Checked: –')).toBeTruthy();
  });

  it('lists what is in the way and shows those photos', () => {
    const onShow = show();
    fireEvent.click(stage('1 thing in the way'));
    expect(screen.getByText('1 photo is not on this device and cannot be exported from here.')).toBeTruthy();
    fireEvent.click(stage('Show Photos'));
    expect(onShow).toHaveBeenLastCalledWith('blocked');
  });
});
