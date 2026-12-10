// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import type { ProjectMethodScope } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { PROJECT_METHOD_CHECK_SELECTION_COPY as SELECT_COPY } from './projectMethodCheckSelectionCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as COPY } from './projectMethodGroupDecisionCopy';
import { captureGroupDecision, createProjectMethodGroupDecisions, useProjectMethodGroupDecisions } from './projectMethodGroupDecisions';
import { groupNeedCheckRows, splitNeedCheckDecisions } from './projectMethodNeedCheckModel';
import { ProjectMethodNeedCheckGroups, type ProjectMethodNeedCheckGroupsProps } from './ProjectMethodNeedCheckGroups';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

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

let lastOriginalIds: readonly string[] = [];
function DeliveryGroups(props: ProjectMethodNeedCheckGroupsProps) {
  const decisions = useProjectMethodGroupDecisions(props.project, props.jobId);
  const partition = splitNeedCheckDecisions(props.rows, decisions.read, { project: props.project, scope, terminal: props.terminal });
  // The same derivation Review uses for Export Reviewed Selection's unedited originals.
  lastOriginalIds = [...new Set(partition.original.map(({ row }) => row.documentRefId))];
  return <ProjectMethodNeedCheckGroups {...props} delivery={{ ...decisions, scope, partition }} />;
}

const tick = (id: string) => screen.getByRole('checkbox', { name: SELECT_COPY.include(`Photo ${id}`) }) as HTMLInputElement;
const confirmIn = async (kind: 'original' | 'omit', count: number) => {
  await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: COPY[kind](count) })); });
};
const STORAGE_KEY = `gimpshop.projectMethodGroupDecisions:${JSON.stringify([project.id, project.createdAt])}`;
const savedEntries = () => (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{"entries":[]}') as {
  entries: Record<string, unknown>[];
}).entries;
const cardOrder = () => [...document.querySelectorAll('[data-project-method-result]')]
  .map(element => element.getAttribute('data-project-method-result'));

