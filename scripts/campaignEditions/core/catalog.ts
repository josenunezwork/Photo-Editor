import { join } from 'node:path';
import { verify as verifyCatalog } from '../../catalogCards/workflow';
import { seal as catalogSeal } from '../../catalogCards/proof';
import { inspectSource } from '../../graphicsPack/decode';
import { read, tree, fence } from './io';
import { CAPS, digest, requireThat, sha256, source, type Request, type SourceRecord, type SourceRow } from './contract';

export async function captureCatalog(request: Request): Promise<{ source: SourceRecord; font: Buffer; photo: (row: SourceRow) => Promise<Buffer>; unchanged: () => Promise<void> }> {
  const before = await tree(request.catalog);
  for (const dir of before.directories) for (const entry of dir.state.entries) {
    requireThat(entry.directory || entry.size <= CAPS.sourceFile, 'catalog-file-byte-cap');
  }
  // Only the fixed in-repository verifier can admit rows and evidence names.
  const plan = await verifyCatalog(request.catalog);
  requireThat(plan.rows.length <= CAPS.rows, 'campaign-row-cap');
  for (const field of [request.productField, request.priceField]) requireThat(plan.rows.some(r => Object.hasOwn(r.fields, field)), 'catalog-field-not-found: ' + field);
  const font = await read(join(request.catalog, 'evidence', 'batch', 'font.ttf'), CAPS.sourceFile);
  requireThat(sha256(font) === plan.batch.find(f => f.name === 'font.ttf')?.sha256, 'catalog-font-binding-mismatch');
  const provenance = source({ version: 1, catalog: request.catalog, catalogApproval: catalogSeal(plan).digest,
    catalogPlanSha256: digest(plan), treeSha256: digest(before), fontSha256: sha256(font),
    productField: request.productField, priceField: request.priceField,
    rows: plan.rows.map(row => {
      const product = row.fields[request.productField] ?? '', price = row.fields[request.priceField] ?? '';
      const reasons = [...row.reasons.map(r => `catalog: ${r}`)];
      if (!product.trim()) reasons.push('missing-product-field'); if (!price.trim()) reasons.push('missing-price-field');
      if (row.status === 'held') requireThat(reasons.length > 0, 'unexplained-catalog-hold');
      const photo = row.photos.length === 1 ? row.photos[0]! : null;
      if (row.status === 'ready') requireThat(photo && row.outputSha256 && row.output, 'incomplete-catalog-source');
      return { row: row.row, id: row.id, sku: row.sku, product, price, photo: photo?.name ?? null,
        photoSha256: photo?.sha256 ?? '', cardSha256: row.outputSha256 ?? '', upstreamReasons: reasons };
    }) });
  await fence(request.catalog, before);
  return { source: provenance, font, unchanged: () => fence(request.catalog, before), photo: async row => {
    requireThat(provenance.rows.includes(row) && row.photo && row.photoSha256 && !row.upstreamReasons.length, 'unselected-photo-refused');
    const bytes = await read(join(request.catalog, 'evidence', 'photos', row.photo), CAPS.sourceFile);
    requireThat(sha256(bytes) === row.photoSha256, 'catalog-photo-binding-mismatch'); inspectSource(bytes); return bytes;
  } };
}

/** Publication requires the same verified run and filesystem identities that review selected. */
export async function assertCatalog(request: Request, expected: SourceRecord): Promise<() => Promise<void>> {
  const captured = await captureCatalog(request);
  requireThat(digest(captured.source) === digest(expected), 'catalog-changed-since-approval');
  return captured.unchanged;
}
