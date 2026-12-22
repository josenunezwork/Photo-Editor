// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { PROJECT_BRIEF_EDITOR_COPY } from './projectBriefEditorCopy';
import { readProjectBriefDraftStatus } from '@/ui/projects/projectBriefDrafts';
import { discardProjectBriefDraft, retainProjectDecisionNote } from '@/ui/projects/projectBriefDraftWrites';
import { PROJECT_DETAIL_COPY } from '@/ui/projects/projectDetailCopy';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_PROJECT_BRIEF_OBJECTIVE_CHARS } from '@/lib/library/libraryDb';
import type { LibraryProjectBriefV1, LibraryProjectDecisionV1 } from '@/lib/library/types';

import {
  AgentProjectBriefEditor,
  type AgentProjectBriefEditorProps,
} from './AgentProjectBriefEditor';

const libraryState = vi.hoisted(() => ({
  appendProjectDecision: vi.fn(async () => undefined),
  clearProjectBrief: vi.fn(async () => undefined),
  setProjectBrief: vi.fn(async () => undefined),
}));

const editorState = vi.hoisted(() => ({
  document: null as null | { id: string },
  setHubOpen: vi.fn(),
}));

const getProjectDocumentLink = vi.hoisted(() => vi.fn());

vi.mock('@/state/libraryStore', () => ({
  useLibraryStore: (selector: (state: typeof libraryState) => unknown) => selector(libraryState),
}));

vi.mock('@/state/editorStore', () => ({
  useEditorStore: (selector: (state: typeof editorState) => unknown) => selector(editorState),
}));

vi.mock('@/ui/projects/projectDocumentLinkage', () => ({
  getProjectDocumentLink,
}));

const CONSENT_COPY = PROJECT_DETAIL_COPY.projectBriefStorage;

const BRIEF: LibraryProjectBriefV1 = {
  objective: 'Finish a warm editorial portrait',
  keep: ['Natural skin texture'],
  avoid: ['Highlight detail remains visible'],
  successChecks: ['Eyes remain crisp'],
  updatedAt: 12,
};

const DECISIONS: readonly LibraryProjectDecisionV1[] = [
  { id: 'decision-1', at: 10, verdict: 'kept', note: 'Warm grade at twelve' },
  { id: 'decision-2', at: 11, verdict: 'undone', note: 'Cool grade removed' },
];

type ProjectProp = AgentProjectBriefEditorProps['project'];

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, reject, resolve };
}

function project(overrides: Partial<ProjectProp> = {}): ProjectProp {
  return {
    id: 'project-1',
    name: 'Autumn Portraits',
    ...overrides,
  };
}

function renderEditor(input: ProjectProp = project()) {
  return render(<AgentProjectBriefEditor consentCopy={CONSENT_COPY} project={input} />);
}

