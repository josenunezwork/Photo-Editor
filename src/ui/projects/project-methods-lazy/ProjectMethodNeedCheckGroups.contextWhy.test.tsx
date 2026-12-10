// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import type { ProjectMethodScope } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { useProjectMethodGroupDecisions } from './projectMethodGroupDecisions';
import { splitNeedCheckDecisions } from './projectMethodNeedCheckModel';
import { ProjectMethodNeedCheckGroups, type ProjectMethodNeedCheckGroupsProps } from './ProjectMethodNeedCheckGroups';
import { PROJECT_CONTEXT_WHY_COPY } from './projectContextWhyCopy';

afterEach(() => { cleanup(); localStorage.clear(); });

const THUMB = 'data:image/png;base64,iVBORw0KGgo=';
const head = (id: string) => ({ headTileDocumentId: `tile-${id}`, revisionAtAdd: null, versionCount: 0 });
const SENTENCE = 'Kept their size: you chose Keep Size for 4 photos held for size in the last 2 runs.';

const note = (over: Partial<ContextNoteV1> = {}): ContextNoteV1 => ({
  jobId: 'job-1', ordinal: 0, holdReason: 'source-enlargement-required', wouldApply: 'keep-size',
  why: { sentence: SENTENCE, evidence: { outcome: 'keep-size', reason: 'source-enlargement-required', photos: 4, runs: 2 } },
  ...over,
});

function setup(notes: readonly ContextNoteV1[]) {
  for (const entry of notes) recordContextNote('look', entry, 1);
  const specs = [{ id: 'a' }, { id: 'b' }];
  const project: LibraryProject = {
    id: 'look', name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: specs.map(spec => ({ id: spec.id, title: `Photo ${spec.id}`, width: 1000, height: 1000, layerCount: 1,
      thumbnail: THUMB, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `tile-${spec.id}` } })),
  };
  const rows = specs.map((spec, ordinal) => ({
    ordinal, documentRefId: spec.id, state: 'needs-check', reason: 'Needs check', recordedHead: head(spec.id),
    failure: { failures: ['source-enlargement-required'] },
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
  const { container } = render(<Groups busy={false} connected={false} jobId="job-1" project={project} rows={rows} terminal />);
  return container;
}

const lines = (container: HTMLElement) => [...container.querySelectorAll('[data-project-method-context-why]')];

describe('Need a check: earlier choices line', () => {
  it('shows the line on the matching card only, as shadow wording with the full sentence as its description', () => {
    const container = setup([note()]);
    const found = lines(container);
    expect(found.map(el => el.getAttribute('data-project-method-context-why'))).toEqual(['a']);
    expect(found[0]!.firstChild!.textContent).toBe('Your earlier choices: Keep Size (4 photos, 2 runs). Not applied.');
    const describedBy = found[0]!.getAttribute('aria-describedby')!;
    expect(container.querySelector(`[id="${describedBy}"]`)!.textContent).toBe(SENTENCE);
    expect(found[0]!.className).toContain('text-[12px]');
  });

  it('adds no button or focus stop and leaves the cards\' controls alone', () => {
    const without = setup([]);
    const base = without.querySelectorAll('button, a, input, [tabindex]').length;
    cleanup();
    const withNote = setup([note()]);
    expect(withNote.querySelectorAll('button, a, input, [tabindex]').length).toBe(base);
    expect(lines(withNote)[0]!.querySelector('button, a, input, [tabindex]')).toBeNull();
  });

  it.each([
    ['wouldApply none', [note({ wouldApply: 'none' })]],
    ['a different job', [note({ jobId: 'job-2' })]],
    ['a hold reason that differs from the row', [note({ holdReason: 'more-than-one-product' })]],
    ['an outcome with no wording', [note({ wouldApply: 'omit' })]],
  ])('shows nothing for %s', (_name, notes) => {
    expect(lines(setup(notes))).toHaveLength(0);
  });

  it('shows nothing when the stored notes are malformed', () => {
    localStorage.setItem(`gimpshop.projectContextNotes.v1:${JSON.stringify(['look', 'job-1'])}`, '[1,');
    expect(lines(setup([]))).toHaveLength(0);
  });

  it('pins the wording so it never claims something was done', () => {
    expect(PROJECT_CONTEXT_WHY_COPY.line(note())).toBe('Your earlier choices: Keep Size (4 photos, 2 runs). Not applied.');
    expect(PROJECT_CONTEXT_WHY_COPY.line(note({ wouldApply: 'smaller-result',
      why: { sentence: 's', evidence: { outcome: 'smaller-result', reason: 'source-enlargement-required', photos: 1, runs: 1 } } })))
      .toBe('Your earlier choices: Smaller Result (1 photo, 1 run). Not applied.');
    expect(screen.queryByText(/earlier choices/)).toBeNull();
  });
});
