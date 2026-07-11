import { documentSetupSummary, presetSizeLabel, type DocumentSetupFill, type DocumentSizePreset } from './documentPresets';

export type EmptyCanvasActionId = 'new' | 'open' | 'paste' | 'sample';
export type EmptyCanvasSampleTourId = 'editable-type' | 'live-stack' | 'handoff';
export type EmptyCanvasSampleTourTargetPanel = 'layers' | 'properties';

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

export interface EmptyCanvasSampleTourItem {
  actionLabel: string;
  ariaLabel: string;
  body: string;
  commandTitle: string;
  id: EmptyCanvasSampleTourId;
  label: string;
  targetPanel: EmptyCanvasSampleTourTargetPanel;
  tooltip: string;
}

const DEFAULT_WIDTH = 1600;
const DEFAULT_HEIGHT = 1000;
const DEFAULT_DPI = 72;
const DEFAULT_FILL: DocumentSetupFill = 'transparent';

const SAMPLE_TOUR_ITEMS: EmptyCanvasSampleTourItem[] = [
  {
    actionLabel: 'Open layered sample and focus editable text controls',
    ariaLabel: 'Sample tour: editable type layer selected on open',
    body: 'Text layer selected, styled, and ready to edit.',
    commandTitle: 'Try Sample: Editable Type',
    id: 'editable-type',
    label: 'Editable type',
    targetPanel: 'properties',
    tooltip: 'Open the sample with the editable headline selected and Properties focused.',
  },
  {
    actionLabel: 'Open layered sample and focus the live layer stack',
    ariaLabel: 'Sample tour: masks, effects, and layer styles included',
    body: 'Grouped layers, mask, live effects, and styles.',
    commandTitle: 'Try Sample: Live Stack',
    id: 'live-stack',
    label: 'Live stack',
    targetPanel: 'layers',
    tooltip: 'Open the sample and focus Layers to inspect groups, masks, effects, and styles.',
  },
  {
    actionLabel: 'Open layered sample and focus text handoff preview',
    ariaLabel: 'Sample tour: export and text handoff workflow ready',
    body: 'Try export, text CSS, HTML, and SVG handoff.',
    commandTitle: 'Try Sample: Handoff',
    id: 'handoff',
    label: 'Handoff ready',
    targetPanel: 'properties',
    tooltip: 'Open the sample and focus Properties for CSS, HTML, and SVG text handoff.',
  },
];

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

export function emptyCanvasSampleTourItems(): EmptyCanvasSampleTourItem[] {
  return SAMPLE_TOUR_ITEMS.map((item) => ({ ...item }));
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
