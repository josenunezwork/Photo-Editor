// @vitest-environment jsdom
import { Profiler, type ReactNode } from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { AskAreaComposerTools } from './area/AskAreaComposerBar';
import { AskDocumentWorkspace } from './host/AskDocumentWorkspace';
import { useAskStarterThumbnails } from './host/useAskStarterThumbnails';

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => null }));

const store = () => useEditorStore.getState();
afterEach(() => {
  cleanup();
  const draft = store().effectDraft;
  if (draft?.phase === 'conflict') store().keepEffectDraftCurrentState(draft.token);
  else if (draft) store().cancelEffectParamChange(draft.token);
  act(() => store().setDocument(null));
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
});

/** Opens a photo with one Gaussian blur and starts a Properties slider drag on it. */
function startSliderDrag() {
  act(() => {
    store().setDocument(createBlankDocument(20, 20));
    store().addEffectToActiveLayer('gaussian-blur');
  });
  const layerId = store().activeLayerId!;
  const nodeId = store().document!.layers[0]!.effects[0]!.id;
  const draft = store().beginEffectParamChange(layerId, nodeId, 'param');
  if (draft.status !== 'started') throw new Error('Expected draft');
  return draft.token;
}

function dragTicks(token: Parameters<ReturnType<typeof store>['previewEffectParam']>[0], ticks: number) {
  for (let tick = 1; tick <= ticks; tick += 1) {
    act(() => { expect(store().previewEffectParam(token, 'stdDevX', tick).status).toBe('previewed'); });
  }
}

function counted(id: string, renders: Map<string, number>, children: ReactNode) {
  return <Profiler id={id} onRender={() => { renders.set(id, (renders.get(id) ?? 0) + 1); }}>{children}</Profiler>;
}

describe('Ask hosts do not re-render on Properties slider ticks', () => {
  it('holds the starter-thumbnail key through a drag and re-keys once on commit', () => {
    const token = startSliderDrag();
    let renders = 0;
    renderHook(() => {
      renders += 1;
      return useAskStarterThumbnails({ active: false, startersVisible: false, area: false, measuredEnhance: null, session: null });
    });
    const atStart = renders;
    dragTicks(token, 20);
    expect(store().document!.layers[0]!.effects[0]!.params.stdDevX).toBe(20);
    expect(renders - atStart).toBe(0);
    act(() => { expect(store().commitEffectParamChange(token).status).toBe('committed'); });
    expect(renders - atStart).toBeGreaterThan(0);
  });

  it('keeps the area tools still during a drag and shows the committed photo after it', () => {
    const token = startSliderDrag();
    const renders = new Map<string, number>();
    render(counted('tools', renders, <AskAreaComposerTools />));
    const atStart = renders.get('tools') ?? 0;
    dragTicks(token, 20);
    expect((renders.get('tools') ?? 0) - atStart).toBe(0);
    act(() => { store().commitEffectParamChange(token); });
    expect((renders.get('tools') ?? 0) - atStart).toBe(1);
  });

  it('re-renders the document workspace for a new photo, not for a republished tab list', () => {
    act(() => store().setDocument(createBlankDocument(20, 20, 'A')));
    const tabFor = (id: string, document: NonNullable<ReturnType<typeof store>['document']>) => ({
      ...createEmptyDocumentTab(id), kind: 'document' as const, title: document.name,
      session: { ...store().captureDocumentSession(), document },
    });
    act(() => useDocumentTabsStore.setState({ tabs: [tabFor('tab-a', store().document!)], activeTabId: 'tab-a' }));
    let renders = 0;
    render(<AskDocumentWorkspace>{() => { renders += 1; return null; }}</AskDocumentWorkspace>);
    const atStart = renders;
    // The tab list is republished on every edit, slider ticks included: same photos, new array.
    for (let tick = 0; tick < 10; tick += 1) {
      act(() => useDocumentTabsStore.setState(state => ({ tabs: state.tabs.map(tab => ({ ...tab })) })));
    }
    expect(renders - atStart).toBe(0);
    act(() => useDocumentTabsStore.setState(state => ({ tabs: [...state.tabs, tabFor('tab-b', createBlankDocument(8, 8, 'B'))] })));
    expect(renders - atStart).toBe(1);
  });
});
