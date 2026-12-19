/**
 * Roving-focus index math for a horizontal desktop application menubar.
 * Pure so wraparound and edge handling are unit-testable without a DOM.
 */
export function nextMenuBarIndex(key: string, currentIndex: number, count: number): number | null {
  if (count <= 0) {
    return null;
  }

  const safeIndex = currentIndex >= 0 && currentIndex < count ? currentIndex : 0;

  switch (key) {
    case 'ArrowLeft':
      return (safeIndex - 1 + count) % count;
    case 'ArrowRight':
      return (safeIndex + 1) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
