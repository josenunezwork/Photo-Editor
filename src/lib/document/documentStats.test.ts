import { describe, expect, it } from 'vitest';
import {
  documentSaveStatusText,
  documentStatusCopyText,
  documentStructureStatusText,
  estimateDocumentMemoryBytes,
  formatBytes,
} from './documentStats';
import { documentMemoryStatusMeta, documentSaveStatusMeta, documentStructureStatusMeta } from './documentStatusCopy';
import { createDocument, type Document } from '@/model/Document';
import { createLayerStyle, type Layer } from '@/model/Layer';
import { makeAdjustmentLayer, makeGroupLayer, makeRasterLayer } from '@/test/factories';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Selection } from '@/model/Selection';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { HistoryState } from '@/state/history';

const RGBA16F_BYTES_PER_PIXEL = 8;
/** Layer masks allocate four unsigned-byte channels per texel (RGBA8). */
const MASK_BYTES_PER_PIXEL = 4;
/** A selection is separate CPU `Float32Array` storage, not a layer-mask texture. */
const SELECTION_BYTES_PER_PIXEL = 4;

function makeDoc(layers: Layer[]): Document {
  return createDocument({ name: 'Test', width: 100, height: 100, layers });
}

/** Backed by a real Float32Array: the estimator reads `data.byteLength`, not width * height. */
function fakeSelection(width: number, height: number): Selection {
  return {
    id: 'sel-test',
    width,
    height,
    data: new Float32Array(Math.max(0, width * height)),
    bounds: null,
    feather: 0,
  };
}

function fakeHistory(estimatedMemoryBytes: number): HistoryState {
  return {
    undoStack: [],
    redoStack: [],
    maxDepth: 120,
    maxMemoryBytes: 512 * 1024 * 1024,
    estimatedMemoryBytes,
  };
}

function fakeEffect(id: string): AdjustmentNode {
  return {
    enabled: true,
    id,
    params: {},
    type: 'curves',
  };
}

