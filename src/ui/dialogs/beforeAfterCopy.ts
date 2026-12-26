import { APP_NAME } from '@/lib/brand';
import type {
  BeforeAfterFormat,
  BeforeAfterShape,
  BeforeAfterStillLayout,
} from '@/lib/movingPicture/beforeAfterPlan';
import { countNoun } from '@/lib/shell/copyFormat';

export const BEFORE_AFTER_COPY = {
  menu: 'Export Before and After…',
  title: 'Export Before and After',
  kind: 'Kind',
  kinds: {
    film: {
      label: 'Film',
      hint: 'Step by step, side by side, then finished',
      noHistoryReason: 'No undo steps in this file',
      noEditsReason: 'Edit the photo first',
    },
    'sliding-line': {
      label: 'Sliding line',
      hint: 'A fine line sweeps across and back',
      noEditsReason: 'Edit the photo first',
    },
    still: {
      label: 'Still',
      hint: 'Both halves or side by side',
      noEditsReason: 'Edit the photo first',
    },
  },
  length: 'Length',
  seconds: (value: number) => `${Number.isInteger(value) ? value.toString() : value.toFixed(1)} s`,
  layout: 'Layout',
  layouts: {
    split: 'Both halves',
    'side-by-side': 'Side by side',
  } as Readonly<Record<BeforeAfterStillLayout, string>>,
  shape: 'Shape',
  shapes: {
    square: 'Square',
    tall: 'Tall',
    wide: 'Wide',
  } as Readonly<Record<BeforeAfterShape, string>>,
  format: 'Format',
  formats: {
    mp4: 'MP4',
    gif: 'GIF',
    png: 'PNG',
    jpeg: 'JPEG',
  } as Readonly<Record<BeforeAfterFormat, string>>,
  labelsToggle: 'Before and After labels',
  beforeDefault: 'Before',
  afterDefault: 'After',
  beforeFieldLabel: 'Before label',
  afterFieldLabel: 'After label',
  appMarkToggle: `Show ${APP_NAME} mark`,
  mp4Unavailable: 'Only GIF is available in this browser.',
  gifNoAiNote: 'GIF has no place for the AI note.',
  preparing: 'Preparing preview…',
  previewLabel: 'Before and after preview',
  play: 'Play preview',
  pause: 'Pause preview',
  scrubLabel: 'Preview position',
  splitLabel: 'Split position',
  splitHint: 'Drag across the preview to place the line',
  splitPanHint: 'Drag the line to compare, or drag the photo to frame',
  cropHint: 'Drag to adjust framing',
  resetFraming: 'Reset framing',
  noEditsNotice: 'Edit the photo first to compare before and after.',
  historyGoneNotice: 'Undo steps are not kept in saved files. Sliding line and still use the layers and original.',
  historyGoneLayersNotice: 'Undo steps are not kept in saved files, so steps follow your layers.',
  stepsSummary: (count: number, joined: number) => {
    const base = countNoun(count, 'step');
    return joined > 0 ? `${base} · ${joined.toString()} similar joined` : base;
  },
  aboutSize: (size: string) => `About ${size}`,
  saveLabel: (format: BeforeAfterFormat, sizeText: string) =>
    `Save ${format === 'jpeg' ? 'JPEG' : format.toUpperCase()} · ${sizeText}`,
  workingLabel: (format: BeforeAfterFormat, percent: number | null) => {
    const label = format === 'jpeg' ? 'JPEG' : format.toUpperCase();
    return percent !== null && percent > 0 && percent < 100
      ? `Making ${label} · ${percent.toString()}%`
      : `Making ${label}…`;
  },
  cancel: 'Cancel',
  loadFailed: 'Could not read the open photo.',
  encodeFailed: 'Could not create the file. Try again.',
  savedNotice: (fileName: string) => `Saved ${fileName}`,
} as const;
