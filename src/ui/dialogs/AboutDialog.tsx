import { Dialog } from '@/ui/primitives';

export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="About GIMPshop Web">
      <div className="space-y-3 text-[12px] leading-5 text-secondary">
        <div>
          <div className="text-[15px] font-semibold text-primary">GIMPshop Web</div>
          <div className="text-[11px] text-muted">Client-side, WebGL2 photo editor</div>
          <div className="numeric mt-1 text-[10px] text-muted">
            v{__APP_VERSION__} · build {__BUILD_SHA__}
          </div>
        </div>
        <p>
          Built with Vite, React 18, TypeScript, Zustand, Tailwind CSS, Radix UI, lucide-react, and a WebGL2 compositor.
        </p>
        <p>
          Blend modes, color operations, filters, selections, and the non-destructive pipeline are modeled after GIMP and GEGL algorithms.
        </p>
      </div>
    </Dialog>
  );
}