describe('estimateDocumentMemoryBytes', () => {
  it('returns 0 for a null document', () => {
    expect(estimateDocumentMemoryBytes(null)).toBe(0);
  });

  it('returns 0 for a null document even when history has memory', () => {
    // History is only added on top of an existing document; a null doc short-circuits to 0.
    expect(estimateDocumentMemoryBytes(null, fakeHistory(1_000_000))).toBe(0);
  });

  it('returns 0 for a document with no layers and no selection', () => {
    expect(estimateDocumentMemoryBytes(makeDoc([]))).toBe(0);
  });

  it('counts a single raster layer as w * h * 8 (RGBA16F)', () => {
    const layer = makeRasterLayer({ name: 'L', width: 10, height: 20 });
    expect(estimateDocumentMemoryBytes(makeDoc([layer]))).toBe(10 * 20 * RGBA16F_BYTES_PER_PIXEL);
  });

  it('estimates raster and mask memory from source pixels rather than display scale', () => {
    const layer = makeRasterLayer({
      name: 'Non-destructive scale',
      width: 20,
      height: 10,
      sourceSize: { w: 80, h: 40 },
      hasMask: true,
    });
    const expected = 80 * 40 * (RGBA16F_BYTES_PER_PIXEL + MASK_BYTES_PER_PIXEL);

    expect(estimateDocumentMemoryBytes(makeDoc([layer]))).toBe(expected);
  });

  it('sums multiple raster layers of differing sizes', () => {
    const a = makeRasterLayer({ name: 'A', width: 4, height: 4 });
    const b = makeRasterLayer({ name: 'B', width: 8, height: 2 });
    const expected = (4 * 4 + 8 * 2) * RGBA16F_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(makeDoc([a, b]))).toBe(expected);
  });

  it('does NOT count group layer pixels (only raster type contributes pixel bytes)', () => {
    const group = makeGroupLayer({ name: 'G', width: 50, height: 50 });
    expect(estimateDocumentMemoryBytes(makeDoc([group]))).toBe(0);
  });

  it('charges a masked group its mask plus the colour carrier the mask lives beside', () => {
    // A group or adjustment mask shares a ResourceManager entry with an RGBA16F
    // source texture, so the tab estimate charges 12 B/px; the status bar used to
    // charge only the 4 B/px mask and read about a third of the tab figure.
    const group = makeGroupLayer({ name: 'G', hasMask: true });
    expect(estimateDocumentMemoryBytes(makeDoc([group]))).toBe(10 * 10 * (RGBA16F_BYTES_PER_PIXEL + MASK_BYTES_PER_PIXEL));
  });

  it('agrees with documentTabs for a masked group and a masked adjustment layer', () => {
    const doc = createDocument({
      name: 'Masked group',
      width: 1000,
      height: 1000,
      layers: [makeGroupLayer({ name: 'G', hasMask: true }), { ...makeAdjustmentLayer({ name: 'A' }), hasMask: true }],
    });
    expect(estimateDocumentMemoryBytes(doc)).toBe(estimateDocumentRetainedBytes(doc));
    expect(estimateDocumentMemoryBytes(doc)).toBeGreaterThan(0);
  });

  it('agrees with documentTabs for a raster layer with one enabled effect (effect cache included)', () => {
    const layer = makeRasterLayer({ name: 'Fx', width: 40, height: 30 });
    layer.effects = [fakeEffect('fx-cache')];
    const doc = makeDoc([layer]);
    expect(estimateDocumentMemoryBytes(doc)).toBe(estimateDocumentRetainedBytes(doc));
    expect(estimateDocumentMemoryBytes(doc)).toBeGreaterThan(40 * 30 * RGBA16F_BYTES_PER_PIXEL);
  });

  it('adds a 4-byte-per-pixel RGBA8 mask on top of raster pixel bytes', () => {
    const layer = makeRasterLayer({ name: 'L', hasMask: true });
    const expected = 10 * 10 * RGBA16F_BYTES_PER_PIXEL + 10 * 10 * MASK_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(makeDoc([layer]))).toBe(expected);
  });

  it('counts the mask regardless of whether the mask is enabled', () => {
    // The estimator keys off hasMask, not maskEnabled — disabled masks still occupy memory.
    const layer = makeRasterLayer({ name: 'L', width: 6, height: 6, hasMask: true, maskEnabled: false });
    const expected = 6 * 6 * RGBA16F_BYTES_PER_PIXEL + 6 * 6 * MASK_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(makeDoc([layer]))).toBe(expected);
  });

  it('counts a selection at its real Float32Array size, not one byte per pixel', () => {
    const layer = makeRasterLayer({ name: 'L' });
    const doc = { ...makeDoc([layer]), selection: fakeSelection(5, 4) };
    const expected = 10 * 10 * RGBA16F_BYTES_PER_PIXEL + 5 * 4 * SELECTION_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(doc)).toBe(expected);
    // Preserve the historical one-byte selection undercount guard independently
    // of layer-mask storage: both now cost four bytes, for different reasons.
    expect(estimateDocumentMemoryBytes(doc)).not.toBe(10 * 10 * RGBA16F_BYTES_PER_PIXEL + 5 * 4 * 1);
  });

  it('agrees with documentTabs on what a selection costs', () => {
    // `estimateDocumentRetainedBytes` already read `selection.data.byteLength`;
    // this estimator was the one counting it as one byte per pixel, so the two
    // figures the app showed for the same document disagreed by 4x. Pin the
    // agreement rather than leaving it to two independent constants again.
    const doc = { ...makeDoc([]), selection: fakeSelection(9, 6) };

    expect(estimateDocumentMemoryBytes(doc)).toBe(estimateDocumentRetainedBytes(doc));
  });

  it('counts only the selection when there are no layers', () => {
    const doc = { ...makeDoc([]), selection: fakeSelection(7, 7) };
    expect(estimateDocumentMemoryBytes(doc)).toBe(7 * 7 * SELECTION_BYTES_PER_PIXEL);
  });

  it('adds history.estimatedMemoryBytes on top of document bytes', () => {
    const layer = makeRasterLayer({ name: 'L' });
    const docBytes = 10 * 10 * RGBA16F_BYTES_PER_PIXEL;
    expect(estimateDocumentMemoryBytes(makeDoc([layer]), fakeHistory(1234))).toBe(docBytes + 1234);
  });

  it('charges a live selection mask once when history also retains it', () => {
    // The command that produced the selection keeps the same mask as its Redo endpoint, and
    // history bills it in `estimatedMemoryBytes`; the status-bar total must not bill it twice.
    const selection = fakeSelection(8, 8);
    const doc = { ...makeDoc([]), selection };
    const mask = selection.data.byteLength;
    const history: HistoryState = {
      ...fakeHistory(mask + 100),
      undoStack: [{ label: 'Select', retainedSelectionBuffers: [{ buffer: selection.data.buffer, byteLength: mask }] } as unknown as HistoryState['undoStack'][number]],
    };
    expect(estimateDocumentMemoryBytes(doc, history)).toBe(mask + 100);
  });

  it('treats an omitted history as zero extra bytes', () => {
    const layer = makeRasterLayer({ name: 'L', width: 3, height: 3 });
    const withHistory = estimateDocumentMemoryBytes(makeDoc([layer]), fakeHistory(0));
    const withoutHistory = estimateDocumentMemoryBytes(makeDoc([layer]));
    expect(withoutHistory).toBe(withHistory);
  });

  it('combines layers, masks, selection, and history into one total', () => {
    const raster = makeRasterLayer({ name: 'R', hasMask: true });
    const group = makeGroupLayer({ name: 'G', width: 20, height: 20 }); // contributes nothing
    const doc = { ...makeDoc([raster, group]), selection: fakeSelection(2, 2) };
    const expected =
      10 * 10 * RGBA16F_BYTES_PER_PIXEL + // raster pixels
      10 * 10 * MASK_BYTES_PER_PIXEL + // raster mask
      2 * 2 * SELECTION_BYTES_PER_PIXEL + // selection
      999; // history
    expect(estimateDocumentMemoryBytes(doc, fakeHistory(999))).toBe(expected);
  });

  it('handles a zero-area raster layer as 0 bytes (no NaN)', () => {
    const layer = makeRasterLayer({ name: 'L', width: 0, height: 0 });
    const result = estimateDocumentMemoryBytes(makeDoc([layer]));
    expect(result).toBe(0);
    expect(Number.isNaN(result)).toBe(false);
  });

  it('never returns NaN for a normal document', () => {
    const layer = makeRasterLayer({ name: 'L', width: 12, height: 8, hasMask: true });
    const doc = { ...makeDoc([layer]), selection: fakeSelection(3, 3) };
    const result = estimateDocumentMemoryBytes(doc, fakeHistory(50));
    expect(Number.isNaN(result)).toBe(false);
    expect(result).toBeGreaterThan(0);
  });

  it('is always non-negative for valid (non-negative) sizes', () => {
    const layer = makeRasterLayer({ name: 'L', width: 1, height: 1 });
    expect(estimateDocumentMemoryBytes(makeDoc([layer]))).toBeGreaterThanOrEqual(0);
  });
});

