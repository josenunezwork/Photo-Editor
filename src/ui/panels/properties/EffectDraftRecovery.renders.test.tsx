// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { EFFECT_DRAFT_COPY } from '@/lib/effect/effectDraftCopy';
import { PANEL_DOCK_PANEL_LABELS } from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { EffectDraftRecovery } from './EffectDraftRecovery';

afterEach(() => cleanup());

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
