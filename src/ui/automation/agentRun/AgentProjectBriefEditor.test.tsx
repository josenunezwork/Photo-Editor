// @vitest-environment jsdom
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

const handoff = vi.hoisted(() => vi.fn());
const getProjectDocumentLink = vi.hoisted(() => vi.fn());

vi.mock('@/state/libraryStore', () => ({
  useLibraryStore: (selector: (state: typeof libraryState) => unknown) => selector(libraryState),
}));

vi.mock('@/state/editorStore', () => ({
  useEditorStore: (selector: (state: typeof editorState) => unknown) => selector(editorState),
}));

vi.mock('@/lib/automation/agent/brief/agentBriefProjectHandoff', () => ({
  handoffLibraryProjectBriefToAgentRunV1: handoff,
}));

vi.mock('@/ui/projects/projectDocumentLinkage', () => ({
  getProjectDocumentLink,
}));

const CONSENT_COPY = 'The brief becomes part of the visible Agent Run goal text. It leaves this device only after you approve the run’s exact preview.';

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
  vi.clearAllMocks();
  editorState.document = null;
  libraryState.appendProjectDecision.mockResolvedValue(undefined);
  libraryState.clearProjectBrief.mockResolvedValue(undefined);
  libraryState.setProjectBrief.mockResolvedValue(undefined);
  handoff.mockReturnValue({ code: 'draft-published', text: 'compiled' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('AgentProjectBriefEditor', () => {
  it('renders the lazy editor body after Project Detail opens its disclosure', () => {
    renderEditor();

    expect(screen.getByText(CONSENT_COPY)).not.toBeNull();
    expect(screen.getByLabelText('Project brief objective')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Brief the Agent' })).not.toBeNull();
  });

  it('renders persisted context and lists decisions newest first without ranking them', () => {
    renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));

    expect((screen.getByLabelText('Project brief objective') as HTMLTextAreaElement).value).toBe(BRIEF.objective);
    expect((screen.getByLabelText('Project brief keep') as HTMLTextAreaElement).value).toBe('Natural skin texture');
    expect((screen.getByLabelText('Project brief constraints') as HTMLTextAreaElement).value).toBe('Highlight detail remains visible');
    expect((screen.getByLabelText('Project brief success checks') as HTMLTextAreaElement).value).toBe('Eyes remain crisp');

    const rows = screen.getAllByRole('listitem');
    expect(rows[0]?.textContent).toContain('Cool grade removed');
    expect(rows[1]?.textContent).toContain('Warm grade at twelve');
    expect(screen.getByText(/nothing here re-ranks a proposal/i)).not.toBeNull();
  });

  it('debounces a bounded draft and sends the store no caller-authored update time', () => {
    vi.useFakeTimers();
    renderEditor();
    fireEvent.change(screen.getByLabelText('Project brief objective'), {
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
    const objective = screen.getByLabelText('Project brief objective');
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
    const objective = screen.getByLabelText('Project brief objective');
    fireEvent.change(objective, { target: { value: 'A durable local result' } });
    fireEvent.blur(objective);

    expect(await screen.findByText('The standing brief could not be saved on this device.')).not.toBeNull();
  });

  it('cancels an earlier valid save when the visible draft becomes unsafe', () => {
    vi.useFakeTimers();
    renderEditor();
    const constraints = screen.getByLabelText('Project brief constraints');
    fireEvent.change(constraints, { target: { value: 'Highlight detail remains visible' } });
    fireEvent.change(constraints, { target: { value: 'no blown highlights' } });
    act(() => vi.advanceTimersByTime(1_000));

    expect((constraints as HTMLTextAreaElement).value).toBe('no blown highlights');
    expect(libraryState.setProjectBrief).not.toHaveBeenCalled();
    expect(screen.getByText('Rephrase each brief line as what you want, not what you don’t.')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Brief the Agent' }));
    expect(handoff).not.toHaveBeenCalled();
  });

  it('clears an emptied structured brief while preserving the decision ledger', () => {
    renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));
    const objective = screen.getByLabelText('Project brief objective');
    fireEvent.change(objective, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Project brief keep'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Project brief constraints'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Project brief success checks'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('Project brief success checks'));

    expect(libraryState.clearProjectBrief).toHaveBeenCalledWith('project-1');
    expect(screen.getByText('Warm grade at twelve')).not.toBeNull();
  });

  it('records the operator-authored closed verdict and clears the note only after persistence succeeds', async () => {
    renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));
    fireEvent.change(screen.getByLabelText('Project decision verdict'), {
      target: { value: 'undone' },
    });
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

  it('settles the pending local save before handing off or navigating away', async () => {
    libraryState.setProjectBrief.mockRejectedValueOnce(new Error('storage unavailable'));
    renderEditor();
    fireEvent.change(screen.getByLabelText('Project brief objective'), {
      target: { value: 'A durable handoff result' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Brief the Agent' }));

    expect(await screen.findByText('The standing brief could not be saved on this device.')).not.toBeNull();
    expect(handoff).not.toHaveBeenCalled();
    expect(editorState.setHubOpen).not.toHaveBeenCalled();
  });

  it('prevents newer brief and decision input from racing slow destructive completions', async () => {
    const clear = deferred<undefined>();
    libraryState.clearProjectBrief.mockReturnValueOnce(clear.promise);
    const view = renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));

    fireEvent.click(screen.getByRole('button', { name: 'Clear Brief' }));
    const objective = screen.getByLabelText('Project brief objective') as HTMLTextAreaElement;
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
    expect(screen.getByLabelText('Project decision verdict')).toHaveProperty('disabled', true);
    append.resolve(undefined);
    await waitFor(() => expect(note.value).toBe(''));
  });

  it('reveals Agent Run only for an exact same-project document link after direct publication', async () => {
    editorState.document = { id: 'document-1' };
    getProjectDocumentLink.mockReturnValue({ projectId: 'project-1', refId: 'ref-1' });
    renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));
    fireEvent.click(screen.getByRole('button', { name: 'Brief the Agent' }));

    await waitFor(() => expect(handoff).toHaveBeenCalledWith('Autumn Portraits', BRIEF, DECISIONS));
    expect(editorState.setHubOpen).toHaveBeenCalledWith(false);
    expect(screen.getByText('Brief copied into the visible Agent Run goal. Nothing started.')).not.toBeNull();
  });

  it('states when the exact goal was published but Agent Run could not open', async () => {
    handoff.mockReturnValue({ code: 'draft-published-open-failed', text: 'compiled' });
    renderEditor(project({ brief: BRIEF }));
    fireEvent.click(screen.getByRole('button', { name: 'Brief the Agent' }));

    expect(await screen.findByText(/brief reached the goal, but Agent Run could not open/i)).not.toBeNull();
    // The recovery instruction has to name a route that exists. CP17 made Ask
    // the top bar's Agent entry and put the specialized legacy workspace behind
    // Ask's own Advanced Details exit, so telling the reader to "Open Agent Run"
    // pointed at a control the product no longer has.
    expect(await screen.findByText(/Open Ask from the top bar, then use Advanced Details to reopen Agent Run/)).not.toBeNull();
    expect(editorState.setHubOpen).not.toHaveBeenCalled();
  });

  it('keeps the Hub visible for an unlinked document and reports queued and refused inbox outcomes', async () => {
    editorState.document = { id: 'document-1' };
    getProjectDocumentLink.mockReturnValue({ projectId: 'project-2', refId: 'ref-2' });
    const first = renderEditor(project({ brief: BRIEF }));
    fireEvent.click(screen.getByRole('button', { name: 'Brief the Agent' }));
    expect(await screen.findByText(/Open a document from this project to review it/)).not.toBeNull();
    expect(editorState.setHubOpen).not.toHaveBeenCalled();

    first.unmount();
    handoff.mockReturnValue({ code: 'brief-queued', position: 2, text: 'compiled' });
    const second = renderEditor(project({ brief: BRIEF }));
    fireEvent.click(screen.getByRole('button', { name: 'Brief the Agent' }));
    expect(await screen.findByText(/Brief inbox position 2/)).not.toBeNull();
    second.unmount();

    handoff.mockReturnValue({ code: 'resume-required' });
    renderEditor(project({ brief: BRIEF }));
    fireEvent.click(screen.getByRole('button', { name: 'Brief the Agent' }));
    expect(await screen.findByText(/brief inbox could not accept this draft/i)).not.toBeNull();
  });
});
