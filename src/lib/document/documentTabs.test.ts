import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { ALL_CHANNELS_TARGETED } from '@/model/EditorValueTypes';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { createHistoryState, type HistoryState } from '@/state/history';
import type { EditorDocumentSession } from '@/state/editorStore';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import {
  MAX_DOCUMENT_TAB_SESSION_BYTES,
  MAX_DOCUMENT_TABS,
  MAX_DOCUMENT_TABS_SESSION_BYTES,
  canAddDocumentTab,
  createEmptyDocumentTab,
  documentTabSessionCapacityError,
  documentTabTitle,
  documentTabStripKeyboardAction,
  documentTabsMemoryBytes,
  estimateDocumentRetainedBytes,
  estimateDocumentSessionBytes,
  nextDocumentTabIdAfterClose,
} from './documentTabs';
import { MAX_SAVED_SELECTIONS_PER_DOCUMENT, MAX_SAVED_SELECTION_DOCUMENTS } from '@/model/SavedSelection';

function session(history: HistoryState = createHistoryState()): EditorDocumentSession {
  const layer = createRasterLayer({ name: 'Pixels', width: 10, height: 5, hasMask: true });
  const document = createDocument({ name: 'Live', width: 10, height: 5, layers: [layer] });

  return {
    document,
    dirty: true,
    savedProjectName: null,
    viewport: { zoom: 2, panX: 3, panY: 4 },
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    history,
    layerThumbnails: {},
    pendingInitialFit: false,
    opacityDraft: null,
    effectDraft: null,
    selectedEffectId: null,
    activeEditTarget: { kind: 'layer', layerId: layer.id },
    quickMaskActive: false,
    channelTarget: ALL_CHANNELS_TARGETED,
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

  it('splits the session estimate into history bytes plus document-retained bytes with zero drift', () => {
    const effect: AdjustmentNode = { id: 'effect-on', type: 'brightness-contrast', enabled: true, params: {} } as AdjustmentNode;
    const maskedRaster = createRasterLayer({ name: 'Masked pixels', width: 64, height: 32, hasMask: true });
    const effectedRaster = { ...createRasterLayer({ name: 'Effected pixels', width: 48, height: 24 }), effects: [effect] };
    const effectedGroup = { ...createGroupLayer({ name: 'Effected group', width: 64, height: 32 }), effects: [effect] };
    const maskedAdjustment = {
      ...createAdjustmentLayer({ name: 'Masked adjustment', width: 64, height: 32, effects: [] }),
      hasMask: true,
    };
    const document = {
      ...createDocument({
        name: 'Composite',
        width: 64,
        height: 32,
        layers: [maskedRaster, effectedRaster, effectedGroup, maskedAdjustment],
        activeLayerId: maskedRaster.id,
      }),
      selection: createSelectionFromMask(64, 32, new Float32Array(64 * 32)),
    };
    const fixtures: EditorDocumentSession[] = [
      session(),
      session({ ...createHistoryState(), estimatedMemoryBytes: 987654 }),
      { ...session({ ...createHistoryState(), estimatedMemoryBytes: 4321 }), document, activeLayerId: maskedRaster.id },
    ];

    for (const live of fixtures) {
      const liveDocument = live.document;
      expect(liveDocument).not.toBeNull();
      expect(estimateDocumentSessionBytes(live)).toBe(
        live.history.estimatedMemoryBytes + estimateDocumentRetainedBytes(liveDocument as NonNullable<typeof liveDocument>),
      );
    }
  });

  it('clamps the document-retained estimate to a safe integer on overflow', () => {
    const enormous = createRasterLayer({ name: 'Unrepresentable', width: 2 ** 26, height: 2 ** 26 });
    const document = createDocument({ name: 'Overflow', width: 2 ** 26, height: 2 ** 26, layers: [enormous] });

    expect(estimateDocumentRetainedBytes(document)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('allows local paging rather than refusing a valid document at a fixed RAM estimate', () => {
    const first = { ...createEmptyDocumentTab('first'), memoryBytes: MAX_DOCUMENT_TABS_SESSION_BYTES - 10 };
    expect(documentTabSessionCapacityError([first], MAX_DOCUMENT_TAB_SESSION_BYTES + 1, 'next')).toBeNull();
    expect(documentTabSessionCapacityError([first], 11, 'next')).toBeNull();
    expect(documentTabSessionCapacityError([first], 10, 'next')).toBeNull();
    expect(documentTabSessionCapacityError([first], Number.NaN, 'next')).toContain('invalid memory estimate');
    expect(documentTabsMemoryBytes([first])).toBe(MAX_DOCUMENT_TABS_SESSION_BYTES - 10);

    // Recovery and saved-project restores pass the 1 GiB editor ceiling for a
    // document such as a 48 MP raster + mask at ~549 MiB. With local paging no
    // byte limit is enforced here, so the restore is admitted beside other tabs.
    const empty = createEmptyDocumentTab('restoring');
    const masked48MpBytes = 8000 * 6000 * 12;
    expect(masked48MpBytes).toBeGreaterThan(MAX_DOCUMENT_TAB_SESSION_BYTES);
    expect(
      documentTabSessionCapacityError([empty], masked48MpBytes, 'restoring', {
        maxTabBytes: MAX_DOCUMENT_TABS_SESSION_BYTES,
      }),
    ).toBeNull();
    expect(
      documentTabSessionCapacityError([first], masked48MpBytes, 'restoring', {
        maxTabBytes: MAX_DOCUMENT_TABS_SESSION_BYTES,
      }),
    ).toBeNull();
  });

  it('caps the tab count and chooses the adjacent tab after close', () => {
    const tabs = Array.from({ length: MAX_DOCUMENT_TABS }, (_, index) => createEmptyDocumentTab(`tab-${index}`));
    expect(canAddDocumentTab(tabs)).toBe(false);
    expect(canAddDocumentTab(tabs.slice(1))).toBe(true);
    expect(nextDocumentTabIdAfterClose(tabs, 'tab-3')).toBe('tab-4');
    // Closing the LAST tab falls back to its left neighbour, so both ids must be derived from the
    // cap — hardcoding them made this case silently wrong the moment MAX_DOCUMENT_TABS moved.
    const last = MAX_DOCUMENT_TABS - 1;
    expect(nextDocumentTabIdAfterClose(tabs, `tab-${last.toString()}`)).toBe(
      `tab-${(last - 1).toString()}`,
    );
  });

  describe('documentTabStripKeyboardAction', () => {
    const ids = ['a', 'b', 'c'] as const;

    it('moves and activates focus with arrow keys, wrapping at both ends', () => {
      expect(documentTabStripKeyboardAction('ArrowRight', 'a', ids)).toEqual({ type: 'activate', tabId: 'b' });
      expect(documentTabStripKeyboardAction('ArrowLeft', 'b', ids)).toEqual({ type: 'activate', tabId: 'a' });
      expect(documentTabStripKeyboardAction('ArrowRight', 'c', ids)).toEqual({ type: 'activate', tabId: 'a' });
      expect(documentTabStripKeyboardAction('ArrowLeft', 'a', ids)).toEqual({ type: 'activate', tabId: 'c' });
    });

    it('jumps to the ends with Home and End', () => {
      expect(documentTabStripKeyboardAction('Home', 'c', ids)).toEqual({ type: 'activate', tabId: 'a' });
      expect(documentTabStripKeyboardAction('End', 'a', ids)).toEqual({ type: 'activate', tabId: 'c' });
    });

    it('closes the focused tab with Delete or Backspace', () => {
      expect(documentTabStripKeyboardAction('Delete', 'b', ids)).toEqual({ type: 'close', tabId: 'b' });
      expect(documentTabStripKeyboardAction('Backspace', 'c', ids)).toEqual({ type: 'close', tabId: 'c' });
    });

    it('ignores unrelated keys, an empty strip, and Delete without a focused tab', () => {
      expect(documentTabStripKeyboardAction('Enter', 'a', ids)).toBeNull();
      expect(documentTabStripKeyboardAction(' ', 'a', ids)).toBeNull();
      expect(documentTabStripKeyboardAction('ArrowRight', 'a', [])).toBeNull();
      expect(documentTabStripKeyboardAction('Delete', 'missing', ids)).toBeNull();
    });

    it('falls back to the first tab when focus is on an unknown tab', () => {
      expect(documentTabStripKeyboardAction('ArrowRight', 'missing', ids)).toEqual({ type: 'activate', tabId: 'b' });
      expect(documentTabStripKeyboardAction('ArrowLeft', 'missing', ids)).toEqual({ type: 'activate', tabId: 'c' });
    });
  });
});

/**
 * A document past `MAX_SAVED_SELECTION_DOCUMENTS` has its stored selections DELETED by the eviction loop in
 * `selectionSlices` while its tab is still open, with no error shown. So that cap may never sit below the tab cap.
 */
describe('documentTabs.capCoupling', () => {
  describe('document tab cap coupling', () => {
    it('gives every openable tab a saved-selection slot', () => {
      // Below this, `pruneSavedSelectionDocuments` evicts a document whose tab is still open and its
      // stored selections are gone with no undo entry — they live beside History, not inside it.
      expect(MAX_SAVED_SELECTION_DOCUMENTS).toBeGreaterThanOrEqual(MAX_DOCUMENT_TABS);
    });

    it('leaves the per-document selection cap independent of the tab cap', () => {
      // Guards against a pattern-match edit: this one is a parking-lot size, not a tab coupling, and
      // it shared the value 8 with the coupled caps by coincidence.
      expect(MAX_SAVED_SELECTIONS_PER_DOCUMENT).toBe(8);
    });

    it('keeps the tab cap a usability fail-safe rather than the memory guard', () => {
      // The byte caps are what actually bind. If the count cap ever drops low enough to bind first,
      // the refusal message users see stops describing the real limit.
      expect(MAX_DOCUMENT_TABS).toBeGreaterThan(8);
    });
  });
});
