import type { Box } from '@/lib/automation/askChain/types';

/** Where a point of a thing lies, in words, seen from the thing's middle. */
export function sideOf(x: number, y: number, box: Box | null): string {
  if (!box) return 'at one place';
  const u = (x - box.left) / (box.right - box.left), v = (y - box.top) / (box.bottom - box.top), up = v < 0.3 ? 'top' : v > 0.7 ? 'bottom' : '', across = u < 0.3 ? 'left' : u > 0.7 ? 'right' : '';
  return `at the ${[up, across].filter(Boolean).join(' ') || 'middle'}`;
}
