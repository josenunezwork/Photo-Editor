import { FilePlus2, FolderOpen, Maximize2 } from 'lucide-react';

import { IconButton, Tooltip } from '@/ui/primitives';

export function CanvasView() {
  return (
    <section className="relative min-h-0 overflow-hidden bg-canvas">
      <div className="absolute left-0 right-0 top-0 z-10 h-6 border-b border-strong bg-panel/80 backdrop-blur-sm">
        <div className="numeric flex h-full items-center gap-6 pl-9 text-[10px] text-muted">
          <span>0</span>
          <span>256</span>
          <span>512</span>
          <span>768</span>
          <span>1024</span>
          <span>1280</span>
        </div>
      </div>
      <div className="absolute bottom-0 left-0 top-6 z-10 w-7 border-r border-strong bg-panel/80 backdrop-blur-sm">
        <div className="numeric flex h-full flex-col items-center gap-12 pt-8 text-[10px] text-muted">
          <span>0</span>
          <span className="-rotate-90">256</span>
          <span className="-rotate-90">512</span>
          <span className="-rotate-90">768</span>
        </div>
      </div>
      <div className="checkerboard absolute inset-0" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.04),transparent_58%)]" />
      <div className="relative z-20 flex h-full items-center justify-center p-8">
        <div className="w-[420px] rounded border border-border bg-panel/95 shadow-2xl shadow-black/35">
          <div className="flex items-center justify-between border-b border-border bg-panel-raised px-4 py-3">
            <div>
              <h1 className="text-[15px] font-semibold text-primary">Open an image to start</h1>
              <p className="mt-1 text-[12px] text-muted">Create a blank document or open PNG, JPEG, or WebP.</p>
            </div>
            <Maximize2 aria-hidden="true" className="h-4 w-4 text-muted" />
          </div>
          <div className="grid grid-cols-2 gap-3 p-4">
            <button className="focus-ring rounded border border-border bg-input px-3 py-3 text-left transition-colors duration-150 ease-pro hover:bg-hover" type="button">
              <FilePlus2 aria-hidden="true" className="mb-3 h-5 w-5 text-accent" />
              <span className="block text-[13px] font-medium text-primary">New</span>
              <span className="mt-1 block text-[11px] text-muted">Transparent canvas</span>
            </button>
            <button className="focus-ring rounded border border-border bg-input px-3 py-3 text-left transition-colors duration-150 ease-pro hover:bg-hover" type="button">
              <FolderOpen aria-hidden="true" className="mb-3 h-5 w-5 text-accent" />
              <span className="block text-[13px] font-medium text-primary">Open</span>
              <span className="mt-1 block text-[11px] text-muted">Local image file</span>
            </button>
          </div>
          <div className="mx-4 mb-4 rounded border border-dashed border-border bg-canvas/70 px-4 py-3 text-center text-[12px] text-secondary">
            Drop an image anywhere in the canvas
          </div>
        </div>
      </div>
      <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1 rounded border border-border bg-panel/90 p-1">
        {['Fit', '100', 'Fill'].map((label) => (
          <Tooltip content={`${label}% view`} key={label} side="top">
            <IconButton label={`${label}% view`} size="sm">
              <span className="numeric text-[10px]">{label}</span>
            </IconButton>
          </Tooltip>
        ))}
      </div>
    </section>
  );
}

