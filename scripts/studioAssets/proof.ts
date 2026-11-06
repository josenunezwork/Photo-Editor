import { VISIBILITY_COPY, visibilityRuleText, visibilityCandidateText, visibilityRegionText, selectedArtworkText } from './copy';
import { alphaText, assumptionText, boxText, COPY, dimensionsText, discardedText, inspectionText, logoText, operationText, placementText, summaryText } from './copy';
import type { Plan } from './plan';
import type { Report, Row } from './produce';
import type { Box } from './pixels/index';

const escape = (text: unknown): string => String(text).replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
function figure(file: string, label: string, nativeWidth?: number, region?: { box: Box; width: number; height: number }): string {
  const overlay = region ? `<span class="region" title="${escape(boxText(region.box))}" style="left:${100 * region.box.x / region.width}%;top:${100 * region.box.y / region.height}%;width:${100 * region.box.width / region.width}%;height:${100 * region.box.height / region.height}%"></span>` : '';
  return `<figure><figcaption>${escape(label)}</figcaption><div class="scroll"><div class="checker frame${nativeWidth ? ' nativeframe' : ''}"><img loading="lazy" src="${file}" alt="${escape(label)}"${nativeWidth ? ` style="width:${nativeWidth}px;max-width:none"` : ''}>${overlay}</div></div></figure>`;
}
function rowHtml(row: Row, mode: string): string {
  const id = String(row.index + 1).padStart(3, '0');
  let content = `<p>${escape(row.reason ?? '')}</p>`;
  if (row.output && row.outputSize && row.sourceSize && row.placement) {
    content = `<p>${escape(dimensionsText(row.sourceSize, row.outputSize))}</p>
      <p>${escape(placementText(mode, row.placement, row.sourceBox))}</p>
      <div class="pair">${figure(`proof/${id}-before.png`, COPY.before, undefined, { box: row.sourceBox ?? row.placement, ...row.sourceSize })}${figure(`proof/${id}-after.png`, COPY.after, undefined, { box: row.placement, ...row.outputSize })}</div>
      <p><a href="${row.output}">${COPY.native}</a> · ${escape(alphaText(row.alpha!))}</p>`;
    if (row.inspectionBox) {
      const box = row.inspectionBox;
      content += `<p>${escape(inspectionText(box, row.placement, row.visibleChangedPixels!))}</p>
      <details open><summary>${COPY.crops}</summary><div class="pair native">${figure(`proof/${id}-crop-before.png`, COPY.before, box.width)}${figure(`proof/${id}-crop-after.png`, COPY.after, box.width)}</div></details>
      <details><summary>${COPY.magnify}</summary><div class="pair zoom">${figure(`proof/${id}-crop-before.png`, COPY.before, box.width * 2)}${figure(`proof/${id}-crop-after.png`, COPY.after, box.width * 2)}</div></details>`;
    } else content += `<p>${escape(discardedText(row))}</p><details><summary>${COPY.nativeArtwork}</summary>${figure(row.output, COPY.after, row.outputSize.width)}</details>`;
  }
  if (row.visibility) {
    const evidence = row.visibility;
    content += `<section aria-label="${VISIBILITY_COPY.title}"><h3>${VISIBILITY_COPY.title}</h3><p>${escape(visibilityRuleText(evidence.minRatio))}</p>
      <p>${escape(VISIBILITY_COPY.reasons[evidence.reason] ?? evidence.reason)}</p><p class="identity">${escape(selectedArtworkText(evidence.selectedArtwork))}</p>
      ${evidence.candidates.map(candidate => `<p class="identity">${escape(visibilityCandidateText(candidate))}</p><ul>${candidate.regions.map(region => `<li>${escape(visibilityRegionText(region))}</li>`).join('')}</ul>`).join('')}
      <p>${VISIBILITY_COPY.domain}</p></section>`;
  }
  return `<article id="row-${id}"><h2>${id}. ${escape(row.name)} <span>${row.status}</span></h2>${content}
    ${row.sourceSha256 ? `<details><summary>${COPY.sourceHash}</summary><code>${row.sourceSha256}</code></details>` : ''}</article>`;
}

export function proofHtml(plan: Plan, report: Report): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>${COPY.title}</title><style>
  :root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#1f1f22;color:#ececf0;font:15px/1.55 system-ui,sans-serif}
  main{max-width:1500px;padding:32px;margin:auto}header,article{background:#26262b;border:1px solid #80818c;border-radius:6px;padding:24px;margin-bottom:24px}
  h1,h2{line-height:1.25;margin-top:0}h2{font-size:20px;overflow-wrap:anywhere}h2 span{font-size:14px;border:1px solid #80818c;padding:3px 8px;border-radius:6px;margin-left:8px}
  a{color:#a9caff}a:focus-visible,summary:focus-visible{outline:3px solid #a9caff;outline-offset:4px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:20px}
  figure{margin:0;min-width:0}figcaption{margin:8px 0}.checker{background:repeating-conic-gradient(#283944 0% 25%,#596973 0% 50%) 0/20px 20px;border:1px solid #80818c;padding:0}
  img{display:block;max-width:100%;height:auto}.scroll{overflow:auto;max-height:650px}.frame{position:relative;display:inline-block;max-width:100%;vertical-align:top}.nativeframe{max-width:none}.region{position:absolute;border:1px dashed #ffcf66;pointer-events:none}.zoom img{image-rendering:pixelated}summary{cursor:pointer;padding:8px 0}
  code,.identity{overflow-wrap:anywhere}p{max-width:1100px}details{margin-top:12px}.badge{font-size:20px;font-weight:650}nav{display:flex;gap:12px;flex-wrap:wrap}
  @media(max-width:720px){main{padding:12px}header,article{padding:16px}.pair{grid-template-columns:1fr}}
  </style></head><body><main><header><h1>${COPY.title}</h1><p class="badge">${escape(summaryText(report))}</p>
  <p>${COPY.intro}</p><p>${COPY.incomplete}</p><p>${COPY.method}</p><p>${COPY.colour} ${assumptionText(plan.options.assumeSrgb)}</p>
  <p>${escape(operationText(plan.options.job, plan.logo?.path.split('/').pop()))}</p>
  ${report.logo ? `<p class="identity">${escape(logoText(report.logo))}</p><p>${COPY.visibility}</p>` : ''}
  <nav><a href="receipt.json">${COPY.receipt}</a>${report.rows.map(row => `<a href="#row-${String(row.index + 1).padStart(3, '0')}">${row.index + 1}: ${escape(row.name)}</a>`).join('')}</nav></header>
  ${report.rows.map(row => rowHtml(row, plan.options.job.mode)).join('\n')}</main></body></html>\n`;
}
