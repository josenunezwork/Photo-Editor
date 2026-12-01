import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { ALL_CHANNELS_TARGETED } from '@/model/EditorValueTypes';
import { createHistoryState } from '@/state/history';
import type { EditorDocumentSession } from '@/state/editorStore';

import { shouldPublishCanvasSizeDuringRecovery, transientRecoveryCheckpointDisposition, transientSourceRestorationHolds } from './transientDocumentLifecycle';

function session(): EditorDocumentSession {
  const document = createBlankDocument(8, 8, 'Source');
  return {
    document, dirty: false, savedProjectName: null, viewport: { zoom: 1, panX: 0, panY: 0 }, activeLayerId: document.activeLayerId,
    selectedLayerIds: document.activeLayerId ? [document.activeLayerId] : [],
    history: createHistoryState(), layerThumbnails: {}, pendingInitialFit: false, opacityDraft: null, effectDraft: null,
    selectedEffectId: null, activeEditTarget: null, quickMaskActive: false, channelTarget: ALL_CHANNELS_TARGETED,
    lastPickedColor: null, lastPickedColorContext: null,
    compareEffectsEnabled: false, compareEffectsSplit: 0.5, compareEffectsPeek: false, effectSoloTarget: null, documentStartContext: null,
  };
}

describe('transient document lifecycle contracts', () => {
  it('requires exact session, active source tab, retained source tab, and hub parity', () => {
    const source = session();
    const base = { currentSession: source, sourceSession: source, activeTabId: 'source', sourceTabId: 'source', sourceTabPresent: true, hubOpen: false, expectedHubOpen: false, automationDocumentIsolationActive: false };
    expect(transientSourceRestorationHolds(base)).toBe(true);
    expect(transientSourceRestorationHolds({ ...base, activeTabId: 'other' })).toBe(false);
    expect(transientSourceRestorationHolds({ ...base, sourceTabPresent: false })).toBe(false);
    expect(transientSourceRestorationHolds({ ...base, hubOpen: true })).toBe(false);
    expect(transientSourceRestorationHolds({ ...base, automationDocumentIsolationActive: true })).toBe(false);
    expect(transientSourceRestorationHolds({ ...base, currentSession: { ...source, document: { ...source.document!, layers: [...source.document!.layers] } } })).toBe(false);
    expect(transientSourceRestorationHolds({ ...base, currentSession: { ...source, pendingInitialFit: true } })).toBe(false);
  });

  it('clears a checkpoint exactly only for no-release-needed or successful release', () => {
    expect(transientRecoveryCheckpointDisposition('not-required')).toBe('clear-once');
    expect(transientRecoveryCheckpointDisposition('succeeded')).toBe('clear-once');
    expect(transientRecoveryCheckpointDisposition('not-attempted')).toBe('retain');
    expect(transientRecoveryCheckpointDisposition('failed')).toBe('retain');
  });

  it('keeps DOM canvas layout active but suppresses editor-size publication during quarantine', () => {
    expect(shouldPublishCanvasSizeDuringRecovery(false)).toBe(true);
    expect(shouldPublishCanvasSizeDuringRecovery(true)).toBe(false);
  });
});