describe('documentStructureStatusText', () => {
  it('returns a clear no-document label', () => {
    expect(documentStructureStatusText(null)).toBe('No document');
  });

  it('summarizes an empty document without pretending anything is visible', () => {
    expect(documentStructureStatusText(makeDoc([]))).toBe('0 layers');
  });

  it('summarizes a simple all-visible layer stack', () => {
    expect(documentStructureStatusText(makeDoc([
      makeRasterLayer({ name: 'Base' }),
    ]))).toBe('1 layer · all visible');
  });

  it('includes hidden layer, mask, effect, and style counts', () => {
    const retouch = makeRasterLayer({ name: 'Retouch', hasMask: true, visible: false });
    retouch.effects = [fakeEffect('fx-1')];
    retouch.styles = [createLayerStyle('stroke'), createLayerStyle('outer-glow')];
    const look = makeAdjustmentLayer({
      effects: [fakeEffect('fx-2')],
      name: 'Look',
      visible: true,
    });

    expect(documentStructureStatusText(makeDoc([
      makeGroupLayer({ name: 'Group' }),
      retouch,
      look,
    ]))).toBe('3 layers · 1 group · 2 visible · 1 hidden · 1 mask · 2 effects · 2 styles');
  });

  it('includes collapsed group counts when stacks are folded', () => {
    expect(documentStructureStatusText(makeDoc([
      makeGroupLayer({ collapsed: true, name: 'Closed' }),
      makeGroupLayer({ name: 'Open' }),
      makeRasterLayer({ name: 'Base' }),
    ]))).toBe('3 layers · 2 groups · 1 collapsed group · all visible');
  });
});

