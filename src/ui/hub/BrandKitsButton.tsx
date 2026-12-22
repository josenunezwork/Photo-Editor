import { Palette } from 'lucide-react';
import { Suspense, useState } from 'react';
import { Tooltip } from '@/ui/primitives';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { BRAND_KITS_COPY } from './brandKitsCopy';

/** The dialog reads saved looks through the Make a Consistent Set modules, so it loads only when opened. */
const BrandKitsDialogLazy = retryableSurface(async () =>
  ({ default: (await import('./BrandKitsDialog')).BrandKitsDialog }),
  'Brand Kits', 'dialog', { widthClass: DIALOG_WIDTH_MD, rows: 4 });

/** Hub toolbar entry point for device-local brand kits: an icon-only control, named by its label and tooltip. */
export function BrandKitsButton() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  return <>
    <Tooltip content={BRAND_KITS_COPY.open} side="bottom"><button
      aria-label={BRAND_KITS_COPY.open}
      className="focus-ring inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
      data-brand-kits-open="true"
      onClick={() => { setMounted(true); setOpen(true); }}
      type="button"
    >
      <Palette aria-hidden="true" className="h-4 w-4" />
    </button></Tooltip>
    {mounted ? <Suspense fallback={null}><BrandKitsDialogLazy onOpenChange={setOpen} open={open} /></Suspense> : null}
  </>;
}
