// What the app opens from Finder, the Dock and the clipboard: the same names as File > Open (`isOpenableFileName` in
// src/ui/canvas/canvasFileRouting.ts) and the document types in electron-builder.yml.

/** Lower case, no dot. */
export const OPENABLE_EXTENSIONS: readonly string[] = Object.freeze([
  'jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'gif', 'bmp', 'avif', 'tif', 'tiff', 'heic', 'heif', 'hif', 'dng', 'nef', 'arw',
  'psd', 'psb', 'ora', 'gates', 'gimpshop', 'gatesproject', 'gimpshoproj',
]);

export function hasOpenableExtension(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot > 0 && OPENABLE_EXTENSIONS.includes(name.slice(dot + 1).toLowerCase());
}
