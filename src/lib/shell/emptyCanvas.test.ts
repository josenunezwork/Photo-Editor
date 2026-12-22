import { describe, expect, it } from 'vitest';

import {
  emptyCanvasActionMeta,
  emptyCanvasDropOverlayMeta,
  emptyCanvasPresetMeta,
  emptyCanvasSampleTourItems,
  FILE_DROP_OVERLAY_LABELS,
} from './emptyCanvas';
import {
  layersPanelExtraDroppedFilesMessage,
  UNSUPPORTED_FILE_DROP_MESSAGE
} from './layersPanelDropCopy';
import type { DocumentSizePreset } from '@/lib/document/documentPresets';

const hdPreset: DocumentSizePreset = { label: 'HD', width: 1920, height: 1080 };

describe('emptyCanvasActionMeta', () => {
  it('routes the primary new-canvas card through full document setup', () => {
    expect(emptyCanvasActionMeta('new')).toEqual({
      ariaLabel: 'Open New Canvas setup to choose canvas size, DPI, and fill',
      label: 'New Canvas…',
      subtitle: 'Choose size, DPI, and fill',
      tooltip: 'Choose the size, DPI and fill',
    });
  });

  it('names the open and paste actions explicitly', () => {
    expect(emptyCanvasActionMeta('open')).toEqual({
      ariaLabel: 'Open an image or GIMPshop project from disk',
      label: 'Open File',
      subtitle: 'Image or .gimpshop project',
      tooltip: 'Pick an image or .gimpshop project from disk',
    });
    expect(emptyCanvasActionMeta('paste')).toEqual({
      ariaLabel: 'Paste Photo from the clipboard',
      label: 'Paste Photo',
      subtitle: 'Clipboard photo',
      tooltip: 'Open the photo on your clipboard',
    });
  });

  it('sets sample copy apart from import actions', () => {
    expect(emptyCanvasActionMeta('sample')).toEqual({
      ariaLabel: 'Open the layered sample document',
      label: 'Try Sample',
      subtitle: 'Layered demo document',
      tooltip: 'A layered example with masks, effects and text to edit',
    });
  });
});

describe('emptyCanvasSampleTourItems', () => {
  it('summarizes the strongest sample workflows without duplicating ids', () => {
    const items = emptyCanvasSampleTourItems();

    expect(items.map((item) => item.id)).toEqual(['editable-type', 'live-stack', 'handoff']);
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    expect(items.map((item) => item.label)).toEqual(['Editable type', 'Live stack', 'Handoff ready']);
    expect(items.map((item) => item.commandTitle)).toEqual([
      'Try Sample: Editable Type',
      'Try Sample: Live Stack',
      'Try Sample: Handoff',
    ]);
    expect(items.map((item) => item.actionLabel)).toEqual([
      'Open layered sample and focus editable text controls',
      'Open layered sample and focus the live layer stack',
      'Open layered sample and focus text handoff preview',
    ]);
    expect(items.map((item) => item.targetPanel)).toEqual(['properties', 'layers', 'properties']);
    expect(items[0]?.body).toBe('Text layer selected, styled, and ready to edit.');
    expect(items[0]?.tooltip).toContain('the Adjust panel focused');
    expect(items[1]?.tooltip).toContain('focus Layers');
    expect(items[2]?.ariaLabel).toBe('Sample tour: export and text handoff workflow ready');
    expect(items[2]?.tooltip).toContain('focus the Adjust panel');
  });

  it('returns copies so callers cannot mutate shared tour metadata', () => {
    const first = emptyCanvasSampleTourItems();
    first[0]!.label = 'Changed';

    expect(emptyCanvasSampleTourItems()[0]?.label).toBe('Editable type');
  });
});

