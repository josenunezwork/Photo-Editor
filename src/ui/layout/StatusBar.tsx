import { useEditorStore, type ToolId } from '@/state/editorStore';
import { estimateDocumentMemoryBytes, formatBytes } from '@/lib/documentStats';
import { TOOL_SHORTCUTS } from '@/lib/keymap';

const toolLabels: Record<ToolId, string> = {
  move: 'Move',
  transform: 'Free Transform',
  marquee: 'Marquee',
  lasso: 'Lasso',
  wand: 'Magic Wand',
  crop: 'Crop',
  brush: 'Brush',
  pencil: 'Pencil',
  eraser: 'Eraser',
  bucket: 'Bucket',
  gradient: 'Gradient',
  clone: 'Clone',
  text: 'Text',
  picker: 'Color Picker',
  zoom: 'Zoom',
  hand: 'Hand',
};

export function StatusBar() {
  const document = useEditorStore((state) => state.document);
  const dirty = useEditorStore((state) => state.dirty);
  const history = useEditorStore((state) => state.history);
  const viewport = useEditorStore((state) => state.viewport);
  const cursor = useEditorStore((state) => state.cursor);
  const activeTool = useEditorStore((state) => state.activeTool);
  const selection = document?.selection;
  const selectionText = selection?.bounds
    ? selection.bounds.w.toString() + ' x ' + selection.bounds.h.toString() + ' px' + (selection.feather > 0 ? ' feather ' + selection.feather.toString() : '')
    : 'none';
  const toolText = toolLabels[activeTool] + ' (' + TOOL_SHORTCUTS[activeTool] + ')';

  return (
    <footer className="numeric flex h-statusbar items-center gap-4 overflow-hidden border-t border-strong bg-app px-3 text-[11px] text-muted">
      <div className="flex shrink-0 items-center gap-2 border-r border-border pr-3">
        <span className="text-secondary">{Math.round(viewport.zoom * 100)}%</span>
        <span>RGB/Linear</span>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-secondary">{document ? document.name + (dirty ? '*' : '') : 'No document'}</span>
        <span className="shrink-0">{document ? document.width.toString() + ' x ' + document.height.toString() + ' px' : '-'}</span>
        <span className="shrink-0">{document ? document.dpi.toString() + ' dpi' : '-'}</span>
        <span className="shrink-0">Mem {formatBytes(estimateDocumentMemoryBytes(document, history))}</span>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-4">
        <span>Tool: <span className="text-secondary">{toolText}</span></span>
        <span>{cursor ? 'x ' + cursor.x.toString() + ', y ' + cursor.y.toString() : 'x -, y -'}</span>
        <span>Selection: <span className="text-secondary">{selectionText}</span></span>
      </div>
    </footer>
  );
}