beforeEach(() => {
  discardProjectBriefDraft('project-1');
  discardProjectBriefDraft('project-2');
  retainProjectDecisionNote('project-1', '');
  vi.clearAllMocks();
  editorState.document = null;
  libraryState.appendProjectDecision.mockResolvedValue(undefined);
  libraryState.clearProjectBrief.mockResolvedValue(undefined);
  libraryState.setProjectBrief.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('AgentProjectBriefEditor', () => {
  it('renders the lazy editor body after Project Detail opens its disclosure', () => {
    renderEditor();

    expect(screen.getByText(PROJECT_BRIEF_EDITOR_COPY.intro)).not.toBeNull();
    expect(screen.getByText(CONSENT_COPY)).not.toBeNull();
    expect(screen.getByLabelText('Instructions for Ask goal')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Brief the Agent' })).toBeNull();
  });

  it('renders persisted context and lists decisions newest first without ranking them', () => {
    renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));

    expect((screen.getByLabelText('Instructions for Ask goal') as HTMLTextAreaElement).value).toBe(BRIEF.objective);
    expect((screen.getByLabelText('Instructions for Ask keep') as HTMLTextAreaElement).value).toBe('Natural skin texture');
    expect((screen.getByLabelText('Instructions for Ask avoid') as HTMLTextAreaElement).value).toBe('Highlight detail remains visible');
    expect((screen.getByLabelText('Instructions for Ask final checks') as HTMLTextAreaElement).value).toBe('Eyes remain crisp');

    const rows = [...document.querySelectorAll('[data-project-brief-decision]')];
    expect(rows[0]?.textContent).toContain('Cool grade removed');
    expect(rows[1]?.textContent).toContain('Warm grade at twelve');
    expect(screen.getByText(PROJECT_BRIEF_EDITOR_COPY.decisionsHelp)).not.toBeNull();
  });

  it('counts a field only near its limit', () => {
    renderEditor();
    expect(document.querySelector('[data-project-brief-count]')).toBeNull();
    fireEvent.change(screen.getByLabelText('Instructions for Ask goal'), { target: { value: 'g'.repeat(MAX_PROJECT_BRIEF_OBJECTIVE_CHARS) } });
    const limit = MAX_PROJECT_BRIEF_OBJECTIVE_CHARS.toString();
    expect(document.querySelector('[data-project-brief-count]')?.textContent).toBe(`${limit} / ${limit}`);
  });

  it('debounces a bounded draft and sends the store no caller-authored update time', () => {
    vi.useFakeTimers();
    renderEditor();
    fireEvent.change(screen.getByLabelText('Instructions for Ask goal'), {
      target: { value: 'Refine the warm portrait' },
    });

    act(() => vi.advanceTimersByTime(599));
    expect(libraryState.setProjectBrief).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));

    expect(libraryState.setProjectBrief).toHaveBeenCalledWith('project-1', {
      objective: 'Refine the warm portrait',
      keep: [],
      avoid: [],
      successChecks: [],
    });
  });

  it('flushes a pending valid draft on blur and under the outgoing project id on remount', async () => {
    const view = renderEditor();
    const objective = screen.getByLabelText('Instructions for Ask goal');
    fireEvent.change(objective, { target: { value: 'First project result' } });
    fireEvent.blur(objective);
    await waitFor(() => {
      expect(libraryState.setProjectBrief).toHaveBeenLastCalledWith('project-1', expect.any(Object));
    });

    fireEvent.change(objective, { target: { value: 'Outgoing project result' } });
    view.rerender(
      <AgentProjectBriefEditor
        consentCopy={CONSENT_COPY}
        key="project-2"
        project={project({ id: 'project-2', name: 'Second Project' })}
      />,
    );

    await waitFor(() => {
      expect(libraryState.setProjectBrief).toHaveBeenLastCalledWith('project-1', {
        objective: 'Outgoing project result',
        keep: [],
        avoid: [],
        successChecks: [],
      });
    });
  });

  it('reports an autosave failure after the development StrictMode effect replay', async () => {
    libraryState.setProjectBrief.mockRejectedValueOnce(new Error('storage unavailable'));
    render(
      <StrictMode>
        <AgentProjectBriefEditor consentCopy={CONSENT_COPY} project={project()} />
      </StrictMode>,
    );
    const objective = screen.getByLabelText('Instructions for Ask goal');
    fireEvent.change(objective, { target: { value: 'A durable local result' } });
    fireEvent.blur(objective);

    expect(await screen.findByText('These instructions could not be saved on this device.')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_BRIEF_EDITOR_COPY.saveAgain }));
    expect(document.activeElement).toBe(objective);
    await waitFor(() => expect(screen.queryByText(PROJECT_BRIEF_EDITOR_COPY.saveFailed)).toBeNull());
    expect(libraryState.setProjectBrief).toHaveBeenCalledTimes(2);
    expect(libraryState.setProjectBrief).toHaveBeenLastCalledWith('project-1', expect.objectContaining({ objective: 'A durable local result' }));
  });

  it('cancels an earlier valid save when the visible draft becomes unsafe', () => {
    vi.useFakeTimers();
    renderEditor();
    const constraints = screen.getByLabelText('Instructions for Ask avoid');
    fireEvent.change(constraints, { target: { value: 'Highlight detail remains visible' } });
    fireEvent.change(constraints, { target: { value: 'https://example.com/private' } });
    act(() => vi.advanceTimersByTime(1_000));

    expect((constraints as HTMLTextAreaElement).value).toBe('https://example.com/private');
    expect(libraryState.setProjectBrief).not.toHaveBeenCalled();
    expect(screen.getByText(/Not saved yet:/)).not.toBeNull();

  });

  it('clears an emptied structured brief while preserving the decision ledger', () => {
    renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));
    const objective = screen.getByLabelText('Instructions for Ask goal');
    fireEvent.change(objective, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Instructions for Ask keep'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Instructions for Ask avoid'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Instructions for Ask final checks'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Instructions for Ask final checks'));

    expect(libraryState.clearProjectBrief).toHaveBeenCalledWith('project-1');
    expect(screen.getByText('Warm grade at twelve')).not.toBeNull();
  });

  it('offers Clear only when there is something to clear, then turns it into Undo Clear on the same button', async () => {
    renderEditor();
    expect(screen.queryByRole('button', { name: 'Clear Instructions' })).toBeNull();
    cleanup();
    renderEditor(project({ brief: BRIEF }));
    const clear = screen.getByRole('button', { name: 'Clear Instructions' });
    clear.focus();
    fireEvent.click(clear);
    const undo = await screen.findByRole('button', { name: PROJECT_BRIEF_EDITOR_COPY.undoClear });
    expect(document.activeElement).toBe(undo);
    // The second click of a double click must not undo at once.
    fireEvent.click(undo, { detail: 2 });
    expect((screen.getByLabelText('Instructions for Ask goal') as HTMLTextAreaElement).value).toBe('');
    fireEvent.click(undo);
    expect((screen.getByLabelText('Instructions for Ask goal') as HTMLTextAreaElement).value).toBe(BRIEF.objective);
    await waitFor(() => expect(libraryState.setProjectBrief).toHaveBeenCalledWith('project-1', {
      objective: BRIEF.objective, keep: BRIEF.keep, avoid: BRIEF.avoid, successChecks: BRIEF.successChecks,
    }));
    expect(screen.getByRole('button', { name: 'Clear Instructions' })).toBe(undo);
  });

  it('withdraws Undo Clear once new instructions are typed', async () => {
    renderEditor(project({ brief: BRIEF }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear Instructions' }));
    await screen.findByRole('button', { name: PROJECT_BRIEF_EDITOR_COPY.undoClear });
    fireEvent.change(screen.getByLabelText('Instructions for Ask goal'), { target: { value: 'A new goal' } });
    expect(screen.queryByRole('button', { name: PROJECT_BRIEF_EDITOR_COPY.undoClear })).toBeNull();
  });

  it('records the operator-authored closed verdict and clears the note only after persistence succeeds', async () => {
    renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));
    chooseSelectOption(screen.getByRole('combobox', { name: 'Project decision verdict' }), 'Undone');
    fireEvent.change(screen.getByLabelText('Project decision note'), {
      target: { value: '  Cool grade removed again  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Record Decision' }));

    await waitFor(() => {
      expect(libraryState.appendProjectDecision).toHaveBeenCalledWith('project-1', {
        verdict: 'undone',
        note: 'Cool grade removed again',
      });
    });
    expect((screen.getByLabelText('Project decision note') as HTMLInputElement).value).toBe('');
    expect(screen.getByText('Decision recorded on this device.')).not.toBeNull();
  });

  it('records a decision on Enter, and nothing when the field is empty', async () => {
    renderEditor();
    const note = screen.getByLabelText('Project decision note');
    fireEvent.keyDown(note, { key: 'Enter' });
    expect(libraryState.appendProjectDecision).not.toHaveBeenCalled();
    fireEvent.change(note, { target: { value: PROJECT_BRIEF_EDITOR_COPY.decisionExample } });
    fireEvent.keyDown(note, { key: 'Enter' });
    // Recording it also proves the example in the empty field is a decision the editor accepts.
    await waitFor(() => expect(libraryState.appendProjectDecision).toHaveBeenCalledWith('project-1', {
      verdict: 'kept', note: PROJECT_BRIEF_EDITOR_COPY.decisionExample,
    }));
    expect(await screen.findByText('Decision recorded on this device.')).not.toBeNull();
  });

  it('prevents newer brief and decision input from racing slow destructive completions', async () => {
    const clear = deferred<undefined>();
    libraryState.clearProjectBrief.mockReturnValueOnce(clear.promise);
    const view = renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));

    fireEvent.click(screen.getByRole('button', { name: 'Clear Instructions' }));
    const objective = screen.getByLabelText('Instructions for Ask goal') as HTMLTextAreaElement;
    expect(objective.disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Clearing…' })).not.toBeNull();
    clear.resolve(undefined);
    await waitFor(() => expect(objective.value).toBe(''));

    view.unmount();
    const append = deferred<undefined>();
    libraryState.appendProjectDecision.mockReturnValueOnce(append.promise);
    renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));
    const note = screen.getByLabelText('Project decision note') as HTMLInputElement;
    fireEvent.change(note, { target: { value: 'A pending local decision' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record Decision' }));
    expect(note.disabled).toBe(true);
    expect(screen.getByRole('combobox', { name: 'Project decision verdict' }).getAttribute('aria-disabled')).toBe('true');
    append.resolve(undefined);
    await waitFor(() => expect(note.value).toBe(''));
  });

});

