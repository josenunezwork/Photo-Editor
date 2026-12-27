import type { HandPoint } from '@/lib/hand/snapPath';

/** A number's half width, and how far apart the middles of two numbers stay, in pixels of the screen. */
const HALF = 14, APART = 32, ROOM = 64;

const middle = (line: readonly HandPoint[]): HandPoint => {
  const xs = line.map((p) => p.x), ys = line.map((p) => p.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
};

/**
 * Where the number of each place stands: just outside its line, inside the view while any of the place is in it, and never
 * on another number, at any zoom. `lines` are in pixels of the view; a line that is not `closed` runs along a foot.
 */
export function seatNumbers(lines: readonly (readonly HandPoint[])[], closed: boolean, view: { readonly width: number; readonly height: number }): HandPoint[] {
  const taken: HandPoint[] = [], middles = lines.map(middle), clamp = (v: number, most: number) => Math.min(Math.max(HALF, most - HALF), Math.max(HALF, v));
  const far = (p: HandPoint, all: readonly HandPoint[]) => Math.min(Infinity, ...all.map((q) => Math.hypot(q.x - p.x, q.y - p.y)));
  lines.forEach((line, i) => {
    const m = middles[i]!, others = middles.filter((_, k) => k !== i), xs = line.map((p) => p.x), ys = line.map((p) => p.y);
    const seen = Math.max(...xs) > 0 && Math.min(...xs) < view.width && Math.max(...ys) > 0 && Math.min(...ys) < view.height;
    if (!seen) { taken.push(m); return; }
    const beside = line.map((p) => {
      const dx = closed ? p.x - m.x : 0, dy = closed ? p.y - m.y : 1, long = Math.hypot(dx, dy) || 1;
      return { x: p.x + dx / long * (HALF + 3), y: p.y + dy / long * (HALF + 3) };
    }).filter((p) => p.x >= HALF && p.y >= HALF && p.x <= view.width - HALF && p.y <= view.height - HALF && far(p, taken) >= APART);
    // The roomiest seat, and the first of them, so that a number does not wander while the photo is moved.
    let best: HandPoint | null = null, room = -1;
    for (const p of beside) { const own = Math.min(ROOM, far(p, others), far(p, taken) * 2); if (own > room) { best = p; room = own; } }
    for (let r = 0; !best && r < 40; r += 1) for (let turn = 0; !best && turn < 16; turn += 1) {
      const p = { x: clamp(m.x + r * 12 * Math.cos(turn / 8 * Math.PI), view.width), y: clamp(m.y + r * 12 * Math.sin(turn / 8 * Math.PI), view.height) };
      if (far(p, taken) >= APART) best = p;
    }
    taken.push(best ?? m);
  });
  return taken;
}

/** Where a place lies in the photo, as one says it: "on the left", "at the top right". */
export function whereInPhoto(line: readonly HandPoint[], { width, height }: { readonly width: number; readonly height: number }): string {
  const m = middle(line), across = m.x < width / 3 ? 'left' : m.x > width * 2 / 3 ? 'right' : '', down = m.y < height / 3 ? 'top' : m.y > height * 2 / 3 ? 'bottom' : '';
  return down ? `at the ${down}${across ? ` ${across}` : ''}` : across ? `on the ${across}` : 'in the middle';
}
