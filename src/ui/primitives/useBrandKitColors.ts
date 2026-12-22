import { useEffect, useState } from 'react';

import { loadBrandKitColors, type BrandKitColor } from '@/lib/library/brandKitColors';

/** Read when the surface opens; kits are only edited on the start page. */
export function useBrandKitColors(): readonly BrandKitColor[] {
  const [colors, setColors] = useState<readonly BrandKitColor[]>([]);
  useEffect(() => {
    let live = true;
    void loadBrandKitColors().then((loaded) => { if (live && loaded.length > 0) setColors(loaded); });
    return () => { live = false; };
  }, []);
  return colors;
}