it('retains invalid drafts per project across leaving and returning', () => {
  const first = renderEditor();
  fireEvent.change(screen.getByLabelText('Instructions for Ask avoid'), { target: { value: 'x'.repeat(241) } });
  first.unmount();
  const second = renderEditor(project({ id: 'project-2' }));
  expect((screen.getByLabelText('Instructions for Ask avoid') as HTMLTextAreaElement).value).toBe('');
  second.unmount();
  renderEditor();
  expect((screen.getByLabelText('Instructions for Ask avoid') as HTMLTextAreaElement).value).toBe('x'.repeat(241));
  expect(screen.getByText(/Not saved yet:/)).toBeTruthy();
});
it('saves ordinary negative constraints', async () => {
  renderEditor();
  fireEvent.change(screen.getByLabelText('Instructions for Ask avoid'), { target: { value: 'Do not change brand labels.' } });
  fireEvent.blur(screen.getByLabelText('Instructions for Ask avoid'));
  await waitFor(() => expect(libraryState.setProjectBrief).toHaveBeenCalledWith('project-1', expect.objectContaining({ avoid: ['Do not change brand labels.'] })));
});

it('renders the natural-constraint helper as product copy', () => {
  renderEditor();
  expect(screen.getByText(PROJECT_BRIEF_EDITOR_COPY.constraintsHelp)).toBeTruthy();
});

