import { sha256 } from '../graphicsPack/contract';
import { json } from './contract';
import { APPEARANCE_COPY as COPY } from './appearanceCopy';
import type { AppearanceReport, AppearanceRow } from './appearanceProduce';

export const TRANSFORM = 'original-bytes→native-orientation→Chromium-default-colour→opaque-SDR-sRGB-RGBA8→canonical-PNG';
export function decisionTemplate(report: AppearanceReport) {
  return { schemaVersion: 1, method: report.method, reportSha256: sha256(json(report)), decisions: report.rows.filter(r => r.status === 'candidate').map(r => ({
    id: r.id, decision: 'hold', sourceSha256: r.sourceSha256, profileSha256: r.admission?.profile?.sha256 ?? null,
    candidateSha256: r.candidateSha256, pixelSha256: r.pixelSha256, width: r.width, height: r.height,
    format: 'opaque-srgb-png', transform: TRANSFORM, rendererSha256: sha256(json(r.renderer)),
  })) };
}
function rowHtml(r: AppearanceRow): string {
  const heading = `heading-${r.id}`;
  const content = r.status === 'candidate' ? `<p>${COPY.dimensions(r.width!, r.height!, r.admission!.orientation)}</p>
    <section><div><a href="${r.display}" aria-labelledby="${heading} source-${r.id}"><span id="source-${r.id}">${COPY.source} — ${COPY.native}</span></a>
    <img loading="eager" src="${r.display}" alt="${COPY.source} ${r.id}"></div>
    <div><a href="${r.candidate}" aria-labelledby="${heading} candidate-${r.id}"><span id="candidate-${r.id}">${COPY.candidate} — ${COPY.native}</span></a>
    <img loading="eager" src="${r.candidate}" alt="${COPY.candidate} ${r.id}"></div></section>
    <label><input id="${r.id}" type="checkbox" aria-labelledby="${heading} approve-${r.id}"> <span id="approve-${r.id}">${COPY.approve}</span></label>
    <p>${COPY.candidateHash}: <code>${r.candidateSha256}</code></p>` : `<p>${COPY.held} ${r.reason}</p>`;
  return `<article aria-labelledby="${heading}"><h2 id="${heading}">${r.id}</h2>${content}</article>`;
}
export function appearanceProof(report: AppearanceReport): string {
  const data = json(decisionTemplate(report)).replace(/</gu, '\\u003c');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${COPY.title}</title><style>body{background:#181818;color:#ececf0;font:16px system-ui;max-width:1200px;margin:auto;padding:24px}article{border:1px solid #80818c;border-radius:6px;padding:16px;margin:20px 0}section{display:grid;grid-template-columns:1fr 1fr;gap:20px}img{width:100%;height:320px;object-fit:contain}a{color:#b5d3ff}label,button{display:block;padding:12px;margin:12px 0}button{background:#245fc7;color:white;border:1px solid #7aa8ff;border-radius:6px;font:inherit}input{width:20px;height:20px}p{line-height:1.5}code{overflow-wrap:anywhere}a:focus,button:focus,input:focus{outline:3px solid #7aa8ff}@media(max-width:640px){section{grid-template-columns:1fr}}</style><h1>${COPY.title}</h1><p>${COPY.scope}</p><p>${COPY.review}</p><p>${COPY.counts(report.candidates, report.held, report.newlyAccepted)}</p>${report.rows.map(rowHtml).join('')}<button id="save" type="button">${COPY.save}</button><script id="decisions" type="application/json">${data}</script><script src="review.js" defer></script></html>\n`;
}
