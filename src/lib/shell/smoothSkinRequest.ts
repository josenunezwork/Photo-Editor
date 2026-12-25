/**
 * Where every way of adding Smooth Skin and the canvas meet: it looks for the skin on the photo first, so it is not
 * added on the spot like other filters. Small, because the store loads it at start-up; the finder loads on first use.
 */
let run: (() => void) | null = null;

export function registerSmoothSkin(next: () => void): () => void {
  run = next;
  return () => { if (run === next) run = null; };
}

export const requestSmoothSkin = (): void => { run?.(); };
