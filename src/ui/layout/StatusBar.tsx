import { useEditorStore } from '@/state/editorStore';

export function StatusBar() {
  const document = useEditorStore((state) => state.document);
  const viewport = useEditorStore((state) => state.viewport);
  const cursor = useEditorStore((state) => state.cursor);

  return (
    <footer className="numeric flex h-statusbar items-center gap-4 border-t border-strong bg-app px-3 text-[11px] text-muted">
      <div className="flex items-center gap-2 border-r border-border pr-3">
        <span className="text-secondary">{Math.round(viewport.zoom * 100)}%</span>
        <span>RGB/Linear</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-secondary">{document?.name ?? 'No document'}</span>
        <span>{document ? `${document.width} x ${document.height} px` : '-'}</span>
      </div>
      <div className="ml-auto flex items-center gap-4">
        <span>{cursor ? `Cursor: x ${cursor.x}, y ${cursor.y}` : 'Cursor: -'}</span>
        <span>Selection: all</span>
      </div>
    </footer>
  );
}
