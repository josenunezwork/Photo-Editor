import { tiffExportLossNotes, type TiffExportScope } from '@/lib/project/tiffExportLoss';
import type { Document } from '@/model/Document';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';
import { EXPORT_FLOW_COPY } from './exportFlowCopy';
import { QUIET_LINK_CLASS } from './exportPreviewStatus';

/** Read before a TIFF is written: what of this photo it does not hold. A 16-bit photo keeps its 16 bits with one press. */
export function TiffExportLossNotice({ document, onKeep16Bits, scope, to8Bits }: {
  readonly document: Document;
  /** Absent where 16 bits cannot be written. */
  readonly onKeep16Bits?: () => void;
  readonly scope: TiffExportScope;
  readonly to8Bits: boolean;
}) {
  const savedSelections = useEditorStore((state) => state.savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS);
  const notes = tiffExportLossNotes(document, savedSelections, scope);
  if (!to8Bits && notes.length === 0) return null;
  return (
    <div className="text-[11px] leading-4 text-muted" role="note">
      {to8Bits ? <p>{EXPORT_FLOW_COPY.to8Bits}{onKeep16Bits ? <> <button className={QUIET_LINK_CLASS} onClick={onKeep16Bits} type="button">{EXPORT_FLOW_COPY.keep16Bits}</button></> : null}</p> : null}
      {notes.map((note) => <p key={note}>{note}</p>)}
    </div>
  );
}
