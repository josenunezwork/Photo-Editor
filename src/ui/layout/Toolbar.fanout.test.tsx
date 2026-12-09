// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { Profiler, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { ToolOptionsBar } from './ToolOptionsBar';
import { Toolbar } from './Toolbar';

const store = () => useEditorStore.getState();

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  const draft = store().effectDraft;
  if (draft?.phase === 'conflict') store().keepEffectDraftCurrentState(draft.token);
  else if (draft) store().cancelEffectParamChange(draft.token);
  act(() => store().setDocument(null));
});

function openWithBlur() {
  act(() => {
    store().setDocument(createBlankDocument(20, 20));
    store().addEffectToActiveLayer('gaussian-blur');
  });
  const layerId = store().activeLayerId!;
  const nodeId = store().document!.layers[0]!.effects[0]!.id;
  return { layerId, nodeId };
}

function beginDraft(layerId: string, nodeId: string, kind: 'param' | 'opacity' = 'param') {
  const draft = store().beginEffectParamChange(layerId, nodeId, kind);
  if (draft.status !== 'started') throw new Error('Expected draft');
  return draft.token;
}

/** Counts React commits inside the given surface (a Profiler fires once per commit that renders any of it). */
function mountCounted(node: ReactNode) {
  const counter = { commits: 0 };
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <Profiler id="surface" onRender={() => { counter.commits += 1; }}>{node}</Profiler>
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
  return counter;
}

describe.each([
  ['Toolbar', () => <Toolbar />],
  ['ToolOptionsBar', () => <ToolOptionsBar />],
])('%s does not re-render on Properties slider ticks', (_name, element) => {
  it('stays still through 20 param ticks and 10 opacity ticks, then re-renders on commit', () => {
    const { layerId, nodeId } = openWithBlur();
    const counter = mountCounted(element());
    expect(counter.commits).toBeGreaterThan(0);

    const start = counter.commits;
    const token = beginDraft(layerId, nodeId);
    for (let tick = 1; tick <= 20; tick += 1) {
      act(() => { expect(store().previewEffectParam(token, 'stdDevX', tick).status).toBe('previewed'); });
    }
    expect(store().document!.layers[0]!.effects[0]!.params.stdDevX).toBe(20);
    expect(counter.commits - start).toBe(0);

    act(() => { expect(store().commitEffectParamChange(token).status).toBe('committed'); });
    const afterCommit = counter.commits;
    expect(afterCommit - start).toBeGreaterThanOrEqual(1);

    const committed = store().document;
    const opacity = beginDraft(layerId, nodeId, 'opacity');
    for (let tick = 1; tick <= 10; tick += 1) {
      act(() => { store().previewEffectOpacity(opacity, tick / 20); });
    }
    expect(counter.commits - afterCommit).toBe(0);
    // Cancel hands back the committed document itself, so the surface was never out of date.
    act(() => { store().cancelEffectParamChange(opacity); });
    expect(store().document).toBe(committed);
    expect(counter.commits - afterCommit).toBe(0);
  });

  it('still re-renders on a real layer change, such as locking the active layer', () => {
    const { layerId } = openWithBlur();
    const counter = mountCounted(element());
    const start = counter.commits;
    act(() => { store().setLayerLocked(layerId, true); });
    expect(store().document!.layers[0]!.locked).toBe(true);
    expect(counter.commits - start).toBeGreaterThanOrEqual(1);
  });
});
