import type { Document } from '@/model/Document';

/**
 * Every caller here is deliberately handed compositor/readback bytes only.
 * Canvas overlays (annotations, rulers, guides, selection ants, cursors) live
 * in presentation DOM or a separate overlay canvas and are never an input to
 * this boundary.
 */
export type PixelOutputPurpose =
  | 'agent-observation-preview'
  | 'bounded-composite-snapshot'
  | 'clipboard-copy'
  | 'creative-studio-candidate-preview'
  | 'creative-studio-source'
  | 'editor-composite-readback'
  | 'export'
  | 'flatten'
  | 'general-image-capture'
  | 'history-thumbnail'
  | 'inter-document-composite-copy'
  | 'library-flattened-snapshot';

export function readPixelOnlyDocumentOutput<TPixels>(
  _purpose: PixelOutputPurpose,
  document: Document,
  readComposite: (document: Document) => TPixels,
): TPixels {
  // Do not add overlay data to this signature. Its absence is the pixel-output
  // contract: renderers may receive the document to composite its layers, but
  // no presentation surface is available to rasterize.
  return readComposite(document);
}
