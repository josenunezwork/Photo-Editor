// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMethodScope } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useDecide } from '@/ui/projects/decide/useDecide';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { PROJECT_METHOD_CHECK_SELECTION_COPY as SELECT_COPY } from './projectMethodCheckSelectionCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as COPY } from './projectMethodGroupDecisionCopy';
import { splitNeedCheckDecisions } from './projectMethodNeedCheckModel';
import { ProjectMethodNeedCheckGroups, type ProjectMethodNeedCheckGroupsProps } from './ProjectMethodNeedCheckGroups';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const IDS = ['a', 'b', 'c', 'd'] as const;
const head = (id: string) => ({ headTileDocumentId: `tile-${id}`, revisionAtAdd: null, versionCount: 0 });

function makeProject(ids: readonly string[]): LibraryProject {
  return {
    id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: ids.map(id => ({
      id, title: `Photo ${id}`, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` },
    })),
  };
}

const row = (ordinal: number, id: string, extra: Partial<ProjectMethodResultRow> = {}): ProjectMethodResultRow =>
  ({ ordinal, documentRefId: id, state: 'needs-check', reason: 'Needs check', recordedHead: head(id), ...extra });

const project = makeProject(IDS);
const rows = IDS.map((id, index) => row(index, id));
const scope: ProjectMethodScope = {
  versionJson: '{}', proofJson: '{}', projectCreatedAt: project.createdAt,
  targets: rows.map(item => ({ documentRefId: item.documentRefId, sourceJson: '{}', ...item.recordedHead! })),
};
const base = { jobId: 'subset-job', project, terminal: true, busy: false, connected: false };

beforeEach(() => {
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [{ id: 'subset-job', status: 'succeeded', fencingEpoch: 1, plan: { projectMethod: scope } }] as unknown as AutomationJobRecord[] });
});

let lastOriginalIds: readonly string[] = [];
function DeliveryGroups(props: ProjectMethodNeedCheckGroupsProps) {
  const decisions = useDecide(props.project, props.jobId, useAutomationJobsStore(state => state.jobs[0] ?? null));
  const partition = splitNeedCheckDecisions(props.rows, decisions.read, { project: props.project, scope, terminal: props.terminal });
  // The same derivation Review uses for Export Reviewed Selection's unedited originals.
  lastOriginalIds = [...new Set(partition.original.map(({ row }) => row.documentRefId))];
  return <ProjectMethodNeedCheckGroups {...props} delivery={{ ...decisions, scope, partition }} />;
}

const tick = (id: string) => screen.getByRole('checkbox', { name: SELECT_COPY.include(`Photo ${id}`) }) as HTMLInputElement;
const confirmIn = async (kind: 'original' | 'omit', count: number) => {
  await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: COPY[kind](count) })); });
};
const cardOrder = () => [...document.querySelectorAll('[data-project-method-result]')]
  .map(element => element.getAttribute('data-project-method-result'));

describe('Need a check delivery by ticked photos', () => {
  it('leaves the unticked photo in its group, undecided, and exports only the ticked originals', async () => {
    render(<DeliveryGroups {...base} rows={rows} />);
    fireEvent.click(tick('b'));
    fireEvent.click(screen.getByRole('button', { name: SELECT_COPY.delivery('original', 3, 4) }));
    await confirmIn('original', 3);
    expect(cardOrder()).toEqual(['b']);
    expect(screen.getByRole('button', { name: COPY.original(1) })).toBeTruthy();
    expect(tick('b').checked).toBe(true);
    expect(lastOriginalIds).toEqual(['a', 'c', 'd']);
  });
});