describe('documentSaveStatusText', () => {
  it('returns a clear no-document state', () => {
    expect(documentSaveStatusText(null, true, 'Project.gimpshop')).toBe('No document');
  });

  it('labels a new dirty document as having unsaved changes', () => {
    expect(documentSaveStatusText(makeDoc([]), true, null)).toBe('Unsaved changes');
  });

  it('labels dirty saved projects as having unsaved changes', () => {
    expect(documentSaveStatusText(makeDoc([]), true, 'Retouch.gimpshop')).toBe('Unsaved changes');
  });

  it('labels clean saved projects explicitly', () => {
    expect(documentSaveStatusText(makeDoc([]), false, 'Retouch.gimpshop')).toBe('Saved project');
  });

  it('distinguishes a proven disk write from a browser-owned download', () => {
    const document = makeDoc([]);
    expect(documentSaveStatusText(document, false, 'Retouch.gimpshop', 'on-disk')).toBe('Saved to disk');
    expect(documentSaveStatusText(document, false, 'Retouch.gimpshop', 'downloaded')).toBe('Download requested');
    expect(documentSaveStatusMeta(document, false, 'Retouch.gimpshop', 'downloaded').tooltip)
      .toContain('Asked the browser to download Retouch.gimpshop; check that it arrived');
    // The desktop app writes the file itself, so no browser is named.
    expect(documentSaveStatusMeta(document, false, 'Retouch.gimpshop', 'downloaded', null, true).tooltip)
      .toBe('Saved to Downloads · Saved Retouch.gimpshop to Downloads');
  });

  it('labels clean opened images without pretending they have a project file', () => {
    expect(documentSaveStatusText(makeDoc([]), false, null)).toBe('Not saved yet');
  });
});

describe('documentStatusCopyText', () => {
  it('returns a compact no-document handoff string', () => {
    expect(documentStatusCopyText(null, false, null, 1)).toBe('No document open');
  });

  it('formats document status, structure, zoom, and memory for handoff', () => {
    const retouch = makeRasterLayer({ name: 'Retouch', hasMask: true });
    retouch.effects = [fakeEffect('fx-1')];
    const doc = makeDoc([makeGroupLayer({ name: 'Group' }), retouch]);

    expect(documentStatusCopyText(doc, true, 'Test.gimpshop', 1.5, fakeHistory(123))).toBe(
      [
        'Document: Test',
        'Status: Unsaved changes',
        'Size: 100 × 100 px @ 72 dpi',
        'Zoom: 150%',
        'Structure: 2 layers · 1 group · all visible · 1 mask · 1 effect',
        // 1200 B masked raster + 800 B effect-cache entry for its enabled effect + 123 B history.
        'Memory: 2.1 KB',
      ].join('\n'),
    );
  });
});

describe('documentSaveStatusMeta', () => {
  it('packages empty save state for styled status-bar display', () => {
    expect(documentSaveStatusMeta(null, true, 'Retouch.gimpshop')).toEqual({
      ariaLabel: 'Document save state: No document',
      label: 'No document',
      tooltip: 'No document open · create or open a document before saving',
    });
  });

  it('names the saved project file when changes are dirty', () => {
    expect(documentSaveStatusMeta(makeDoc([]), true, 'Retouch.gimpshop')).toEqual({
      ariaLabel: 'Document save state: Unsaved changes. Project file Retouch.gimpshop',
      label: 'Unsaved changes',
      tooltip: 'Unsaved changes · Project file Retouch.gimpshop',
    });
  });

  it('explains when no project file has been saved yet', () => {
    expect(documentSaveStatusMeta(makeDoc([]), false, null)).toEqual({
      ariaLabel: 'Document save state: Not saved yet. No project file saved yet',
      label: 'Not saved yet',
      tooltip: 'Not saved yet · No project file saved yet',
    });
  });

  it('distinguishes project collection saves from separate .gimpshop file copies', () => {
    const doc = makeDoc([]);
    expect(documentSaveStatusMeta(doc, true, null, null, { state: 'saved', projectName: 'Catalogue' })).toEqual({
      ariaLabel: 'Document save state: Saved in Catalogue. Saved to this photo in “Catalogue” on this device',
      label: 'Saved in Catalogue',
      tooltip: 'Saved in Catalogue · Saved to this photo in “Catalogue” on this device',
    });
    expect(documentSaveStatusMeta(doc, true, 'shoe.gimpshop', 'downloaded', { state: 'saved', projectName: 'Catalogue' }).label)
      .toBe('Saved in Catalogue');
    expect(documentSaveStatusMeta(doc, true, null, null, { state: 'unsaved', projectName: 'Catalogue' })).toEqual({
      ariaLabel: 'Document save state: Unsaved changes. Save to “Catalogue” with this button or the Save shortcut',
      label: 'Unsaved changes',
      tooltip: 'Unsaved changes · Save to “Catalogue” with this button or the Save shortcut',
    });
    expect(documentSaveStatusMeta(doc, false, 'shoe.gimpshop', 'on-disk', { state: 'unsaved', projectName: 'Catalogue' }).label)
      .toBe('Unsaved changes');
    expect(documentSaveStatusMeta(doc, true, null, null, { state: 'saving', projectName: 'Catalogue' }).label).toBe('Saving…');
    expect(documentSaveStatusMeta(doc, true, null, null, { state: 'failed', projectName: 'Catalogue', reason: 'Storage is full.' }))
      .toMatchObject({ label: 'Could not save', tooltip: 'Could not save · Storage is full.' });
  });
});

