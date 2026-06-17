export const MAX_PROJECT_DIMENSION = 16_384;
export const MAX_IMAGE_DATA_DIMENSION = 32_767;
export const MAX_RGBA8_BUFFER_BYTES = 512 * 1024 * 1024;

const RGBA8_BYTES_PER_PIXEL = 4;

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
        + width
        + 'x'
        + height
        + ') require '
        + formatBytes(bytes)
        + ' of RGBA memory. Maximum supported is '
        + formatBytes(MAX_RGBA8_BUFFER_BYTES)
        + '.',
    );
  }

  return bytes;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return (bytes / (1024 * 1024 * 1024)).toFixed(1) + 'GB';
  }

  return (bytes / (1024 * 1024)).toFixed(0) + 'MB';
}

function validatePositiveInteger(value: number, label: string): number {
  if (Number.isInteger(value) && value > 0) {
    return value;
  }

  throw new Error('Expected ' + label + ' to be a positive integer.');
}
