/** Lives here, not in brandKitStore.ts, so an open color picker can see there are no kits without loading that module. */
export const BRAND_KITS_STORAGE_KEY = 'gimpshop.brandKits.v1';

export interface BrandKitColor {
  hex: string;
  kit: string;
}

export interface BrandKitFont {
  /** The CSS font stack, as the Text tool's list offers it. */
  value: string;
  kit: string;
  use: 'heading' | 'body';
}

const MAX_BRAND_COLORS = 18;
const MAX_BRAND_FONTS = 12;

const listeners = new Set<() => void>();

/** Called after every kit write, so a picker already on screen shows the kits as they are now. */
export function notifyBrandKitsChanged(): void {
  for (const listener of [...listeners]) listener();
}

/** Runs `listener` when kits change here or in another tab. */
export function subscribeBrandKits(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => { if (event.key === BRAND_KITS_STORAGE_KEY || event.key === null) listener(); };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', onStorage); };
}

async function readKits() {
  if (window.localStorage.getItem(BRAND_KITS_STORAGE_KEY) === null) return [];
  const read = (await import('./brandKitStore')).readBrandKits();
  return read.status === 'ok' ? read.kits : [];
}

/** The device's brand kit colors, the most recently saved kit first, each color once. Empty when there are none. */
export async function loadBrandKitColors(): Promise<readonly BrandKitColor[]> {
  try {
    const colors = new Map<string, BrandKitColor>();
    for (const kit of await readKits()) for (const hex of kit.swatches) if (!colors.has(hex)) colors.set(hex, { hex, kit: kit.name });
    return [...colors.values()].slice(0, MAX_BRAND_COLORS);
  } catch {
    // A missing row of shortcuts is not worth an error over a picker that works.
    return [];
  }
}

/** The device's brand kit fonts, the most recently saved kit first, heading before body, each font once. */
export async function loadBrandKitFonts(): Promise<readonly BrandKitFont[]> {
  try {
    const fonts = new Map<string, BrandKitFont>();
    for (const kit of await readKits()) {
      for (const use of ['heading', 'body'] as const) {
        const value = kit.fonts?.[use];
        if (value !== undefined && !fonts.has(value)) fonts.set(value, { value, kit: kit.name, use });
      }
    }
    return [...fonts.values()].slice(0, MAX_BRAND_FONTS);
  } catch {
    return [];
  }
}

/** True when a kit on this device holds a logo. Reads the kit list only, never the image. */
export async function hasBrandKitLogo(): Promise<boolean> {
  try {
    return (await readKits()).some(kit => kit.logo !== undefined || kit.logoDark !== undefined);
  } catch {
    return false;
  }
}
