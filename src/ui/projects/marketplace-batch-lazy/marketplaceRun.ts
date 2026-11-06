import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import { alphaExtent } from '@/lib/marketplace/layout';
import { resolveProfile } from '@/lib/marketplace/profiles';
import { flattenOverWhite, renderMarketplaceProfile, type MarketplaceShadowPort } from '@/lib/marketplace/render';
import { MARKETPLACE_REPORT_SCHEMA, summarizeReportImages, validateMarketplaceReport, type MarketplaceBatchReportV1, type MarketplaceReportImage, type MarketplaceReportOutput } from '@/lib/marketplace/report';
import { summarizeSet, type SetSummaryItem } from '@/lib/marketplace/setSummary';
import { canonicalPresetHash, canonicalPresetJson, SHADOW_PRESETS, type ShadowPresetId } from '@/lib/marketplace/shadowPresets';
import { measureSourceSubject } from '@/lib/marketplace/subject';
import { COPY } from './marketplaceBatchCopy';

export const MAX_LOCAL_PIXELS = 40_000_000;
export type MarketplaceInputOrigin = 'file' | 'folder' | 'project';
export type LoadedInput = { kind: 'bytes'; bytes: Uint8Array } | { kind: 'pixels'; width: number; height: number; rgba: Uint8Array };
export interface MarketplaceInputItem { readonly id: string; readonly name: string; readonly path: string; readonly origin: MarketplaceInputOrigin; load(signal: AbortSignal): Promise<LoadedInput> }
export type MarketplaceSkipReason = 'opaque' | 'jpeg' | 'colour-managed' | 'high-bit-depth' | 'undecodable' | 'too-large' | 'unavailable';
export type MarketplaceInputRoute = { route: 'local' } | { route: 'worker' } | { route: 'skip'; reason: MarketplaceSkipReason };
export interface MarketplaceCutoutPort {
  status(signal: AbortSignal): Promise<{ ready: boolean; sam: 'none' | 'sam2' | 'sam31'; revision: string }>;
  cutout(input: { stem: string; bytes: Uint8Array }, signal: AbortSignal): Promise<{ width: number; height: number; sourceRgba: Uint8Array; alpha: Float32Array; foreground: Uint8Array; segmentation: NonNullable<MarketplaceReportImage['segmentation']>; revisions: Record<string, string> }>;
  shadow: MarketplaceShadowPort;
}
export interface MarketplaceRunOptions { profileIds: readonly string[]; walmartMin: number | null; shadow: ShadowPresetId }
export interface MarketplaceRunResult { report: MarketplaceBatchReportV1; files: ReadonlyMap<string, Blob>; skipped: readonly { item: MarketplaceInputItem; reason: MarketplaceSkipReason }[]; stopped: boolean }