describe('documentStructureStatusMeta', () => {
  it('packages document structure text for tooltip recovery', () => {
    expect(documentStructureStatusMeta(makeDoc([
      makeRasterLayer({ name: 'Base' }),
    ]))).toEqual({
      ariaLabel: 'Document structure: 1 layer · all visible',
      label: '1 layer · all visible',
      tooltip: 'Document structure · 1 layer · all visible',
    });
  });

  it('handles empty editor state explicitly', () => {
    expect(documentStructureStatusMeta(null)).toEqual({
      ariaLabel: 'Document structure: No document open',
      label: 'No document',
      tooltip: 'No document open',
    });
  });
});

describe('documentMemoryStatusMeta', () => {
  it('packages approximate memory with history included', () => {
    const doc = makeDoc([
      makeRasterLayer({ name: 'Base', hasMask: true }),
    ]);

    expect(documentMemoryStatusMeta(doc, fakeHistory(124))).toEqual({
      ariaLabel: 'Approximate document memory: 1.3 KB',
      label: '1.3 KB',
      tooltip: 'Approximate document memory 1.3 KB including layer pixels, masks, selections, and undo history',
    });
  });

  it('keeps no-document memory honest', () => {
    expect(documentMemoryStatusMeta(null, fakeHistory(1000))).toEqual({
      ariaLabel: 'Document memory: 0 B',
      label: '0 B',
      tooltip: 'No document memory allocated',
    });
  });
});

describe('dpi and byte rounding', () => {
  it('prints a near-integer dpi as a whole number in Copy status', () => {
    const doc = createDocument({ name: 'T', width: 10, height: 10, dpi: 72.009, layers: [] });
    expect(documentStatusCopyText(doc, false, null, 1)).toContain('@ 72 dpi');
    const odd = createDocument({ name: 'T', width: 10, height: 10, dpi: 72.4, layers: [] });
    expect(documentStatusCopyText(odd, false, null, 1)).toContain('@ 72.4 dpi');
  });

  it('never shows 1024 KB', () => {
    expect(formatBytes(1_048_500)).toBe('1.0 MB');
  });
});

describe('formatBytes', () => {
  it('returns "0 B" for exactly zero', () => {
    expect(formatBytes(0)).toBe('0 B');
  });

  it('returns "0 B" for negative input (treated as <= 0)', () => {
    expect(formatBytes(-1)).toBe('0 B');
    expect(formatBytes(-1_000_000)).toBe('0 B');
  });

  it('formats small byte counts with the B unit and no decimals', () => {
    expect(formatBytes(1)).toBe('1 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1023)).toBe('1023 B');
  });

  it('rolls 1024 bytes over to "1.0 KB"', () => {
    // 1024 / 1024 = 1, which is < 10, so one decimal place is shown.
    expect(formatBytes(1024)).toBe('1.0 KB');
  });

  it('shows one decimal place for values below 10 in a non-byte unit', () => {
    expect(formatBytes(1536)).toBe('1.5 KB'); // 1.5 KB
    expect(formatBytes(Math.round(9.4 * 1024))).toBe('9.4 KB');
  });

  it('rounds to a whole number once the value reaches 10 in its unit', () => {
    expect(formatBytes(10 * 1024)).toBe('10 KB');
    expect(formatBytes(Math.round(10.6 * 1024))).toBe('11 KB');
  });

  it('selects MB for values in the megabyte range', () => {
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(25 * 1024 * 1024)).toBe('25 MB');
  });

  it('selects GB for values in the gigabyte range', () => {
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.0 GB');
    expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe('3.0 GB');
  });

  it('caps at GB and does not roll over to a larger unit', () => {
    // GB is the largest unit; huge values stay in GB and round to whole numbers.
    expect(formatBytes(2048 * 1024 * 1024 * 1024)).toBe('2048 GB');
  });

  it('stays just below the rollover threshold (1023 B is still B)', () => {
    expect(formatBytes(1000)).toBe('1000 B');
  });

  it('never produces NaN or the literal string "NaN"', () => {
    for (const v of [0, 1, 1023, 1024, 1_048_576, 1_073_741_824, 12_345_678]) {
      expect(formatBytes(v)).not.toContain('NaN');
    }
  });

  it('rounds NaN-like / fractional byte inputs without crashing', () => {
    // Fractional bytes below 1024 round to an integer in the B unit.
    expect(formatBytes(512.7)).toBe('513 B');
  });
});
