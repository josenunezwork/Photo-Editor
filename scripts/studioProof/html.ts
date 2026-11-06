import { createHash } from 'node:crypto';
import { COPY, countNoun, dimensionText } from './copy';
import { parseJson, type Proof } from './contract';
import { REVIEWER_CSS, REVIEWER_SCRIPT } from './reviewer';
const escape = (value: string): string => value.replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const safeJson = (value: unknown): string => JSON.stringify(value).replace(/[<>&\u2028\u2029]/gu, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
const hash = (text: string): string => createHash('sha256').update(text).digest('base64');

export function proofHtml(proof: Proof, previews: Buffer[]): string {
  const data = safeJson({ edition: proof.edition, copy: COPY, items: proof.items.map((item, index) => ({
    id: item.id, name: item.name, previewSha256: item.previewSha256,
    width: item.previewWidth, height: item.previewHeight, image: 'data:image/png;base64,' + previews[index]!.toString('base64'),
  })) });
  const script = 'const data = ' + data + ';\n' + parseJson.toString() + '\n' + countNoun.toString() + '\n' + dimensionText.toString() + '\n' + REVIEWER_SCRIPT;
  const csp = `default-src 'none'; script-src 'sha256-${hash(script)}'; style-src 'sha256-${hash(REVIEWER_CSS)}'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${escape(csp)}"><meta name="referrer" content="no-referrer"><title>${COPY.title}</title><style>${REVIEWER_CSS}</style></head>
<body><header><p class="muted">${COPY.brand}</p><h1>${COPY.title}</h1><p>${COPY.intro}</p><p class="muted">${COPY.previewNotice}</p><p class="muted">${COPY.privacy}</p><p class="edition">${COPY.edition}: ${proof.edition}</p>
<div class="toolbar"><label for="filter">${COPY.filter}</label><select id="filter"><option value="all">${COPY.all}</option><option value="undecided">${COPY.undecided}</option><option value="revise">${COPY.revise}</option><option value="approve">${COPY.approve}</option><option value="reject">${COPY.reject}</option></select><button type="button" id="refresh-filter" hidden>${COPY.refresh}</button><button type="button" id="download" disabled>${COPY.download}</button><label class="load-label" for="load">${COPY.load}<input id="load" type="file" accept=".json,application/json"></label></div>
<p id="progress" role="status" aria-label="${COPY.progress}"></p><p id="shown" class="muted"></p><p id="save-status">${COPY.initial}</p></header>
<main><p id="unavailable">${COPY.unavailable}</p><p id="empty" hidden>${COPY.empty}</p><div id="photos"></div></main>
<footer class="save-bar"><div class="save-detail"><p id="compact-progress"></p><p id="compact-status" role="status">${COPY.initial}</p></div><button type="button" id="download-footer" disabled>${COPY.downloadCheckpoint}</button></footer>
<dialog id="zoom" aria-labelledby="zoom-title"><button type="button" id="close-zoom">${COPY.close}</button><h2 id="zoom-title">${COPY.zoomTitle}</h2><img id="zoom-image" alt=""><p>${COPY.previewNotice}</p></dialog>
<script>${script}</script></body></html>\n`;
}