const saveState = () => document.querySelector('[data-project-brief-save-state]')?.textContent ?? null;
const field = (name: string) => screen.getByLabelText<HTMLTextAreaElement>(`Instructions for Ask ${name}`);

it('says Saving until the words are stored, then Saved', async () => {
  const save = deferred<undefined>();
  libraryState.setProjectBrief.mockReturnValueOnce(save.promise);
  renderEditor(project({ brief: BRIEF }));
  expect(saveState()).toBeNull();
  fireEvent.change(field('goal'), { target: { value: 'A new goal' } });
  expect(saveState()).toBe(PROJECT_BRIEF_EDITOR_COPY.saving);
  fireEvent.blur(field('goal'));
  await act(async () => { await Promise.resolve(); });
  expect(saveState()).toBe(PROJECT_BRIEF_EDITOR_COPY.saving);
  await act(async () => { save.resolve(undefined); });
  await waitFor(() => expect(saveState()).toBe(PROJECT_BRIEF_EDITOR_COPY.saved));
  expect(readProjectBriefDraftStatus('project-1')).toBeNull();
});

it('never says Saved for words that cannot be stored', () => {
  renderEditor(project({ brief: BRIEF }));
  fireEvent.change(field('avoid'), { target: { value: 'https://example.com/private' } });
  expect(saveState()).toBeNull();
  expect(readProjectBriefDraftStatus('project-1')).toBe('blocked');
});

it('offers Save Again for a save that failed after the row was closed', async () => {
  const save = deferred<undefined>();
  libraryState.setProjectBrief.mockReturnValueOnce(save.promise);
  const first = renderEditor();
  fireEvent.change(field('goal'), { target: { value: 'Typed, then closed' } });
  first.unmount();
  await act(async () => { save.reject(new Error('storage unavailable')); });
  expect(readProjectBriefDraftStatus('project-1')).toBe('failed');
  renderEditor();
  expect(field('goal').value).toBe('Typed, then closed');
  expect(screen.getByText(PROJECT_BRIEF_EDITOR_COPY.saveFailed)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: PROJECT_BRIEF_EDITOR_COPY.saveAgain }));
  await waitFor(() => expect(screen.queryByText(PROJECT_BRIEF_EDITOR_COPY.saveFailed)).toBeNull());
  expect(libraryState.setProjectBrief).toHaveBeenLastCalledWith('project-1', expect.objectContaining({ objective: 'Typed, then closed' }));
});

