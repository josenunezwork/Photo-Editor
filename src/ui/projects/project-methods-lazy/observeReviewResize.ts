// Every card and windowed section shares one ResizeObserver instead of constructing one per mounted card.
// Created on first watch and released when the last watch unmounts, so tests stubbing ResizeObserver get a fresh instance.
const reviewResizeWatches = new Map<Element, Set<(entry: ResizeObserverEntry) => void>>();
let sharedReviewResizeObserver: ResizeObserver | null = null;

export function observeReviewResize(
  element: Element,
  onResize: (entry: ResizeObserverEntry) => void,
  options?: ResizeObserverOptions,
): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  sharedReviewResizeObserver ??= new ResizeObserver(entries => {
    for (const entry of entries) {
      const listeners = reviewResizeWatches.get(entry.target);
      if (!listeners) continue;
      for (const listener of [...listeners]) listener(entry);
    }
  });
  let listeners = reviewResizeWatches.get(element);
  if (!listeners) {
    listeners = new Set();
    reviewResizeWatches.set(element, listeners);
    sharedReviewResizeObserver.observe(element, options);
  }
  listeners.add(onResize);
  return () => {
    const current = reviewResizeWatches.get(element);
    if (!current) return;
    current.delete(onResize);
    if (current.size === 0) {
      reviewResizeWatches.delete(element);
      sharedReviewResizeObserver?.unobserve?.(element);
      if (reviewResizeWatches.size === 0) {
        sharedReviewResizeObserver?.disconnect();
        sharedReviewResizeObserver = null;
      }
    }
  };
}
