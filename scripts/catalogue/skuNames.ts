import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { isRecord } from '@/lib/guards';

const NAME = /^[a-z\d][a-z\d_-]{0,63}$/iu, RESERVED = /^(?:aux|con|nul|prn|com[1-9]|lpt[1-9])$/iu;

/** Reads the names for a package. Everything wrong with the list is said at once, so that it is put right in one go. */
export function readSkuNames(bytes: Uint8Array, known: ReadonlySet<string>, needed: Iterable<string>): ReadonlyMap<string, string> {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (!hasNoDuplicateJsonKeys(text, 2)) throw new Error('--sku-map requires a JSON object with unique source paths.');
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw)) throw new Error('--sku-map requires a JSON object from source paths to SKUs.');
  const skus = new Map<string, string>(), sharing = new Map<string, { readonly sku: string; readonly sources: string[] }>(), wrong: string[] = [];
  for (const [source, sku] of Object.entries(raw)) {
    if (!known.has(source)) wrong.push(`Unknown --sku-map source ${JSON.stringify(source)}.`);
    if (typeof sku !== 'string' || !NAME.test(sku) || RESERVED.test(sku)) {
      wrong.push(`Invalid portable SKU for ${JSON.stringify(source)}. Use 1–64 letters, digits, hyphens or underscores.`);
    } else {
      const same = sharing.get(sku.toLowerCase());
      if (same) same.sources.push(source); else sharing.set(sku.toLowerCase(), { sku, sources: [source] });
    }
    skus.set(source, String(sku));
  }
  for (const { sku, sources } of sharing.values()) {
    if (sources.length > 1) wrong.push(`Duplicate --sku-map SKU ${JSON.stringify(sku)}: ${sources.map(source => JSON.stringify(source)).join(', ')}.`);
  }
  for (const source of needed) if (!skus.has(source)) wrong.push(`Missing --sku-map SKU for ${JSON.stringify(source)}.`);
  if (wrong.length) throw new Error(wrong.join('\n'));
  return skus;
}
