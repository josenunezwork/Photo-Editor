import type { Manifest } from './contract';
import type { SourceInfo } from './decode';
import type { FitPlan, PixelCheck } from './render';

export interface Row {
  assetIndex: number; targetIndex: number; status: 'passed' | 'withheld'; reason: string | null;
  sourceSha256: string; targetSha256: string; bindingSha256: string;
  source: SourceInfo | null; fit: FitPlan | null; output: string | null;
  outputSha256: string | null; bytes: number; checks: PixelCheck | null; elapsedMs: number;
}
export interface Report {
  schemaVersion: 1; status: 'complete' | 'partial'; manifestSha256: string;
  planned: number; completed: number; withheld: number; outputBytes: number;
  elapsedSeconds: number; secondsPerOutput: number | null;
  sourcePreviews: (string | null)[]; rows: Row[];
  method: string;
}
export const METHOD = 'Full-frame uniform contain; original to each target; premultiplied linear-light clamped Lanczos-3; explicit opaque white; lossless RGBA8 PNG. Technical pass only; no creative, subject, channel or ad-policy approval.';

function escape(value: string): string {
  return value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;').replace(/'/gu, '&#39;');
}

export function proofHtml(manifest: Manifest, report: Report): string {
  const cards = report.rows.map((row, index) => {
    const asset = manifest.assets[row.assetIndex]!, target = manifest.targets[row.targetIndex]!;
    const preview = report.sourcePreviews[row.assetIndex];
    const image = (path: string, alt: string): string => `<a href="${escape(path)}"><img loading="lazy" src="${escape(path)}" alt="${escape(alt)}"></a>`;
    return `<article id="case-${index + 1}"><h2><a href="#case-${index + 1}">${index + 1}. ${escape(asset.id)} → ${escape(target.id)}</a></h2>
<p class="${row.status}">${row.status === 'passed' ? 'TECHNICAL PASS' : 'WITHHELD'} · ${target.width} × ${target.height} px · opaque white</p>
<div class="pair"><figure>${preview ? image(preview, 'Original frame preview: ' + asset.id) : '<p>Source preview unavailable</p>'}<figcaption>Original full frame — white preview</figcaption></figure>
<figure>${row.output ? image(row.output, 'Delivery: ' + asset.id + ' / ' + target.id) : `<p>${escape(row.reason ?? 'Withheld')}</p>`}<figcaption>${row.output ? 'Delivery PNG — click for actual size' : 'No delivery file'}</figcaption></figure></div>
<p>${row.fit ? `Scale ${row.fit.transform.scale.toFixed(6)} · full frame, no crop · padding left/top ${row.fit.transform.translateX}/${row.fit.transform.translateY} px` : 'No admitted transform'}</p>
<details><summary>Source, hash binding and checks</summary><pre>${escape(JSON.stringify({ sourcePath: asset.path, attribution: asset.attribution, ...row }, null, 2))}</pre></details></article>`;
  }).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Graphics Delivery Pack Proof</title><style>body{font:15px system-ui;margin:24px;background:#1f1f22;color:#ececf0}a{color:#9dc0ff}header{max-width:1000px}nav{display:flex;gap:12px;flex-wrap:wrap}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,560px),1fr));gap:20px}article{background:#26262b;border:1px solid #666;padding:16px;min-width:0}h2{font-size:18px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:10px}figure{margin:0;min-width:0}figure>a,figure>p{display:flex;height:240px;align-items:center;justify-content:center;background:#fff;color:#222}img{display:block;max-width:100%;max-height:240px;object-fit:contain}figcaption{margin-top:8px}pre{white-space:pre-wrap;overflow-wrap:anywhere}.passed{border-left:4px solid #34d399;padding-left:8px}.withheld{border-left:4px solid #f59e0b;padding-left:8px}summary{cursor:pointer}footer{margin:24px 0}@media print{body{background:#fff;color:#000}article{break-inside:avoid;background:#fff}details{display:none}}</style></head><body>
<header><h1>Graphics Delivery Pack Proof</h1><p><strong>${report.status.toUpperCase()}: ${report.completed} / ${report.planned} completed; ${report.withheld} withheld.</strong></p><p>${escape(METHOD)}</p><p>Previews are reduced for navigation. Inspect the linked delivery at actual size for lettering and edges. White previews flatten transparency as explicitly requested for delivery. Source paths and attribution are private pack metadata.</p><nav><a href="report.json">Row report</a><a href="manifest.json">Target / asset manifest</a><a href="verification.json">Disk verification</a><a href="SHA256SUMS">Hashes</a><a href="COMPLETE.json">Completion marker</a></nav><p>Targets: ${manifest.targets.map(t => `${escape(t.id)} (${t.width} × ${t.height} px)`).join(' · ')}</p></header><main>${cards}</main><footer><a href="#">Back to top</a></footer></body></html>`;
}
