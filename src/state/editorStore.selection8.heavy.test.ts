import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeEllipse, rasterizeRectangle, type Selection } from '@/model/Selection';

import { useDocumentTabsStore } from './documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from './editorStore';
import { createHistoryState } from './history';

// The full-size claim of ADR 0258: how much memory 8-bit selections save on 24 MP photos, measured on the real heap.
// The rules themselves are covered on small documents in editorStore.selectionMask8, tabSelection8 and tabSelectionPaint8.
const WIDTH = 6000;
const HEIGHT = 4000;
const MB = 1024 * 1024;
const SIZE = { width: WIDTH, height: HEIGHT };
const RECT = { x: 600, y: 400, w: 4800, h: 3200 };

function forceGc(): () => void {
  try {
    setFlagsFromString('--expose-gc');
    return runInNewContext('gc') as () => void;
  } finally {
    setFlagsFromString('--no-expose-gc');
  }
}
const gc = forceGc();

async function retainedMB(): Promise<number> {
  // A WeakRef deref keeps its target alive for the current job, so collect across several turns.
  for (let pass = 0; pass < 6; pass += 1) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  return process.memoryUsage().arrayBuffers / MB;
}

function openDocument(name: string): void {
  const layer = createRasterLayer({ height: HEIGHT, name: 'Base', width: WIDTH });
  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: HEIGHT, layers: [layer], name, width: WIDTH }),
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    history: createHistoryState(120, 4 * 1024 * MB),
    historyThumbnailCaptureTarget: null,
    dirty: false,
  });
}

beforeEach(() => {
  useEditorStore.setState({ document: null, history: createHistoryState(), historyThumbnailCaptureTarget: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, savedDocumentByTabId: new Map() });
});

describe('8-bit selections at 24 MP', () => {
  it('saves at least 180 MB over Float32 masks with three inactive tabs that end on a paint step', async () => {
    const sessions: EditorDocumentSession[] = [];
    const makers: (() => Selection)[] = [
      () => rasterizeRectangle(RECT, { ...SIZE, antialias: false }),
      () => rasterizeEllipse(RECT, { ...SIZE, antialias: true }),
      () => rasterizeEllipse(RECT, { ...SIZE, antialias: true }),
    ];
    for (const make of makers) {
      openDocument('tab');
      useEditorStore.getState().setSelectionDirect(make(), 'Select');
      useEditorStore.getState().commitCompletedResourceCommand('Brush', () => {}, () => {});
      sessions.push(useEditorStore.getState().captureDocumentSession());
    }
    openDocument('active');
    const before = await retainedMB();
    for (const session of sessions) expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
    expect(before - await retainedMB()).toBeGreaterThanOrEqual(180);
  });

  it('saves at least 60 MB in history when a selection is replaced', async () => {
    openDocument('history');
    useEditorStore.getState().setSelectionDirect(rasterizeEllipse(RECT, { ...SIZE, antialias: true }), 'Ellipse select');
    // Float32 control: history used to keep the replaced mask itself, so pin it and discount its snapshot.
    let pinned = useEditorStore.getState().document!.selection as Selection | null;
    const snapshotMB = (pinned!.bounds!.w * pinned!.bounds!.h) / MB;
    useEditorStore.getState().invertSelection();
    const control = await retainedMB() - snapshotMB;
    pinned = null;
    expect(control - await retainedMB()).toBeGreaterThanOrEqual(60);
  });
});
