// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fileExport from '@/lib/export/encode';
import type { ProjectMethodScope } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { PROJECT_METHOD_GROUP_DECISION_COPY as DECISION_COPY } from './projectMethodGroupDecisionCopy';
import { useProjectMethodGroupDecisions } from './projectMethodGroupDecisions';
import { splitNeedCheckDecisions } from './projectMethodNeedCheckModel';
import { ProjectMethodNeedCheckGroups, type ProjectMethodNeedCheckGroupsProps } from './ProjectMethodNeedCheckGroups';
import { PROJECT_METHOD_CHECK_SELECTION_COPY as SELECT_COPY } from './projectMethodCheckSelectionCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const THUMB = 'data:image/png;base64,iVBORw0KGgo=';
const bank = (n: number) => `storefront-locker-bank-${n}-front-view-final.jpg`;
const head = (id: string) => ({ headTileDocumentId: `tile-${id}`, revisionAtAdd: null, versionCount: 0 });

function setup(specs: readonly { id: string; title?: string; failures: string[] }[]) {
  const project: LibraryProject = {
    id: 'look', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: specs.map(spec => ({ id: spec.id, title: spec.title ?? `Photo ${spec.id}`, width: 1000, height: 1000, layerCount: 1,
      thumbnail: THUMB, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${spec.id}` } })),
  };
  const rows: ProjectMethodResultRow[] = specs.map((spec, ordinal) => ({
    ordinal, documentRefId: spec.id, state: 'needs-check', reason: 'Needs check', recordedHead: head(spec.id),
    failure: { failures: spec.failures },
  } as ProjectMethodResultRow));
  const scope: ProjectMethodScope = {
    versionJson: '{}', proofJson: '{}', projectCreatedAt: project.createdAt,
    targets: rows.map(item => ({ documentRefId: item.documentRefId, sourceJson: '{}', ...item.recordedHead! })),
  };
  function Groups(props: ProjectMethodNeedCheckGroupsProps) {
    const decisions = useProjectMethodGroupDecisions(props.project, props.jobId);
    const partition = splitNeedCheckDecisions(props.rows, decisions.read, { project: props.project, scope, terminal: props.terminal });
    return <ProjectMethodNeedCheckGroups {...props} delivery={{ ...decisions, scope, partition }} />;
  }
  render(<Groups busy={false} connected={false} jobId="look-job" project={project} rows={rows} terminal />);
}

const small = ['source-enlargement-required'];
const busy = ['more-than-one-product'];

describe('Need a check look', () => {
  it('keeps the differing part of long sibling names on the cards', () => {
    setup([100, 101, 102].map(n => ({ id: `p${n}`, title: bank(n), failures: small })));
    const names = screen.getAllByRole('heading', { level: 4 }).map(heading => heading.textContent);
    expect(new Set(names).size).toBe(3);
    expect(names.some(name => name?.includes('101'))).toBe(true);
  });

  it('names an original in its Meta line instead of covering the photo\'s corner', () => {
    setup([{ id: 'a', failures: small }, { id: 'b', failures: small }]);
    const card = document.querySelector<HTMLElement>('[data-project-method-result="a"]')!;
    // The photo's frame holds the photo alone.
    expect(card.querySelector('img')!.parentElement!.textContent).toBe('');
    const meta = card.querySelector<HTMLElement>('[data-project-method-card-meta]')!;
    expect(meta.textContent).toBe(`${COPY.original} · ${COPY.checkPhotoSize(1000, 1000)}`);
  });

  it('offers no stepping for a single photo but keeps the check list for every reason', () => {
    const download = vi.spyOn(fileExport, 'saveTextFile').mockImplementation(() => undefined);
    setup([{ id: 'a', failures: small }]);
    const steps = screen.getByRole('navigation', { name: REVIEW_COPY.stepThroughChecks });
    expect(within(steps).queryByRole('button', { name: REVIEW_COPY.nextCheck })).toBeNull();
    expect(within(steps).queryByRole('button', { name: REVIEW_COPY.previousCheck })).toBeNull();
    fireEvent.click(within(steps).getByRole('button', { name: REVIEW_COPY.downloadAllCheckLists }));
    expect(download).toHaveBeenCalledOnce();
    expect(download.mock.lastCall?.[0]).toBe('catalogue-check-list.csv');
  });

  it('downloads every reason group from the step row', () => {
    const download = vi.spyOn(fileExport, 'saveTextFile').mockImplementation(() => undefined);
    setup([{ id: 'a', failures: small }, { id: 'b', failures: busy }]);
    const steps = screen.getByRole('navigation', { name: REVIEW_COPY.stepThroughChecks });
    expect(within(steps).getByRole('button', { name: REVIEW_COPY.nextCheck })).toBeTruthy();
    fireEvent.click(within(steps).getByRole('button', { name: REVIEW_COPY.downloadAllCheckLists }));
    expect(download).toHaveBeenCalledExactlyOnceWith('catalogue-check-list.csv', expect.stringContaining('Photo a'), 'text/csv;charset=utf-8');
    expect(download.mock.lastCall?.[1]).toContain('Photo b');
  });

  it('puts the tick count and Tick None beside the delivery buttons they qualify', () => {
    setup([{ id: 'a', failures: small }, { id: 'b', failures: small }]);
    const actions = document.querySelector<HTMLElement>('[data-project-method-group-actions]')!;
    expect(within(actions).getByText(SELECT_COPY.ticked(2, 2))).toBeTruthy();
    expect(within(actions).getByRole('button', { name: SELECT_COPY.tickNone })).toBeTruthy();
    expect(document.querySelector('summary')!.className).not.toContain('pr-56');
  });

  it('wears the group chevron on Resolved, like every other disclosure on the screen', async () => {
    setup([{ id: 'a', failures: small }]);
    fireEvent.click(screen.getByRole('button', { name: DECISION_COPY.original(1) }));
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: DECISION_COPY.original(1) })); });
    const summary = screen.getByText(DECISION_COPY.resolved(1)).closest('summary')!;
    expect(summary.className).toContain('list-none');
    expect(summary.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  });
});
