import type { EditionRelease, ReleaseFile } from '../campaignEditions/types';
import type { Plan } from './contract';
import { copy } from './copy';

function boundedJoin<T>(items: readonly T[], render: (item: T, index: number) => string, cap: number): string {
  const parts: string[] = []; let bytes = 0;
  for (const [index, item] of items.entries()) {
    const part = render(item, index); bytes += Buffer.byteLength(part);
    if (bytes > cap) throw new Error('proof-construction-byte-cap');
    parts.push(part);
  }
  return parts.join('');
}
const packetCap = 512 * 1024, privateCap = 4 * 1024 ** 2;

export function escape(value: string): string { return value.replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!); }
function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escape(title)}</title><style>html{scroll-padding:12px}body{font:16px/1.55 system-ui,sans-serif;color:#20242a;background:#f6f7f9;max-width:1100px;margin:auto;padding:24px}a{scroll-margin:12px;color:#1551a1;text-decoration:underline}.preview{display:block}.skip{position:absolute;top:-100px}.skip:focus{top:8px;background:white;padding:10px}a:focus-visible{outline:3px solid #1551a1;outline-offset:4px}section,article{background:white;border:1px solid #c3c8d0;border-radius:6px;padding:18px;margin:20px 0}h1,h2,h3,p{overflow-wrap:anywhere}dl{display:grid;grid-template-columns:90px 1fr;gap:4px}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}.channels{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:18px}img{display:block;width:100%;height:280px;object-fit:contain;background:#edf0f4;margin-top:8px}li{overflow-wrap:anywhere}code{white-space:pre-wrap}nav{display:flex;flex-wrap:wrap;gap:12px}@media(max-width:500px){body{padding:12px}dl{grid-template-columns:1fr}dd{margin-bottom:8px}}</style></head><body><a class="skip" href="#content">Skip to content</a><main id="content"><h1>${escape(title)}</h1>${body}</main></body></html>\n`;
}
const label = (row: EditionRelease['rows'][number]): string => `${row.id} · ${row.product} · ${row.price} · SKU ${row.sku}`;
function facts(row: EditionRelease['rows'][number]): string {
  return `<dl><dt>Offer</dt><dd>${escape(row.id)}</dd><dt>Product</dt><dd>${escape(row.product)}</dd><dt>Price</dt><dd>${escape(row.price)}</dd><dt>SKU</dt><dd>${escape(row.sku)}</dd></dl>`;
}
export function packetProof(location: string, rows: EditionRelease['rows'], files: ReleaseFile[]): string {
  return page(`${copy.title} — ${location}`, `<p>${escape(copy.packetNotice)}</p><p>Location: <strong>${escape(location)}</strong></p><nav id="navigation" aria-label="Offers">${boundedJoin(rows, (row, i) => `<a href="#offer-${i}">${escape(label(row))}</a>`, packetCap)}</nav>${boundedJoin(rows, (row, i) => `<article id="offer-${i}"><h2>${escape(label(row))}</h2>${facts(row)}<div class="channels">${(['square', 'story', 'banner'] as const).map(channel => {
    const file = files.find(file => file.rowId === row.id && file.channel === channel);
    const name = `${location} · ${label(row)} · ${channel}`;
    return file ? `<section><h3>${channel}</h3><a class="preview" href="../${escape(file.path)}" aria-label="${escape(name)}">Open ${channel} PNG<img loading="lazy" src="../${escape(file.path)}" alt="${escape(name)}"></a></section>`
      : `<section><h3>${channel}</h3><p>${copy.unavailable}</p></section>`;
  }).join('')}</div><a href="#navigation">Back to offers</a></article>`, packetCap)}`);
}
function privateRow(row: EditionRelease['rows'][number]): string {
  return `<article><h3>${escape(label(row))}</h3>${facts(row)}<p>Source status: ${row.status}</p><ul>${row.cells.map(cell => `<li>${cell.target}: ${cell.status}${cell.reason ? ` — ${escape(cell.reason)}` : ''}${cell.target === 'line-sheet' ? ' (excluded from every location packet)' : ''}</li>`).join('')}</ul></article>`;
}
export function preview(plan: Plan): string {
  const rows = plan.inputs.editionPlan.rows;
  return page(copy.privateTitle, `<p>${copy.privateNotice}</p><p>Artwork release approval: <code>${plan.inputs.releaseApproval}</code></p><p>CSV SHA-256: <code>${plan.inputs.mapSha256}</code></p><p>Routed assignments: ${plan.totals.assignments}; locations: ${plan.totals.locations}; ZIPs: ${plan.totals.zips}; PNG copies: ${plan.totals.pngCopies}; total ZIP bytes: ${plan.totals.transferBytes}.</p><nav aria-label="Locations">${plan.stores.map(store => `<a href="#location-${store.location}">${escape(store.location)}</a>`).join('')}<a href="#unmapped">Unmapped promotions</a></nav>${boundedJoin(plan.stores, store => `<section id="location-${store.location}"><h2>Location ${escape(store.location)} — ${store.status}</h2>${boundedJoin(store.promotionIds, id => privateRow(rows.find(row => row.id === id)!), privateCap)}<h3>${copy.expected}</h3>${store.proof ? `<p>locations/${store.location}/client.zip (${store.zipBytes} bytes)</p><ul>${[...store.pngs, store.proof].map(file => `<li>${escape(file.path)} (${file.bytes} bytes; SHA-256 ${file.sha256})</li>`).join('')}</ul>` : `<p>${copy.noPacket}</p>`}</section>`, privateCap)}<section id="unmapped"><h2>${copy.unmapped}</h2>${boundedJoin(rows.filter(row => plan.unmappedRows.includes(row.row)), privateRow, privateCap)}</section>`);
}
