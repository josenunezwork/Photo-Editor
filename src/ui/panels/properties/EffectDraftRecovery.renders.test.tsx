// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { EFFECT_DRAFT_COPY } from '@/lib/effect/effectDraftCopy';
import { PANEL_DOCK_PANEL_LABELS } from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { EffectDraftRecovery } from './EffectDraftRecovery';

beforeEach(() => vi.stubGlobal('PointerEvent', class extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
}));
afterEach(() => {
  cleanup();
  const store = useEditorStore.getState();
  if (store.effectDraft?.phase === 'conflict') store.keepEffectDraftCurrentState(store.effectDraft.token);
  else if (store.effectDraft) store.cancelEffectParamChange(store.effectDraft.token);
  vi.unstubAllGlobals();
});

function startDraft() {
  const store = useEditorStore.getState;
  store().setDocument(createBlankDocument(20, 20, 'Recovery renders'));
  const layerId = store().document!.activeLayerId!;
  store().setActiveLayer(layerId);
  store().addEffectToActiveLayer('brightness-contrast');
  const effect = store().document!.layers.find((layer) => layer.id === layerId)!.effects[0]!;
  const begun = store().beginEffectParamChange(layerId, effect.id);
  if (begun.status !== 'started') throw new Error('Expected an effect draft.');
  return { layerId, token: begun.token };
}

describe('EffectDraftRecovery render cost', () => {
  it('does not re-render on active preview ticks and shows the conflict at once', () => {
    const { layerId, token } = startDraft();
    let commits = 0;
    render(<Profiler id="recovery" onRender={() => { commits += 1; }}><EffectDraftRecovery /></Profiler>);
    expect(screen.getByText(EFFECT_DRAFT_COPY.activeTitle)).toBeTruthy();
    const afterMount = commits;
    const drafts = new Set<unknown>();
    for (let tick = 1; tick <= 20; tick += 1) {
      act(() => { expect(useEditorStore.getState().previewEffectParam(token, 'brightness', tick / 40).status).toBe('previewed'); });
      drafts.add(useEditorStore.getState().effectDraft);
    }
    // Each tick republished the draft object, yet the section did not commit.
    expect(drafts.size).toBe(20);
    expect(commits - afterMount).toBe(0);
    expect(screen.getByText(EFFECT_DRAFT_COPY.activeTitle)).toBeTruthy();

    act(() => { useEditorStore.getState().setLayerName(layerId, 'Foreign rename'); });
    expect(useEditorStore.getState().effectDraft?.phase).toBe('conflict');
    expect(screen.getByText(EFFECT_DRAFT_COPY.conflictTitle)).toBeTruthy();
    expect(screen.getByRole('button', { name: EFFECT_DRAFT_COPY.keep })).toBeTruthy();
  });
});

describe('EffectDraftRecovery during a gesture', () => {
  const title = () => screen.queryByText(EFFECT_DRAFT_COPY.activeTitle);
  const nextTask = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 5); }));

  it('stays out of the way while the pointer is down and never appears for a drag that commits', async () => {
    render(<EffectDraftRecovery />);
    fireEvent.pointerDown(document.body, { button: 0, pointerId: 1 });
    let token!: ReturnType<typeof startDraft>['token'];
    act(() => { token = startDraft().token; });
    expect(title()).toBeNull();
    fireEvent.pointerUp(document.body, { button: 0, pointerId: 1 });
    act(() => { useEditorStore.getState().commitEffectParamChange(token); });
    await nextTask();
    expect(title()).toBeNull();
  });

  it('offers a change that outlives its gesture, and keeps it while its own buttons are pressed', async () => {
    render(<EffectDraftRecovery />);
    fireEvent.pointerDown(document.body, { button: 0, pointerId: 1 });
    act(() => { startDraft(); });
    expect(title()).toBeNull();
    fireEvent.pointerUp(document.body, { button: 0, pointerId: 1 });
    await nextTask();
    expect(title()).toBeTruthy();
    const cancel = screen.getByRole('button', { name: EFFECT_DRAFT_COPY.cancel });
    fireEvent.pointerDown(cancel, { button: 0, pointerId: 1 });
    expect(cancel.isConnected).toBe(true);
    fireEvent.click(cancel);
    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(title()).toBeNull();
  });

  it('shows a conflict at once even with the pointer down', () => {
    render(<EffectDraftRecovery />);
    fireEvent.pointerDown(document.body, { button: 0, pointerId: 1 });
    let layerId = '';
    act(() => { layerId = startDraft().layerId; });
    act(() => { useEditorStore.getState().setLayerName(layerId, 'Foreign rename'); });
    expect(screen.getByRole('button', { name: EFFECT_DRAFT_COPY.keep })).toBeTruthy();
  });
});

describe('EffectDraftRecovery copy', () => {
  it('uses plain words, names the dock panel label, and stays within two sentences', () => {
    const panel = PANEL_DOCK_PANEL_LABELS.properties;
    for (const [key, value] of Object.entries(EFFECT_DRAFT_COPY)) {
      expect(value, key).not.toMatch(/settled|context|Properties/);
      expect(value.split(/(?<=[.!?])\s+/).length, key).toBeLessThanOrEqual(2);
    }
    expect(EFFECT_DRAFT_COPY.conflictAnnouncement).toContain(panel);
    expect(EFFECT_DRAFT_COPY.refused).toContain(panel);
    expect(EFFECT_DRAFT_COPY.blocked).toContain(panel);
    expect(EFFECT_DRAFT_COPY.conflictBody).toContain('Keep Current State');
    expect(EFFECT_DRAFT_COPY.conflictBody).toContain('Save Project As keeps a separate copy');
  });
});