describe('emptyCanvasPresetMeta', () => {
  it('builds accessible preset copy from the same document setup summary as dialogs', () => {
    expect(emptyCanvasPresetMeta(hdPreset)).toEqual({
      ariaLabel: 'Create HD canvas, 1920 × 1080 px · 72 DPI · Transparent background',
      label: 'HD',
      subtitle: '1920 × 1080',
      tooltip: 'Create HD canvas - 1920 × 1080 px · 72 DPI · Transparent background',
    });
  });

  it('honors custom dpi and fill choices', () => {
    expect(emptyCanvasPresetMeta(hdPreset, 300, 'white').tooltip).toBe(
      'Create HD canvas - 1920 × 1080 px · 300 DPI · White background',
    );
  });
});

describe('emptyCanvasDropOverlayMeta', () => {
  it('prompts opening files when no document exists and reuses the shared open label', () => {
    const meta = emptyCanvasDropOverlayMeta(false);
    expect(meta).toEqual({
      ariaLabel: 'Drop image or GIMPshop project to open it',
      label: FILE_DROP_OVERLAY_LABELS.open,
    });
    expect(meta.label).toBe('Drop image or project to open');
  });

  it('distinguishes image placement from project opening when a document exists and reuses the shared place label', () => {
    const meta = emptyCanvasDropOverlayMeta(true);
    expect(meta).toEqual({
      ariaLabel: 'Drop image to place as a layer, or drop GIMPshop project to open it',
      label: FILE_DROP_OVERLAY_LABELS.place,
    });
    expect(meta.label).toBe('Drop image to place as layer, project to open');
  });

  it('says the one thing this drop will do when the held files show it', () => {
    expect(emptyCanvasDropOverlayMeta(true, { count: 1, type: 'image/png' }).label).toBe('Drop to place as a layer');
    expect(emptyCanvasDropOverlayMeta(true, { count: 3, type: '' }).label).toBe('Drop to open 3 files in tabs');
    expect(emptyCanvasDropOverlayMeta(false, { count: 1, type: 'image/png' }).label).toBe('Drop to open');
    expect(emptyCanvasDropOverlayMeta(false, { count: 1, type: '' }).label).toBe(FILE_DROP_OVERLAY_LABELS.open);
    // The drop refuses an SVG, so no sentence promises to open or place it.
    expect(emptyCanvasDropOverlayMeta(false, { count: 1, type: 'image/svg+xml' }).label).toBe(FILE_DROP_OVERLAY_LABELS.open);
    expect(emptyCanvasDropOverlayMeta(true, { count: 1, type: 'image/svg+xml' }).label).toBe(FILE_DROP_OVERLAY_LABELS.place);
    // A folder or project shows no type, so the notice names both outcomes.
    expect(emptyCanvasDropOverlayMeta(true, { count: 1, type: '' }).label).toBe(FILE_DROP_OVERLAY_LABELS.place);
    expect(emptyCanvasDropOverlayMeta(true, { count: 1, type: 'image/vnd.adobe.photoshop' }).label).toBe('Drop to open in a tab');
  });
});

describe('file drop copy helpers', () => {
  it('exports the shared unsupported-file drop sentence', () => {
    expect(UNSUPPORTED_FILE_DROP_MESSAGE).toBe(
      'This file type is not supported. Drop an image, .gimpshop, .ora, or .psd/.psb file.',
    );
  });

  it('names the left-out file count for both place and open modes', () => {
    expect(layersPanelExtraDroppedFilesMessage(2, 'place')).toBe(
      'Placed 1 of 2 — 1 file left out. Drop it on its own, or onto the canvas.',
    );
    expect(layersPanelExtraDroppedFilesMessage(3, 'place')).toBe(
      'Placed 1 of 3 — 2 files left out. Drop them one at a time, or onto the canvas.',
    );
    expect(layersPanelExtraDroppedFilesMessage(2, 'open')).toBe(
      'Opened 1 of 2 — 1 file left out. Drop it on its own, or onto the canvas.',
    );
    expect(layersPanelExtraDroppedFilesMessage(4, 'open')).toBe(
      'Opened 1 of 4 — 3 files left out. Drop them one at a time, or onto the canvas.',
    );
  });
});
