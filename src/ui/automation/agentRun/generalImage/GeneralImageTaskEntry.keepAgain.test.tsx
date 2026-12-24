// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImagePublication } from '@/lib/automation/generalImage/types';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { ENGINE_DOOR_COPY } from './engineDoorCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';
import type { GeneralImageKeepAgain } from './generalImageKeepAgainCanvas';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import type { GeneralImageTaskHostProps } from './GeneralImageTaskHost';
import { GeneralImageTaskEntry } from './GeneralImageTaskEntry';

const connection = vi.hoisted(() => ({ phase: 'checking', worker: null }));
vi.mock('./generalImageConnection', () => ({ generalImageConnection: {
  get: () => connection, subscribe: () => () => undefined, reconnect: vi.fn(), disconnect: vi.fn(),
} }));
const keep = vi.hoisted(() => ({ again: null as unknown }));
vi.mock('./GeneralImageTaskHost', () => ({
  GeneralImageTaskHost: ({ onComplete, onClose }: GeneralImageTaskHostProps) => <><button type="button" onClick={() => onClose()}>close task</button><button type="button" onClick={() => {
    const history = useEditorStore.getState().history;
    const before = { undo: [...history.undoStack], redo: [...history.redoStack] };
    useEditorStore.getState().addLayer({ name: 'Engine result' });
    onComplete?.({ outcome: 'kept', before, layerId: useEditorStore.getState().activeLayerId!, keepAgain: keep.again as GeneralImageKeepAgain });
  }}>keep</button></>,
}));

afterEach(() => { cleanup(); useEditorStore.getState().clearHistory(); generalImageSessionSetup.clear(); });

const history = () => useEditorStore.getState().history;
const layers = () => useEditorStore.getState().document!.layers.length;
const keepAgainButton = () => screen.queryByRole('button', { name: COPY.keepAgain });
const undoButton = () => screen.getByRole('button', { name: RESULT_COPY.undo });
/** Undo and Keep Again swap in one place; each is held for a moment after the swap, so a deliberate press waits. */
const settled = (button: () => HTMLElement | null) => waitFor(() => expect(button()?.getAttribute('aria-disabled')).toBeNull(), { timeout: 5_000 });

function handle(publish = async (): Promise<GeneralImagePublication> => {
  useEditorStore.getState().addLayer({ name: 'Engine result' });
  const document = useEditorStore.getState().document!;
  return { status: 'published', historyEntryId: 'again', layerId: document.activeLayerId!, form: 'replacement',
    binding: { documentId: document.id, revision: document.revision, generation: 1 }, sourceKey: null };
}) {
  let available = true;
  const again = { documentId: useEditorStore.getState().document!.id, layerId: () => '', available: () => available, publish: vi.fn(publish) };
  return { again, lose: () => { available = false; } };
}

async function kept(publish?: () => Promise<GeneralImagePublication>) {
  useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') });
  const made = handle(publish);
  keep.again = made.again;
  const onKept = vi.fn();
  const entry = (undoAnswered: boolean) => <section data-creative-partner-host="true"><div data-ask-conversation-scroll="true" /><div data-ask-engine-receipt="true" /><textarea data-ask-composer="true" aria-label="Ask" />
    <GeneralImageTaskEntry initialGoal="Draft words" actions={null} projectId={null} projects={[]} onKept={onKept} undoAnswered={undoAnswered} /></section>;
  const view = render(entry(false));
  fireEvent.click(screen.getByRole('button', { name: ENGINE_DOOR_COPY.entry }));
  fireEvent.click(await screen.findByRole('button', { name: 'keep' }));
  await waitFor(() => expect(undoButton()).toBeTruthy());
  return { ...made, onKept, answer: () => view.rerender(entry(true)) };
}

