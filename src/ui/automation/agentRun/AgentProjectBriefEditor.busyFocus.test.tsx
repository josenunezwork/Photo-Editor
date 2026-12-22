// @vitest-environment jsdom
import { discardProjectBriefDraft } from '@/ui/projects/projectBriefDraftWrites';
import { PROJECT_DETAIL_COPY } from '@/ui/projects/projectDetailCopy';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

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

const onClose = vi.fn();
function renderEditor(input: ProjectProp = project()) {
  return render(<AgentProjectBriefEditor consentCopy={CONSENT_COPY} project={input} close={{ onClose, label: 'Close Instructions' }} />);
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
/** Focusable, announced as unavailable, and still holding focus. */
function expectBusyFocusable(element: HTMLButtonElement) {
  expect(element.getAttribute('aria-disabled')).toBe('true');
  expect(element.disabled).toBe(false);
}

beforeEach(() => {
  discardProjectBriefDraft('project-1');
  vi.clearAllMocks();
  editorState.document = null;
  libraryState.appendProjectDecision.mockResolvedValue(undefined);
  libraryState.clearProjectBrief.mockResolvedValue(undefined);
  libraryState.setProjectBrief.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

it('keeps Clear Instructions focused while it clears; a second click clears once, and Close waits', async () => {
  const clear = deferred<undefined>();
  libraryState.clearProjectBrief.mockReturnValueOnce(clear.promise);
  renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));
  const clearButton = button('Clear Instructions');
  act(() => clearButton.focus());
  fireEvent.click(clearButton);
  expect(clearButton.textContent).toBe('Clearing…');
  expectBusyFocusable(clearButton);
  expect(document.activeElement).toBe(clearButton);
  await waitFor(() => expect(libraryState.clearProjectBrief).toHaveBeenCalledTimes(1));
  fireEvent.click(clearButton);
  await act(async () => { await Promise.resolve(); });
  expect(libraryState.clearProjectBrief).toHaveBeenCalledTimes(1);
  const close = button('Close Instructions');
  expectBusyFocusable(close);
  fireEvent.click(close);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { clear.resolve(undefined); });
  await waitFor(() => expect(clearButton.getAttribute('aria-disabled')).not.toBe('true'));
});

it('keeps Close focused while a decision records; a click does not close until it lands', async () => {
  const append = deferred<undefined>();
  libraryState.appendProjectDecision.mockReturnValueOnce(append.promise);
  renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));
  fireEvent.change(screen.getByLabelText('Project decision note'), { target: { value: 'A pending local decision' } });
  const record = button('Record Decision');
  act(() => record.focus());
  fireEvent.click(record);
  expect(record.textContent).toBe('Recording…');
  expectBusyFocusable(record);
  expect(document.activeElement).toBe(record);
  fireEvent.click(record);
  expect(libraryState.appendProjectDecision).toHaveBeenCalledTimes(1);
  const close = button('Close Instructions');
  expectBusyFocusable(close);
  act(() => close.focus());
  fireEvent.click(close);
  expect(document.activeElement).toBe(close);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { append.resolve(undefined); });
  await waitFor(() => expect(close.getAttribute('aria-disabled')).not.toBe('true'));
});

it('keeps Close, Clear and Record focusable while Close waits for the save; nothing starts twice', async () => {
  const save = deferred<undefined>();
  libraryState.setProjectBrief.mockReturnValueOnce(save.promise);
  renderEditor(project({ brief: BRIEF, decisions: DECISIONS }));
  fireEvent.change(screen.getByLabelText('Instructions for Ask goal'), { target: { value: 'A cooler editorial portrait' } });
  fireEvent.change(screen.getByLabelText('Project decision note'), { target: { value: 'A pending local decision' } });
  const close = button('Close Instructions');
  act(() => close.focus());
  fireEvent.click(close);
  await waitFor(() => expect(libraryState.setProjectBrief).toHaveBeenCalledTimes(1));
  expectBusyFocusable(close);
  expect(document.activeElement).toBe(close);
  fireEvent.click(close);
  const clearButton = button('Clear Instructions');
  const record = button('Record Decision');
  expectBusyFocusable(clearButton);
  expectBusyFocusable(record);
  fireEvent.click(clearButton);
  fireEvent.click(record);
  expect(libraryState.setProjectBrief).toHaveBeenCalledTimes(1);
  expect(libraryState.clearProjectBrief).not.toHaveBeenCalled();
  expect(libraryState.appendProjectDecision).not.toHaveBeenCalled();
  await act(async () => { save.resolve(undefined); });
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});
