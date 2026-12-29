import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { ALL_CHANNELS_TARGETED } from '@/model/EditorValueTypes';
import { createHistoryState } from '@/state/history';
import type { EditorDocumentSession } from '@/state/editorStore';

import {
  liveSessionIsTransientDocument,
  shouldPublishCanvasSizeDuringRecovery,
  sourceDocumentDraftBlocksTransientDocument,
  sourceRasterEditSessionBlocksTransientDocument,
  transientRecoveryCheckpointDisposition,
  transientSourceRestorationHolds,
} from './transientDocumentLifecycle';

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

  it('blocks opening a transient document while the source has an active raster edit session', () => {
    expect(sourceRasterEditSessionBlocksTransientDocument(null, null, null)).toBe(false);
    expect(sourceRasterEditSessionBlocksTransientDocument({ layerId: 'source-layer' }, null, null)).toBe(true);
    expect(sourceRasterEditSessionBlocksTransientDocument(null, { layerId: 'source-layer' }, null)).toBe(true);
    expect(sourceRasterEditSessionBlocksTransientDocument(null, null, { layerId: 'source-layer' })).toBe(true);
  });

  it('blocks source move, transform, opacity, and effect drafts before a transient tab can open', () => {
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: false, opacityDraft: false, effectDraft: false })).toBe(false);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: true, transform: false, opacityDraft: false, effectDraft: false })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: true, opacityDraft: false, effectDraft: false })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: false, opacityDraft: true, effectDraft: false })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ move: false, transform: false, opacityDraft: false, effectDraft: true })).toBe(true);
  });

  it('does not hold the recovery copy back while text is open, only what changes the photo', () => {
    const none = { move: false, transform: false, opacityDraft: false, effectDraft: false };
    expect(sourceDocumentDraftBlocksTransientDocument({ ...none, openText: true })).toBe(true);
    expect(sourceDocumentDraftBlocksTransientDocument({ ...none, openText: true }, true)).toBe(false);
    expect(sourceDocumentDraftBlocksTransientDocument({ ...none, openText: true, move: true }, true)).toBe(true);
  });

  it('routes Creative Studio capture through the same complete source-edit fence', () => {
    const source = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
    const start = source.indexOf('const readCreativeStudioEnvironment');
    const end = source.indexOf('const createCreativeStudioReview', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(source.slice(start, end)).toContain('sourceDocumentEditIsActive()');
  });

  it('never disposes a mismatched live source session while tearing down transient resources', () => {
    expect(liveSessionIsTransientDocument('transient', 'transient')).toBe(true);
    expect(liveSessionIsTransientDocument('source', 'transient')).toBe(false);
    expect(liveSessionIsTransientDocument(null, 'transient')).toBe(false);
  });
});
