/** Structural equivalents of core's public inputs; the sheet owns no release authority. */
export interface SheetContext {
  brand: { name: string; accent: string; priceLabel: string };
  font: Buffer;
}
export interface SheetPromotion {
  row: number; id: string; sku: string; product: string; price: string;
  photoSha256: string; cardSha256: string;
}
export interface SheetResult { bytes: Buffer; pages: { page: number; rowIds: string[] }[] }

export class SheetHold extends Error {
  readonly rowIds: readonly string[];
  constructor(message: string, rowIds: readonly string[]) {
    super(message.slice(0, 240));
    this.name = 'SheetHold';
    this.rowIds = Object.freeze([...new Set(rowIds)]);
  }
}

export const CAPS = {
  rows: 200, fontBytes: 4 * 1024 ** 2, inputBytes: 512 * 1024 ** 2,
  imageBytes: 128 * 1024 ** 2, pdfBytes: 128 * 1024 ** 2,
  work: 2_000_000_000, operationMs: 30_000, totalMs: 300_000,
} as const;
export const PHOTO = { id: 'sheet', width: 700, height: 272, background: 'white' as const };
export const PAGE = { width: 816, height: 1056, perPage: 6 } as const;
export function requireThat(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
export function textValid(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && value.trim().length > 0 && !/[\u0000-\u001f\u007f]/u.test(value);
}
export function snapshot(context: SheetContext, promotions: readonly SheetPromotion[]): {
  context: SheetContext; rows: SheetPromotion[];
} {
  requireThat(context && context.brand && Buffer.isBuffer(context.font)
    && context.font.length > 0 && context.font.length <= CAPS.fontBytes, 'sheet-invalid-font-input');
  const { brand } = context;
  requireThat(textValid(brand.name, 80) && textValid(brand.priceLabel, 40)
    && /^#[a-fA-F0-9]{6}$/u.test(brand.accent), 'sheet-invalid-brand-input');
  requireThat(Array.isArray(promotions) && promotions.length > 0 && promotions.length <= CAPS.rows, 'sheet-row-count-cap');
  const ids = new Set<string>(), ordinals = new Set<number>();
  for (const p of promotions) {
    requireThat(p && Number.isSafeInteger(p.row) && p.row > 0 && textValid(p.id, 120)
      && !ids.has(p.id) && !ordinals.has(p.row), 'sheet-invalid-promotion-identity');
    requireThat(typeof p.photoSha256 === 'string' && /^[a-f0-9]{64}$/u.test(p.photoSha256)
      && typeof p.cardSha256 === 'string' && /^[a-f0-9]{64}$/u.test(p.cardSha256), 'sheet-invalid-source-digest');
    ids.add(p.id); ordinals.add(p.row);
  }
  const invalid = promotions.filter(p => !textValid(p.product, 200) || !textValid(p.price, 96) || !textValid(p.sku, 96));
  if (invalid.length) throw new SheetHold('sheet-field-text-limit', invalid.map(p => p.id));
  return { context: { brand: { name: brand.name, priceLabel: brand.priceLabel, accent: brand.accent }, font: Buffer.from(context.font) },
    rows: promotions.map(p => ({ row: p.row, id: p.id, sku: p.sku, product: p.product, price: p.price,
      photoSha256: p.photoSha256, cardSha256: p.cardSha256 })) };
}
export function paginate(rows: readonly SheetPromotion[]): SheetResult['pages'] {
  return Array.from({ length: Math.ceil(rows.length / PAGE.perPage) }, (_, index) => ({
    page: index + 1, rowIds: rows.slice(index * PAGE.perPage, (index + 1) * PAGE.perPage).map(p => p.id),
  }));
}
