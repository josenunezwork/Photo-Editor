// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { ProjectMethodNeedCheckGroups } from './ProjectMethodNeedCheckGroups';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

afterEach(cleanup);

const project: LibraryProject = {
  id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: [{
    id: 'a', title: 'Photo a', width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'tile-a' },
  }],
};
const rows: ProjectMethodResultRow[] = [{
  ordinal: 0, documentRefId: 'a', state: 'needs-check', reason: 'Needs check',
  recordedHead: { headTileDocumentId: 'tile-a', revisionAtAdd: null, versionCount: 0 },
  failure: { failures: ['margin-text'] },
}];
const MARK = {
  pngBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR4nGNgGAWjYBSMglEwCkYBCAAAJAAAnjU8YQAAAABJRU5ErkJggg==',
  sha256: 'a'.repeat(64), width: 4, height: 4,
};
const found = { overflow: false, marks: [{ id: MARK.sha256, photoCount: 1, mark: MARK }], markIdsByOrdinal: new Map([[0, [MARK.sha256]]]) };
const empty = { overflow: false, marks: [], markIdsByOrdinal: new Map<number, readonly string[] | null>() };

const show = (scan: ReturnType<typeof vi.fn>) => render(
  <ProjectMethodNeedCheckGroups busy={false} connected={false} jobId="job-fail" onLeaveOutMarginText={vi.fn()}
    project={project} rows={rows} scanMarginMarks={scan} terminal />,
);
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('margin mark scan failure', () => {
  it('shows a failure line and Try Again, not the no-marks copy, when the scan rejects', async () => {
    const scan = vi.fn().mockRejectedValue(new Error('boom'));
    show(scan);
    expect(await screen.findByText(new RegExp(COPY.marginMarksScanFailed))).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.marginMarksTryAgain })).toBeTruthy();
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('does not claim no marks were found when the scan rejects', async () => {
    show(vi.fn().mockRejectedValue(new Error('boom')));
    const status = (await screen.findByText(new RegExp(COPY.marginMarksScanFailed))).textContent ?? '';
    expect(status).not.toContain(COPY.noReviewableMarginMarks);
  });

  it('runs the scan again on Try Again, and a success then shows the marks', async () => {
    const scan = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(found);
    show(scan);
    fireEvent.click(await screen.findByRole('button', { name: COPY.marginMarksTryAgain }));
    expect(await screen.findByText(COPY.marginMarksHeading)).toBeTruthy();
    expect(scan).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(new RegExp(COPY.marginMarksScanFailed))).toBeNull();
  });

  it('does not retry on its own', async () => {
    const scan = vi.fn().mockRejectedValue(new Error('boom'));
    show(scan);
    await screen.findByRole('button', { name: COPY.marginMarksTryAgain });
    await settle();
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('shows neither line for an aborted scan (unmount)', async () => {
    let reject = (_: unknown) => {};
    const scan = vi.fn().mockReturnValue(new Promise((_, rej) => { reject = rej; }));
    const view = show(scan);
    view.unmount();
    reject(new Error('aborted'));
    await settle();
    expect(screen.queryByText(new RegExp(COPY.marginMarksScanFailed))).toBeNull();
    expect(screen.queryByText(COPY.noReviewableMarginMarks)).toBeNull();
  });

  it('still shows the no-marks copy when the scan succeeds with nothing', async () => {
    show(vi.fn().mockResolvedValue(empty));
    expect(await screen.findByText(COPY.noReviewableMarginMarks)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.marginMarksTryAgain })).toBeNull();
  });
});
