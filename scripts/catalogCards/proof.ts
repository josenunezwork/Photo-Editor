import { CAPS, json, requireThat, type Plan } from './contract';
import { sha256 } from '../graphicsPack/contract';
import { thumbnailDimensions, thumbnailName } from './compose';

export const ASSERTION = 'The operator approves the originals’ semantic product identity and asserts sRGB inputs with opaque white output. Technical checks establish exact filename and byte bindings, not semantic recognition.';
const escape = (value: unknown): string => String(value).replace(/[&<>"']/gu, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export function proof(plan: Plan, final: boolean): string {
  const dimensions = thumbnailDimensions(plan.width, plan.height);
  const held = plan.rows.filter(row => row.status === 'held');
  const ready = plan.rows.filter(row => row.output);
  const exceptions = held.map(row => `<li id="row-${row.row}"><strong>Row ${row.row}: ${escape(row.id)} — SKU ${escape(row.sku)}</strong>: ${escape(row.reasons.join('; '))}<br>${escape(Object.entries(row.fields).map(([key, value]) => `${key}: ${value}`).join(' · '))}</li>`).join('');
  const cards = ready.map(row => {
    const fields = Object.entries(row.fields).map(([name, value]) => `<div><dt>${escape(name)}</dt><dd>${escape(value)}</dd></div>`).join('');
    const output = row.output!;
    const image = `${final ? 'evidence/' : ''}previews/${thumbnailName(output)}`;
    const full = final ? `deliverables/${output}` : row.preview ? `previews/${row.preview}` : image;
    return `<li id="row-${row.row}"><article><h3>Row ${row.row}: ${escape(row.id)}</h3><p>SKU <strong>${escape(row.sku)}</strong></p>
<a href="${escape(full)}"><img loading="lazy" width="${dimensions.width}" height="${dimensions.height}" alt="Composed card for row ${row.row}, ${escape(row.id)}, SKU ${escape(row.sku)}" src="${escape(image)}"></a>
${final ? '<p><a href="' + escape(full) + '">Open full-resolution card</a></p>' : row.preview ? '<p><a href="' + escape(full) + '">Open native-size sample</a></p>' : ''}
<dl>${fields}</dl><details><summary>Technical provenance</summary><pre>${escape(json({ master: row.master, masterSha256: row.masterSha256, photos: row.photos, fit: row.fit, output: row.output, outputSha256: row.outputSha256, pixelSha256: row.pixelSha256 }))}</pre></details></article></li>`;
  }).join('');
  const result = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"><title>Catalog Cards ${final ? 'Results' : 'Approval Review'}</title><style>body{font:16px system-ui;background:#1f1f22;color:#ececf0;margin:32px;line-height:1.5;overflow-wrap:anywhere}img{width:100%;height:auto;border:1px solid #80818c}a{color:#9fc3ff}a:focus-visible,summary:focus-visible{outline:2px solid white}pre{white-space:pre-wrap;overflow-wrap:anywhere}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:20px;list-style:none;padding:0}.grid li{border:1px solid #80818c;padding:12px}dl div{display:flex;gap:8px}dt{font-weight:bold}dd{margin:0}</style></head><body><main><h1>Catalog Cards ${final ? 'Results' : 'Approval Review'}</h1><p>${escape(ASSERTION)}</p><p>${ready.length} ready; ${held.length} held. <a href="#exceptions">Review exceptions</a> · <a href="#cards">Review cards</a></p><section id="exceptions"><h2>Exceptions (${held.length})</h2>${held.length ? `<ul>${exceptions}</ul>` : '<p>No held rows.</p>'}</section><section id="cards"><h2>Ready cards (${ready.length})</h2><p>${final ? 'Open each full-resolution card to inspect delivery.' : 'Each preview is derived from its composed card. Native-size samples are linked where available.'}</p><ol class="grid">${cards}</ol></section><details><summary>Plan provenance</summary><p>Plan SHA-256: <code>${sha256(json(plan))}</code></p><p>Partial allowance: ${plan.config.allowHeld}. Box: ${escape(json(plan.config.box))}</p></details></main></body></html>\n`;
  requireThat(Buffer.byteLength(result) <= CAPS.jsonBytes, 'proof-byte-cap');
  return result;
}
export function seal(plan: Plan): { digest: string; planSha256: string; proofSha256: string } {
  const binding = { planSha256: sha256(json(plan)), proofSha256: sha256(proof(plan, false)) };
  return { digest: sha256(json(binding)), ...binding };
}
export function report(plan: Plan): object {
  return { version: 1, approval: seal(plan).digest, planned: plan.rows.length,
    completed: plan.rows.filter(r => r.status === 'ready').length, held: plan.rows.filter(r => r.status === 'held').length,
    unfinished: 0, width: plan.width, height: plan.height, box: plan.config.box,
    providerCalls: 0, providerSpend: 0, rows: plan.rows };
}
