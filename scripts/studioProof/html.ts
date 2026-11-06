import { createHash } from 'node:crypto';
import { COPY, countNoun, dimensionText } from './copy';
import { htmlByteLimit, parseJson, type Proof, type ProofItem } from './contract';
import { hashChunks } from './io';
import { REVIEWER_CSS, REVIEWER_SCRIPT } from './reviewer';
import { RETOUCH_CSS, retouchScript } from './retouch';
const escape = (value: string): string => value.replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const safeJson = (value: unknown): string => JSON.stringify(value).replace(/[<>&\u2028\u2029]/gu, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
const hash = (text: string): string => createHash('sha256').update(text).digest('base64');

type ReadPreview = (item: ProofItem) => Promise<Buffer>;
async function* scriptChunks(proof: Proof, readPreview: ReadPreview): AsyncGenerator<string> {
  yield 'const data = {"edition":' + safeJson(proof.edition) + ',"copy":' + safeJson(COPY) + ',"items":[';
  for (const [index, item] of proof.items.entries()) {
    if (index) yield ',';
    const scale = Math.min(item.previewWidth / item.width, item.previewHeight / item.height);
    const tx = Math.floor(Math.max(0, (item.previewWidth - item.width * scale) / 2));
    const ty = Math.floor(Math.max(0, (item.previewHeight - item.height * scale) / 2));
    yield safeJson({ id: item.id, name: item.name, previewSha256: item.previewSha256,
      ...(proof.schemaVersion === 3 ? { bounds: [tx, ty, tx + item.width * scale, ty + item.height * scale] } : {}),
      width: item.previewWidth, height: item.previewHeight,
      image: 'data:image/png;base64,' + (await readPreview(item)).toString('base64') });
  }
  yield ']};\n' + parseJson.toString() + '\n' + countNoun.toString() + '\n' + dimensionText.toString() + '\n' + (proof.schemaVersion === 3 ? retouchScript() : REVIEWER_SCRIPT);
}

/** Two bounded passes bind the inline data to CSP without holding all preview buffers or HTML. */
export async function* proofHtml(proof: Proof, readPreview: ReadPreview): AsyncGenerator<string> {
  const css = proof.schemaVersion === 3 ? RETOUCH_CSS : REVIEWER_CSS;
  const script = await hashChunks(scriptChunks(proof, readPreview), htmlByteLimit(proof));
  const scriptHash = Buffer.from(script.sha256, 'hex').toString('base64');
  const csp = `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'sha256-${hash(css)}'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`;
  yield `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${escape(csp)}"><meta name="referrer" content="no-referrer"><title>${COPY.title}</title><style>${css}</style></head>
<body><header><p class="muted">${COPY.brand}</p><h1>${COPY.title}</h1><p>${COPY.intro}</p><p class="muted">${COPY.previewNotice}</p><p class="muted">${COPY.privacy}</p><p class="edition">${COPY.edition}: ${proof.edition}</p>
<div class="toolbar"><label for="filter">${COPY.filter}</label><select id="filter"><option value="all">${COPY.all}</option><option value="undecided">${COPY.undecided}</option><option value="revise">${COPY.revise}</option><option value="approve">${COPY.approve}</option><option value="reject">${COPY.reject}</option></select><button type="button" id="refresh-filter" hidden>${COPY.refresh}</button><button type="button" id="download" disabled>${COPY.download}</button><label class="load-label" for="load">${COPY.load}<input id="load" type="file" accept=".json,application/json"></label></div>
<p id="progress" role="status" aria-label="${COPY.progress}"></p><p id="shown" class="muted"></p><p id="save-status">${COPY.initial}</p></header>
<main><p id="unavailable">${COPY.unavailable}</p><p id="empty" hidden>${COPY.empty}</p><div id="photos"></div></main>
<footer class="save-bar"><div class="save-detail"><p id="compact-progress"></p><p id="compact-status" role="status">${COPY.initial}</p></div><button type="button" id="download-footer" disabled>${COPY.downloadCheckpoint}</button></footer>
<dialog id="zoom" aria-labelledby="zoom-title"><button type="button" id="close-zoom">${COPY.close}</button><h2 id="zoom-title">${COPY.zoomTitle}</h2><img id="zoom-image" alt=""><p>${COPY.previewNotice}</p></dialog>
<script>`;
  yield* scriptChunks(proof, readPreview);
  yield '</script></body></html>\n';
}
