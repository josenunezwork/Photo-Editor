import { describe, expect, it } from 'vitest';

import { emptyCanvasActionMeta, emptyCanvasDropOverlayMeta, emptyCanvasPresetMeta } from './emptyCanvas';
import type { DocumentSizePreset } from './documentPresets';

const hdPreset: DocumentSizePreset = { label: 'HD', width: 1920, height: 1080 };

describe('emptyCanvasActionMeta', () => {
  it('describes the default new-canvas card with setup details', () => {
    expect(emptyCanvasActionMeta('new')).toEqual({
      ariaLabel: 'Create a new canvas, 1600 x 1000 px · 72 DPI · Transparent background',
      label: 'New Canvas',
      subtitle: '1600 x 1000 transparent',
      tooltip: 'Create a blank canvas - 1600 x 1000 px · 72 DPI · Transparent background',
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
      ariaLabel: 'Paste an image from the clipboard',
      label: 'Paste Image',
      subtitle: 'Clipboard image',
      tooltip: 'Read image data from the browser clipboard',
    });
  });

  it('sets sample copy apart from import actions', () => {
    expect(emptyCanvasActionMeta('sample')).toEqual({
      ariaLabel: 'Open the layered sample document',
      label: 'Try Sample',
      subtitle: 'Layered demo document',
      tooltip: 'Load a layered demo with masks, effects, and editable pixels',
    });
  });
});

describe('emptyCanvasPresetMeta', () => {
  it('builds accessible preset copy from the same document setup summary as dialogs', () => {
    expect(emptyCanvasPresetMeta(hdPreset)).toEqual({
      ariaLabel: 'Create HD canvas, 1920 x 1080 px · 72 DPI · Transparent background',
      label: 'HD',
      subtitle: '1920 x 1080',
      tooltip: 'Create HD canvas - 1920 x 1080 px · 72 DPI · Transparent background',
    });
  });

  it('honors custom dpi and fill choices', () => {
    expect(emptyCanvasPresetMeta(hdPreset, 300, 'white').tooltip).toBe(
      'Create HD canvas - 1920 x 1080 px · 300 DPI · White background',
    );
  });
});

describe('emptyCanvasDropOverlayMeta', () => {
  it('prompts opening files when no document exists', () => {
    expect(emptyCanvasDropOverlayMeta(false)).toEqual({
      ariaLabel: 'Drop image or GIMPshop project to open it',
      label: 'Drop image or project to open',
    });
  });

  it('distinguishes image placement from project opening when a document exists', () => {
    expect(emptyCanvasDropOverlayMeta(true)).toEqual({
      ariaLabel: 'Drop image to place as a layer, or drop GIMPshop project to open it',
      label: 'Drop image to place as layer, project to open',
    });
  });
});
