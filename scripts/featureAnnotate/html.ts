import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { createHash } from 'node:crypto';
import { content, literal } from '../productFeatures/contract';
import { parseJson } from '../studioProof/contract';
import { contract, type Context, type Draft } from './contract';
import { start } from './browser';
import { COPY as c } from './copy';
import { CSS } from './style';
export const escape = (s: string): string => s.replace(/[&<>"']/gu, v => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[v]!);
const safeJson = (v: unknown): string => JSON.stringify(v).replace(/[<>&\u2028\u2029]/gu, v => '\\u' + v.charCodeAt(0).toString(16).padStart(4, '0'));
const hash = (v: string) => createHash('sha256').update(v).digest('base64');
const btn = (id: string, label: string, extra = '') => `<button type="button" id="${id}" ${extra}>${escape(label)}</button>`;
export function html(context: Context, images: Buffer[]): string {
  const copySource = '{' + Object.entries(c).map(([k, v]) => `${safeJson(k)}:${typeof v === 'function' ? v.toString() : safeJson(v)}`).join(',') + '}';
  const script = `class Hold extends Error {}\n${content.toString()}\n${literal.toString()}\n(${start.toString()})(${safeJson({ context, images: images.map(b => 'data:image/png;base64,' + b.toString('base64')) })},(${contract.toString()})(literal),${copySource},${parseJson.toString()},{countNoun:${countNoun.toString()},dimensionText:${dimensionText.toString()}});`;
  const csp = `default-src 'none'; script-src 'sha256-${hash(script)}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`;
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${escape(csp)}"><meta name="referrer" content="no-referrer"><title>${c.title}</title><style>${CSS}</style></head><body>
<header><h1>${c.title}</h1><strong id="progress" role="status"></strong></header>
<main><section class="canvas-column" aria-label="${c.product}"><div class="selectors"><label>${c.product}<select id="products"></select></label><label>${c.feature}<select id="features"><option value="0"></option><option value="1"></option></select></label></div><div class="tools marking-tools" aria-label="${c.mode}">${btn('tool-pan', c.pan, 'aria-pressed="true"')}${btn('tool-box', c.mark, 'aria-pressed="false"')}${btn('tool-anchor', c.anchor, 'aria-pressed="false"')}<div class="tools views" aria-label="${c.view}">${btn('fit', c.fit, 'aria-pressed="true"')}${btn('native', c.native, 'aria-pressed="false"')}${btn('zoom', c.zoom, 'aria-pressed="false"')}</div></div>
<div id="viewport" class="viewport"><svg id="surface" class="surface" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 960" tabindex="0" role="application" aria-label="${c.surface}" aria-describedby="active"><image id="picture" x="0" y="0"/><rect id="boundary" class="source-boundary"/><g id="overlay" pointer-events="none"></g></svg></div>
<div id="photo-feedback"><p id="active"></p><p id="message" class="status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1" hidden></p></div>
<details id="details"><summary>${c.details}</summary><p class="brand">${c.brand}</p><p>${c.intro}</p><p class="muted">${c.private}</p><h2 id="source"></h2><p class="muted">${c.boundary}</p><p>${c.help}</p><div class="tools">${btn('centered', c.centered)}<label>${c.nudge}<select id="nudge"><option value="move">${c.move}</option><option value="right">${c.right}</option><option value="bottom">${c.bottom}</option><option value="anchor">${c.moveAnchor}</option></select></label>${btn('reset', c.reset)}</div><p id="readout" class="readout"></p>
<h2>${c.pixelTitle}</h2><p class="muted">${c.fieldsHelp}</p><div class="numeric">${['left', 'top', 'right', 'bottom', 'x', 'y'].map(k => `<label>${k}<input type="text" inputmode="numeric" id="${k}" maxlength="14" aria-label="Native ${k}"></label>`).join('')}</div>${btn('apply', c.apply)}<p id="license" class="muted"></p><p class="muted">${c.authority}</p></details></section>
<section class="panel" aria-label="${c.review}"><div class="tools draft-tools">${btn('save', c.save)}<label class="file-button">${c.load}<input id="load" type="file" accept=".json,application/json"></label>${btn('finish', c.finish, 'class="primary"')}</div><p id="save-status" class="muted" role="status" aria-live="polite" aria-atomic="true">${c.initial}</p>
<label>${c.titleLabel}<input type="text" id="title" maxlength="100"></label><label>${c.label}<input type="text" id="label" maxlength="48"></label>
<div class="confirm"><label class="check"><input type="checkbox" id="confirm-feature"><span id="fact-label"></span></label><label class="check"><input type="checkbox" id="confirm-product"><span>${c.identity}</span></label></div>
<div class="evidence">${[0, 1].map(n => `<div class="detail" id="evidence-${n}" hidden><svg id="detail-${n}" role="img" aria-labelledby="detail-label-${n}"></svg><p id="detail-label-${n}"></p></div>`).join('')}</div>
<label class="check attestation"><input type="checkbox" id="attest"><span id="attest-label"></span></label></section></main>
<dialog id="replace-dialog" aria-labelledby="replace-title"><h2 id="replace-title">${c.replaceTitle}</h2><p id="replace-body"></p><div class="tools">${btn('keep', c.cancel)}${btn('replace', c.replace)}</div></dialog><script>${script}</script></body></html>\n`;
  if (Buffer.byteLength(page) > 64 * 1024 ** 2) throw new Error('html-byte-cap');
  return page;
}
export function overlay(context: Context, draft: Draft, images: Buffer[]): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>Private Native Annotation Handoff</title><style>body{font:16px/1.5 system-ui;max-width:1000px;margin:auto;padding:20px}svg{width:100%;max-width:700px}rect{fill:none;stroke:#0050c8;stroke-width:3}circle{fill:white;stroke:#0050c8;stroke-width:3}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>Private Native Annotation Handoff</h1><p>${c.authority}</p>` + draft.rows.map((r, n) => {
    const i = context.items[n]!, p = i.placement;
    return `<section><h2>${escape(r.id + ' · ' + r.title)}</h2><p>${escape(i.photo)} · ${dimensionText(i.width, i.height)}</p><svg role="img" aria-label="${escape(r.title)}" viewBox="0 0 ${i.side} ${i.side}"><image width="${i.side}" height="${i.side}" href="data:image/png;base64,${images[n]!.toString('base64')}"/>` + r.features.map((f, j) => {
      const b = f.region!, a = f.anchor!;
      return `<rect x="${p.translateX + b.left * p.scale}" y="${p.translateY + b.top * p.scale}" width="${(b.right - b.left) * p.scale}" height="${(b.bottom - b.top) * p.scale}"/><circle cx="${p.translateX + (a.x + .5) * p.scale}" cy="${p.translateY + (a.y + .5) * p.scale}" r="7"/><text x="${p.translateX + a.x * p.scale + 12}" y="${p.translateY + a.y * p.scale}" fill="#002e75" stroke="white" paint-order="stroke" font-size="24">${j + 1}</text>`;
    }).join('') + '</svg>' + r.features.map((f, j) => `<h3>${escape(c.featureOption(j + 1, f.label))}</h3><pre>${escape(c.readout(f.region, f.anchor))}</pre>`).join('') + '</section>';
  }).join('') + '</html>\n';
}
