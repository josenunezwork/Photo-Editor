import { useCallback, useEffect, useRef, useState } from 'react';

import { readPhotoColorSource } from '@/lib/color/photoColorSource';
import { loadBrandKitColors, loadBrandKitFonts, subscribeBrandKits, type BrandKitColor, type BrandKitFont } from '@/lib/library/brandKitColors';
import { eyeDropperSupported, isEyeDropperAbort, pickScreenColor } from '@/lib/platform/eyeDropper';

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

export type ColorPickSource = 'photo' | 'screen';

export interface ColorPick {
  /** What the pipette reads: the photo when there is one to press, else the screen; null when neither can be read. */
  readonly source: ColorPickSource | null;
  /** The screen can be read as well, so a second control may offer it. */
  readonly screenToo: boolean;
  readonly active: boolean;
  /** Runs one pick, or puts a running one down (null). Rejects only when the screen could not be read. */
  readonly run: (from: ColorPickSource, before: string) => Promise<string | null>;
}

/** The eyedropper behind every color control: one pick at a time, from the photo or from anywhere on the screen. */
export function useColorPick(onActiveChange?: (active: boolean) => void): ColorPick {
  const running = useRef<AbortController | null>(null);
  const notify = useRef(onActiveChange);
  notify.current = onActiveChange;
  const [active, setActive] = useState(false);
  useEffect(() => () => {
    if (!running.current) return;
    running.current.abort();
    notify.current?.(false);
  }, []);
  const run = useCallback(async (from: ColorPickSource, before: string) => {
    if (running.current) { running.current.abort(); return null; }
    const visit = new AbortController();
    running.current = visit;
    setActive(true);
    notify.current?.(true);
    try {
      const photo = from === 'photo' ? readPhotoColorSource() : null;
      const picked = await (photo?.canPick() ? photo.pick(before, visit.signal) : pickScreenColor());
      return visit.signal.aborted ? null : picked;
    } catch (error) {
      if (isEyeDropperAbort(error)) return null;
      throw error;
    } finally {
      running.current = null;
      setActive(false);
      notify.current?.(false);
    }
  }, []);
  const screen = eyeDropperSupported();
  const photo = readPhotoColorSource()?.canPick() ?? false;
  return { active, run, screenToo: photo && screen, source: photo ? 'photo' : screen ? 'screen' : null };
}
