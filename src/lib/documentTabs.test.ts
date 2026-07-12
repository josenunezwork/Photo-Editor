import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createHistoryState, type HistoryState } from '@/state/history';
import type { EditorDocumentSession } from '@/state/editorStore';
import {
  MAX_DOCUMENT_TAB_SESSION_BYTES,
  MAX_DOCUMENT_TABS,
  MAX_DOCUMENT_TABS_SESSION_BYTES,
  canAddDocumentTab,
  createEmptyDocumentTab,
  documentTabSessionCapacityError,
  documentTabTitle,
  documentTabsMemoryBytes,
  estimateDocumentSessionBytes,
  nextDocumentTabIdAfterClose,
} from './documentTabs';

function session(history: HistoryState = createHistoryState()): EditorDocumentSession {
  const layer = createRasterLayer({ name: 'Pixels', width: 10, height: 5, hasMask: true });
  const document = createDocument({ name: 'Live', width: 10, height: 5, layers: [layer] });

  return {
    document,
    dirty: true,
    savedProjectName: null,
    viewport: { zoom: 2, panX: 3, panY: 4 },
    activeLayerId: layer.id,
    history,
    layerThumbnails: {},
    pendingInitialFit: false,
    opacityDraft: null,
    effectDraft: null,
    selectedEffectId: null,
    activeEditTarget: { kind: 'layer', layerId: layer.id },
    lastPickedColor: null,
    lastPickedColorContext: null,
    compareEffectsEnabled: false,
    compareEffectsSplit: 0.5,
    compareEffectsPeek: false,
    effectSoloTarget: null,
    documentStartContext: null,
  };
}

describe('document tabs', () => {
  it('creates a truthful no-document workspace tab', () => {
    expect(createEmptyDocumentTab('tab-1')).toEqual({
      id: 'tab-1', title: 'No document', kind: 'empty', dirty: false, memoryBytes: 0, session: null,
    });
  });

  it('prefers the document title and falls back to a native project name', () => {
    expect(documentTabTitle('Retouched portrait', 'portrait.gimpshop')).toBe('Retouched portrait');
    expect(documentTabTitle(' ', 'portrait.gimpshop')).toBe('portrait');
    expect(documentTabTitle(null, null)).toBe('Untitled');
  });

  it('estimates live float textures, masks, selections, and retained history', () => {
    const history = { ...createHistoryState(), estimatedMemoryBytes: 123 };
    const live = session(history);
    expect(estimateDocumentSessionBytes(live)).toBe(10 * 5 * 8 + 10 * 5 * 4 + 123);
  });

  it('counts dummy source textures retained by masked non-raster layers', () => {
    const raster = createRasterLayer({ name: 'Pixels', width: 10, height: 5 });
    const group = createGroupLayer({ name: 'Masked group', width: 10, height: 5, hasMask: true });
    const adjustment = {
      ...createAdjustmentLayer({ name: 'Masked adjustment', width: 10, height: 5, effects: [] }),
      hasMask: true,
    };
    const document = createDocument({
      name: 'Masked owners',
      width: 10,
      height: 5,
      layers: [raster, group, adjustment],
      activeLayerId: adjustment.id,
    });
    const live = {
      ...session(),
      document,
      activeLayerId: adjustment.id,
    };

    // Raster source: 8 B/px. Each masked non-raster owns an 8 B/px dummy
    // source plus its 4 B/px mask in the shared ResourceManager entry.
    expect(estimateDocumentSessionBytes(live)).toBe(10 * 5 * (8 + 12 + 12));
  });

  it('enforces per-tab and aggregate live-session safety limits', () => {
    const first = { ...createEmptyDocumentTab('first'), memoryBytes: MAX_DOCUMENT_TABS_SESSION_BYTES - 10 };
    expect(documentTabSessionCapacityError([first], MAX_DOCUMENT_TAB_SESSION_BYTES + 1, 'next')).toContain('per-tab safety limit');
    expect(documentTabSessionCapacityError([first], 11, 'next')).toContain('live-session safety limit');
    expect(documentTabSessionCapacityError([first], 10, 'next')).toBeNull();
    expect(documentTabsMemoryBytes([first])).toBe(MAX_DOCUMENT_TABS_SESSION_BYTES - 10);
  });

  it('caps the tab count and chooses the adjacent tab after close', () => {
    const tabs = Array.from({ length: MAX_DOCUMENT_TABS }, (_, index) => createEmptyDocumentTab(`tab-${index}`));
    expect(canAddDocumentTab(tabs)).toBe(false);
    expect(canAddDocumentTab(tabs.slice(1))).toBe(true);
    expect(nextDocumentTabIdAfterClose(tabs, 'tab-3')).toBe('tab-4');
    expect(nextDocumentTabIdAfterClose(tabs, 'tab-7')).toBe('tab-6');
  });
});
