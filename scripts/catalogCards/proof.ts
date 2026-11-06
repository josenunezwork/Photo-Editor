import { CAPS, json, requireThat, type Plan } from './contract';
import { sha256 } from '../graphicsPack/contract';

export const ASSERTION = 'The operator approves the originals’ semantic product identity and asserts sRGB inputs with opaque white output. Technical checks establish exact filename and byte bindings, not semantic recognition.';
const escape = (value: unknown): string => String(value).replace(/[&<>"']/gu, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export function proof(plan: Plan, final: boolean): string {
  const rows = plan.rows.map(row => `<li id="row-${row.row}"><h2>Row ${row.row}: ${escape(row.id)} — ${row.status}</h2>
<p>SKU <code>${escape(row.sku)}</code> → ${escape(row.photos.map(p => p.name).join(', ') || 'No exact photo')} → ${escape(row.master ?? 'No master')}</p>
${row.reasons.length ? `<p>Held: ${escape(row.reasons.join('; '))}</p>` : ''}
${row.output && (final || row.preview) ? `<a href="${final ? 'deliverables' : 'previews'}/${row.output}"><img ${final ? 'loading="lazy" ' : ''}alt="Composed card for row ${row.row}, ${escape(row.id)}" src="${final ? 'deliverables' : 'previews'}/${row.output}"></a>` : ''}
<details><summary>Exact fields, hashes and fitted geometry</summary><pre>${escape(json({ fields: row.fields, masterSha256: row.masterSha256, photos: row.photos, reasons: row.reasons, fit: row.fit, output: row.output, outputSha256: row.outputSha256 }))}</pre></details></li>`).join('\n');
  const result = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"><title>Catalog Cards ${final ? 'Results' : 'Approval Review'}</title><style>body{font:16px system-ui;background:#1f1f22;color:#ececf0;margin:32px;max-width:1100px;line-height:1.5;overflow-wrap:anywhere}img{max-width:100%;height:auto;border:1px solid #80818c}a{color:#9fc3ff}a:focus-visible{outline:2px solid white}pre{white-space:pre-wrap;overflow-wrap:anywhere}li{margin:32px 0}</style><h1>Catalog Cards ${final ? 'Results' : 'Approval Review'}</h1><p>${escape(ASSERTION)}</p><p>${plan.rows.filter(r => r.status === 'ready').length} ready; ${plan.rows.filter(r => r.status === 'held').length} held. Partial allowance: ${plan.config.allowHeld}. Box: ${escape(json(plan.config.box))}.</p><p>${final ? 'All results appear below. Only a successful verify establishes delivery; inspect each card at native size.' : 'Review these actual composed samples and every row binding before approving. The first three ready rows are samples; no held row has a placeholder.'}</p><p>Plan SHA-256: <code>${sha256(json(plan))}</code></p><ol>${rows}</ol></html>\n`;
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
