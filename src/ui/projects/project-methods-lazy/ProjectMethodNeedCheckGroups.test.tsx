// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMethodScope } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useDecide } from '@/ui/projects/decide/useDecide';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP_COPY } from './projectMethodGroupDecisionCopy';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { splitNeedCheckDecisions } from './projectMethodNeedCheckModel';
import { ProjectMethodNeedCheckGroups, type ProjectMethodNeedCheckGroupsProps } from './ProjectMethodNeedCheckGroups';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const THUMB = 'data:image/png;base64,iVBORw0KGgo=';

function makeProject(ids: readonly string[], options: { nullThumbIds?: ReadonlySet<string> } = {}): LibraryProject {
  return {
    id: 'shop',
    name: 'Shop Catalogue',
    createdAt: 1,
    updatedAt: 1,
    documents: ids.map((id, index) => ({
      id,
      title: `Photo ${id}`,
      width: index < 3 ? 320 : 1000,
      height: index < 3 ? 320 : 1000,
      layerCount: 1,
      thumbnail: options.nullThumbIds?.has(id) ? null : THUMB,
      addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    })),
  };
}

function row(ordinal: number, documentRefId: string, extra: Partial<ProjectMethodResultRow> = {}): ProjectMethodResultRow {
  return {
    ordinal,
    documentRefId,
    state: 'needs-check',
    reason: 'Needs check',
    ...extra,
  };
}

describe('local delivery decisions', () => {
  const copy = GROUP_COPY;
  const head = (id: string) => ({ headTileDocumentId: `tile-${id}`, revisionAtAdd: null, versionCount: 0 });
  const a = row(0, 'a', { recordedHead: head('a') });
  const b = row(1, 'b', { recordedHead: head('b') });
  const c = row(2, 'c', { recordedHead: head('c') });
  const project = makeProject(['a', 'b', 'c']);
  const scope: ProjectMethodScope = { versionJson: '{}', proofJson: '{}', projectCreatedAt: project.createdAt, targets: [a, b, c].map(item => ({
    documentRefId: item.documentRefId, sourceJson: '{}', ...item.recordedHead!,
  })) };
  const props = { jobId: 'decision-job', project, decisionScope: scope, terminal: true, busy: false, connected: false };
  function DeliveryGroups(props: ProjectMethodNeedCheckGroupsProps & { decisionScope: ProjectMethodScope }) {
    const { decisionScope, ...groupProps } = props;
    const decisions = useDecide(props.project, props.jobId, useAutomationJobsStore(state => state.jobs.find(job => job.id === props.jobId) ?? null));
    const partition = splitNeedCheckDecisions(props.rows, decisions.read, {
      project: props.project, scope: decisionScope, terminal: props.terminal,
    });
    return <ProjectMethodNeedCheckGroups {...groupProps} delivery={{ ...decisions, scope: decisionScope, partition }} />;
  }
  const open = (kind: 'original' | 'omit', count: number) => fireEvent.click(screen.getByRole('button', { name: copy[kind](count) }));
  const confirm = async (kind: 'original' | 'omit', count: number) => {
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: copy[kind](count) })); });
  };

  beforeEach(() => {
    useLibraryStore.setState({ projects: [project] });
    useAutomationJobsStore.setState({ jobs: [{ id: 'decision-job', status: 'succeeded', fencingEpoch: 1, plan: { projectMethod: scope } }] as unknown as AutomationJobRecord[] });
  });
  afterEach(() => localStorage.clear());

  it.each(['rerun', 'head replaced', 'group switched', 'membership swapped'] as const)('refuses a stale snapshot after %s', async change => {
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const view = render(<DeliveryGroups {...props} rows={[a, b]} />);
    open('omit', 2);
    const next = change === 'rerun' ? { ...props, jobId: 'new-job' } : change === 'head replaced'
      ? { ...props, project: { ...project, documents: project.documents.slice(1) } }
      : props;
    const rows = change === 'membership swapped' ? [a, c] : change === 'group switched'
      ? [a, { ...b, failure: { failures: ['source-enlargement-required'] } }]
      : [a, b];
    view.rerender(<DeliveryGroups {...next} rows={rows} />);
    await confirm('omit', 2);
    expect(screen.getByText(copy.stale)).toBeTruthy();
    expect(write).not.toHaveBeenCalled();
  });
});
