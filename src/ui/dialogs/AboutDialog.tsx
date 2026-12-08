import { Dialog } from '@/ui/primitives';

export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="About GIMPshop Web">
      <div className="space-y-3 text-[12px] leading-5 text-secondary">
        <div>
          <div className="text-[15px] font-semibold text-primary">GIMPshop Web</div>
          <div className="text-[11px] text-muted">A photo editor that runs in your browser</div>
          <div className="numeric mt-1 text-[10px] text-muted">
            v{__APP_VERSION__} · build {__BUILD_SHA__}
          </div>
        </div>
        <p>
          Blend modes, color operations, filters and selections are modeled after GIMP and GEGL algorithms, and adjustments stay editable.
        </p>
      </div>
    </Dialog>
  );
}
