import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeEllipse } from '@/model/Selection';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';

import {
  documentSelectionIsParked,
  documentTabSessionCapacityError,
  documentTabsMemoryBytes,
  estimateDocumentRetainedBytes,
  estimateDocumentSessionBytes,
  historyBilledLiveSelectionBytes,
  type DocumentTabSession,
} from './documentTabs';

// Tab billing for parked inactive-tab selections (docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md, phase 2).
const WIDTH = 400;
const HEIGHT = 300;
const PIXELS = WIDTH * HEIGHT;
const LAYER_BYTES = PIXELS * 8;
const MASK_BYTES = PIXELS * 4;
// The 320x240 ellipse's bounds (under 3/4 of the raster) is all the snapshot stores.
const SNAP = 320 * 240;

function openSelectedTab(name: string): EditorDocumentSession {
  const layer = createRasterLayer({ height: HEIGHT, name: 'Base', width: WIDTH });
  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: HEIGHT, layers: [layer], name, width: WIDTH }),
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    history: createHistoryState(),
    historyThumbnailCaptureTarget: null,
    dirty: false,
  });
  useEditorStore.getState().setSelectionDirect(
    rasterizeEllipse({ x: 40, y: 30, w: 320, h: 240 }, { width: WIDTH, height: HEIGHT, antialias: true }), 'Ellipse select');
  const session = useEditorStore.getState().captureDocumentSession();
  useEditorStore.setState({ document: null, history: createHistoryState(), historyThumbnailCaptureTarget: null });
  return session;
}

function tab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return { id, title: id, kind: 'document', dirty: session.dirty, memoryBytes: estimateDocumentSessionBytes(session), session };
}

beforeEach(() => {
  useEditorStore.setState({ document: null, history: createHistoryState(), historyThumbnailCaptureTarget: null });
});

describe('document tab estimates for parked selections', () => {
  it('bills an unparked tab exactly as before (Float32 mask once, shared with its Redo endpoint)', () => {
    const session = openSelectedTab('live');
    expect(documentSelectionIsParked(session.document!)).toBe(false);
    expect(estimateDocumentRetainedBytes(session.document!)).toBe(LAYER_BYTES + MASK_BYTES);
    expect(session.history.estimatedMemoryBytes).toBe(MASK_BYTES);
    expect(historyBilledLiveSelectionBytes(session.history, session.document!)).toBe(MASK_BYTES);
    expect(estimateDocumentSessionBytes(session)).toBe(LAYER_BYTES + MASK_BYTES);
  });

  it('charges the 8-bit snapshot for a parked tab, once, although history and the tab share it', () => {
    const session = openSelectedTab('parked');
    expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
    // The document estimate reads the snapshot without decoding it.
    expect(estimateDocumentRetainedBytes(session.document!)).toBe(LAYER_BYTES + SNAP);
    // History's cached total moved from the Float32 mask to the shared snapshot in place.
    expect(session.history.estimatedMemoryBytes).toBe(SNAP);
    expect(historyBilledLiveSelectionBytes(session.history, session.document!)).toBe(SNAP);
    expect(estimateDocumentSessionBytes(session)).toBe(LAYER_BYTES + SNAP);
    expect(documentSelectionIsParked(session.document!)).toBe(true);
  });

  it('lowers the tab-strip total by the parked difference and the capacity check admits it', () => {
    const sessions = [openSelectedTab('a'), openSelectedTab('b'), openSelectedTab('c')];
    const before = documentTabsMemoryBytes(sessions.map((session, index) => tab(`t${index}`, session)));
    for (const session of sessions) expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
    const tabs = sessions.map((session, index) => tab(`t${index}`, session));
    expect(documentTabsMemoryBytes(tabs)).toBe(before - 3 * (MASK_BYTES - SNAP));
    // The byte cap is inert on main (local paging decides residency); a parked estimate is a valid estimate.
    expect(documentTabSessionCapacityError(tabs, estimateDocumentSessionBytes(sessions[0]!), 't0')).toBeNull();
  });
});
