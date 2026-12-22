export interface Size { width: number; height: number }
export interface Box { left: number; top: number; right: number; bottom: number }
export interface Point { x: number; y: number }
export interface Marks { regions: Box[]; focus: Point | null; margin: number }
export type Geometry = { status: 'ready'; crop: Box; centered: Box } | { status: 'held'; reason: string };
export const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
export function validMarks(size: Size, marks: Marks, partial = false): boolean {
  const coord = (n: number): boolean => Number.isFinite(n) && n === Math.round(n * 1000) / 1000;
  return Array.isArray(marks.regions) && marks.regions.length <= 4 && (partial || marks.regions.length > 0)
    && Number.isInteger(marks.margin) && marks.margin >= 0 && marks.margin <= 8192
    && marks.regions.every(r => [r.left, r.top, r.right, r.bottom].every(coord)
      && r.left >= 0 && r.top >= 0 && r.right <= size.width && r.bottom <= size.height && r.left < r.right && r.top < r.bottom)
    && (marks.focus === null || (coord(marks.focus.x) && coord(marks.focus.y) && marks.focus.x >= 0
      && marks.focus.y >= 0 && marks.focus.x < size.width && marks.focus.y < size.height));
}
/** Half-open focus bounds exclude the far edge; ties select the smaller integer origin. */
export function geometry(source: Size, target: Size, marks: Marks): Geometry {
  if (![source.width, source.height, target.width, target.height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 12_000)) return { status: 'held', reason: 'invalid-dimensions' };
  if (!validMarks(source, marks)) return { status: 'held', reason: 'missing-or-invalid-protection' };
  const g = gcd(target.width, target.height), a = target.width / g, b = target.height / g;
  const k = Math.floor(Math.min(source.width / a, source.height / b));
  if (k < g) return { status: 'held', reason: 'native-size-too-small' };
  const w = a * k, h = b * k, m = marks.margin;
  const left = Math.min(...marks.regions.map(r => r.left)) - m, top = Math.min(...marks.regions.map(r => r.top)) - m;
  const right = Math.max(...marks.regions.map(r => r.right)) + m, bottom = Math.max(...marks.regions.map(r => r.bottom)) + m;
  const f = marks.focus;
  const lx = Math.max(0, Math.ceil(right - w), f ? Math.floor(f.x - w) + 1 : 0);
  const ly = Math.max(0, Math.ceil(bottom - h), f ? Math.floor(f.y - h) + 1 : 0);
  const hx = Math.min(source.width - w, Math.floor(left), f ? Math.floor(f.x) : source.width);
  const hy = Math.min(source.height - h, Math.floor(top), f ? Math.floor(f.y) : source.height);
  if (lx > hx || ly > hy) return { status: 'held', reason: 'protected-regions-or-margin-do-not-fit' };
  const x = Math.max(lx, Math.min(hx, Math.ceil((f?.x ?? (left + right) / 2) - w / 2 - 0.5)));
  const y = Math.max(ly, Math.min(hy, Math.ceil((f?.y ?? (top + bottom) / 2) - h / 2 - 0.5)));
  const cx = Math.floor((source.width - w) / 2), cy = Math.floor((source.height - h) / 2);
  return { status: 'ready', crop: { left: x, top: y, right: x + w, bottom: y + h },
    centered: { left: cx, top: cy, right: cx + w, bottom: cy + h } };
}
