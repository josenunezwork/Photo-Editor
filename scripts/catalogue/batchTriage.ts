import { basename, join, relative, resolve, sep } from 'node:path';
import { startBrowserColorDecoder, type BrowserColorDecoder, type DecodedSource, type DecodeResult } from '../marketplaceBatch/decode';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import type { AnsweredImage } from '../marketplaceBatch/holds';
import { plainReasons } from '../marketplaceBatch/photoVerdict';
import type { MarketplaceReportImage } from '@/lib/marketplace';
import type { FeasibilityStatus, QualificationTierVerdicts } from '@/lib/marketplace/qualification';
import type { Rect, Size } from '@/lib/marketplace/types';
import { dimensionText } from '@/lib/shell/copyFormat';
import { batchInput, batchJson, batchRead, batchWrite, refuseHeldOutPath } from './batchJournal';
import { hash } from './identity';
import { RELEASE_DECISIONS_SCHEMA, REVIEW_PAGE } from './releaseDecisions';
import type { ExceptionRow } from './report';
import { directory, inside } from './storage';
import { LIFESTYLE_SOURCE_HOLD, LIFESTYLE_SOURCE_TITLE, lifestyleSourceGroup, type CatalogueHoldReason } from './lifestyleSource';

export type TriageStatus = 'failed' | 'needs-clean-source' | 'review' | 'rejected' | 'abstained' | 'completed';
export interface TriageDetail {
  box: Rect;
  size: Size;
  before?: { path: string; sha256: string; crop?: true };
}

export interface TriageOcclusionCrop {
  path: string;
  box: Rect;
  size?: Size;
  sha256?: string;
  label?: string;
}

export interface TriageVariant {
  size: string;
  dimensions: Size;
  issues: readonly (Pick<ExceptionRow, 'stage' | 'reason' | 'blocking'> & { evidenceReason?: string })[];
  candidate?: { path: string; sha256: string; detail?: TriageDetail };
  /** A finished picture that was not released. */
  draft?: true;
}

/** Puts Accept and Reject on a card. The answer names the exact pictures the card shows. */
export interface TriageAnswer {
  source: string;
  sourceSha256: string | null;
  pictures: readonly string[];
  /** The answer already saved for these pictures. */
  saved?: { decision: 'accept' | 'reject'; decidedAt: string };
}

export interface TriagePhoto {
  photo: string;
  listingId?: string;
  sku?: string;
  url?: string | null;
  before?: string;
  after?: string;
  occlusionCrop?: TriageOcclusionCrop;
  tierVerdicts?: QualificationTierVerdicts;
  feasibilityStatus?: FeasibilityStatus;
  variants?: readonly TriageVariant[];
  status: TriageStatus;
  /** Not to be used: on a page that has such photos they stand in a group of their own, apart from those that need a look. */
  held?: true;
  holdReason?: CatalogueHoldReason;
  stage: string;
  action: string;
  reasons: readonly string[];
  rowReasons?: readonly string[];
  reasonCodes?: readonly string[];
  severity: readonly number[];
  durationMs?: number;
  timingsMs?: Readonly<Record<string, number>>;
  answer?: TriageAnswer;
  /** Another way on for this photo: what it is for, and the command to copy. */
  otherwise?: { summary: string; words: string; command: string };
}

