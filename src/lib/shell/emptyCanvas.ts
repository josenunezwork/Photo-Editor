import { documentSetupSummary, presetSizeLabel, type DocumentSetupFill, type DocumentSizePreset } from '@/lib/document/documentPresets';
import { isSupportedImageType } from '@/lib/image/imageFileSupport';
import { countNoun } from './copyFormat';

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

const DEFAULT_DPI = 72;
const DEFAULT_FILL: DocumentSetupFill = 'transparent';

/**
 * Visible label for the Essentials quick-row sample button. Kept here — the same
 * module that owns the sample action copy — so the button's label and its
 * `emptyCanvasActionMeta('sample')` aria-label read from one definition and stay
 * honest about the plain-open behavior (no guided tour, just open the sample).
 */
export const SAMPLE_QUICK_OPEN_LABEL = 'Open Sample Document';

const SAMPLE_TOUR_ITEMS: EmptyCanvasSampleTourItem[] = [
  {
    actionLabel: 'Open layered sample and focus editable text controls',
    ariaLabel: 'Sample tour: editable type layer selected on open',
    body: 'Text layer selected, styled, and ready to edit.',
    commandTitle: 'Try Sample: Editable Type',
    id: 'editable-type',
    label: 'Editable type',
    targetPanel: 'properties',
    tooltip: 'Open the sample with the editable headline selected and the Adjust panel focused',
  },
  {
    actionLabel: 'Open layered sample and focus the live layer stack',
    ariaLabel: 'Sample tour: masks, effects, and layer styles included',
    body: 'Grouped layers, mask, live effects, and styles.',
    commandTitle: 'Try Sample: Live Stack',
    id: 'live-stack',
    label: 'Live stack',
    targetPanel: 'layers',
    tooltip: 'Open the sample and focus Layers to inspect groups, masks, effects, and styles',
  },
  {
    actionLabel: 'Open layered sample and focus text handoff preview',
    ariaLabel: 'Sample tour: export and text handoff workflow ready',
    body: 'Try export, text CSS, HTML, and SVG handoff.',
    commandTitle: 'Try Sample: Handoff',
    id: 'handoff',
    label: 'Handoff ready',
    targetPanel: 'properties',
    tooltip: 'Open the sample and focus the Adjust panel for CSS, HTML, and SVG text handoff',
  },
];

export function emptyCanvasActionMeta(action: EmptyCanvasActionId): EmptyCanvasActionMeta {
  if (action === 'new') {
    return {
      ariaLabel: 'Open New Canvas setup to choose canvas size, DPI, and fill',
      label: 'New Canvas…',
      subtitle: 'Choose size, DPI, and fill',
      tooltip: 'Choose the size, DPI and fill',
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
      ariaLabel: 'Paste Photo from the clipboard',
      label: 'Paste Photo',
      subtitle: 'Clipboard photo',
      tooltip: 'Open the photo on your clipboard',
    };
  }

  return {
    ariaLabel: 'Open the layered sample document',
    label: 'Try Sample',
    subtitle: 'Layered demo document',
    tooltip: 'A layered example with masks, effects and text to edit',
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

/**
 * Shared drop-overlay labels for the canvas notice and the Layers panel drop target,
 * matching File → Place as Layer… ("place as layer").
 */
export const FILE_DROP_OVERLAY_LABELS = {
  open: 'Drop image or project to open',
  place: 'Drop image to place as layer, project to open',
} as const;

/** Shared unsupported-file drop notice for editor drop targets. */
export const UNSUPPORTED_FILE_DROP_MESSAGE =
  'This file type is not supported. Drop an image, .gimpshop, .ora, or .psd/.psb file.';

/**
 * Notice shown when multiple openable files are dropped onto the Layers list,
 * which places or opens only the first one.
 */
export function layersPanelExtraDroppedFilesMessage(
  openableCount: number,
  mode: 'place' | 'open' = 'place',
): string {
  const total = Number.isFinite(openableCount) ? Math.max(2, Math.floor(openableCount)) : 2;
  const leftOut = total - 1;
  const verb = mode === 'place' ? 'Placed' : 'Opened';
  const retry = leftOut === 1
    ? 'Drop it on its own, or onto the canvas.'
    : 'Drop them one at a time, or onto the canvas.';
  return `${verb} 1 of ${total.toString()} — ${countNoun(leftOut, 'file')} left out. ${retry}`;
}

/** Layered files open on their own, never as one layer, though the browser calls them images too. */
const LAYERED_IMAGE_TYPE = /photoshop|openraster|psd/u;

/**
 * `drag` is what the held files show before the drop; without it the notice names both outcomes.
 * Several files always open as tabs, and one plain image is placed, so each gets its one sentence.
 */
export function emptyCanvasDropOverlayMeta(
  hasDocument: boolean,
  drag?: { readonly count: number; readonly type: string } | null,
): EmptyCanvasDropOverlayMeta {
  if (drag && drag.count > 1) {
    const label = `Drop to open ${countNoun(drag.count, 'file')} in tabs`;
    return { ariaLabel: label, label };
  }
  if (hasDocument && drag && isSupportedImageType(drag.type)) {
    const label = 'Drop to place as a layer';
    return { ariaLabel: label, label };
  }
  // With a photo open, a layered file still opens on its own; with none, any supported picture simply opens.
  if (drag && (LAYERED_IMAGE_TYPE.test(drag.type) || (!hasDocument && isSupportedImageType(drag.type)))) {
    const label = hasDocument ? 'Drop to open in a tab' : 'Drop to open';
    return { ariaLabel: label, label };
  }

  if (hasDocument) {
    return {
      ariaLabel: 'Drop image to place as a layer, or drop GIMPshop project to open it',
      label: FILE_DROP_OVERLAY_LABELS.place,
    };
  }

  return {
    ariaLabel: 'Drop image or GIMPshop project to open it',
    label: FILE_DROP_OVERLAY_LABELS.open,
  };
}
