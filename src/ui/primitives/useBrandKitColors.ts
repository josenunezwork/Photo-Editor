import { useEffect, useState } from 'react';

import { loadBrandKitColors, loadBrandKitFonts, subscribeBrandKits, type BrandKitColor, type BrandKitFont } from '@/lib/library/brandKitColors';

function useBrandKitItems<T>(load: () => Promise<readonly T[]>): readonly T[] {
  const [items, setItems] = useState<readonly T[]>([]);
  useEffect(() => {
    let latest = 0;
    let live = true;
    const read = () => {
      const turn = latest += 1;
      // Two empty lists are the same list, so a device with no kits never renders again for them.
      void load().then(loaded => { if (live && turn === latest) setItems(before => (before.length || loaded.length ? loaded : before)); });
    };
    read();
    const stop = subscribeBrandKits(read);
    return () => { live = false; stop(); };
  }, [load]);
  return items;
}

/** The device's brand colors, kept current while the surface is open. */
export function useBrandKitColors(): readonly BrandKitColor[] {
  return useBrandKitItems(loadBrandKitColors);
}

/** The device's brand fonts, kept current while the surface is open. */
export function useBrandKitFonts(): readonly BrandKitFont[] {
  return useBrandKitItems(loadBrandKitFonts);
}
