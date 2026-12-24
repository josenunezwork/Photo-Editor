import { useCallback, useEffect, useRef, useState } from 'react';

import { readPhotoColorSource } from '@/lib/color/photoColorSource';
import { eyeDropperSupported, isEyeDropperAbort, pickScreenColor } from '@/lib/platform/eyeDropper';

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
