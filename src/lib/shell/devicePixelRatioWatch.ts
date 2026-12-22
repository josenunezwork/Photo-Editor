/**
 * Calls `onChange` each time the window moves to a display with another pixel ratio (or the OS scaling changes),
 * which fires neither `resize` nor a ResizeObserver while the CSS size stays the same. Returns the cleanup.
 *
 * A `resolution` query only says that the ratio left or re-entered the one value it names, so every change arms a
 * new query for the new ratio; one long-lived query would miss a move between two other ratios.
 */
export function watchDevicePixelRatio(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => undefined;
  let query = null as MediaQueryList | null;
  let stopped = false;
  const disarm = () => {
    query?.removeEventListener('change', handleChange);
    query = null;
  };
  const arm = () => {
    // Minimal test stubs return nothing from matchMedia.
    query = (window.matchMedia(`(resolution: ${(window.devicePixelRatio || 1).toString()}dppx)`) as MediaQueryList | undefined) ?? null;
    query?.addEventListener('change', handleChange);
  };
  function handleChange() {
    disarm();
    onChange();
    if (!stopped) arm();
  }
  arm();
  return () => {
    stopped = true;
    disarm();
  };
}
