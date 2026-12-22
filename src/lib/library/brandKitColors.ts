/** Lives here, not in brandKitStore.ts, so an open color picker can see there are no kits without loading that module. */
export const BRAND_KITS_STORAGE_KEY = 'gimpshop.brandKits.v1';

export interface BrandKitColor {
  hex: string;
  kit: string;
}

const MAX_BRAND_COLORS = 18;

/** The device's brand kit colors, the most recently saved kit first, each color once. Empty when there are none. */
export async function loadBrandKitColors(): Promise<readonly BrandKitColor[]> {
  try {
    if (window.localStorage.getItem(BRAND_KITS_STORAGE_KEY) === null) return [];
    const read = (await import('./brandKitStore')).readBrandKits();
    if (read.status !== 'ok') return [];
    const colors = new Map<string, BrandKitColor>();
    for (const kit of read.kits) for (const hex of kit.swatches) if (!colors.has(hex)) colors.set(hex, { hex, kit: kit.name });
    return [...colors.values()].slice(0, MAX_BRAND_COLORS);
  } catch {
    // A missing row of shortcuts is not worth an error over a picker that works.
    return [];
  }
}