type Pixels = { width: number; height: number; rgba: Uint8Array };
const cache = new WeakMap<LoadedInput, Promise<{ route: MarketplaceInputRoute; pixels?: Pixels }>>();
function validSize(w: number, h: number): boolean { return Number.isSafeInteger(w) && Number.isSafeInteger(h) && w > 0 && h > 0 && w * h <= MAX_LOCAL_PIXELS; }
async function inspect(input: LoadedInput): Promise<{ route: MarketplaceInputRoute; pixels?: Pixels }> {
  let pixels: Pixels;
  if (input.kind === 'pixels') {
    if (!validSize(input.width, input.height)) return { route: { route: 'skip', reason: 'too-large' } };
    if (input.rgba.length !== input.width * input.height * 4) return { route: { route: 'skip', reason: 'undecodable' } };
    pixels = input;
  } else {
    const b = input.bytes;
    if (b[0] === 255 && b[1] === 216 && b[2] === 255) return { route: { route: 'skip', reason: 'jpeg' } };
    if (b.length < 33 || ![137,80,78,71,13,10,26,10].every((v, i) => b[i] === v)) return { route: { route: 'skip', reason: 'undecodable' } };
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (!validSize(view.getUint32(16), view.getUint32(20))) return { route: { route: 'skip', reason: 'too-large' } };
    if (b[24] === 16) return { route: { route: 'skip', reason: 'high-bit-depth' } };
    if (!canDecodePngWithoutColorConversion(b)) return { route: { route: 'skip', reason: 'colour-managed' } };
    try { const p = await decodePngPixels(b); pixels = { width: p.width, height: p.height, rgba: p.data }; }
    catch { return { route: { route: 'skip', reason: 'undecodable' } }; }
  }
  for (let i = 3; i < pixels.rgba.length; i += 4) if (pixels.rgba[i]! < 255) return { route: { route: 'local' }, pixels };
  return { route: { route: 'skip', reason: 'opaque' }, pixels };
}
async function inspected(input: LoadedInput) { let result = cache.get(input); if (!result) { result = inspect(input); cache.set(input, result); } return result; }
export async function marketplaceInputSize(input: LoadedInput): Promise<{ width: number; height: number } | undefined> { return (await inspected(input)).pixels; }
export async function classifyMarketplaceInput(input: LoadedInput, workerReady: boolean): Promise<MarketplaceInputRoute> {
  const result = await inspected(input); const route = result.route;
  return workerReady && route.route === 'skip' && (route.reason === 'opaque' || route.reason === 'jpeg') && input.kind === 'bytes' ? { route: 'worker' } : route;
}
async function digest(data: Uint8Array): Promise<string> { const bytes = await crypto.subtle.digest('SHA-256', new Uint8Array(data)); return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join(''); }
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
  const files = new Map<string, Blob>(), setItems: Record<string, SetSummaryItem[]> = {};
  const names = stems(items);
  for (let index = 0; index < items.length; index++) {
    await yieldThread(); if (control.signal.aborted) break;
    const item = items[index]!, stem = names[index]!; control.progress(index, items.length, item.name);
    let loaded: LoadedInput;
    try { loaded = await item.load(control.signal); } catch { if (!control.signal.aborted) skipped.push({ item, reason: 'unavailable' }); continue; }
    if (control.signal.aborted) break;
    const route = await classifyMarketplaceInput(loaded, !!ports.worker);
    if (control.signal.aborted) break;
    if (route.route === 'skip') { skipped.push({ item, reason: route.reason }); continue; }
    let width = 0, height = 0, sourceHash = '', segmentation: MarketplaceReportImage['segmentation'] = null;
    try {
      sourceHash = await digest(loaded.kind === 'bytes' ? loaded.bytes : loaded.rgba);
      if (control.signal.aborted) break;
      let sourceRgba: Uint8Array, alpha: Float32Array, foreground: Uint8Array;
      if (route.route === 'worker' && ports.worker && loaded.kind === 'bytes') {
        const cutout = await ports.worker.cutout({ stem, bytes: loaded.bytes }, control.signal);
        if (control.signal.aborted) break;
        ({ width, height, sourceRgba, alpha, foreground, segmentation } = cutout);
        for (const [key, value] of Object.entries(cutout.revisions)) revisions['worker.' + key] = value;
      } else {
        usedLocal = true; const pixels = (await inspected(loaded)).pixels!; if (control.signal.aborted) break; ({ width, height } = pixels);
        alpha = new Float32Array(width * height); foreground = new Uint8Array(pixels.rgba);
        for (let i = 0; i < alpha.length; i++) { alpha[i] = pixels.rgba[i * 4 + 3]! / 255; foreground[i * 4 + 3] = 255; }
        sourceRgba = flattenOverWhite(pixels.rgba); segmentation = { route: 'alpha-input', status: 'ok', reason: null };
      }
      const size = { width, height }, bbox = alphaExtent(alpha, size);
      if (!bbox) throw new Error('empty-matte: the cutout found no product pixels (alpha >= 0.5)');
      const measured = measureSourceSubject(alpha, size, 1, { status: segmentation?.status ?? 'ok', reason: segmentation?.reason ?? null }, sourceRgba);
      const subject = segmentation?.route === 'alpha-input' ? { ...measured, borderContact: null } : measured;
      const outputs: MarketplaceReportOutput[] = [], pendingFiles = new Map<string, Blob>(), pendingSet: { id: string; item: SetSummaryItem }[] = [];
      const timingsMs: Record<string, number> = {};
      for (const profile of profiles) {
        await yieldThread(); if (control.signal.aborted) break;
        const rendered = await renderMarketplaceProfile({ profile, preset, presetHash, layoutMode: 'centre', sourceSize: size, sourceRgba, foreground, alpha, bbox, subject }, {
          encodePng: (data, w, h) => encodeRgba8Png({ width: w, height: h, data }),
          decode: async (bytes, format) => { if (format !== 'png') throw new Error('JPEG export is not available here.'); const p = await decodePngPixels(bytes); return { width: p.width, height: p.height, rgba: p.data }; },
        }, ports.worker?.shadow);
        if (control.signal.aborted) break;
        const path = `images/${profile.id}/${stem}.png`;
        const output: MarketplaceReportOutput = { profileId: profile.id, path, format: rendered.format, presetHash, canvasChoice: rendered.canvasChoice, metrics: rendered.metrics, verdict: rendered.verdict };
        outputs.push(output); pendingFiles.set(path, new Blob([new Uint8Array(rendered.bytes)], { type: 'image/png' }));
        pendingSet.push({ id: profile.id, item: { stem, presetHash, layoutHash: await digest(new TextEncoder().encode(JSON.stringify(rendered.layoutPolicy))), metrics: rendered.metrics } });
        for (const [key, value] of Object.entries(rendered.timingsMs)) timingsMs[profile.id + '.' + key] = value;
      }
      if (control.signal.aborted) break;
      images.push({ stem, source: { path: item.path, sha256: sourceHash, width, height, orientation: 1 }, segmentation, outputs, error: null, timingsMs });
      for (const [key, value] of pendingFiles) files.set(key, value);
      for (const entry of pendingSet) (setItems[entry.id] ??= []).push(entry.item);
    } catch (error) {
      if (control.signal.aborted) break;
      images.push({ stem, source: { path: item.path, sha256: sourceHash, width, height, orientation: 1 }, segmentation, outputs: [], error: error instanceof Error ? error.message : String(error), timingsMs: {} });
    }
    control.progress(index + 1, items.length, null);
  }
  const set = Object.fromEntries(profiles.map(profile => [profile.id, summarizeSet(setItems[profile.id] ?? [], { exact255Threshold: profile.background.exact255Min })]));
  const report: MarketplaceBatchReportV1 = { schema: MARKETPLACE_REPORT_SCHEMA, createdAt: new Date().toISOString(), run: { profiles: profiles.map(p => p.id), shadowPreset: preset.id, format: 'png', walmartMin: options.walmartMin, layoutMode: 'centre', sam: 'none', concurrency: 1, limit: null }, preset: { canonicalJson: canonicalPresetJson(preset), sha256: presetHash }, toolRevisions: { app: 'marketplace-editor-v1', decoder: 'decodePngPixels', pngEncoder: 'encodeRgba8Png', ...(usedLocal ? { cutout: 'browser-alpha-as-matte-v1' } : {}), ...revisions }, images, set, summary: summarizeReportImages(images) };
  const validation = validateMarketplaceReport(report); if (!validation.ok) throw new Error(validation.errors.join('; '));
  return { report, files, skipped, stopped: control.signal.aborted };
}
export function downloadableMarketplaceReport(result: MarketplaceRunResult) { return { ...result.report, skipped: result.skipped.map(({ item, reason }) => ({ path: item.path, reason })) }; }
