import { Palette } from 'lucide-react';
import { Suspense, useState } from 'react';
import { Tooltip } from '@/ui/primitives';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { BRAND_KITS_COPY } from './brandKitsCopy';

/** The dialog reads saved looks through the Make a Consistent Set modules, so it loads only when opened. */
const BrandKitsDialogLazy = retryableSurface(async () =>
  ({ default: (await import('./BrandKitsDialog')).BrandKitsDialog }),
  'Brand Kits');

/** Hub toolbar entry point for device-local brand kits. */
export function BrandKitsButton() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  return <>
    <Tooltip content={BRAND_KITS_COPY.openHint} side="bottom"><button
      className="btn btn-quiet focus-ring mo-press inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:h-11"
      data-brand-kits-open="true"
      onClick={() => { setMounted(true); setOpen(true); }}
      type="button"
    >
      <Palette aria-hidden="true" className="h-3.5 w-3.5" />
      {BRAND_KITS_COPY.open}
    </button></Tooltip>
    {mounted ? <Suspense fallback={null}><BrandKitsDialogLazy onOpenChange={setOpen} open={open} /></Suspense> : null}
  </>;
}
