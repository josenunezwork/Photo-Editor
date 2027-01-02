import type { AskLook } from '@/lib/automation/askFace/askFace';
import type { AskLiveBox } from '@/lib/automation/askLive/askLiveEvents';

/** Levels that rounding and small copies make. */
const SAME = 12;
/** A change that takes more of the photo than this is seen by itself. */
const MOST = 0.2;

/** Where something small changed, in pixels of the photo (`width` by `height`). Null where nothing did, where most of it did, or where the two are of another shape. */
export function changedPlace(before: AskLook, after: AskLook, { height, width }: { readonly width: number; readonly height: number }): AskLiveBox | null {
  if (before.width !== after.width || before.height !== after.height) return null;
  let left = before.width, top = before.height, right = 0, bottom = 0;
  for (let y = 0, at = 0; y < before.height; y += 1) for (let x = 0; x < before.width; x += 1, at += 4) {
    if ([0, 1, 2, 3].every((of) => Math.abs(before.data[at + of]! - after.data[at + of]!) <= SAME)) continue;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (right <= left || (right - left) * (bottom - top) > before.width * before.height * MOST) return null;
  const sx = width / before.width, sy = height / before.height;
  return { left: left * sx, top: top * sy, width: (right - left) * sx, height: (bottom - top) * sy };
}

/** A close view around the middle of a place: wide enough to see what lies beside it, and never off the photo. A tall place is cut, for otherwise it would not be close. */
export function closeView(seen: AskLook, box: AskLiveBox, photo: { readonly width: number }): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const scale = seen.width / photo.width, width = Math.min(seen.width, Math.max(96, box.width * scale * 1.4, box.height * scale * 0.8)), height = Math.min(seen.height, width / 1.5);
  const within = (middle: number, size: number, all: number): number => Math.round(Math.max(0, Math.min(all - size, middle - size / 2)));
  return { x: within((box.left + box.width / 2) * scale, width, seen.width), y: within((box.top + box.height / 2) * scale, height, seen.height), width: Math.round(width), height: Math.round(height) };
}
