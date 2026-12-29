export type PhotoPoint = { readonly x: number; readonly y: number };

/** Maps a click to normalized photo coordinates, honouring object-contain letterboxing; null outside or before decode. */
export function photoPointFromClick(img: HTMLImageElement | null, clientX: number, clientY: number): PhotoPoint | null {
  if (!img) return null;
  const rect = img.getBoundingClientRect();
  const { naturalWidth, naturalHeight } = img;
  if (rect.width <= 0 || rect.height <= 0 || naturalWidth <= 0 || naturalHeight <= 0) return null;
  const scale = Math.min(rect.width / naturalWidth, rect.height / naturalHeight);
  const width = naturalWidth * scale, height = naturalHeight * scale;
  const x = (clientX - rect.left - (rect.width - width) / 2) / width;
  const y = (clientY - rect.top - (rect.height - height) / 2) / height;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}
