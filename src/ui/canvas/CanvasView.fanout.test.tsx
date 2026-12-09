// @vitest-environment jsdom
/**
 * A Properties slider drag publishes a transient (negative-revision) document on every tick.
 * The canvas's active-tab sync must not republish the tab list for such a tick (that commit
 * re-rendered the tab strip and, through the canvas actions view, every view reader), but
 * must still follow the unsaved mark, the commit, Undo and a cancel.
 */
import { act, cleanup, render } from '@testing-library/react';
import { useCallback } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { EffectDraftToken } from '@/state/effectDraft';
import { useEditorStore } from '@/state/editorStore';

import { CanvasActionsProvider, useCanvasActionsRegistry } from './CanvasActionsContext';
import { useActiveDocumentTabSync } from './hooks/useActiveDocumentTabSync';
import { useAgentCanvasGateway, type AgentCanvasGatewayCommands } from './hooks/useAgentCanvasGateway';

const TAB_ID = 'tab-fanout';
const TICKS = 20;
const store = () => useEditorStore.getState();
const tabs = () => useDocumentTabsStore.getState();
const counts = { tabPublishes: 0, viewPublishes: 0 };

// The same facades CanvasView hands the sync: every read goes to the tabs store at call time.
const activeDocumentTabIdRef = { get current() { return tabs().activeTabId ?? TAB_ID; } };
const documentTabsRef = { get current() { return tabs().tabs; } };
const tabTransitionRef = { get current() { return tabs().transitioning; } };

function CanvasTabSync() {
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const history = useEditorStore((state) => state.history);
  const savedProjectName = useEditorStore((state) => state.savedProjectName);
  const documentTabs = useDocumentTabsStore((state) => state.tabs);
  const documentTabsBusy = useDocumentTabsStore((state) => state.busy);
  const registry = useCanvasActionsRegistry();
  const commitDocumentTabState = useCallback((next: DocumentTabSession[], activeTabId = activeDocumentTabIdRef.current) => {
    counts.tabPublishes += 1;
    tabs().publish(next, activeTabId);
  }, []);
  const publishView = useCallback(() => {
    counts.viewPublishes += 1;
    registry.publishActionsView();
  }, [registry]);
  useActiveDocumentTabSync({
    document, dirty, history, savedProjectName,
    activeDocumentTabIdRef, documentTabsRef, tabTransitionRef, commitDocumentTabState,
  });
  useAgentCanvasGateway({
    activeDocumentTabId: TAB_ID,
    commands: {} as unknown as AgentCanvasGatewayCommands,
    documentTabs,
    documentTabsBusy,
    creativeStudioRendererGeneration: 1,
    register: registry.setActions,
    publishView,
    renderPrecision: 'uint8',
  });
  return null;
}

function resetCounts() { counts.tabPublishes = 0; counts.viewPublishes = 0; }
const activeTab = () => tabs().tabs.find((tab) => tab.id === TAB_ID)!;

beforeEach(() => {
  store().setDocument(null);
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false });
  tabs().initialize(createEmptyDocumentTab(TAB_ID));
  resetCounts();
});

afterEach(() => {
  const draft = store().effectDraft;
  if (draft?.phase === 'conflict') store().keepEffectDraftCurrentState(draft.token);
  else if (draft) store().cancelEffectParamChange(draft.token);
  cleanup();
  store().setDocument(null);
});

function openExposure(options: { clean: boolean }) {
  render(<CanvasActionsProvider><CanvasTabSync /></CanvasActionsProvider>);
  act(() => {
    store().newDocument(40, 30, 'transparent');
    store().addEffectToActiveLayer('exposure');
    store().clearHistory();
    if (options.clean) store().markDocumentSaved();
  });
  const document = store().document!;
  const layerId = document.activeLayerId!;
  const nodeId = document.layers.find((layer) => layer.id === layerId)!.effects[0]!.id;
  expect(activeTab().session?.document).toBe(document);
  expect(activeTab().dirty).toBe(!options.clean);
  resetCounts();
  const begun = store().beginEffectParamChange(layerId, nodeId, 'param');
  if (begun.status !== 'started') throw new Error('Expected an effect draft');
  return { before: document, token: begun.token };
}

function tick(token: EffectDraftToken, value: number) {
  act(() => { expect(store().previewEffectParam(token, 'exposure', value).status).toBe('previewed'); });
}

describe('canvas tab sync during a Properties slider drag', () => {
  it('does not republish the tab list or the canvas view on a drag tick, then follows the commit and Undo', () => {
    const { before, token } = openExposure({ clean: false });
    for (let index = 1; index <= TICKS; index += 1) tick(token, index / 10);
    expect(store().document!.revision).toBeLessThan(0);
    expect(counts.tabPublishes).toBe(0);
    expect(counts.viewPublishes).toBe(0);
    expect(activeTab().session?.document).toBe(before);

    act(() => { expect(store().commitEffectParamChange(token).status).toBe('committed'); });
    expect(store().document!.revision).toBeGreaterThan(0);
    expect(counts.tabPublishes).toBe(1);
    expect(counts.viewPublishes).toBe(1);
    expect(activeTab().session?.document).toBe(store().document);

    act(() => { store().undo(); });
    expect(activeTab().session?.document).toBe(store().document);
    expect(counts.tabPublishes).toBe(2);
  });

  it('shows the unsaved mark once the drag on a saved document commits', () => {
    const { token } = openExposure({ clean: true });
    for (let index = 1; index <= TICKS; index += 1) tick(token, index / 10);
    // A preview tick does not mark the document unsaved, so the tab has nothing new to show.
    expect(store().dirty).toBe(false);
    expect(activeTab().dirty).toBe(false);
    expect(counts.tabPublishes).toBe(0);
    act(() => { expect(store().commitEffectParamChange(token).status).toBe('committed'); });
    expect(activeTab().dirty).toBe(true);
    expect(counts.tabPublishes).toBe(1);
  });

  it('leaves the tab on the pre-drag document after a cancelled drag', () => {
    const { before, token } = openExposure({ clean: false });
    for (let index = 1; index <= TICKS; index += 1) tick(token, index / 10);
    act(() => { store().cancelEffectParamChange(token); });
    expect(store().document!.layers.flatMap((layer) => layer.effects)[0]!.params.exposure).toBe(0);
    expect(activeTab().session?.document).toBe(store().document);
    expect(activeTab().session?.document).toBe(before);
  });
});
