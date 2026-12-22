import { arrowText, dimensionText } from '@/lib/shell/copyFormat';

export const MAX_PROJECT_DIMENSION = 16_384;
export const MAX_IMAGE_DATA_DIMENSION = 32_767;
export const MAX_RGBA8_BUFFER_BYTES = 512 * 1024 * 1024;

const RGBA8_BYTES_PER_PIXEL = 4;
type GeometryAnchor = 'bottom' | 'bottom-left' | 'bottom-right' | 'center' | 'left' | 'right' | 'top' | 'top-left' | 'top-right';

const ANCHOR_LABELS: Record<GeometryAnchor, string> = {
  'bottom-left': 'Bottom left',
  'bottom-right': 'Bottom right',
  'top-left': 'Top left',
  'top-right': 'Top right',
  bottom: 'Bottom',
  center: 'Center',
  left: 'Left',
  right: 'Right',
  top: 'Top',
};

export function validateProjectDimension(value: number, label: string): number {
  const dimension = validatePositiveInteger(value, label);

  if (dimension > MAX_PROJECT_DIMENSION) {
    throw new Error(label + ' exceeds the maximum supported size of ' + MAX_PROJECT_DIMENSION + 'px.');
  }

  return dimension;
}

export function validateImageDataDimensions(width: number, height: number, label = 'Image'): void {
  const checkedWidth = validatePositiveInteger(width, label + ' width');
  const checkedHeight = validatePositiveInteger(height, label + ' height');

  if (checkedWidth > MAX_IMAGE_DATA_DIMENSION || checkedHeight > MAX_IMAGE_DATA_DIMENSION) {
    throw new Error(
      label + ' dimensions exceed the maximum supported size of ' + MAX_IMAGE_DATA_DIMENSION + 'px per side.',
    );
  }
}

export function checkedRgba8BufferByteLength(width: number, height: number, label = 'Image'): number {
  validateImageDataDimensions(width, height, label);

  const bytes = width * height * RGBA8_BYTES_PER_PIXEL;

  if (!Number.isSafeInteger(bytes) || bytes > MAX_RGBA8_BUFFER_BYTES) {
    throw new Error(
      label
        + ' dimensions ('
        + dimensionText(width, height, '')
        + ') require '
        + formatBytes(bytes)
        + ' of RGBA memory. Maximum supported is '
        + formatBytes(MAX_RGBA8_BUFFER_BYTES)
        + '.',
    );
  }

  return bytes;
}

/**
 * Deep-color (16-bit) sibling of {@link checkedRgba8BufferByteLength}: the same
 * dimension caps at 8 bytes per pixel, so any document that passes the 8-bit
 * guard passes this one with exactly double the byte ceiling. Returns the
 * byte length of the RGBA16 buffer (`Uint16Array` value count × 2).
 */
export const MAX_RGBA16_BUFFER_BYTES = 2 * MAX_RGBA8_BUFFER_BYTES;
const RGBA16_BYTES_PER_PIXEL = 8;

export function checkedRgba16BufferByteLength(width: number, height: number, label = 'Image'): number {
  validateImageDataDimensions(width, height, label);

  const bytes = width * height * RGBA16_BYTES_PER_PIXEL;

  if (!Number.isSafeInteger(bytes) || bytes > MAX_RGBA16_BUFFER_BYTES) {
    throw new Error(
      label
        + ' dimensions ('
        + dimensionText(width, height, '')
        + ') require '
        + formatBytes(bytes)
        + ' of 16-bit RGBA memory. Maximum supported is '
        + formatBytes(MAX_RGBA16_BUFFER_BYTES)
        + '.',
    );
  }

  return bytes;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
  }

  return (bytes / (1024 * 1024)).toFixed(0) + ' MB';
}

function roundedDimension(value: number | null): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }

  return Math.max(1, Math.round(value));
}

