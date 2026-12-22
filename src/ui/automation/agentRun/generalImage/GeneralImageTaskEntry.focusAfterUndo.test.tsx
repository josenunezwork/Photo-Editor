// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageTaskHostProps } from './GeneralImageTaskHost';
import { useEditorStore } from '@/state/editorStore';
import { GeneralImageTaskEntry } from './GeneralImageTaskEntry';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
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