describe('Keep Again beside an undone engine result', () => {
  it('puts the result back as one History command after each Undo, with Undo offered again', async () => {
    const { again, onKept } = await kept();
    expect(keepAgainButton()).toBeNull();
    const withResult = layers();
    for (let round = 1; round <= 2; round += 1) {
      await settled(undoButton);
      fireEvent.click(undoButton());
      expect(layers()).toBe(withResult - 1);
      expect(screen.getByRole('status').textContent).toContain(COPY.keptUndone);
      // The second click of a double click on Undo does not keep the result again.
      fireEvent.click(keepAgainButton()!);
      expect(again.publish).toHaveBeenCalledTimes(round - 1);
      expect(layers()).toBe(withResult - 1);
      await settled(keepAgainButton);
      fireEvent.click(keepAgainButton()!);
      await waitFor(() => expect(undoButton()).toBeTruthy());
      expect(again.publish).toHaveBeenCalledTimes(round);
      expect(layers()).toBe(withResult);
      expect(history().undoStack).toHaveLength(1);
      expect(keepAgainButton()).toBeNull();
      expect(document.activeElement).toBe(screen.getByLabelText('Ask'));
      // The host records the Keep, but nothing typed since is cleared for it.
      expect(onKept).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: 'kept', again: true, layerId: useEditorStore.getState().activeLayerId }));
    }
    expect(onKept.mock.calls[0]![0]).not.toHaveProperty('again');
  });

  it('is still there after another edit took Redo away, and goes while Redo has the result on the photo', async () => {
    await kept();
    fireEvent.click(undoButton());
    act(() => useEditorStore.getState().redo());
    expect(keepAgainButton()).toBeNull();
    act(() => useEditorStore.getState().undo());
    expect(keepAgainButton()).toBeTruthy();
    act(() => { useEditorStore.getState().addLayer({ name: 'Other edit' }); });
    expect(history().redoStack).toHaveLength(0);
    expect(keepAgainButton()).toBeTruthy();
  });

  it('leaves Redo alone to a thread that answered the Undo, and stands in once that Redo is gone', async () => {
    const { answer } = await kept();
    fireEvent.click(undoButton());
    answer();
    expect(keepAgainButton()).toBeNull();
    act(() => { useEditorStore.getState().addLayer({ name: 'Other edit' }); });
    expect(keepAgainButton()).toBeTruthy();
    // The thread has said "Undone." already.
    expect(screen.queryByText(COPY.keptUndone)).toBeNull();
  });

  it.each([false, true])('never says the photo is as it was once a Keep Again is unconfirmed (thread answered: %s)', async answered => {
    const made = await kept(async () => { made.lose(); return { status: 'uncertain' }; });
    fireEvent.click(undoButton());
    if (answered) {
      made.answer();
      act(() => { useEditorStore.getState().addLayer({ name: 'Other edit' }); });
    }
    await settled(keepAgainButton);
    fireEvent.click(keepAgainButton()!);
    expect(await screen.findByText(COPY.keepAgainUnconfirmed)).toBeTruthy();
    expect(screen.queryByText(COPY.keptUndone, { exact: false })).toBeNull();
    expect(keepAgainButton()).toBeNull();
  });

  it('drops the held result when the task is closed', async () => {
    await kept();
    fireEvent.click(screen.getByRole('button', { name: COPY.refineKept }));
    fireEvent.click(await screen.findByRole('button', { name: 'close task' }));
    fireEvent.click(undoButton());
    expect(screen.getByRole('status').textContent).toContain(COPY.keptUndone);
    expect(keepAgainButton()).toBeNull();
  });

  it('says why nothing was kept, and is not offered on another photo or after an unconfirmed Keep', async () => {
    const { lose } = await kept(async () => ({ status: 'stale' }));
    fireEvent.click(undoButton());
    await settled(keepAgainButton);
    fireEvent.click(keepAgainButton()!);
    expect(await screen.findByText(COPY.keepAgainChanged)).toBeTruthy();
    expect(keepAgainButton()).toBeTruthy();
    const photo = useEditorStore.getState().document;
    act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Another') }));
    expect(keepAgainButton()).toBeNull();
    lose();
    act(() => useEditorStore.setState({ document: photo }));
    expect(keepAgainButton()).toBeNull();
  });
});
