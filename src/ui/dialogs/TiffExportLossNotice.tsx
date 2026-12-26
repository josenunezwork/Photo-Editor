import { TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import type { ExportFormat } from '@/lib/export/exportFormats';
import { tiffExportLossNotes } from '@/lib/project/tiffExportLoss';
import type { Document } from '@/model/Document';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';

/**
 * Calm pre-save notice shown in Export when saving a TIFF that leaves out
 * editable structure, depth, or document metadata carried by this document.
 */
export function TiffExportLossNotice({
  activeLayerId,
  bitDepth,
  canChoose16Bit = true,
  document: targetDocument,
  exportScope = 'document',
  format,
  openMoreOptionsFor16Bit = false,
}: {
  readonly activeLayerId?: string | null;
  readonly bitDepth: 8 | 16;
  readonly canChoose16Bit?: boolean;
  readonly document?: Document | null;
  readonly exportScope?: 'document' | 'selection' | 'active-layer';
  readonly format: ExportFormat;
  readonly openMoreOptionsFor16Bit?: boolean;
}) {
  const storeDocument = useEditorStore((state) => state.document);
  const document = targetDocument ?? storeDocument;
  const savedSelections = useEditorStore((state) => (
    document ? state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS : EMPTY_SAVED_SELECTIONS
  ));
  const notes = useMemo(
    () => (format === 'tiff'
      ? tiffExportLossNotes(document, savedSelections, bitDepth, {
          activeLayerId: activeLayerId ?? document?.activeLayerId,
          canChoose16Bit,
          exportScope,
          openMoreOptionsFor16Bit,
        })
      : []),
    [activeLayerId, bitDepth, canChoose16Bit, document, exportScope, format, openMoreOptionsFor16Bit, savedSelections],
  );

  if (notes.length === 0) return null;

  return (
    <div
      className="rounded-floating border border-hairline bg-control-fill px-3 py-2 text-[11px] leading-4 text-primary"
      data-tiff-export-loss="true"
      role="note"
    >
      <div className="flex items-start gap-2">
        <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-secondary" strokeWidth={2} />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium text-primary">What this TIFF file will not keep</p>
          <ul className="space-y-0.5 text-secondary">
            {notes.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <p className="text-muted">Use Save Project to keep everything editable.</p>
        </div>
      </div>
    </div>
  );
}
