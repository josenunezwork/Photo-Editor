import { encode } from '../campaignEditions/layouts/photo';
import { PNG } from 'pngjs';
import { render, planFit } from '../graphicsPack/render';
import type { Raster } from '../graphicsPack/decode';
import { copy } from './copy';
import { type Row, type Target, type Region } from './contract';
import type { RenderPlan } from './render';
import { design } from './design';
export const esc = (value: unknown): string => String(value).replace(/[&<>"']/gu, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export function annotated(row: Row, source: Raster, plans: RenderPlan[]): string {
  const target = { id: 'source', width: 900, height: 900, background: 'white' as const };
  const plan = planFit(source, target), pixels = render(source, plan), t = plan.transform;
  const rect = (r: Region, color: string, dashed = false) => `<rect x="${r.left * t.scale + t.translateX}" y="${r.top * t.scale + t.translateY}" width="${(r.right - r.left) * t.scale}" height="${(r.bottom - r.top) * t.scale}" fill="none" stroke="${color}" stroke-width="2" ${dashed ? 'stroke-dasharray="8 5"' : ''}/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900" viewBox="0 0 900 900"><image href="data:image/png;base64,${encode(900, 900, pixels).toString('base64')}" width="900" height="900"/>${row.features.map((f, i) => {
    const color = i ? '#006273' : '#9b3500';
    return rect(f.region, color) + plans.map(p => rect(p.crops[i]!.bounds, color, true)).join('')
      + `<circle cx="${f.anchor.x * t.scale + t.translateX}" cy="${f.anchor.y * t.scale + t.translateY}" r="5" fill="${color}" stroke="white" stroke-width="2"/><text x="${f.region.right * t.scale + t.translateX + 5}" y="${f.region.top * t.scale + t.translateY}" font-size="24" fill="${color}">${i + 1}</text>`;
  }).join('')}${row.heroFrame ? rect(row.heroFrame.bounds, '#724bad', true) : ''}${row.heroKeepClear?.regions.map(r => rect(r.bounds, '#b41453', true)).join('') ?? ''}</svg>`;
}
export interface Outcome { requestedHeroKeepClear?: unknown; key: string; id: string; target: Target; status: 'ready' | 'hold'; reason?: string; file?: string; sha256?: string; bytes?: number; plan?: RenderPlan }
export function annotatedCrops(row: Row, bytes: Buffer, plan: RenderPlan): { name: string; bytes: Buffer }[] {
  const png = PNG.sync.read(bytes), d = design(plan.target);
  return row.features.map((f, i) => {
    const well = d.details[i]!, t = plan.crops[i]!.originalToOutput, r = f.region;
    const pixels = Buffer.alloc(well.width * well.height * 4);
    for (let y = 0; y < well.height; y++) pixels.set(png.data.subarray(((well.y + y) * png.width + well.x) * 4,
      ((well.y + y) * png.width + well.x + well.width) * 4), y * well.width * 4);
    const x = r.left * t.scale + t.translateX - well.x, y = r.top * t.scale + t.translateY - well.y;
    const ax = f.anchor.x * t.scale + t.translateX - well.x, ay = f.anchor.y * t.scale + t.translateY - well.y;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${well.width}" height="${well.height}" viewBox="0 0 ${well.width} ${well.height}"><image width="${well.width}" height="${well.height}" href="data:image/png;base64,${encode(well.width, well.height, pixels).toString('base64')}"/><rect x="${x}" y="${y}" width="${(r.right - r.left) * t.scale}" height="${(r.bottom - r.top) * t.scale}" fill="none" stroke="white" stroke-width="5"/><rect x="${x}" y="${y}" width="${(r.right - r.left) * t.scale}" height="${(r.bottom - r.top) * t.scale}" fill="none" stroke="#006273" stroke-width="2"/><circle cx="${ax}" cy="${ay}" r="5" fill="none" stroke="white" stroke-width="4"/><circle cx="${ax}" cy="${ay}" r="5" fill="none" stroke="#006273" stroke-width="2"/></svg>`;
    return { name: `detail-${row.id}-${plan.target}-${i + 1}.svg`, bytes: Buffer.from(svg) };
  });
}
export function proof(outcomes: Outcome[], reviewDigest: string, partial: boolean): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${copy.title}</title><style>body{font:16px system-ui;background:#f4f3ef;color:#202b29;margin:32px}main{max-width:1500px;margin:auto}h1{font-size:32px}section{border-top:1px solid #aaa;padding:24px 0}img{height:auto;max-width:100%}.native{width:800px}.small{width:400px;max-width:none}.evidence{width:600px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:white;padding:16px}a{color:#154b85}summary{cursor:pointer;padding:12px}code{overflow-wrap:anywhere}.hold{border-left:6px solid #963c12;padding-left:20px}</style><main><h1>${copy.title}</h1><p>${copy.intro}</p><p>${copy.limits}</p><p>${copy.privacy}</p><p>${copy.approval}</p><p>Partial job: ${partial ? 'enabled' : 'disabled'}. Ready: ${outcomes.filter(o => o.status === 'ready').length}; held: ${outcomes.filter(o => o.status === 'hold').length}.</p><p>Exact review digest: <code>${reviewDigest}</code></p>${outcomes.map(o => `<section class="${o.status}"><h2>${esc(o.key)} — ${o.status === 'ready' ? copy.ready : copy.hold}</h2>${Object.hasOwn(o, 'requestedHeroKeepClear') ? `<p>${copy.keepClear}</p><pre>${esc(JSON.stringify(o.requestedHeroKeepClear, null, 2))}</pre>` : ''}${o.status === 'hold' ? `<p>${esc(o.reason)}</p>` : `${o.plan?.hero.frame ? `<p>${copy.framed}</p><pre>${esc(JSON.stringify(o.plan.hero.frame, null, 2))}</pre>` : ''}<p><a href="${o.file}">${copy.native}</a> · <a href="source-${o.id}.svg">Annotated Source</a></p><a href="${o.file}"><img class="native" src="${o.file}" alt="${esc(o.key)}" loading="lazy"></a><h3>${copy.small}</h3><img class="small" width="400" src="${o.file}" alt="400 px ${esc(o.key)}" loading="lazy"><details><summary>${copy.annotated}</summary><img class="evidence" src="source-${o.id}.svg" alt="Source geometry" loading="lazy"></details><details><summary>Inspect Annotated Details</summary>${[1, 2].map(n => `<p><a href="detail-${o.id}-${o.target}-${n}.svg">Detail ${n}: approved evidence box and anchor</a></p><img src="detail-${o.id}-${o.target}-${n}.svg" alt="Annotated detail ${n}" loading="lazy">`).join('')}</details><details><summary>Original pixel bounds, transforms and text metrics</summary><pre>${esc(JSON.stringify(o.plan, null, 2))}</pre></details>`}</section>`).join('')}</main></html>`;
}
