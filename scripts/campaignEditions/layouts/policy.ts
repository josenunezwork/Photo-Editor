export interface Box { x: number; y: number; width: number; height: number }

export class LayoutHold extends Error {
  constructor(reason: string) { super(reason.slice(0, 240)); this.name = 'LayoutHold'; }
}

export const CAPS = {
  fontBytes: 8 * 1024 ** 2, photoBytes: 32 * 1024 ** 2,
  attempts: 600, work: 12_000_000_000, outputBytes: 512 * 1024 ** 2,
  textCalls: 240, cacheEntries: 96, cacheBytes: 16 * 1024 ** 2,
  photoCacheEntries: 96, photoCacheBytes: 32 * 1024 ** 2,
  textLength: { brand: 80, product: 256, price: 64, priceLabel: 48, sku: 48 },
} as const;

export function literal(value: string, field: keyof typeof CAPS.textLength): void {
  if (typeof value !== 'string' || !value.trim() || value.length > CAPS.textLength[field]
    || /[\u0000-\u001f\u007f]/u.test(value)) throw new LayoutHold(`${field}: invalid or over-limit literal text`);
}
export function invariant(value: unknown, message: string): asserts value {
  if (!value) throw new Error(`campaign-layout: ${message}`);
}
export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
export function union(boxes: readonly Box[]): Box {
  invariant(boxes.length > 0, 'missing ink boxes');
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) - x,
    height: Math.max(...boxes.map(b => b.y + b.height)) - y };
}