const STATUS: { status: TriageStatus; name: string }[] = [
  { status: 'failed', name: 'Failed' },
  { status: 'needs-clean-source', name: 'Request clean original (needs-clean-source)' },
  { status: 'review', name: 'Needs review' },
  { status: 'rejected', name: 'Rejected by you' },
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

interface PreviewDetailRequest {
  box: Rect;
  size?: Size;
}

interface PreviewBinding {
  sha256: string;
  requireInside?: boolean;
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return '"' + (/^[\s]*[=+@-]/u.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
}

export function formatCleanSourceRequestsCsv(rows: readonly TriagePhoto[]): string {
  const header = ['listingId', 'sku', 'photo', 'url', 'reasons', 'occlusionBox'];
  const lines = rows.map(row => {
    const sku = row.sku ?? row.listingId ?? '';
    const box = row.occlusionCrop?.box
      ? `${row.occlusionCrop.box.x},${row.occlusionCrop.box.y},${row.occlusionCrop.box.width},${row.occlusionCrop.box.height}`
      : '';
    return [
      row.listingId ?? '',
      sku,
      row.photo,
      row.url ?? '',
      row.reasons.join('; '),
      box,
    ].map(csvCell).join(',');
  });
  return [header.join(','), ...lines].join('\n') + '\n';
}

function defaultCenterCropBox(size: Size): Rect {
  const width = Math.min(DETAIL_WIDTH, size.width);
  const height = Math.min(DETAIL_HEIGHT, size.height);
  return {
    x: Math.max(0, Math.floor((size.width - width) / 2)),
    y: Math.max(0, Math.floor((size.height - height) / 2)),
    width,
    height,
  };
}

async function previews(
  root: string,
  path: string,
  overview: boolean,
  detail?: PreviewDetailRequest | 'center-native',
  binding?: PreviewBinding,
  getBrowserDecoder?: () => Promise<BrowserColorDecoder>,
) {
  const result: {
    overview: string | null;
    detail: string | null;
    detailBox: Rect | null;
    artifactStatus: ArtifactStatus;
  } = {
    overview: null, detail: null, detailBox: null, artifactStatus: 'unavailable',
  };
  try {
    const safePath = refuseHeldOutPath(resolve(path));
    if (binding && binding.requireInside !== false && (!inside(root, safePath) || await batchInput(safePath) !== safePath)) return result;
    const sourceBytes = await batchRead(safePath);
    const digest = hash(sourceBytes);
    if (binding && digest !== binding.sha256) {
      result.artifactStatus = 'digest-mismatch';
      return result;
    }
    result.artifactStatus = 'verified';
    let decoded: DecodeResult | undefined;
    const ensureDecoded = async () => {
      decoded ??= await decodeSourceSrgbOrRaw(sourceBytes, getBrowserDecoder);
      return decoded.ok ? decoded.source : null;
    };
    async function render(region?: { box: Rect; size: Size }) {
      const format = region ? 'png' : 'jpeg';
      const version = region
        ? `detail-v1-${DETAIL_WIDTH}x${DETAIL_HEIGHT}-${region.size.width}x${region.size.height}-${region.box.x}-${region.box.y}-${region.box.width}-${region.box.height}`
        : `whole-v2-${WIDTH}x${HEIGHT}`;
      const cachePath = `.batch-thumbnails/${version}-${digest}.${region ? 'png' : 'jpg'}`;
      const uri = (bytes: Uint8Array) => `data:image/${format};base64,` + Buffer.from(bytes).toString('base64');
      const cached = await batchRead(join(root, cachePath)).catch(() => null);
      if (cached && (region ? cached[0] === 137 && cached[1] === 80 : cached[0] === 255 && cached[1] === 216)) return uri(cached);
      const source = await ensureDecoded();
      if (!source) return null;
      const { width, height } = source;
      if (region && (width !== region.size.width || height !== region.size.height)) return null;
      const rendered = thumbnail(source, region?.box ?? { x: 0, y: 0, width, height }, !!region);
      const encoded = encodeOutput(rendered.pixels, rendered.width, rendered.height, format, 74);
      await batchWrite(root, cachePath, encoded.bytes);
      return uri(encoded.bytes);
    }
    if (overview) result.overview = await render();
    if (detail === 'center-native') {
      const source = await ensureDecoded();
      if (source) {
        const size = { width: source.width, height: source.height };
        const box = defaultCenterCropBox(size);
        if (boundedBox(box, size)) {
          result.detail = await render({ box, size });
          result.detailBox = box;
        }
      }
    } else if (detail) {
      let size = detail.size;
      if (!size) {
        const source = await ensureDecoded();
        if (source) size = { width: source.width, height: source.height };
      }
      if (size && boundedBox(detail.box, size)) {
        result.detail = await render({ box: detail.box, size });
        result.detailBox = detail.box;
      }
    }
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

export function marketplaceTriage(image: AnsweredImage, root: string, durationMs?: number): TriagePhoto {
  const order = { fail: 0, warn: 1, pass: 2 };
  const worst = [...image.outputs].sort((a, b) => order[a.verdict.overall] - order[b.verdict.overall])[0];
  // The photo's own answer decides, so that the page, the last line and the run's record count the same photos.
  const held = image.verdict === 'held', status = image.error ? 'failed' : image.verdict === 'pass' ? 'completed' : 'review';
  const codes = image.error ? [image.error] : [...new Set([
    ...(image.segmentation?.reason?.split('; ').filter(Boolean) ?? []),
    ...image.outputs.flatMap(output => output.verdict.rules
      .filter(rule => rule.verdict !== 'pass').map(rule => rule.rule + ' (' + rule.verdict + ')')),
  ])];
  const action = image.segmentation?.route === 'source-retained' ? 'Kept the full source frame'
    : image.segmentation?.route === 'plain-background' ? 'Separated the product from the backdrop' : 'Rendered the candidate';
  return { photo: basename(image.source.path), before: image.source.sha256 ? image.source.path : undefined, after: worst && join(root, worst.path), status,
    stage: 'marketplace', action: image.outputs.length ? action + ' · ' + image.outputs.map(output => output.profileId).join(', ') : 'No picture was made',
    ...(held ? { held } : {}), reasons: status === 'completed' ? [] : plainReasons(image, held && !image.error ? image.reason : null), ...(codes.length ? { reasonCodes: codes } : {}), severity: profileSeverity(image), durationMs, timingsMs: image.timingsMs };
}

function variantHeld(variant: TriageVariant): boolean {
  return variant.issues.some(issue => issue.blocking);
}

async function card(root: string, photo: TriagePhoto, getBrowserDecoder?: () => Promise<BrowserColorDecoder>) {
  function figure(label: string, path: string | undefined, thumbnail: string | null, linkLabel = 'full size') {
    const none = photo.held ? 'No picture' : 'No candidate', body = thumbnail ? `<img loading="lazy" width="${WIDTH}" height="${HEIGHT}" src="${thumbnail}" alt="">`
      : '<span class="empty">' + (path ? 'Preview unavailable' : none) + '</span>';
    return path
      ? `<a class="preview" href="${escape(localLink(root, path))}" aria-label="${escape(`${label}, ${linkLabel}, ${photo.photo}`)}">${body}<span>${escape(label)} · ${linkLabel}</span></a>`
      : `<div class="preview">${body}<span>${escape(label)}</span></div>`;
  }
  async function detailPair(detail: TriageDetail, path: string, after: string, size: string) {
    const before = detail.before;
    const { width, height } = detail.box;
    const region = before?.crop ? { box: { x: 0, y: 0, width, height }, size: { width, height } } : detail;
    const framed = before && (await previews(root, before.path, false, region, before, getBrowserDecoder)).detail;
    const beforeFigure = before && framed ? figure('Before branding', before.path, framed, before.crop ? 'detail' : 'full size') : '';
    return `<div class="${beforeFigure ? 'pair ' : ''}detail" role="group" aria-label="Branding detail for ${escape(size)}">${beforeFigure}${figure('After export', path, after)}</div>`;
  }

  const wantCenterCrop = photo.status === 'needs-clean-source' && !photo.occlusionCrop && Boolean(photo.before);
  const beforePreview = photo.before
    ? await previews(root, photo.before, true, wantCenterCrop ? 'center-native' : undefined, undefined, getBrowserDecoder)
    : null;
  const overviewBefore = beforePreview?.overview ?? null;
  let occlusionHtml = '';
  let occlusionMetadata: { path: string; box: Rect; label?: string } | undefined;
  if (photo.occlusionCrop) {
    const crop = photo.occlusionCrop;
    const binding = crop.sha256 ? { sha256: crop.sha256, requireInside: inside(root, resolve(crop.path)) } : undefined;
    const cropPreview = await previews(root, crop.path, false, { box: crop.box, size: crop.size }, binding, getBrowserDecoder);
    if (cropPreview.detail && cropPreview.detailBox) {
      const box = cropPreview.detailBox;
      const cropCaption = crop.label
        ? `1:1 occlusion crop · ${crop.label} · ${dimensionText(box.width, box.height)}`
        : `1:1 occlusion crop · ${dimensionText(box.width, box.height)}`;
      occlusionHtml = `<div class="detail occlusion-detail" role="group" aria-label="${escape(`1:1 occlusion crop for ${photo.photo}`)}">${figure(cropCaption, crop.path, cropPreview.detail, '1:1 crop')}</div>`;
      occlusionMetadata = { path: localLink(root, crop.path), box, ...(crop.label ? { label: crop.label } : {}) };
    }
  } else if (wantCenterCrop && photo.before && beforePreview?.detail && beforePreview.detailBox) {
    const box = beforePreview.detailBox;
    const cropCaption = `1:1 occlusion crop · ${dimensionText(box.width, box.height)}`;
    occlusionHtml = `<div class="detail occlusion-detail" role="group" aria-label="${escape(`1:1 occlusion crop for ${photo.photo}`)}">${figure(cropCaption, photo.before, beforePreview.detail, '1:1 crop')}</div>`;
    occlusionMetadata = { path: localLink(root, photo.before), box };
  }
  let after = photo.variants ? undefined : photo.after, afterLabel = 'After';
  let overviewAfter = after ? (await previews(root, after, true, undefined, undefined, getBrowserDecoder)).overview : null;
  const rendered = new Map<TriageVariant, { artifactStatus: ArtifactStatus; detail: string }>();
  const variants = photo.variants ?? [];
  const ordered = [...variants].sort((a, b) => Number(variantHeld(b)) - Number(variantHeld(a)));
  for (const variant of ordered) {
    const { candidate } = variant;
    if (!candidate) continue;
    const detail = !after || variantHeld(variant) ? candidate.detail : undefined;
    const preview = await previews(root, candidate.path, !after, detail, candidate, getBrowserDecoder);
    let evidence = '';
    if (preview.artifactStatus === 'verified') {
      if (!after) {
        after = candidate.path;
        overviewAfter = preview.overview;
        if (variant.draft) afterLabel = 'Draft';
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
    const status = variantHeld(variant) ? 'Held' : variant.draft ? 'Draft, not released' : candidate ? 'Prepared' : '';
    const availability = !candidate ? 'No candidate' : evidence?.artifactStatus === 'digest-mismatch' ? 'SHA-256 mismatch'
      : evidence?.artifactStatus === 'unavailable' ? 'Candidate unavailable' : '';
    const notes = [status, availability].filter(Boolean).join(' · ');
    return {
      html: `<li>${heading}${notes ? ` <span class="variant-status">${notes}</span>` : ''}${issues.length ? `<ul>${issues.map(({ reason, evidenceReason }) => `<li>${escape(reason)}${evidenceReason ? ' · ' + escape(evidenceReason) : ''}</li>`).join('')}</ul>` : ''}${evidence?.detail ?? ''}</li>`,
      metadata: { size, dimensions, issues, path, sha256: candidate?.sha256, artifactStatus: evidence?.artifactStatus },
    };
  });
  const skuText = photo.sku ?? photo.listingId;
  const urlText = typeof photo.url === 'string' && photo.url.trim() ? photo.url.trim() : null;
  const listingMetaParts: string[] = [];
  if (skuText) listingMetaParts.push(`<div><dt>SKU</dt><dd>${escape(skuText)}</dd></div>`);
  if (urlText) listingMetaParts.push(`<div><dt>Listing URL</dt><dd><code>${escape(urlText)}</code></dd></div>`);
  const listingMetaHtml = listingMetaParts.length ? `<dl class="listing-meta">${listingMetaParts.join('')}</dl>` : '';
  const tierHtml = photo.tierVerdicts
    ? `<p class="tiers" aria-label="Qualification tiers"><span class="tier tier-${photo.tierVerdicts.marketplaceCard}">Marketplace card: ${photo.tierVerdicts.marketplaceCard === 'pass' ? 'Pass' : 'Held'}</span> <span class="tier tier-${photo.tierVerdicts.strictNative}">Strict native: ${photo.tierVerdicts.strictNative === 'pass' ? 'Pass' : 'Held'}</span></p>`
    : '';
  // Only pictures this page has verified can be answered about.
  const answerable = photo.answer && variants.length > 0 && variants.every(variant => rendered.get(variant)?.artifactStatus === 'verified');
  const answerHtml = answerable
    ? `<div class="answer" role="group" aria-label="${escape('Your answer for ' + photo.photo)}" data-answer="${escape(JSON.stringify(photo.answer))}"><button type="button" data-decision="accept" aria-pressed="false">Accept</button><button type="button" data-decision="reject" aria-pressed="false">Reject</button><span class="answer-state"></span></div>` : '';
  const otherwiseHtml = photo.otherwise ? `<details class="otherwise"><summary>${escape(photo.otherwise.summary)}</summary><p>${escape(photo.otherwise.words)}</p><pre><code>${escape(photo.otherwise.command)}</code></pre></details>` : '';
  const { variants: _variants, occlusionCrop: _occlusionCrop, otherwise: _otherwise, ...row } = photo;
  const rowReasons = photo.rowReasons ?? photo.reasons;
  return {
    html: `<article><h3 title="${escape(photo.photo)}">${escape(photo.photo)}</h3>
${listingMetaHtml}<div class="pair">${figure('Before', photo.before, overviewBefore)}${figure(afterLabel, after, overviewAfter)}</div>
${occlusionHtml}${tierHtml}<p>${escape(photo.action)}</p>${variantList.length ? `<ul class="variants" aria-label="Output sizes">${variantList.map(item => item.html).join('')}</ul>` : ''}
${rowReasons.length ? `<ul>${rowReasons.map(reason => `<li>${escape(reason)}</li>`).join('')}</ul>` : ''}${answerHtml}${otherwiseHtml}</article>`,
    metadata: { ...row, before: photo.before && localLink(root, photo.before), after: after && localLink(root, after),
      ...(occlusionMetadata ? { occlusionCrop: occlusionMetadata } : {}),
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

const ANSWER_STYLE = `.answer{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:9px}.answer button{margin:0;padding:6px 14px;font-weight:600}
.answer button[aria-pressed=true]{background:var(--action);border-color:var(--action);color:var(--on-action)}.answer button[data-decision=reject][aria-pressed=true]{background:#bd3028;border-color:#99241e;color:#fff}
.answer-state{font-size:13px;color:var(--muted)}.otherwise{margin-top:9px;font-size:13px}.otherwise summary{cursor:pointer;font-size:13px;font-weight:400}.otherwise pre{overflow-x:auto;user-select:all;padding:8px;border:1px solid var(--border-strong);border-radius:6px}#answers{position:sticky;top:0;z-index:1;margin:0 0 12px;padding:10px 12px;background:var(--surface);border:1px solid var(--border-strong);border-radius:6px}
#answers p{margin:0 0 6px}#answers code{display:block;margin:6px 0;padding:8px;background:var(--subtle);border-radius:4px;overflow-wrap:anywhere;user-select:all}
`;
const ANSWER_BAR = `<section id="answers" aria-label="Your answers" hidden><p id="answers-count" aria-live="polite"></p><button type="button" class="export-action" id="save-answers">Save answers</button><div id="answers-next" hidden><p>Your answers are in your downloads. To record them, run:</p><code id="answers-command"></code></div></section>
`;
/** The page cannot write into the release folder, so it hands over a file, and keeps a copy in the browser until the sheet is made again. */
const ANSWER_SCRIPT = `const answerKey = 'release-answers:' + location.pathname;
const answerCards = [...document.querySelectorAll('[data-answer]')].map(element => ({ element, about: JSON.parse(element.dataset.answer) }));
const answers = new Map();
// An unsaved answer lists the answers it was given over. When the recorded one is not among them, the photo was answered
// another way since, or this answer was recorded, and it is dropped. Comparing times would trust another computer's clock.
const answerId = answer => answer ? answer.decision + ' ' + answer.decidedAt : '';
// Every answer the person has had in view here for a photo, also one taken back: an earlier download may still record it.
const inView = new Map();
let answersKept = true;
try {
  for (const kept of JSON.parse(localStorage.getItem(answerKey) || '[]')) {
    const card = answerCards.find(({ about }) => about.source === kept.source && about.sourceSha256 === kept.sourceSha256 && about.pictures.join() === kept.pictures.join());
    if (card && kept.over && kept.over.includes(answerId(card.about.saved))) {
      answers.set(kept.source, kept);
      inView.set(kept.source, [...kept.over, answerId(kept)]);
    }
  }
} catch { answersKept = false; }
function showAnswers() {
  for (const { element, about } of answerCards) {
    const fresh = answers.get(about.source);
    const decision = fresh ? fresh.decision : about.saved && about.saved.decision;
    element.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.decision === decision)));
    element.querySelector('.answer-state').textContent = fresh ? 'Not recorded yet' : decision ? 'Recorded' : '';
  }
  document.querySelector('#answers').hidden = answers.size === 0;
  document.querySelector('#answers-count').textContent = answers.size + (answers.size === 1 ? ' answer' : ' answers') + ' not recorded yet.';
}
answerCards.forEach(({ element, about }) => element.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
  const { decision } = button.dataset, fresh = answers.get(about.source);
  if (fresh && fresh.decision === decision) answers.delete(about.source);
  else {
    const over = inView.get(about.source) || [answerId(about.saved)];
    const answer = { source: about.source, decision, sourceSha256: about.sourceSha256, pictures: about.pictures, decidedAt: new Date().toISOString(), over };
    answers.set(about.source, answer);
    inView.set(about.source, [...over, answerId(answer)]);
  }
  document.querySelector('#answers-next').hidden = true;
  try { localStorage.setItem(answerKey, JSON.stringify([...answers.values()])); answersKept = true; } catch { answersKept = false; }
  showAnswers();
})));
addEventListener('beforeunload', event => { if (answers.size && !answersKept) event.preventDefault(); });
document.querySelector('#save-answers').addEventListener('click', () => {
  // A name of its own each time, so an older file is never recorded by mistake.
  const name = 'release-answers-' + new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 17) + '.json';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify({ schema: '${RELEASE_DECISIONS_SCHEMA}', savedBy: '${REVIEW_PAGE}', decisions: [...answers.values()] }, null, 2)], { type: 'application/json' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  const folder = decodeURIComponent(location.pathname).replace(/[/][^/]*$/, '');
  document.querySelector('#answers-command').textContent = "npm run catalogue:review -- --release '" + folder.split("'").join("'" + String.fromCharCode(92) + "''") + "' --answers ~/Downloads/" + name;
  document.querySelector('#answers-next').hidden = false;
});
showAnswers();
`;

export async function writeBatchTriage(root: string, title: string, rows: readonly TriagePhoto[],
  // `fileStem` names the page and its JSON (`triage` unless a caller asks otherwise); it is never part of the metadata.
  { omitHostPeakRss = false, fileStem = 'triage', names = {}, ...accounting }:
    { providerRequests: number; providerSpend: number; omitHostPeakRss?: boolean; fileStem?: string; names?: Partial<Record<TriageStatus | 'held', string>> }
    = { providerRequests: 0, providerSpend: 0 }): Promise<void> {
  if (!/^[a-z][a-z0-9-]*$/u.test(fileStem)) throw new Error('Invalid triage file name: ' + fileStem);
  await directory(join(root, '.batch-thumbnails'));
  const heldRows = rows.filter(row => row.held).sort(rank);
  const statusGroups = STATUS.flatMap(({ status, name }) => [{ name: names[status] ?? name, status: status as TriageStatus | 'held', rows: rows.filter(row => row.status === status && !row.held).sort(rank) },
    ...(status === 'review' && heldRows.length ? [{ name: names.held ?? 'Held', status: 'held' as const, rows: heldRows }] : [])])
    // Only a sheet that takes answers has this group, so every other sheet stays as it was.
    .filter(group => group.status !== 'rejected' || group.rows.length);
  const answers = rows.some(row => row.answer);
  const cleanSourceRows = statusGroups.find(group => group.status === 'needs-clean-source')!.rows;
  const cleanSourceCsv = cleanSourceRows.length ? formatCleanSourceRequestsCsv(cleanSourceRows) : null;
  const lifestyleRows = rows.filter(row => row.holdReason === LIFESTYLE_SOURCE_HOLD).sort(rank);
  const groups = lifestyleRows.length
    ? [{ status: 'lifestyle-source', name: LIFESTYLE_SOURCE_TITLE, rows: lifestyleRows },
      ...statusGroups.map(group => ({ ...group, rows: group.rows.filter(row => row.holdReason !== LIFESTYLE_SOURCE_HOLD) }))]
    : statusGroups;
  const first = groups.find(group => group.rows.length)?.status;
  const sections: string[] = [];
  const reportRows: Awaited<ReturnType<typeof card>>['metadata'][] = [];
  const reasonCounts: Record<string, Record<string, number>> = {};
  let decoder = null as ReturnType<typeof startBrowserColorDecoder> | null;
  const getBrowserDecoder = () => decoder ??= startBrowserColorDecoder();
  try {
    for (const group of groups) {
      const counts: Record<string, number> = Object.create(null) as Record<string, number>;
      const cards: string[] = [];
      for (const photo of group.rows) {
        for (const reason of new Set(photo.reasons)) counts[reason] = (counts[reason] ?? 0) + 1;
        const rendered = await card(root, photo, getBrowserDecoder);
        cards.push(rendered.html);
        reportRows.push(rendered.metadata);
      }
      reasonCounts[group.status] = counts;
      const rankedReasons = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const filters = rankedReasons.length
        ? `<p class="reasons">${rankedReasons.slice(0, 8).map(([reason, count]) => `<button type="button" data-reason="${escape(reason)}">${escape(reason)} · ${count}</button>`).join(' ')}</p>`
        : '';
      const exportBar = group.status === 'needs-clean-source' && cleanSourceCsv !== null
        ? `<div class="clean-source-toolbar" role="region" aria-label="Vendor re-shoot export"><a class="export-action" id="export-clean-source-csv" href="./clean-source-requests.csv" download="clean-source-requests.csv">Export vendor re-shoot list (CSV)</a><button type="button" class="export-action" id="copy-clean-source-csv">Copy vendor re-shoot CSV</button><span id="export-status" class="export-status" aria-live="polite"></span></div><textarea id="clean-source-csv-preview" class="copy-fallback" aria-label="Vendor re-shoot list CSV" readonly hidden></textarea>`
        : '';
      if (cards.length) sections.push(`<details id="${group.status}"${first === group.status ? ' open' : ''}><summary>${group.name} <span>${cards.length}</span></summary>${exportBar}${filters}<div class="grid">${cards.join('')}</div></details>`);
    }
  } finally {
    const opened = decoder ? await decoder.catch(() => null) : null;
    if (opened) await opened.close();
  }
  const cleanSourceRequests = cleanSourceRows.map(row => ({
    listingId: row.listingId ?? null,
    sku: row.sku ?? row.listingId ?? null,
    photo: row.photo,
    url: row.url ?? null,
    reasons: row.reasons,
    occlusionBox: row.occlusionCrop?.box ?? null,
  }));
  const metadata = {
    schema: 'catalogue-batch-triage-v1', localOnly: accounting.providerRequests === 0, ...accounting,
    thumbnail: { width: WIDTH, height: HEIGHT, crop: 'none', fit: 'contain' },
    counts: Object.fromEntries(statusGroups.map(group => [group.status, group.rows.length])),
    ...(lifestyleRows.length ? { holdGroups: [lifestyleSourceGroup(lifestyleRows.map(row => row.photo))] } : {}),
    ...(cleanSourceCsv !== null ? { cleanSourceCsv: './clean-source-requests.csv', cleanSourceRequests } : {}),
    ...(omitHostPeakRss ? {} : { hostPeakRssMiB: process.resourceUsage().maxRSS / 1024 }),
    stageTimes: stageTimes(rows), reasonCounts,
    rows: reportRows,
  };
  const safeCleanSourceJson = cleanSourceCsv !== null
    ? JSON.stringify(cleanSourceCsv).replace(/</gu, '\\u003c')
    : 'null';
  const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${escape(title)} · Batch triage</title>
<style>
:root{--bg:#f5f5f7;--surface:#fff;--subtle:#ececf0;--border:#d4d4d8;--border-strong:#96969b;--ink:#1c1c1e;--muted:#525258;--action:#1c1c1e;--action-hover:#3a3a3c;--on-action:#fff;--focus:#ff6a5c;font:15px system-ui,sans-serif;color:var(--ink);background:var(--bg)}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--surface:#242426;--subtle:#2c2c2e;--border:#3a3a3e;--border-strong:#636368;--ink:#f5f5f7;--muted:#b4b4ba;--action:#e5e5ea;--action-hover:#fff;--on-action:#1c1c1e}}
*{box-sizing:border-box}body{margin:0}
main{max-width:1510px;margin:auto;padding:26px clamp(14px,3vw,42px) 56px}header{display:flex;align-items:end;justify-content:space-between;gap:16px;flex-wrap:wrap}
h1{margin:0 0 4px;font-size:clamp(28px,3vw,43px);letter-spacing:-.04em}p{margin:8px 0;line-height:1.4}
nav{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0}a{color:var(--ink);text-underline-offset:2px}a:focus-visible,summary:focus-visible,input:focus-visible,button:focus-visible,textarea:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
nav a{background:var(--surface);border:1px solid var(--border);border-radius:5px;padding:8px 12px;text-decoration:none;max-width:100%;overflow-wrap:anywhere}nav strong{margin-left:4px}
label{display:grid;gap:5px;font-size:14px;font-weight:600;width:min(28ch,100%)}input{font:inherit;padding:8px 12px;border:1px solid var(--border-strong);border-radius:5px;width:100%;background:var(--surface);color:var(--ink)}
details{margin:14px 0;border-top:1px solid var(--border)}summary{padding:11px 0;cursor:pointer;font-size:20px;font-weight:650;overflow-wrap:anywhere}summary span{margin-left:6px;color:var(--muted);font-size:.8em}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,310px),1fr));gap:11px}article{min-width:0;padding:10px;background:var(--surface);border:1px solid var(--border);border-radius:6px;overflow-wrap:anywhere}
h3{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:0 0 9px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.preview{display:block;font-size:12px;min-width:0}.preview img,.empty{display:block;width:100%;height:auto;aspect-ratio:4/3;background:var(--subtle);border:1px solid var(--border)}
.detail{margin-top:7px}.detail img{object-fit:contain}
.detail:not(.pair) .preview{max-width:192px}
.empty{display:grid;place-items:center;color:var(--muted)}.preview span{display:block;margin-top:3px}.preview span.empty{display:grid}
ul{padding-left:17px;margin:5px 0 0;font-size:13px;color:var(--muted)}button{font:inherit;padding:4px 8px;margin:0 3px 3px 0;background:var(--surface);color:var(--ink);border:1px solid var(--border);border-radius:4px;cursor:pointer}
.reasons button[aria-pressed=true]{background:var(--action);border-color:var(--action);color:var(--on-action)}
.variants{list-style:none;padding:0;overflow-wrap:anywhere}.variants>li{border-top:1px solid var(--border);padding:7px 0}.variant-status{margin-left:4px;color:var(--muted)}
.listing-meta{margin:0 0 8px;padding:6px 8px;background:var(--subtle);border:1px solid var(--border);border-radius:4px;font-size:12px;display:grid;gap:4px}
.listing-meta>div{display:flex;gap:6px;flex-wrap:wrap;min-width:0}.listing-meta dt{font-weight:600;color:var(--muted);margin:0}.listing-meta dd{margin:0;min-width:0;overflow-wrap:anywhere}.listing-meta code{font-size:11px;word-break:break-all}
.tiers{display:flex;flex-wrap:wrap;gap:6px;margin:7px 0 4px;font-size:12px}.tier{padding:2px 7px;border-radius:4px;border:1px solid var(--border);background:var(--subtle)}.tier-pass{border-color:var(--border-strong);color:var(--ink)}.tier-held{border-color:#bd3028;color:var(--ink)}
.clean-source-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:6px 0 10px}
.export-action{display:inline-block;font:inherit;font-size:14px;font-weight:600;padding:7px 12px;margin:0;background:var(--action);color:var(--on-action);border:1px solid var(--action);border-radius:5px;text-decoration:none;cursor:pointer}
.export-action:hover{background:var(--action-hover)}.export-status{font-size:13px;color:var(--muted)}
.copy-fallback{width:100%;min-height:96px;margin:0 0 10px;padding:8px;font:12px/1.4 ui-monospace,monospace;border:1px solid var(--border-strong);border-radius:5px;background:var(--surface);color:var(--ink)}
${answers ? ANSWER_STYLE : ''}</style>
<main><header><div><h1>${escape(title)}</h1><p>${rows.length} photos · Worst first within each group</p></div><label>Find a photo or issue<input id="search" type="search" placeholder="Filename, SKU, or reason"></label></header>
<nav aria-label="Result groups">${groups.filter(group => group.rows.length).map(group => `<a href="#${group.status}">${group.name} <strong>${group.rows.length}</strong></a>`).join('')}${cleanSourceCsv !== null ? `<a href="./clean-source-requests.csv" download="clean-source-requests.csv">Vendor re-shoot CSV</a>` : ''}<a href="./${fileStem}.json">Download JSON</a></nav>
<p id="count" aria-live="polite"></p>
${answers ? ANSWER_BAR : ''}${sections.join('')}
</main>
<script>
const search = document.querySelector('#search');
const groups = [...document.querySelectorAll('details')];
const cleanSourceCsv = ${safeCleanSourceJson};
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
  document.querySelectorAll('[data-reason]').forEach(button => button.setAttribute('aria-pressed', String(text !== '' && button.dataset.reason.toLowerCase() === text)));
}
search.addEventListener('input', filter);
document.querySelectorAll('[data-reason]').forEach(button => button.addEventListener('click', () => {
  search.value = search.value.trim().toLowerCase() === button.dataset.reason.toLowerCase() ? '' : button.dataset.reason;
  filter();
  search.focus();
}));
const copyButton = document.querySelector('#copy-clean-source-csv');
if (copyButton && typeof cleanSourceCsv === 'string') {
  copyButton.addEventListener('click', async () => {
    const status = document.querySelector('#export-status');
    const preview = document.querySelector('#clean-source-csv-preview');
    const count = cleanSourceCsv.trim().split('\\n').length - 1;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(cleanSourceCsv);
        if (status) status.textContent = 'Copied vendor re-shoot CSV (' + count + ' ' + (count === 1 ? 'item' : 'items') + ')';
        return;
      }
    } catch {
      // Fall back to an inline selectable CSV preview when clipboard access is unavailable.
    }
    if (preview) {
      preview.value = cleanSourceCsv;
      preview.hidden = false;
      preview.focus();
      preview.select();
    }
    if (status) status.textContent = 'Vendor re-shoot CSV ready to copy (' + count + ' ' + (count === 1 ? 'item' : 'items') + ')';
  });
}
${answers ? ANSWER_SCRIPT : ''}</script></html>`;
  if (cleanSourceCsv !== null) await batchWrite(root, 'clean-source-requests.csv', cleanSourceCsv);
  await batchWrite(root, fileStem + '.html', html);
  // Last: an answer typed by name trusts this file to say which picture the page showed, so it must never be newer than the page.
  await batchJson(root, fileStem + '.json', metadata);
}
