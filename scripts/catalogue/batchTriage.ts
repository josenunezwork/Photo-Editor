import { basename, join, relative, resolve, sep } from 'node:path';
import { decodeSource, type DecodedSource } from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import type { MarketplaceReportImage } from '@/lib/marketplace';
import type { Rect, Size } from '@/lib/marketplace/types';
import { dimensionText } from '@/lib/shell/copyFormat';
import { batchInput, batchJson, batchRead, batchWrite, refuseHeldOutPath } from './batchJournal';
import { hash } from './identity';
import type { ExceptionRow } from './report';
import { directory, inside } from './storage';

type Status = 'failed' | 'review' | 'abstained' | 'completed';
export interface TriageDetail {
  box: Rect;
  size: Size;
  before?: { path: string; sha256: string; crop?: true };
}

export interface TriageVariant {
  size: string;
  dimensions: Size;
  issues: readonly (Pick<ExceptionRow, 'stage' | 'reason' | 'blocking'> & { evidenceReason?: string })[];
  candidate?: { path: string; sha256: string; detail?: TriageDetail };
}

export interface TriagePhoto {
  photo: string;
  before?: string;
  after?: string;
  variants?: readonly TriageVariant[];
  status: Status;
  stage: string;
  action: string;
  reasons: readonly string[];
  rowReasons?: readonly string[];
  severity: readonly number[];
  durationMs?: number;
  timingsMs?: Readonly<Record<string, number>>;
}

const STATUS: { status: Status; name: string }[] = [
  { status: 'failed', name: 'Failed' },
  { status: 'review', name: 'Needs review' },
  { status: 'abstained', name: 'Skipped corrections' },
  { status: 'completed', name: 'Completed' },
];
const WIDTH = 144, HEIGHT = 108;
const DETAIL_WIDTH = 192, DETAIL_HEIGHT = 144;
const LETTERBOX = [229, 235, 234, 255];

