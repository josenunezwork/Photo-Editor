import { exportAiMark } from '@/lib/export/aiMark';
import type { Document } from '@/model/Document';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { COPY } from './marketplaceBatchCopy';
import { MAX_LOCAL_PIXELS, type MarketplaceInputItem } from './marketplaceRun';

export type MarketplaceCanvasActions = Pick<CanvasActions, 'readExportPreviewPixels' | 'openFileByMode' | 'canAddDocumentTab'> & Partial<Pick<CanvasActions, 'openSamSelection'>>;

export async function openDocumentResult(blob: Blob, name: string, actions: MarketplaceCanvasActions): Promise<void> {
  if (!actions.canAddDocumentTab) throw new Error(COPY.tabLimit);
  const result = await actions.openFileByMode(new File([blob], name, { type: 'image/png' }), 'open');
  if (!result.opened) throw new Error(COPY.openFailed);
}

export function openDocumentItem(
  source: Document,
  currentDocument: () => Document | null,
  readPixels: NonNullable<CanvasActions['readExportPreviewPixels']>,
): MarketplaceInputItem {
  return {
    id: `document-${source.id}`, name: source.name, path: `open-document/${source.id}/${source.name}`, origin: 'document',
    async load(signal) {
      const current = currentDocument();
      if (signal.aborted || !current || current.id !== source.id) throw new Error(COPY.sourceUnavailable);
      if (current.width * current.height > MAX_LOCAL_PIXELS) throw new Error(COPY.sourceTooLarge);
      const pixels = await readPixels({ document: current, revision: current.revision, signal, scope: 'document' });
      if (signal.aborted || !pixels || pixels.width !== current.width || pixels.height !== current.height) throw new Error(COPY.sourceUnavailable);
      // The composite is already sRGB. Encoding it would introduce a profile that file intake refuses.
      return { kind: 'pixels', width: pixels.width, height: pixels.height, rgba: pixels.data };
    },
    aiMark: () => exportAiMark(source),
  };
}
