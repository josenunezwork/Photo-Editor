import { generalImageDiagnosticInspectionShape } from '@/lib/automation/generalImage/diagnosticInspection';
/** Computed maps retain task-bound evidence only; they never enter candidate or working-input state. */
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImagePreviewCrop } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageInspectionRect, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA, type GeneralImageDiagnosticRasterProposal, type GeneralImageDiagnosticRasterRequest, type GeneralImageDiagnosticRasterRecord, type GeneralImageDiagnosticRasterPreviewPair } from '@/lib/automation/generalImage/diagnosticRasterTypes';
import { parseGeneralImageDiagnosticRasterRequest, parseGeneralImageDiagnosticRasterResult, digestGeneralImageDiagnosticRaster, describeGeneralImageDiagnosticRaster } from '@/lib/automation/generalImage/diagnosticRasterProtocol';

export const GENERAL_IMAGE_DIAGNOSTIC_COPY = Object.freeze({
  unavailable: 'Computed diagnostic maps are unavailable for this task or its remaining capacity.',
  retained: 'A computed diagnostic map is available with its matching original crop. It is not a candidate or correctness proof.',
  refused: 'The diagnostic operation returned no map. Its experiment allowance remains consumed.',
  invalid: 'The diagnostic map did not match the current source, permission or operation.',
  failed: 'The diagnostic operation failed. No candidate was created.',
  inspectionShape: 'Request one retained diagnostic alone, or pair it only with the original source at the same rectangle. The host supplies the matching original crop. Inspect candidate, reference or region views in a separate request.',
  inspection: 'The model requested a retained diagnostic map and its matching original crop.',
});
export interface GeneralImageDiagnosticContext {
  readonly taskId: string; readonly intentEpoch: number; readonly source: GeneralImageAsset; readonly mask: GeneralImageAsset | null;
  readonly assets: readonly GeneralImageAsset[]; readonly isCurrent: () => boolean;
}
interface Pending { readonly token: symbol; readonly generation: number; readonly context: GeneralImageDiagnosticContext; readonly request: GeneralImageDiagnosticRasterRequest; readonly permissionDigest: string | null }
interface Retained { readonly context: GeneralImageDiagnosticContext; readonly record: GeneralImageDiagnosticRasterRecord; readonly pair: GeneralImageDiagnosticRasterPreviewPair }
const sameRect = (a: GeneralImageInspectionRect, b: GeneralImageInspectionRect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const sameContext = (a: GeneralImageDiagnosticContext, b: GeneralImageDiagnosticContext) => a.taskId === b.taskId && a.intentEpoch === b.intentEpoch && a.source === b.source && a.mask === b.mask;
const previewBounded = (p: GeneralImagePreview) => p.dataUrl.length <= 1_500_000;

export class GeneralImageDiagnosticRasters {
  private generation = 0;
  private retired = false;
  private pending: Pending | null = null;
  private binding: Readonly<{ version: typeof GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA; taskId: string; intentEpoch: number; sourceDigest: string }> | null = null;
  private readonly records = new Map<string, Retained>();
  reset(): void { this.retire(); this.retired = false; }
  retire() { const binding = this.binding; this.binding = null; this.generation++; this.retired = true; this.pending = null; this.records.clear(); return binding; }
  available(): boolean { return !this.retired && this.pending === null && this.records.size < 2; }
  snapshot() { return { records: Object.freeze([...this.records.values()].map(entry => entry.record)), previews: Object.freeze([...this.records.values()].map(entry => entry.pair)) }; }
  async prepare(context: GeneralImageDiagnosticContext, proposal: GeneralImageDiagnosticRasterProposal, retainedPixels: number): Promise<Pending | null> {
    if (!context.isCurrent() || !this.available() || retainedPixels + proposal.rect.width * proposal.rect.height + [...this.records.values()].reduce((sum, entry) => sum + entry.record.width * entry.record.height, 0) > GENERAL_IMAGE_LIMITS.maxTotalPixels) return null;
    const generation = this.generation, token = Symbol();
    const [sourceDigest, permissionDigest] = await Promise.all([digestGeneralImagePixels(context.source), context.mask ? digestGeneralImagePixels(context.mask) : null]);
    if (!context.isCurrent() || generation !== this.generation || !this.available()) return null;
    const request = parseGeneralImageDiagnosticRasterRequest({ version: GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA, taskId: context.taskId, intentEpoch: context.intentEpoch, sourceDigest, assets: context.assets, program: proposal.program, rect: proposal.rect, label: proposal.label, encoding: proposal.encoding });
    if (!request) return null;
    this.binding = Object.freeze({ version: GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA, taskId: context.taskId, intentEpoch: context.intentEpoch, sourceDigest });
    this.pending = { token, generation, context, request, permissionDigest }; return this.pending;
  }
  isCurrent(pending: Pending): boolean { return pending.generation === this.generation && !this.retired && pending.context.isCurrent(); }
  canDispatch(pending: Pending): boolean { return this.pending === pending && this.isCurrent(pending); }
  cancel(pending: Pending): void { if (this.pending === pending) this.pending = null; }
  async complete(pending: Pending, value: unknown): Promise<'retained' | 'refused' | 'invalid' | 'stale'> {
    const current = () => this.canDispatch(pending);
    if (!current()) return 'stale';
    try {
      const result = parseGeneralImageDiagnosticRasterResult(value);
      if (!result) return 'invalid';
      if (result.kind === 'refused') return 'refused';
      const record = result.record, request = pending.request;
      if (this.records.has(record.id) || record.taskId !== request.taskId || record.intentEpoch !== request.intentEpoch || record.sourceDigest !== request.sourceDigest || record.permissionDigest !== pending.permissionDigest || record.sourceWidth !== pending.context.source.width || record.sourceHeight !== pending.context.source.height || !sameRect(record.rect, request.rect) || record.label !== request.label || record.encoding !== request.encoding) return 'invalid';
      const rasterDigest = await digestGeneralImageDiagnosticRaster(record);
      if (!current()) return 'stale';
      if (rasterDigest !== record.rasterDigest) return 'invalid';
      const [sourceDigest, permissionDigest] = await Promise.all([digestGeneralImagePixels(pending.context.source), pending.context.mask ? digestGeneralImagePixels(pending.context.mask) : null]);
      if (!current()) return 'stale';
      if (sourceDigest !== request.sourceDigest || permissionDigest !== pending.permissionDigest) return 'invalid';
      const pair = await this.render(pending.context.source, record, record.rect);
      if (!current()) return 'stale';
      if (!pair) return 'invalid';
      this.records.set(record.id, { context: pending.context, record, pair }); return 'retained';
    } finally { this.cancel(pending); }
  }
  private async verified(context: GeneralImageDiagnosticContext, entry: Retained): Promise<boolean> {
    if (this.retired || !context.isCurrent() || !sameContext(context, entry.context) || this.records.get(entry.record.id) !== entry) return false;
    const generation = this.generation;
    const [source, permission, raster] = await Promise.all([digestGeneralImagePixels(context.source), context.mask ? digestGeneralImagePixels(context.mask) : null, digestGeneralImageDiagnosticRaster(entry.record)]);
    return generation === this.generation && context.isCurrent() && this.records.get(entry.record.id) === entry && source === entry.record.sourceDigest && permission === entry.record.permissionDigest && raster === entry.record.rasterDigest;
  }
  async evidence(context: GeneralImageDiagnosticContext, base: readonly GeneralImagePreview[], maxImages: number) {
    const generation = this.generation;
    const cleanBase = base.filter(preview => preview.role !== 'diagnostic');
    const previews = [...cleanBase], descriptors = [];
    for (const entry of this.records.values()) {
      if (!await this.verified(context, entry)) continue;
      const inspected = base.filter(p => p.role === 'diagnostic' && p.assetId === entry.record.id);
      if (inspected.length && previews.length + inspected.length <= maxImages) previews.push(...inspected);
      else if (!inspected.length && previews.length + 2 <= maxImages && entry.pair.source) previews.push(entry.pair.source, entry.pair.map);
      descriptors.push(describeGeneralImageDiagnosticRaster(entry.record));
    }
    if (generation !== this.generation || !context.isCurrent()) return { previews: Object.freeze(cleanBase), descriptors: Object.freeze([]) };
    return { previews: Object.freeze(previews), descriptors: Object.freeze(descriptors) };
  }
  async inspect(context: GeneralImageDiagnosticContext, views: readonly Readonly<{ assetId: string; rect: GeneralImageInspectionRect }>[]): Promise<readonly GeneralImagePreview[] | null> {
    const requested = views.filter(view => view.assetId.startsWith('diagnostic-'));
    if (requested.length !== 1 || !generalImageDiagnosticInspectionShape(views, context.source.id)) return null;
    const view = requested[0]!, entry = this.records.get(view.assetId);
    if (!entry || !await this.verified(context, entry)) return null;
    const pair = await this.render(context.source, entry.record, view.rect);
    if (!pair || !pair.source || !await this.verified(context, entry)) return null;
    return Object.freeze([pair.source, pair.map]);
  }
  private async render(source: GeneralImageAsset, record: GeneralImageDiagnosticRasterRecord, rect: GeneralImageInspectionRect): Promise<GeneralImageDiagnosticRasterPreviewPair | null> {
    if (rect.x < record.rect.x || rect.y < record.rect.y || rect.x + rect.width > record.rect.x + record.rect.width || rect.y + rect.height > record.rect.y + record.rect.height) return null;
    const [original, local] = await Promise.all([createGeneralImagePreviewCrop(source, source.id, 'source', rect), createGeneralImagePreviewCrop(record, record.id, 'diagnostic', { ...rect, x: rect.x - record.rect.x, y: rect.y - record.rect.y })]);
    const map = Object.freeze({ ...local, crop: Object.freeze({ ...rect, sourceWidth: source.width, sourceHeight: source.height }) });
    return previewBounded(original) && previewBounded(map) ? Object.freeze({ id: record.id, source: Object.freeze(original), map }) : null;
  }
}
