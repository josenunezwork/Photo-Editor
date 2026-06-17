import { useEditorStore } from '@/state/editorStore';
import { estimateDocumentMemoryBytes, formatBytes } from '@/lib/documentStats';

export function StatusBar() {
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const history = useEditorStore((state) => state.history);
  const viewport = useEditorStore((state) => state.viewport);
  const cursor = useEditorStore((state) => state.cursor);
  const selection = document?.selection;
  const selectionText = selection?.bounds
    ? selection.bounds.w.toString() + ' x ' + selection.bounds.h.toString() + ' px'
    : 'none';

  return (
    <footer className="numeric flex h-statusbar items-center gap-4 border-t border-strong bg-app px-3 text-[11px] text-muted">
      <div className="flex items-center gap-2 border-r border-border pr-3">
        <span className="text-secondary">{Math.round(viewport.zoom * 100)}%</span>
        <span>RGB/Linear</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-secondary">{document ? (dirty ? '* ' : '') + document.name : 'No document'}</span>
        <span>{document ? document.width.toString() + ' x ' + document.height.toString() + ' px' : '-'}</span>
        <span>{document ? document.dpi.toString() + ' dpi' : '-'}</span>
        <span>{formatBytes(estimateDocumentMemoryBytes(document, history))}</span>
      </div>
      <div className="ml-auto flex items-center gap-4">
        <span>{cursor ? 'Cursor: x ' + cursor.x.toString() + ', y ' + cursor.y.toString() : 'Cursor: -'}</span>
        <span>Selection: {selectionText}</span>
      </div>
    </footer>
  );
}
