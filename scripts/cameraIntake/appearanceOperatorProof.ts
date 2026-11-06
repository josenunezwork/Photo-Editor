import { json } from './contract';
import { APPEARANCE_COPY as COPY } from './appearanceCopy';
import type { AppearanceReport, AppearanceRow } from './appearanceProduce';
import { decisionTemplate } from './appearanceProof';

function rowHtml(r: AppearanceRow): string {
  const heading = `heading-${r.id}`;
  const content = r.status === 'candidate' ? `<p>${COPY.dimensions(r.width!, r.height!, r.admission!.orientation)}</p>
    <details data-photo="${r.id}"><summary>${COPY.openPair(r.id)}</summary>
    <section><a href="${r.display}">${COPY.sourcePhoto(r.id)}</a><a href="${r.candidate}">${COPY.candidatePhoto(r.id)}</a></section>
    <template><section><img src="${r.display}" width="${r.width}" height="${r.height}" alt="${COPY.source} ${r.id}">
    <img src="${r.candidate}" width="${r.width}" height="${r.height}" alt="${COPY.candidate} ${r.id}"></section></template>
    <div data-pair></div></details>
    <p id="status-${r.id}" role="status">${COPY.unopened}</p>
    <label><input id="${r.id}" type="checkbox" disabled aria-describedby="status-${r.id}"> ${COPY.approvePhoto(r.id)}</label>
    <p>${COPY.candidateHash}: <code>${r.candidateSha256}</code></p>` : `<p>${r.status === 'skipped' ? COPY.skipped : COPY.held} ${r.reason}</p>`;
  return `<article aria-labelledby="${heading}"><h2 id="${heading}">${r.id}</h2>${content}</article>`;
}

/** Native image URLs stay inert in templates until the operator opens that exact pair. */
export function appearanceOperatorProof(report: AppearanceReport): string {
  const data = json(decisionTemplate(report)).replace(/</gu, '\\u003c');
  const messages = json({ loading: COPY.loading, loaded: COPY.loaded, failed: COPY.failed }).replace(/</gu, '\\u003c');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${COPY.title}</title><style>body{background:#181818;color:#ececf0;font:16px system-ui;max-width:1200px;margin:auto;padding:24px}article{border:1px solid #80818c;border-radius:6px;padding:16px;margin:20px 0}section{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;margin:16px 0}img{width:100%;height:320px;object-fit:contain}a{color:#b5d3ff}label,button,summary{padding:12px;margin:12px 0}label,button{display:block}summary{cursor:pointer;border:1px solid #80818c;border-radius:6px}button{background:#245fc7;color:white;border:1px solid #7aa8ff;border-radius:6px;font:inherit}input{width:20px;height:20px}input:disabled{cursor:not-allowed}p{line-height:1.5}code{overflow-wrap:anywhere}a:focus-visible,button:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #7aa8ff;outline-offset:3px}summary:hover,button:hover{background:#34343c}@media(max-width:640px){section{grid-template-columns:minmax(0,1fr)}body{padding:16px}}</style><h1>${COPY.title}</h1><p>${COPY.scope}</p><p>${COPY.review}</p><p>${COPY.onDemand}</p><p>${COPY.counts(report.candidates, report.held, report.newlyAccepted)} ${COPY.skippedCount(report.skipped)}</p><noscript><p>${COPY.scriptRequired}</p></noscript>${report.rows.map(rowHtml).join('')}<button id="save" type="button">${COPY.save}</button><script id="decisions" type="application/json">${data}</script><script id="review-messages" type="application/json">${messages}</script><script src="review.js" defer></script></html>\n`;
}