describe('Need a check delivery by ticked photos', () => {
  it('sends exactly the ticked rows and disables delivery when nothing is ticked', async () => {
    render(<DeliveryGroups {...base} rows={rows} />);
    fireEvent.click(tick('c'));
    expect(screen.getByText(SELECT_COPY.ticked(3, 4))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: SELECT_COPY.delivery('original', 3, 4) }));
    expect(within(screen.getByRole('alertdialog')).getByText(COPY.originalEffect(3))).toBeTruthy();
    await confirmIn('original', 3);
    expect(savedEntries().map(entry => entry.documentRefId)).toEqual(['a', 'b', 'd']);
    expect(savedEntries().every(entry => entry.kind === 'original')).toBe(true);
  });

  it('disables both delivery buttons with no ticks and Tick All restores the whole-group labels', () => {
    render(<DeliveryGroups {...base} rows={rows} />);
    // One ghost button that says what it will do: Tick None while every photo is ticked, then Tick All. It is not a
    // toggle, so it never wears a pressed (selected) tint.
    expect(screen.queryByRole('button', { name: SELECT_COPY.tickAll })).toBeNull();
    const tickNone = screen.getByRole('button', { name: SELECT_COPY.tickNone });
    expect(tickNone.hasAttribute('aria-pressed')).toBe(false);
    fireEvent.click(tickNone);
    expect(tickNone.textContent).toBe(SELECT_COPY.tickAll);
    const original = screen.getByRole('button', { name: SELECT_COPY.delivery('original', 0, 4) }) as HTMLButtonElement;
    const omit = screen.getByRole('button', { name: SELECT_COPY.delivery('omit', 0, 4) }) as HTMLButtonElement;
    expect(original.disabled).toBe(true);
    expect(omit.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: SELECT_COPY.tickAll }));
    expect((screen.getByRole('button', { name: COPY.original(4) }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('with no tick touched writes the same snapshot and record as the whole-group decision', async () => {
    const reference = createProjectMethodGroupDecisions(project);
    const setGroupDecision = vi.fn(reference.setGroupDecision);
    function SpyGroups(props: ProjectMethodNeedCheckGroupsProps) {
      const decisions = useProjectMethodGroupDecisions(props.project, props.jobId);
      const partition = splitNeedCheckDecisions(props.rows, decisions.read, { project: props.project, scope, terminal: props.terminal });
      const store = { ...decisions.store, setGroupDecision };
      return <ProjectMethodNeedCheckGroups {...props} delivery={{ read: decisions.read, store, scope, partition }} />;
    }
    render(<SpyGroups {...base} rows={rows} />);
    const button = screen.getByRole('button', { name: COPY.omit(4) });
    expect(button.textContent).not.toMatch(/\d+ of \d+/);
    fireEvent.click(button);
    await confirmIn('omit', 4);
    const [group] = groupNeedCheckRows(rows);
    const whole = captureGroupDecision(base.jobId, group!.groupKey, 'omit',
      rows.map(({ ordinal, documentRefId, recordedHead }) => ({ ordinal, documentRefId, recordedHead: recordedHead! })));
    expect(setGroupDecision).toHaveBeenCalledExactlyOnceWith(whole);
    expect((JSON.parse(localStorage.getItem(STORAGE_KEY)!) as { version: number }).version).toBe(1);
    expect(savedEntries().map(entry => Object.keys(entry).sort())).toEqual(IDS.map(() =>
      ['decidedAt', 'documentRefId', 'jobId', 'kind', 'ordinal', 'reason', 'recordedHead']));
    // The stored reason is Review's group key, the same string the snapshot carried.
    expect(savedEntries().map(entry => entry.reason)).toEqual(IDS.map(() => group!.groupKey));
  });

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

  it('still refuses a subset whose ticked photo changed head', async () => {
    const view = render(<DeliveryGroups {...base} rows={rows} />);
    fireEvent.click(tick('d'));
    fireEvent.click(screen.getByRole('button', { name: SELECT_COPY.delivery('omit', 3, 4) }));
    const changed = { ...project, documents: project.documents.map(ref => ref.id === 'a'
      ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'new-a' } } : ref) };
    view.rerender(<DeliveryGroups {...base} project={changed} rows={rows} />);
    await confirmIn('omit', 3);
    expect(screen.getByText(COPY.stale)).toBeTruthy();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('decides the ticked photos when only an unticked photo changed head', async () => {
    const view = render(<DeliveryGroups {...base} rows={rows} />);
    fireEvent.click(tick('d'));
    fireEvent.click(screen.getByRole('button', { name: SELECT_COPY.delivery('omit', 3, 4) }));
    const changed = { ...project, documents: project.documents.map(ref => ref.id === 'd'
      ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'new-d' } } : ref) };
    view.rerender(<DeliveryGroups {...base} project={changed} rows={rows} />);
    await confirmIn('omit', 3);
    expect(screen.queryByText(COPY.stale)).toBeNull();
    expect(savedEntries().map(entry => entry.documentRefId)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the storage-full omit-first order and offers no ticks on source-changed photos', () => {
    const limit = PROJECT_METHOD_COPY.storageLimit(2 * 1024 ** 3);
    const full = IDS.map((id, index) => row(index, id, { reason: limit }));
    const view = render(<DeliveryGroups {...base} rows={full} />);
    fireEvent.click(tick('a'));
    const labels = [...document.querySelectorAll('[data-project-method-check-group] button')]
      .map(button => button.textContent).filter(text => text?.includes('(3 of 4)'));
    expect(labels).toEqual([SELECT_COPY.delivery('omit', 3, 4), SELECT_COPY.delivery('original', 3, 4)]);
    view.unmount();
    render(<DeliveryGroups {...base} rows={IDS.map((id, index) => row(index, id, { state: 'stale' }))} />);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('keeps one tab stop for the section, toggles the focused card with Space and still steps with J', () => {
    render(<DeliveryGroups {...base} rows={rows} />);
    const tabbable = [...document.querySelectorAll<HTMLElement>('[data-project-method-check-groups] [tabindex="0"]')]
      .map(element => element.closest('[data-project-method-result]')?.getAttribute('data-project-method-result'));
    expect(new Set(tabbable)).toEqual(new Set(['a']));
    expect(tick('a').tabIndex).toBe(0);
    expect(tick('b').tabIndex).toBe(-1);
    const card = document.querySelector<HTMLElement>('[data-project-method-result="a"]')!;
    card.focus();
    fireEvent.keyDown(card, { key: ' ' });
    expect(tick('a').checked).toBe(false);
    fireEvent.keyDown(card, { key: ' ' });
    expect(tick('a').checked).toBe(true);
    fireEvent.keyDown(tick('a'), { key: 'j' });
    expect(document.activeElement?.getAttribute('data-project-method-result')).toBe('b');
    expect(screen.getByRole('button', { name: REVIEW_COPY.nextCheck })).toBeTruthy();
  });
});
