import { readFileAiMark } from '@/lib/export/fileAiMark';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { aiMarkChoice } from '@/lib/layer/aiMark';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import { MAX_AI_EXAMPLE_HEADER_BYTES, probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { alphaExtent, chooseExportCanvas } from '@/lib/marketplace/layout';
import { resolveProfile } from '@/lib/marketplace/profiles';
import { flattenOverWhite, renderMarketplaceProfile, type MarketplaceShadowPort } from '@/lib/marketplace/render';
import { MARKETPLACE_REPORT_SCHEMA, summarizeReportImages, validateMarketplaceReport, type MarketplaceBatchReportV1, type MarketplaceReportImage, type MarketplaceReportOutput } from '@/lib/marketplace/report';
import { summarizeSet, type SetSummaryItem } from '@/lib/marketplace/setSummary';
import { canonicalPresetHash, canonicalPresetJson, SHADOW_PRESETS, type ShadowPresetId } from '@/lib/marketplace/shadowPresets';
import { measureSourceSubject } from '@/lib/marketplace/subject';
import type { AiMade } from '@/model/Layer';
import {
  COPY,
  MARKETPLACE_EMPTY_MATTE_PREFIX,
  classifyMarketplaceImageError,
  type MarketplaceImageErrorCode,
} from './marketplaceBatchCopy';

export { classifyMarketplaceImageError, type MarketplaceImageErrorCode };

export const MAX_LOCAL_PIXELS = 40_000_000;
export const MAX_LOCAL_CUTOUT_PIXELS = 16 * 1024 * 1024;
export type MarketplaceInputOrigin = 'file' | 'folder' | 'project' | 'document';
// Each load transfers a fresh temporary container; intake and processing clear its byte view on exit.
export type LoadedInput = { kind: 'bytes'; bytes: Uint8Array } | { kind: 'pixels'; width: number; height: number; rgba: Uint8Array };
export interface MarketplaceInputItem { readonly id: string; readonly name: string; readonly path: string; readonly origin: MarketplaceInputOrigin; readonly identity?: string; readonly keepBackground?: boolean; load(signal: AbortSignal): Promise<LoadedInput>
  /** What a photo of the editor or of a project says about AI. */
  aiMark?(): AiMade | undefined | Promise<AiMade | undefined> }
export type MarketplaceSkipReason = 'opaque' | 'jpeg' | 'colour-managed' | 'high-bit-depth' | 'undecodable' | 'too-large' | 'unavailable' | 'changed';
export type MarketplaceInputRoute = { route: 'local' } | { route: 'worker' } | { route: 'skip'; reason: MarketplaceSkipReason };
export interface MarketplaceCutoutPort {
  status(signal: AbortSignal): Promise<{ ready: boolean; sam: 'none' | 'sam31'; revision: string }>;
  cutout(input: { stem: string; bytes: Uint8Array }, signal: AbortSignal): Promise<{ width: number; height: number; sourceRgba: Uint8Array; alpha: Float32Array; foreground: Uint8Array; segmentation: NonNullable<MarketplaceReportImage['segmentation']>; revisions: Record<string, string> }>;
  shadow: MarketplaceShadowPort;
}
export interface MarketplaceRunOptions { profileIds: readonly string[]; walmartMin: number | null; shadow: ShadowPresetId }
export interface MarketplaceRunResult { report: MarketplaceBatchReportV1; files: ReadonlyMap<string, Blob>; /** Small preview blobs (<= 160 px) for result cards so full-size outputs are not decoded into memory. */ previews: ReadonlyMap<string, Blob>; skipped: readonly { item: MarketplaceInputItem; reason: MarketplaceSkipReason }[]; stopped: boolean; completion: { state: 'complete' | 'stopped' | 'result-limit'; planned: number; completed: number; skipped: number; unfinished: number } }

type Pixels = { width: number; height: number; rgba: Uint8Array };
// Includes encoded downloads and their small decoded previews, leaving working memory for one input.
export const MAX_RESULT_BYTES = 64 * 1024 * 1024;
/** Longest edge of each result card's preview (80 CSS px at 2x DPR = 160 px, ~100 KB decoded instead of 16 MB). */
export const MARKETPLACE_PREVIEW_MAX_EDGE = 160;
const EMPTY = new Uint8Array();
function previewDimensions(width: number, height: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= MARKETPLACE_PREVIEW_MAX_EDGE) return { width, height };
  const scale = MARKETPLACE_PREVIEW_MAX_EDGE / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
function makePreviewPng(checked: { width: number; height: number; rgba: Uint8Array }): { blob: Blob; decodedBytes: number } {
  const { width: srcW, height: srcH, rgba } = checked;
  const { width: outW, height: outH } = previewDimensions(srcW, srcH);
  let data: Uint8Array;
  if (outW === srcW && outH === srcH) {
    data = rgba;
  } else {
    data = new Uint8Array(outW * outH * 4);
    for (let y = 0; y < outH; y++) {
      const y0 = Math.floor((y * srcH) / outH);
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * srcH) / outH));
      for (let x = 0; x < outW; x++) {
        const x0 = Math.floor((x * srcW) / outW);
        const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * srcW) / outW));
        let r = 0, g = 0, b = 0, a = 0, count = 0;
        for (let sy = y0; sy < y1; sy++) {
          let rowOffset = (sy * srcW + x0) * 4;
          for (let sx = x0; sx < x1; sx++) {
            r += rgba[rowOffset]!; g += rgba[rowOffset + 1]!; b += rgba[rowOffset + 2]!; a += rgba[rowOffset + 3]!;
            rowOffset += 4; count++;
          }
        }
        const dst = (y * outW + x) * 4;
        data[dst] = Math.round(r / count); data[dst + 1] = Math.round(g / count);
        data[dst + 2] = Math.round(b / count); data[dst + 3] = Math.round(a / count);
      }
    }
  }
  const encoded = encodeRgba8Png({ width: outW, height: outH, data });
  return { blob: new Blob([new Uint8Array(encoded)], { type: 'image/png' }), decodedBytes: outW * outH * 4 };
}
function release(input: LoadedInput) { if (input.kind === 'bytes') input.bytes = EMPTY; else input.rgba = EMPTY; }
function identity(input: LoadedInput, hash: string) { return input.kind === 'bytes' ? hash : `${input.width}:${input.height}:${hash}`; }
function validSize(w: number, h: number): boolean { return Number.isSafeInteger(w) && Number.isSafeInteger(h) && w > 0 && h > 0 && w * h <= MAX_LOCAL_PIXELS; }
async function inspect(input: LoadedInput, workerReady = false): Promise<{ route: MarketplaceInputRoute; pixels?: Pixels; size?: { width: number; height: number } }> {
  let pixels: Pixels;
  if (input.kind === 'pixels') {
    if (!validSize(input.width, input.height)) return { route: { route: 'skip', reason: 'too-large' } };
    if (input.rgba.length !== input.width * input.height * 4) return { route: { route: 'skip', reason: 'undecodable' } };
    pixels = input;
  } else {
    const b = input.bytes;
    if (b[0] === 255 && b[1] === 216 && b[2] === 255) {
      if (b.length === 3) return { route: { route: 'skip', reason: 'jpeg' } };
      try {
        const probeBytes = b.slice(0, MAX_AI_EXAMPLE_HEADER_BYTES);
        const probed = await probeAiExampleEncodedDimensions(new Blob([probeBytes], { type: 'image/jpeg' }), 'image/jpeg');
        if (!validSize(probed.width, probed.height) || (!workerReady && probed.width * probed.height > MAX_LOCAL_CUTOUT_PIXELS)) {
          return { route: { route: 'skip', reason: 'too-large' }, size: probed };
        }
        return { route: { route: 'skip', reason: 'jpeg' }, size: probed };
      } catch {
        return { route: { route: 'skip', reason: 'undecodable' } };
      }
    }
    if (b.length < 33 || ![137,80,78,71,13,10,26,10].every((v, i) => b[i] === v)) return { route: { route: 'skip', reason: 'undecodable' } };
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (!validSize(view.getUint32(16), view.getUint32(20))) return { route: { route: 'skip', reason: 'too-large' } };
    if (b[24] === 16) return { route: { route: 'skip', reason: 'high-bit-depth' } };
    if (!canDecodePngWithoutColorConversion(b)) return { route: { route: 'skip', reason: 'colour-managed' } };
    try { const p = await decodePngPixels(b); pixels = { width: p.width, height: p.height, rgba: p.data }; }
    catch { return { route: { route: 'skip', reason: 'undecodable' } }; }
  }
  const size = { width: pixels.width, height: pixels.height };
  for (let i = 3; i < pixels.rgba.length; i += 4) if (pixels.rgba[i]! < 255) return { route: { route: 'local' }, pixels, size };
  if (!workerReady && size.width * size.height > MAX_LOCAL_CUTOUT_PIXELS) return { route: { route: 'skip', reason: 'too-large' }, pixels, size };
  return { route: { route: 'skip', reason: 'opaque' }, pixels, size };
}
export async function classifyMarketplaceInput(input: LoadedInput, workerReady: boolean): Promise<MarketplaceInputRoute> {
  const route = (await inspect(input, workerReady)).route;
  return workerReady && route.route === 'skip' && (route.reason === 'opaque' || route.reason === 'jpeg') && input.kind === 'bytes' ? { route: 'worker' } : route;
}
async function digest(data: Uint8Array): Promise<string> { const bytes = await crypto.subtle.digest('SHA-256', new Uint8Array(data)); return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join(''); }
export async function prepareMarketplaceInput(item: MarketplaceInputItem, signal: AbortSignal) {
  const loaded = await item.load(signal);
  try {
    const { route, size } = await inspect(loaded, false);
    const hash = await digest(loaded.kind === 'bytes' ? loaded.bytes : loaded.rgba);
    return { item: { ...item, identity: identity(loaded, hash) }, route, size };
  } finally { release(loaded); }
}
function stems(items: readonly MarketplaceInputItem[]): string[] {
  const seen = new Set<string>(); return items.map(item => { const name = item.name.split('/').pop() || 'image'; const ext = /\.([^.]*)$/.exec(name)?.[1]?.toLowerCase() ?? ''; let base = name.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9._-]+/g, '_') || 'image'; if (seen.has(base)) base += '-' + ext; let value = base, n = 2; while (seen.has(value)) value = base + '-' + n++; seen.add(value); return value; });
}
const yieldThread = () => new Promise<void>(resolve => setTimeout(resolve, 0));
export async function runMarketplaceBatchInBrowser(items: readonly MarketplaceInputItem[], options: MarketplaceRunOptions, ports: { worker?: MarketplaceCutoutPort }, control: { signal: AbortSignal; progress(done: number, total: number, current: string | null): void }): Promise<MarketplaceRunResult> {
  if (options.shadow !== 'none' && !ports.worker) throw new Error(COPY.shadowRefusal);
  const profiles = options.profileIds.map(id => resolveProfile(id, { walmartMin: options.walmartMin ?? undefined }));
  const preset = SHADOW_PRESETS[options.shadow], presetHash = await canonicalPresetHash(preset);
  const images: MarketplaceReportImage[] = [], skipped: { item: MarketplaceInputItem; reason: MarketplaceSkipReason }[] = [];
  const revisions: Record<string, string> = {}; let usedLocal = false;
  const files = new Map<string, Blob>(), previews = new Map<string, Blob>(), setItems: Record<string, SetSummaryItem[]> = {};
  const names = stems(items); let retainedBytes = 0, limited = false;
  batch: for (let index = 0; index < items.length; index++) {
    await yieldThread(); if (control.signal.aborted) break;
    const item = items[index]!, stem = names[index]!; control.progress(index, items.length, item.name);
    let loaded: LoadedInput;
    try { loaded = await item.load(control.signal); } catch { if (!control.signal.aborted) skipped.push({ item, reason: 'unavailable' }); continue; }
    try {
      if (control.signal.aborted) break;
      const inspection = await inspect(loaded, Boolean(ports.worker));
      const rawRoute = item.keepBackground && inspection.pixels ? { route: 'local' as const } : inspection.route;
      const route = ports.worker && loaded.kind === 'bytes' && rawRoute.route === 'skip' && (rawRoute.reason === 'opaque' || rawRoute.reason === 'jpeg') ? { route: 'worker' as const } : rawRoute;
      const hash = await digest(loaded.kind === 'bytes' ? loaded.bytes : loaded.rgba);
      if (item.identity !== undefined && item.identity !== identity(loaded, hash)) { skipped.push({ item, reason: 'changed' }); continue; }
      if (control.signal.aborted) break;
      if (route.route === 'skip') { skipped.push({ item, reason: route.reason }); continue; }
      let width = 0, height = 0, sourceHash = '', segmentation: MarketplaceReportImage['segmentation'] = null;
      try {
        sourceHash = hash;
        if (control.signal.aborted) break;
        let sourceRgba: Uint8Array, alpha: Float32Array, foreground: Uint8Array;
        if (route.route === 'worker' && ports.worker && loaded.kind === 'bytes') {
          const cutout = await ports.worker.cutout({ stem, bytes: loaded.bytes }, control.signal);
          if (control.signal.aborted) break;
          ({ width, height, sourceRgba, alpha, foreground, segmentation } = cutout);
          for (const [key, value] of Object.entries(cutout.revisions)) revisions['worker.' + key] = value;
        } else {
          usedLocal = true; const pixels = inspection.pixels!; if (control.signal.aborted) break; ({ width, height } = pixels);
          alpha = new Float32Array(width * height); foreground = new Uint8Array(pixels.rgba);
          for (let i = 0; i < alpha.length; i++) { alpha[i] = pixels.rgba[i * 4 + 3]! / 255; foreground[i * 4 + 3] = 255; }
          sourceRgba = flattenOverWhite(pixels.rgba); segmentation = item.keepBackground ? null : { route: 'alpha-input', status: 'ok', reason: null };
        }
        const size = { width, height }, bbox = alphaExtent(alpha, size);
        if (!bbox) throw new Error(`${MARKETPLACE_EMPTY_MATTE_PREFIX} the cutout found no product pixels (alpha >= 0.5)`);
        const measured = measureSourceSubject(alpha, size, 1, { status: segmentation?.status ?? 'ok', reason: segmentation?.reason ?? null }, sourceRgba);
        const subject = segmentation?.route === 'alpha-input' ? { ...measured, borderContact: null } : measured;
        const aiMark = fileMetadata(undefined, (await item.aiMark?.())
          ?? (loaded.kind === 'bytes' && aiMarkChoice.getState().on ? readFileAiMark(loaded.bytes) : undefined));
        const outputs: MarketplaceReportOutput[] = [], pendingFiles = new Map<string, Blob>(), pendingPreviews = new Map<string, Blob>(), pendingSet: { id: string; item: SetSummaryItem }[] = [];
        const timingsMs: Record<string, number> = {}; let pendingBytes = 0;
        for (const profile of profiles) {
          await yieldThread(); if (control.signal.aborted) break;
          const canvas = chooseExportCanvas(bbox, profile).canvas;
          const plannedPreview = previewDimensions(canvas.width, canvas.height);
          // Refuse a single output whose working pixels alone exceed the budget, or whose preview will not fit.
          if (canvas.width * canvas.height * 4 > MAX_RESULT_BYTES || plannedPreview.width * plannedPreview.height * 4 > MAX_RESULT_BYTES - retainedBytes - pendingBytes) { limited = true; break batch; }
          const rendered = await renderMarketplaceProfile({ profile, preset, presetHash, layoutMode: 'centre', sourceSize: size, sourceRgba, foreground, alpha, bbox, subject }, {
            encodePng: (data, w, h) => embedPngExportMetadata(encodeRgba8Png({ width: w, height: h, data }), aiMark),
            decode: async (bytes, format) => { if (format !== 'png') throw new Error('JPEG export is not available here.'); const p = await decodePngPixels(bytes); return { width: p.width, height: p.height, rgba: p.data }; },
          }, ports.worker?.shadow);
          if (control.signal.aborted) break;
          const fileBlob = new Blob([new Uint8Array(rendered.bytes)], { type: 'image/png' });
          const pv = rendered.checked
            ? makePreviewPng(rendered.checked)
            : (() => {
              const size = previewDimensions(rendered.canvasChoice.width, rendered.canvasChoice.height);
              return { blob: fileBlob, decodedBytes: size.width * size.height * 4 };
            })();
          const previewEncodedBytes = pv.blob === fileBlob ? 0 : pv.blob.size;
          pendingBytes += rendered.bytes.byteLength + previewEncodedBytes + pv.decodedBytes;
          if (pendingBytes > MAX_RESULT_BYTES - retainedBytes) { limited = true; break batch; }
          const path = `images/${profile.id}/${stem}.png`;
          const output: MarketplaceReportOutput = { profileId: profile.id, path, format: rendered.format, presetHash, canvasChoice: rendered.canvasChoice, metrics: rendered.metrics, verdict: rendered.verdict };
          outputs.push(output); pendingFiles.set(path, fileBlob); pendingPreviews.set(path, pv.blob);
          pendingSet.push({ id: profile.id, item: { stem, presetHash, layoutHash: await digest(new TextEncoder().encode(JSON.stringify(rendered.layoutPolicy))), metrics: rendered.metrics } });
          for (const [key, value] of Object.entries(rendered.timingsMs)) timingsMs[profile.id + '.' + key] = value;
        }
        if (control.signal.aborted) break;
        images.push({ stem, source: { path: item.path, sha256: sourceHash, width, height, orientation: 1 }, segmentation, outputs, error: null, timingsMs });
        retainedBytes += pendingBytes;
        for (const [key, value] of pendingFiles) files.set(key, value);
        for (const [key, value] of pendingPreviews) previews.set(key, value);
        for (const entry of pendingSet) (setItems[entry.id] ??= []).push(entry.item);
      } catch (error) {
        if (control.signal.aborted) break;
        images.push({ stem, source: { path: item.path, sha256: sourceHash, width, height, orientation: 1 }, segmentation, outputs: [], error: error instanceof Error ? error.message : String(error), timingsMs: {} });
      }
    } catch { if (!control.signal.aborted) skipped.push({ item, reason: 'unavailable' }); }
    finally { release(loaded); }
    control.progress(index + 1, items.length, null);
  }
  const set = Object.fromEntries(profiles.map(profile => [profile.id, summarizeSet(setItems[profile.id] ?? [], { exact255Threshold: profile.background.exact255Min })]));
  const report: MarketplaceBatchReportV1 = { schema: MARKETPLACE_REPORT_SCHEMA, createdAt: new Date().toISOString(), run: { profiles: profiles.map(p => p.id), shadowPreset: preset.id, format: 'png', walmartMin: options.walmartMin, layoutMode: 'centre', sam: 'none', concurrency: 1, limit: null }, preset: { canonicalJson: canonicalPresetJson(preset), sha256: presetHash }, toolRevisions: { app: 'marketplace-editor-v1', decoder: 'decodePngPixels', pngEncoder: 'encodeRgba8Png', ...(usedLocal ? { cutout: 'browser-alpha-as-matte-v1' } : {}), ...revisions }, images, set, summary: summarizeReportImages(images) };
  const validation = validateMarketplaceReport(report); if (!validation.ok) throw new Error(validation.errors.join('; '));
  return { report, files, previews, skipped, stopped: control.signal.aborted, completion: { state: control.signal.aborted ? 'stopped' : limited ? 'result-limit' : 'complete', planned: items.length, completed: images.length, skipped: skipped.length, unfinished: items.length - images.length - skipped.length } };
}
export function downloadableMarketplaceReport(result: MarketplaceRunResult) { return { ...result.report, completion: result.completion, skipped: result.skipped.map(({ item, reason }) => ({ path: item.path, reason })) }; }