it('saves a blocked draft once the project name that blocked it is fixed', async () => {
  const named = (name: string) => <AgentProjectBriefEditor consentCopy={CONSENT_COPY} project={project({ name })} />;
  const view = render(named('https://example.com/shoot'));
  fireEvent.change(field('goal'), { target: { value: 'A good goal' } });
  expect(readProjectBriefDraftStatus('project-1')).toBe('blocked');
  view.rerender(named('Autumn'));
  await waitFor(() => expect(libraryState.setProjectBrief).toHaveBeenCalledWith('project-1', expect.objectContaining({ objective: 'A good goal' })));
  await waitFor(() => expect(readProjectBriefDraftStatus('project-1')).toBeNull());
});

it('shows a line added elsewhere while it is open, so the next edit keeps it, but never over unsaved words', () => {
  const view = renderEditor(project({ brief: BRIEF }));
  const withBrief = (brief: LibraryProjectBriefV1) => <AgentProjectBriefEditor consentCopy={CONSENT_COPY} project={project({ brief })} />;
  view.rerender(withBrief({ ...BRIEF, keep: [...BRIEF.keep, 'Added in Ask'], updatedAt: 13 }));
  expect(field('keep').value).toBe('Natural skin texture\nAdded in Ask');
  fireEvent.change(field('goal'), { target: { value: 'My unsaved goal' } });
  view.rerender(withBrief({ ...BRIEF, updatedAt: 14 }));
  expect(field('goal').value).toBe('My unsaved goal');
  expect(field('keep').value).toBe('Natural skin texture\nAdded in Ask');
});

it('does not call stored words unsaved when only the next edit would be refused', () => {
  renderEditor(project({ brief: BRIEF, decisions: [{ id: 'd', at: 1, verdict: 'kept', note: 'https://example.com/private' }] }));
  expect(screen.queryByText(/Not saved yet:/)).toBeNull();
  expect(screen.getByText(/New changes can’t be saved yet:/)).toBeTruthy();
});

it('marks only the lines Ask enforces as protected, and counts the rest as notes', () => {
  renderEditor(project({ brief: { ...BRIEF, objective: 'White background', keep: ['Keep the background white', 'Keep label colours unchanged'], avoid: ['Harsh shadows'], successChecks: [] } }));
  const white = document.querySelector('[data-project-brief-protected="white"]')!;
  expect(white.textContent).toContain('“Keep the background white”');
  // The goal names a white background without asking to keep it, which Ask's reader does not enforce.
  expect(white.textContent).not.toContain('“White background”');
  expect(document.querySelector('[data-project-brief-protected="labels"]')?.textContent).toContain('“Keep label colours unchanged”');
  expect(screen.getByText(PROJECT_BRIEF_EDITOR_COPY.noted(2))).toBeTruthy();
  expect(screen.getByText(PROJECT_BRIEF_EDITOR_COPY.scope)).toBeTruthy();
});

it.each([['white', PROJECT_BRIEF_EDITOR_COPY.whiteExample], ['labels', PROJECT_BRIEF_EDITOR_COPY.labelsExample]])('offers a %s example that really is protected', (rule, example) => {
  renderEditor();
  expect(document.querySelector('[data-project-brief-unprotected]')?.textContent).toContain(example);
  fireEvent.change(field('keep'), { target: { value: 'Natural shadow' } });
  fireEvent.click(screen.getByRole('button', { name: example }));
  expect(field('keep').value).toBe(`Natural shadow\n${example}`);
  expect(document.activeElement).toBe(field('keep'));
  expect(document.querySelector(`[data-project-brief-protected="${rule}"]`)).not.toBeNull();
  // Its offer goes with it; the other line stays on offer.
  expect(screen.queryByRole('button', { name: example })).toBeNull();
  expect(document.querySelectorAll('[data-project-brief-offer]')).toHaveLength(1);
});

it('keeps a decision typed but not recorded while the row is closed', () => {
  const first = renderEditor();
  fireEvent.change(screen.getByLabelText('Project decision note'), { target: { value: 'Half a thought' } });
  first.unmount();
  renderEditor();
  expect(screen.getByLabelText<HTMLInputElement>('Project decision note').value).toBe('Half a thought');
});
