// @vitest-environment jsdom
import { PROJECT_BRIEF_EDITOR_COPY } from './projectBriefEditorCopy';
import { readProjectBriefDraftStatus } from '@/ui/projects/projectBriefDrafts';
import { discardProjectBriefDraft, retainProjectDecisionNote } from '@/ui/projects/projectBriefDraftWrites';
import { PROJECT_DETAIL_COPY } from '@/ui/projects/projectDetailCopy';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('stores instructions typed without a pause while the typing goes on', async () => {
    vi.useFakeTimers();
    renderEditor();
    const objective = screen.getByLabelText('Instructions for Ask goal');
    let typed = 'Warm';
    for (let word = 0; word < 12; word += 1) {
      typed += ' light';
      fireEvent.change(objective, { target: { value: typed } });
      await act(() => vi.advanceTimersByTimeAsync(300));
    }
    expect(libraryState.setProjectBrief).toHaveBeenCalledTimes(1);
    expect((objective as HTMLTextAreaElement).value).toBe(typed);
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
const saveState = () => document.querySelector('[data-project-brief-save-state]')?.textContent ?? null;
const field = (name: string) => screen.getByLabelText<HTMLTextAreaElement>(`Instructions for Ask ${name}`);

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

it('keeps a decision typed but not recorded while the row is closed', () => {
  const first = renderEditor();
  fireEvent.change(screen.getByLabelText('Project decision note'), { target: { value: 'Half a thought' } });
  first.unmount();
  renderEditor();
  expect(screen.getByLabelText<HTMLInputElement>('Project decision note').value).toBe('Half a thought');
});
