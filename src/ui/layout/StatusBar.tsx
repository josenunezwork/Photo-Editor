export function StatusBar() {
  return (
    <footer className="numeric flex h-statusbar items-center gap-4 border-t border-strong bg-app px-3 text-[11px] text-muted">
      <div className="flex items-center gap-2 border-r border-border pr-3">
        <span className="text-secondary">100%</span>
        <span>RGB/Linear</span>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-secondary">Untitled</span>
        <span>2048 x 1536 px</span>
      </div>
      <div className="ml-auto flex items-center gap-4">
        <span>Cursor: x 0, y 0</span>
        <span>Selection: none</span>
        <span>Memory: 128 MB</span>
      </div>
    </footer>
  );
}
