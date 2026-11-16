/** rAF resolves before paint; its following task lets the image present before decode or readback resumes. */
export function afterImagePaint(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function'
    || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => { window.setTimeout(resolve, 0); });
  });
}
