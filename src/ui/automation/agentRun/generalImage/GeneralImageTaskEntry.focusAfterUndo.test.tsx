// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageTaskHostProps } from './GeneralImageTaskHost';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GeneralImageTaskEntry } from './GeneralImageTaskEntry';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import { ENGINE_DOOR_COPY } from './engineDoorCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import type { EngineConnection } from './generalImageConnection';

const connection = vi.hoisted(() => ({ state: { phase: 'checking', worker: null } as EngineConnection }));
vi.mock('./generalImageConnection', () => ({ generalImageConnection: {
  get: () => connection.state,
  subscribe: () => () => undefined,
  reconnect: vi.fn(async () => undefined),
  disconnect: vi.fn(async () => undefined),
} }));

function FakeHost({ initialGoal, onComplete }: GeneralImageTaskHostProps) {
  return <div data-testid="task-host"><textarea defaultValue={initialGoal} /><button type="button" onClick={() => onComplete?.({ outcome: 'discarded' })}>discard</button><button type="button" onClick={() => {
    const history = useEditorStore.getState().history;
    const before = { undo: [...history.undoStack], redo: [...history.redoStack] };
    useEditorStore.getState().addLayer({ name: 'Engine result' });
    onComplete?.({ outcome: 'kept', before, layerId: useEditorStore.getState().activeLayerId! });
  }}>keep</button></div>;
}

const base = { initialGoal: 'Draft words', actions: null, projectId: null, projects: [] };
const askShell = (entry: React.ReactNode) => <section data-creative-partner-host="true"><div data-ask-conversation-scroll="true" /><div data-ask-engine-receipt="true" /><textarea data-ask-composer="true" aria-label="Ask" />{entry}</section>;

afterEach(() => {
  cleanup();
  vi.doUnmock('./GeneralImageTaskHost');
  useEditorStore.getState().clearHistory();
  generalImageSessionSetup.clear();
});

describe('GeneralImageTaskEntry focus and load failure', () => {
  it('returns focus to the Ask composer after Undo beside Kept removes the focused controls', async () => {
    vi.doMock('./GeneralImageTaskHost', () => ({ GeneralImageTaskHost: FakeHost }));
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }));
    render(askShell(<GeneralImageTaskEntry {...base} />));
    const layers = useEditorStore.getState().document!.layers.length;
    fireEvent.click(screen.getByRole('button', { name: ENGINE_DOOR_COPY.entry }));
    await screen.findByTestId('task-host');
    fireEvent.click(screen.getByRole('button', { name: 'keep' }));
    const undo = await screen.findByRole('button', { name: RESULT_COPY.undo });
    act(() => undo.focus());
    expect(document.activeElement).toBe(undo);
    fireEvent.click(undo);
    expect(useEditorStore.getState().document!.layers.length).toBe(layers);
    expect(screen.queryByRole('button', { name: RESULT_COPY.undo })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.refineKept })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByLabelText('Ask'));
  });

  it('says the panel did not load (not an engine fault) and clears it after a later successful open', async () => {
    vi.doMock('./GeneralImageTaskHost', () => { throw new Error('Failed to fetch dynamically imported module'); });
    render(askShell(<GeneralImageTaskEntry {...base} />));
    fireEvent.click(screen.getByRole('button', { name: ENGINE_DOOR_COPY.entry }));
    expect(await screen.findByText(COPY.panelLoadFailed)).toBeTruthy();
    expect(screen.queryByText(COPY.unavailable)).toBeNull();
    expect(screen.queryByTestId('task-host')).toBeNull();

    vi.doUnmock('./GeneralImageTaskHost');
    vi.doMock('./GeneralImageTaskHost', () => ({ GeneralImageTaskHost: FakeHost }));
    fireEvent.click(screen.getByRole('button', { name: ENGINE_DOOR_COPY.entry }));
    await screen.findByTestId('task-host');
    fireEvent.click(screen.getByRole('button', { name: 'discard' }));
    await waitFor(() => expect(screen.queryByTestId('task-host')).toBeNull());
    expect(screen.getByRole('button', { name: ENGINE_DOOR_COPY.entry })).toBeTruthy();
    expect(screen.queryByText(COPY.panelLoadFailed)).toBeNull();
  });

  it('says a failed open in the thread, and Try Again opens the same request for review without sending it', async () => {
    vi.doMock('./GeneralImageTaskHost', () => { throw new Error('Failed to fetch dynamically imported module'); });
    const { container } = render(askShell(<GeneralImageTaskEntry {...base} expressRequest={{ id: 1, goal: 'Remove the sign' }} />));
    const line = await screen.findByText(COPY.panelLoadFailed);
    expect(container.querySelector('[data-ask-engine-receipt]')!.contains(line)).toBe(true);
    expect(screen.getAllByText(COPY.panelLoadFailed)).toHaveLength(1);

    const retry = screen.getByRole('button', { name: COPY.panelLoadRetry });
    act(() => retry.focus());
    fireEvent.click(retry);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.panelLoadRetry })));

    const seen = vi.fn();
    vi.doUnmock('./GeneralImageTaskHost');
    vi.doMock('./GeneralImageTaskHost', () => ({ GeneralImageTaskHost: (props: GeneralImageTaskHostProps) => { seen(props); return <FakeHost {...props} />; } }));
    fireEvent.click(screen.getByRole('button', { name: COPY.panelLoadRetry }));
    await screen.findByTestId('task-host');
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ initialGoal: 'Remove the sign', express: false }));
    expect(screen.queryByText(COPY.panelLoadFailed)).toBeNull();
  });
});