function sizeText(width: number | null, height: number | null): string {
  const roundedWidth = roundedDimension(width);
  const roundedHeight = roundedDimension(height);

  if (roundedWidth === null || roundedHeight === null) {
    return 'Unknown size';
  }

  return dimensionText(roundedWidth, roundedHeight);
}

function deltaText(source: number | null, target: number | null, axis: 'H' | 'W'): string | null {
  const roundedSource = roundedDimension(source);
  const roundedTarget = roundedDimension(target);

  if (roundedSource === null || roundedTarget === null) {
    return null;
  }

  const delta = roundedTarget - roundedSource;
  const prefix = delta > 0 ? '+' : '';

  return prefix + delta.toString() + ' ' + axis;
}

function percentText(target: number | null, source: number | null): string | null {
  const roundedSource = roundedDimension(source);
  const roundedTarget = roundedDimension(target);

  if (roundedSource === null || roundedTarget === null) {
    return null;
  }

  const percent = (roundedTarget / roundedSource) * 100;
  // Below 1% a whole-number readout said "0%" for a 1 px target, which reads as
  // nothing. Show one decimal there, never less than 0.1%.
  if (percent >= 1 || !(percent > 0)) {
    return Math.round(percent).toString() + '%';
  }

  return Math.max(0.1, Math.round(percent * 10) / 10).toString() + '%';
}

/**
 * The size dialogs show a change line only when there is a change: with the
 * document's own size in the fields there is no consequence to state, and the
 * line used to open the dialog on "1600 × 1000 px → 1600 × 1000 px · No
 * change", a restatement of the fields above it. Equality is taken on the SAME
 * rounded values the deltas are taken on, so the line can never disagree with
 * them; a null source never compares equal, so an unknown source still shows
 * the target size.
 */
function sizeUnchanged(sourceWidth: number | null, sourceHeight: number | null, width: number, height: number): boolean {
  const roundedSourceWidth = roundedDimension(sourceWidth);
  const roundedSourceHeight = roundedDimension(sourceHeight);

  return roundedSourceWidth !== null && roundedSourceHeight !== null
    && roundedSourceWidth === roundedDimension(width) && roundedSourceHeight === roundedDimension(height);
}

export function canvasResizeSummary({
  anchor,
  height,
  sourceHeight,
  sourceWidth,
  width,
}: {
  anchor: GeometryAnchor;
  height: number;
  sourceHeight: number | null;
  sourceWidth: number | null;
  width: number;
}): string | null {
  if (sizeUnchanged(sourceWidth, sourceHeight, width, height)) {
    return null;
  }

  const widthDelta = deltaText(sourceWidth, width, 'W');
  const heightDelta = deltaText(sourceHeight, height, 'H');

  return [
    arrowText(sizeText(sourceWidth, sourceHeight), sizeText(width, height)),
    widthDelta && heightDelta ? widthDelta + ', ' + heightDelta : 'Delta unknown',
    'Anchor ' + ANCHOR_LABELS[anchor],
  ].join(' · ');
}

export function imageScaleSummary({
  aspectLocked,
  height,
  sourceHeight,
  sourceWidth,
  width,
}: {
  aspectLocked: boolean;
  height: number;
  sourceHeight: number | null;
  sourceWidth: number | null;
  width: number;
}): string | null {
  if (sizeUnchanged(sourceWidth, sourceHeight, width, height)) {
    return null;
  }

  const widthScale = percentText(width, sourceWidth);
  const heightScale = percentText(height, sourceHeight);
  const scalePart = widthScale && heightScale ? dimensionText(widthScale, heightScale, '') : 'Scale unknown';

  return [
    arrowText(sizeText(sourceWidth, sourceHeight), sizeText(width, height)),
    scalePart,
    aspectLocked ? 'Locked ratio' : 'Free ratio',
  ].join(' · ');
}

function validatePositiveInteger(value: number, label: string): number {
  if (Number.isInteger(value) && value > 0) {
    return value;
  }

  throw new Error('Expected ' + label + ' to be a positive integer.');
}