const escape = (text: string) => text.replace(/[&<>"']/gu, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!);

function localLink(root: string, path: string): string {
  return './' + relative(root, refuseHeldOutPath(resolve(path))).split(sep).map(encodeURIComponent).join('/');
}

function thumbnail(source: DecodedSource, box: Rect, native: boolean) {
  const zoom = native ? Math.min(1, DETAIL_WIDTH / box.width, DETAIL_HEIGHT / box.height)
    : Math.min(WIDTH / box.width, HEIGHT / box.height);
  const width = Math.max(1, Math.round(box.width * zoom)), height = Math.max(1, Math.round(box.height * zoom));
  const canvasWidth = native ? width : WIDTH, canvasHeight = native ? height : HEIGHT;
  const left = Math.floor((canvasWidth - width) / 2), top = Math.floor((canvasHeight - height) / 2);
  const pixels = new Uint8Array(canvasWidth * canvasHeight * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set(LETTERBOX, i);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sy = box.y + Math.floor((y + 0.5) * box.height / height);
    const sx = box.x + Math.floor((x + 0.5) * box.width / width);
    const from = (sy * source.width + sx) * 4;
    const to = ((y + top) * canvasWidth + x + left) * 4;
    const alpha = source.rgba[from + 3]! / 255;
    for (let channel = 0; channel < 3; channel++) pixels[to + channel] = Math.round(255 + alpha * (source.rgba[from + channel]! - 255));
  }
  return { pixels, width: canvasWidth, height: canvasHeight };
}

function boundedBox({ x, y, width, height }: Rect, size: Size): boolean {
  return [x, y, width, height, size.width, size.height].every(Number.isSafeInteger)
    && x >= 0 && y >= 0 && width > 0 && height > 0
    && x + width <= size.width && y + height <= size.height;
}

type ArtifactStatus = 'verified' | 'unavailable' | 'digest-mismatch';

async function previews(root: string, path: string, overview: boolean, detail?: { box: Rect; size: Size }, binding?: { sha256: string }) {
  const result: { overview: string | null; detail: string | null; artifactStatus: ArtifactStatus } = {
    overview: null, detail: null, artifactStatus: 'unavailable',
  };
  try {
    if (binding && (!inside(root, path) || await batchInput(path) !== path)) return result;
    const sourceBytes = await batchRead(path);
    const digest = hash(sourceBytes);
    if (binding && digest !== binding.sha256) {
      result.artifactStatus = 'digest-mismatch';
      return result;
    }
    result.artifactStatus = 'verified';
    let decoded: ReturnType<typeof decodeSource> | undefined;
    async function render(region?: { box: Rect; size: Size }) {
      const format = region ? 'png' : 'jpeg';
      const version = region
        ? `detail-v1-${DETAIL_WIDTH}x${DETAIL_HEIGHT}-${region.size.width}x${region.size.height}-${region.box.x}-${region.box.y}-${region.box.width}-${region.box.height}`
        : `whole-v2-${WIDTH}x${HEIGHT}`;
      const cachePath = `.batch-thumbnails/${version}-${digest}.${region ? 'png' : 'jpg'}`;
      const uri = (bytes: Uint8Array) => `data:image/${format};base64,` + Buffer.from(bytes).toString('base64');
      const cached = await batchRead(join(root, cachePath)).catch(() => null);
      if (cached && (region ? cached[0] === 137 && cached[1] === 80 : cached[0] === 255 && cached[1] === 216)) return uri(cached);
      decoded ??= decodeSource(sourceBytes);
      if (!decoded.ok) return null;
      const { width, height } = decoded.source;
      if (region && (width !== region.size.width || height !== region.size.height)) return null;
      const rendered = thumbnail(decoded.source, region?.box ?? { x: 0, y: 0, width, height }, !!region);
      const encoded = encodeOutput(rendered.pixels, rendered.width, rendered.height, format, 74);
      await batchWrite(root, cachePath, encoded.bytes);
      return uri(encoded.bytes);
    }
    if (overview) result.overview = await render();
    if (detail && boundedBox(detail.box, detail.size)) result.detail = await render(detail);
  } catch {
    // A missing preview must leave the original artifact link usable.
  }
  return result;
}

function rank(a: TriagePhoto, b: TriagePhoto): number {
  for (let index = 0; index < Math.max(a.severity.length, b.severity.length); index++) {
    const delta = (b.severity[index] ?? 0) - (a.severity[index] ?? 0);
    if (delta) return delta;
  }
  return a.photo.localeCompare(b.photo);
}

export function profileSeverity(image: MarketplaceReportImage): number[] {
  const rules = image.outputs.flatMap(output => output.verdict.rules);
  const metrics = image.outputs.map(output => output.metrics);
  return [rules.filter(rule => rule.verdict === 'fail').length,
    rules.filter(rule => rule.verdict === 'warn').length,
    Math.max(0, ...metrics.map(value => value.drift.p99)),
    Math.max(0, ...metrics.map(value => value.backdropLeaks.area))];
}

export function marketplaceTriage(image: MarketplaceReportImage, root: string, durationMs?: number): TriagePhoto {
  const order = { fail: 0, warn: 1, pass: 2 };
  const worst = [...image.outputs].sort((a, b) => order[a.verdict.overall] - order[b.verdict.overall])[0];
  const status = image.error ? 'failed' : worst?.verdict.overall !== 'pass' ? 'review'
    : image.segmentation?.status === 'uncertain' ? 'abstained' : 'completed';
  const reasons = image.error ? [image.error] : [...new Set([
    ...(image.segmentation?.reason?.split('; ').filter(Boolean) ?? []),
    ...image.outputs.flatMap(output => output.verdict.rules
      .filter(rule => rule.verdict !== 'pass').map(rule => rule.rule + ' (' + rule.verdict + ')')),
  ])];
  const action = image.segmentation?.route === 'source-retained' ? 'Kept the full source frame'
    : image.segmentation?.route === 'plain-background' ? 'Separated the product from the backdrop' : 'Rendered the candidate';
  return { photo: basename(image.source.path), before: image.source.sha256 ? image.source.path : undefined, after: worst && join(root, worst.path), status,
    stage: 'marketplace', action: image.outputs.length ? action + ' · ' + image.outputs.map(output => output.profileId).join(', ') : 'No candidate',
    reasons, severity: profileSeverity(image), durationMs, timingsMs: image.timingsMs };
}

function variantHeld(variant: TriageVariant): boolean {
  return variant.issues.some(issue => issue.blocking);
}

async function card(root: string, photo: TriagePhoto) {
  function figure(label: string, path: string | undefined, thumbnail: string | null, linkLabel = 'full size') {
    const body = thumbnail ? `<img loading="lazy" width="${WIDTH}" height="${HEIGHT}" src="${thumbnail}" alt="">`
      : '<span class="empty">' + (path ? 'Preview unavailable' : 'No candidate') + '</span>';
    return path
      ? `<a class="preview" href="${escape(localLink(root, path))}" aria-label="${escape(`${label}, ${linkLabel}, ${photo.photo}`)}">${body}<span>${escape(label)} · ${linkLabel}</span></a>`
      : `<div class="preview">${body}<span>${escape(label)}</span></div>`;
  }
  async function detailPair(detail: TriageDetail, path: string, after: string, size: string) {
    const before = detail.before;
    const { width, height } = detail.box;
    const region = before?.crop ? { box: { x: 0, y: 0, width, height }, size: { width, height } } : detail;
    const framed = before && (await previews(root, before.path, false, region, before)).detail;
    const beforeFigure = before && framed ? figure('Before branding', before.path, framed, before.crop ? 'detail' : 'full size') : '';
    return `<div class="${beforeFigure ? 'pair ' : ''}detail" role="group" aria-label="Branding detail for ${escape(size)}">${beforeFigure}${figure('After export', path, after)}</div>`;
  }

  const overviewBefore = photo.before && (await previews(root, photo.before, true)).overview;
  let after = photo.variants ? undefined : photo.after, afterLabel = 'After';
  let overviewAfter = after ? (await previews(root, after, true)).overview : null;
  const rendered = new Map<TriageVariant, { artifactStatus: ArtifactStatus; detail: string }>();
  const variants = photo.variants ?? [];
  const ordered = [...variants].sort((a, b) => Number(variantHeld(b)) - Number(variantHeld(a)));
  for (const variant of ordered) {
    const { candidate } = variant;
    if (!candidate) continue;
    const detail = !after || variantHeld(variant) ? candidate.detail : undefined;
    const preview = await previews(root, candidate.path, !after, detail, candidate);
    let evidence = '';
    if (preview.artifactStatus === 'verified') {
      if (!after) {
        after = candidate.path;
        overviewAfter = preview.overview;
        if (variants.length > 1) afterLabel += ' · ' + variant.size;
      }
      if (detail && preview.detail) evidence = await detailPair(detail, candidate.path, preview.detail, variant.size);
    }
    rendered.set(variant, { artifactStatus: preview.artifactStatus, detail: evidence });
  }

  const variantList = variants.map(variant => {
    const { candidate, dimensions, issues, size } = variant;
    const evidence = rendered.get(variant);
    const path = candidate && evidence?.artifactStatus === 'verified' ? localLink(root, candidate.path) : undefined;
    const label = `${size} · ${dimensionText(dimensions.width, dimensions.height)}`;
    const heading = path && candidate
      ? `<a href="${escape(path)}" title="SHA-256 ${escape(candidate.sha256)}">${escape(label)}</a>` : `<strong>${escape(label)}</strong>`;
    const status = variantHeld(variant) ? 'Held' : candidate ? 'Prepared' : '';
    const availability = !candidate ? 'No candidate' : evidence?.artifactStatus === 'digest-mismatch' ? 'SHA-256 mismatch'
      : evidence?.artifactStatus === 'unavailable' ? 'Candidate unavailable' : '';
    const notes = [status, availability].filter(Boolean).join(' · ');
    return {
      html: `<li>${heading}${notes ? ` <span class="variant-status">${notes}</span>` : ''}${issues.length ? `<ul>${issues.map(({ reason, evidenceReason }) => `<li>${escape(reason)}${evidenceReason ? ' · ' + escape(evidenceReason) : ''}</li>`).join('')}</ul>` : ''}${evidence?.detail ?? ''}</li>`,
      metadata: { size, dimensions, issues, path, sha256: candidate?.sha256, artifactStatus: evidence?.artifactStatus },
    };
  });
  const { variants: _variants, ...row } = photo;
  const rowReasons = photo.rowReasons ?? photo.reasons;
  return {
    html: `<article><h3 title="${escape(photo.photo)}">${escape(photo.photo)}</h3>
<div class="pair">${figure('Before', photo.before, overviewBefore ?? null)}${figure(afterLabel, after, overviewAfter)}</div>
<p>${escape(photo.action)}</p>${variantList.length ? `<ul class="variants" aria-label="Output sizes">${variantList.map(item => item.html).join('')}</ul>` : ''}
${rowReasons.length ? `<ul>${rowReasons.map(reason => `<li>${escape(reason)}</li>`).join('')}</ul>` : ''}</article>`,
    metadata: { ...row, before: photo.before && localLink(root, photo.before), after: after && localLink(root, after),
      variants: photo.variants && variantList.map(item => item.metadata) },
  };
}

function stageTimes(rows: readonly TriagePhoto[]) {
  const samples = new Map<string, number[]>();
  for (const row of rows) {
    const times = { ...row.timingsMs, ...(row.durationMs === undefined ? {} : { [row.stage]: row.durationMs }) };
    for (const [stage, duration] of Object.entries(times)) {
      const durations = samples.get(stage);
      if (durations) durations.push(duration);
      else samples.set(stage, [duration]);
    }
  }
  return Object.fromEntries([...samples].sort(([a], [b]) => a.localeCompare(b)).map(([stage, times]) => {
    times.sort((a, b) => a - b);
    const at = (percentile: number) => times[Math.ceil(times.length * percentile) - 1]!;
    return [stage, { count: times.length, p50Ms: at(0.5), p95Ms: at(0.95), maxMs: at(1) }];
  }));
}

export async function writeBatchTriage(root: string, title: string, rows: readonly TriagePhoto[]): Promise<void> {
  await directory(join(root, '.batch-thumbnails'));
  const groups = STATUS.map(({ status, name }) => ({ name, status, rows: rows.filter(row => row.status === status).sort(rank) }));
  const first = groups.find(group => group.rows.length)?.status;
  const sections: string[] = [];
  const reportRows: Awaited<ReturnType<typeof card>>['metadata'][] = [];
  const reasonCounts: Record<string, Record<string, number>> = {};
  for (const group of groups) {
    const counts: Record<string, number> = Object.create(null) as Record<string, number>;
    const cards: string[] = [];
    for (const photo of group.rows) {
      for (const reason of new Set(photo.reasons)) counts[reason] = (counts[reason] ?? 0) + 1;
      const rendered = await card(root, photo);
      cards.push(rendered.html);
      reportRows.push(rendered.metadata);
    }
    reasonCounts[group.status] = counts;
    const rankedReasons = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const filters = rankedReasons.length
      ? `<p class="reasons">${rankedReasons.slice(0, 8).map(([reason, count]) => `<button type="button" data-reason="${escape(reason)}">${escape(reason)} · ${count}</button>`).join(' ')}</p>`
      : '';
    if (cards.length) sections.push(`<details id="${group.status}"${first === group.status ? ' open' : ''}><summary>${group.name} <span>${cards.length}</span></summary>${filters}<div class="grid">${cards.join('')}</div></details>`);
  }
  const metadata = {
    schema: 'catalogue-batch-triage-v1', localOnly: true, providerRequests: 0, providerSpend: 0,
    thumbnail: { width: WIDTH, height: HEIGHT, crop: 'none', fit: 'contain' },
    counts: Object.fromEntries(groups.map(group => [group.status, group.rows.length])),
    hostPeakRssMiB: process.resourceUsage().maxRSS / 1024,
    stageTimes: stageTimes(rows), reasonCounts,
    rows: reportRows,
  };
  const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${escape(title)} · Batch triage</title>
<style>
:root{font:15px system-ui,sans-serif;color:#14272b;background:#eef3f3}*{box-sizing:border-box}body{margin:0}
main{max-width:1510px;margin:auto;padding:26px clamp(14px,3vw,42px) 56px}header{display:flex;align-items:end;justify-content:space-between;gap:16px;flex-wrap:wrap}
h1{margin:0 0 4px;font-size:clamp(28px,3vw,43px);letter-spacing:-.04em}p{margin:8px 0;line-height:1.4}
nav{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0}a{color:#15605a}a:focus-visible,summary:focus-visible,input:focus-visible,button:focus-visible{outline:3px solid #077b72;outline-offset:3px}
nav a{background:#fff;border:1px solid #b9cdcb;border-radius:5px;padding:8px 12px;text-decoration:none}nav strong{margin-left:4px}
label{display:grid;gap:5px;font-size:14px;font-weight:600}input{font:inherit;padding:8px 12px;border:1px solid #8ba6a3;border-radius:5px;width:min(32ch,100%)}
details{margin:14px 0;border-top:1px solid #adc4c1}summary{padding:11px 0;cursor:pointer;font-size:20px;font-weight:650}summary span{margin-left:6px;color:#47615f;font-size:.8em}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,310px),1fr));gap:11px}article{min-width:0;padding:10px;background:#fff;border:1px solid #cad8d6;border-radius:6px}
h3{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:0 0 9px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.preview{display:block;font-size:12px}.preview img,.empty{display:block;width:100%;height:auto;aspect-ratio:4/3;background:#f1f5f4;border:1px solid #e0e6e5}
.detail{margin-top:7px}.detail img{object-fit:contain}
.detail:not(.pair) .preview{max-width:192px}
.empty{display:grid;place-items:center;color:#425b58}.preview span{display:block;margin-top:3px}.preview span.empty{display:grid}
ul{padding-left:17px;margin:5px 0 0;font-size:13px;color:#394f4d}button{font:inherit;padding:4px 8px;margin:0 3px 3px 0;background:#f8fbfb;color:#23413e;border:1px solid #b9cdcb;border-radius:4px;cursor:pointer}
.variants{list-style:none;padding:0;overflow-wrap:anywhere}.variants>li{border-top:1px solid #e0e6e5;padding:7px 0}.variant-status{margin-left:4px}
</style>
<main><header><div><h1>${escape(title)}</h1><p>${rows.length} photos · Worst first within each group</p></div><label>Find a photo or issue<input id="search" type="search" placeholder="Filename, correction, or reason"></label></header>
<nav aria-label="Result groups">${groups.filter(group => group.rows.length).map(group => `<a href="#${group.status}">${group.name} <strong>${group.rows.length}</strong></a>`).join('')}<a href="./triage.json">Download JSON</a></nav>
<p id="count" aria-live="polite"></p>
${sections.join('')}
</main>
<script>
const search = document.querySelector('#search');
const groups = [...document.querySelectorAll('details')];
document.querySelectorAll('nav a[href^="#"]').forEach(link => link.addEventListener('click', () => {
  document.getElementById(link.hash.slice(1)).open = true;
}));
function filter() {
  const text = search.value.trim().toLowerCase();
  let visible = 0;
  for (const group of groups) {
    let matches = 0;
    for (const card of group.querySelectorAll('article')) {
      card.hidden = !card.textContent.toLowerCase().includes(text);
      if (!card.hidden) matches++;
    }
    group.hidden = matches === 0;
    group.open = text ? matches > 0 : group.id === ${JSON.stringify(first ?? '')};
    group.querySelector('summary span').textContent = String(matches);
    visible += matches;
  }
  document.querySelector('#count').textContent = text ? visible + ' matching photos' : '';
}
search.addEventListener('input', filter);
document.querySelectorAll('[data-reason]').forEach(button => button.addEventListener('click', () => {
  search.value = button.dataset.reason;
  filter();
  search.focus();
}));
</script></html>`;
  await batchJson(root, 'triage.json', metadata);
  await batchWrite(root, 'triage.html', html);
}
