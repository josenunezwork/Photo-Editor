import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createFullSelection } from '@/model/Selection';

import { commandPublishedForDocument, useEditorStore, type LayerResourceBridge } from './editorStore';
import { createHistoryState } from './history';

describe('executeCommand publication recovery', () => {
  beforeEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Publication source'));
  });

  it('refuses a completed command when its exact predecessor was replaced at the same revision', () => {
    const before = useEditorStore.getState().document!;
    const plannedAfter = { ...before, layers: before.layers.map((layer, index) => index === 0 ? { ...layer, opacity: 0.4 } : layer) };
    const replacement = { ...before, layers: [...before.layers] };
    useEditorStore.getState().setDocument(replacement);
    const historyBefore = useEditorStore.getState().history;
    expect(useEditorStore.getState().commitDocumentChange('Exact predecessor fence', before, plannedAfter)).toBeNull();
    expect(useEditorStore.getState().document).toBe(replacement);
    expect(useEditorStore.getState().history).toBe(historyBefore);
  });

  it('publishes one command and its exact witness when a subscriber throws after document publication', () => {
    const retiredDispose = vi.fn();
    const retired = { label: 'Retired redo', do: () => undefined, undo: () => undefined, dispose: retiredDispose };
    useEditorStore.setState({ history: { ...createHistoryState(), redoStack: [retired] } });
    let thrown = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!thrown && state.document !== previous.document) {
        thrown = true;
        throw new Error('subscriber failed after document publication');
      }
    });

    expect(() => useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Atomic selection')).not.toThrow();
    unsubscribe();

    const state = useEditorStore.getState();
    const command = state.history.undoStack[0];
    expect(state.history.undoStack).toHaveLength(1);
    expect(command?.label).toBe('Atomic selection');
    expect(state.history.redoStack).toEqual([]);
    expect(commandPublishedForDocument(state.document)).toBe(command);
    expect(retiredDispose).toHaveBeenCalledOnce();
  });

  it('keeps the nested-mutation fence when a subscriber catches its rejected follow-up', () => {
    let nestedError: unknown = null;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.document !== previous.document) {
        try {
          useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Rejected nested selection');
        } catch (error) {
          nestedError = error;
        }
      }
    });

    useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Outer selection');
    unsubscribe();

    expect(nestedError).toBeInstanceOf(Error);
    expect((nestedError as Error).message).toContain('undo or redo transition');
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Outer selection']);
  });

  it('recovers the outer command when a subscriber propagates a rejected nested mutation', () => {
    let attempted = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!attempted && state.document !== previous.document) {
        attempted = true;
        useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Rejected nested selection');
      }
    });

    expect(() => useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Outer selection')).not.toThrow();
    unsubscribe();

    const state = useEditorStore.getState();
    expect(attempted).toBe(true);
    expect(state.history.undoStack.map((command) => command.label)).toEqual(['Outer selection']);
    expect(commandPublishedForDocument(state.document)).toBe(state.history.undoStack[0]);
  });

  it('does not turn a direct state substitution into a command witness', () => {
    let substituted = false;
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (!substituted && state.document !== previous.document && state.document) {
        substituted = true;
        useEditorStore.setState({ document: { ...state.document } });
        throw new Error('subscriber substituted the published document');
      }
    });

    expect(() => useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Substituted selection')).toThrow('subscriber substituted');
    unsubscribe();

    const state = useEditorStore.getState();
    expect(substituted).toBe(true);
    expect(state.history.undoStack).toEqual([]);
    expect(commandPublishedForDocument(state.document)).toBeNull();

    // The failed attempt's local evidence is cleared in finally: a later
    // official publisher starts a fresh history transaction and witness.
    useEditorStore.getState().setSelectionDirect(null, 'Cleanup selection');
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Cleanup selection']);
    expect(commandPublishedForDocument(useEditorStore.getState().document)).toBe(useEditorStore.getState().history.undoStack[0]);
  });

  it('leaves document and history untouched when a command fails before publication', () => {
    const before = useEditorStore.getState().document;
    const bridge = {
      createLayer: () => { throw new Error('resource allocation failed'); },
      disposeLayer: () => undefined,
    } as unknown as LayerResourceBridge;
    useEditorStore.getState().setResourceBridge(bridge);

    expect(() => useEditorStore.getState().addLayer()).toThrow('resource allocation failed');

    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toEqual([]);
    expect(commandPublishedForDocument(useEditorStore.getState().document)).toBeNull();
  });

  it('does not let an undo-restored prior witness satisfy a later failed invocation', () => {
    useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'First selection');
    const firstDocument = useEditorStore.getState().document;
    const firstCommand = useEditorStore.getState().history.undoStack[0];
    useEditorStore.getState().undo();
    useEditorStore.getState().redo();

    const bridge = {
      createLayer: () => { throw new Error('second resource allocation failed'); },
      disposeLayer: () => undefined,
    } as unknown as LayerResourceBridge;
    useEditorStore.getState().setResourceBridge(bridge);

    expect(useEditorStore.getState().document).toBe(firstDocument);
    expect(commandPublishedForDocument(firstDocument)).toBe(firstCommand);
    expect(() => useEditorStore.getState().addLayer()).toThrow('second resource allocation failed');
    expect(useEditorStore.getState().document).toBe(firstDocument);
    expect(useEditorStore.getState().history.undoStack).toEqual([firstCommand]);
    expect(commandPublishedForDocument(useEditorStore.getState().document)).toBe(firstCommand);
  });
});
