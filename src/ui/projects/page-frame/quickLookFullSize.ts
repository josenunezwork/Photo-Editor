let reads = 0;
const listeners = new Set<() => void>();

/** Quick Look is drawing a result at full size: the page's own full-size measuring gives up its photo and waits. */
export const quickLookReadsFullSize = (): boolean => reads > 0;

export function subscribeQuickLookFullSize(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Returns the end of this read; calling it again does nothing. */
export function beginQuickLookFullSizeRead(): () => void {
  const change = (by: 1 | -1) => { reads += by; for (const listener of [...listeners]) listener(); };
  let reading = true;
  change(1);
  return () => { if (reading) { reading = false; change(-1); } };
}
