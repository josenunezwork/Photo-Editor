import { documentSetupSummary, presetSizeLabel, type DocumentSetupFill, type DocumentSizePreset } from './documentPresets';

export type EmptyCanvasActionId = 'new' | 'open' | 'paste' | 'sample';

export interface EmptyCanvasActionMeta {
  ariaLabel: string;
  label: string;
  subtitle: string;
  tooltip: string;
}

export interface EmptyCanvasPresetMeta {
  ariaLabel: string;
  label: string;
  subtitle: string;
  tooltip: string;
}

export interface EmptyCanvasDropOverlayMeta {
  ariaLabel: string;
  label: string;
}

const DEFAULT_WIDTH = 1600;
const DEFAULT_HEIGHT = 1000;
const DEFAULT_DPI = 72;
const DEFAULT_FILL: DocumentSetupFill = 'transparent';

export function emptyCanvasActionMeta(action: EmptyCanvasActionId): EmptyCanvasActionMeta {
  if (action === 'new') {
    const summary = documentSetupSummary(DEFAULT_WIDTH, DEFAULT_HEIGHT, DEFAULT_DPI, DEFAULT_FILL);

    return {
      ariaLabel: 'Create a new canvas, ' + summary,
      label: 'New Canvas',
      subtitle: DEFAULT_WIDTH.toString() + ' x ' + DEFAULT_HEIGHT.toString() + ' transparent',
      tooltip: 'Create a blank canvas - ' + summary,
    };
  }

  if (action === 'open') {
    return {
      ariaLabel: 'Open an image or GIMPshop project from disk',
      label: 'Open File',
      subtitle: 'Image or .gimpshop project',
      tooltip: 'Pick an image or .gimpshop project from disk',
    };
  }

  if (action === 'paste') {
    return {
      ariaLabel: 'Paste an image from the clipboard',
      label: 'Paste Image',
      subtitle: 'Clipboard image',
      tooltip: 'Read image data from the browser clipboard',
    };
  }

  return {
    ariaLabel: 'Open the layered sample document',
    label: 'Try Sample',
    subtitle: 'Layered demo document',
    tooltip: 'Load a layered demo with masks, effects, and editable pixels',
  };
}

export function emptyCanvasPresetMeta(
  preset: DocumentSizePreset,
  dpi = DEFAULT_DPI,
  fill: DocumentSetupFill = DEFAULT_FILL,
): EmptyCanvasPresetMeta {
  const summary = documentSetupSummary(preset.width, preset.height, dpi, fill);

  return {
    ariaLabel: 'Create ' + preset.label + ' canvas, ' + summary,
    label: preset.label,
    subtitle: presetSizeLabel(preset),
    tooltip: 'Create ' + preset.label + ' canvas - ' + summary,
  };
}

export function emptyCanvasDropOverlayMeta(hasDocument: boolean): EmptyCanvasDropOverlayMeta {
  if (hasDocument) {
    return {
      ariaLabel: 'Drop image to place as a layer, or drop GIMPshop project to open it',
      label: 'Drop image to place as layer, project to open',
    };
  }

  return {
    ariaLabel: 'Drop image or GIMPshop project to open it',
    label: 'Drop image or project to open',
  };
}
