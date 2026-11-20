import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageInspectionRect, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImagePreview, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import { generalImageRectContains as contains } from './generalImageCriticEvidence';

type Inspection = Extract<GeneralImageProposal, { kind: 'inspect' }>;
export interface GeneralImagePlannerEvidenceBinding {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly source: GeneralImageAsset;
  readonly mask: GeneralImageAsset | null;
  readonly assets: readonly Readonly<{ id: string; identity: object; pixels: Pick<GeneralImagePixels, 'width' | 'height'> }>[];
  readonly regions: readonly object[];
}
type CaptureRecord = Pick<GeneralImagePreview, 'assetId' | 'width' | 'height'> & { readonly crop: NonNullable<GeneralImagePreview['crop']> };
// Worker-first imports can reach this module before the protocol constants initialize; read caps when evidence is used.
const maxRecords = () => GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT * GENERAL_IMAGE_LIMITS.maxPlannerInspectionViews;
const maxCrops = () => GENERAL_IMAGE_LIMITS.maxInspections * GENERAL_IMAGE_LIMITS.maxInspectionViews;
/** Host-attached crops (source/overlay pairs) fill only room model-requested crops leave. */
const MAX_HOST_CROPS = 4;
const sameRect = (left: GeneralImageInspectionRect, right: GeneralImageInspectionRect) => left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height;
const sameZoomedRect = (left: Pick<NonNullable<GeneralImagePreview['crop']>, 'x' | 'y' | 'width' | 'height' | 'zoom'>, right: Pick<NonNullable<GeneralImagePreview['crop']>, 'x' | 'y' | 'width' | 'height' | 'zoom'>) => sameRect(left, right) && (left.zoom ?? 1) === (right.zoom ?? 1);
const sameScope = (left: GeneralImagePlannerEvidenceBinding, right: GeneralImagePlannerEvidenceBinding) => left.taskId === right.taskId && left.intentEpoch === right.intentEpoch && left.source === right.source && left.mask === right.mask;

/** Rectangle strips establish complete native coverage without treating overlap as proof. */
function covered(rect: GeneralImageInspectionRect, coverage: readonly GeneralImageInspectionRect[]): boolean {
  const right = rect.x + rect.width; const bottom = rect.y + rect.height;
  const intersects = coverage.filter(item => item.x < right && item.x + item.width > rect.x && item.y < bottom && item.y + item.height > rect.y);
  const edges = [...new Set([rect.x, right, ...intersects.flatMap(item => [Math.max(rect.x, item.x), Math.min(right, item.x + item.width)])])].sort((a, b) => a - b);
  for (let index = 1; index < edges.length; index += 1) {
    const spans = intersects.filter(item => item.x <= edges[index - 1]! && item.x + item.width >= edges[index]!).sort((a, b) => a.y - b.y);
    let reached = rect.y;
    for (const span of spans) { if (span.y > reached) break; reached = Math.max(reached, span.y + span.height); }
    if (reached < bottom) return false;
  }
  return edges.length > 1;
}

/**
 * Captures belong to live task inputs; aliases never stand in for candidate pixel identity. Region overlays are assets with
 * their own identity, so a removed or redrawn region drops only its own crops.
 */
export class GeneralImagePlannerEvidence {
  private binding: GeneralImagePlannerEvidenceBinding | null = null;
  private crops: readonly GeneralImagePreview[] = [];
  private hostCrops: readonly GeneralImagePreview[] = [];
  private records: readonly CaptureRecord[] = [];
  private focused = new Set<string>();
  reset(): void { this.binding = null; this.crops = []; this.hostCrops = []; this.records = []; this.focused.clear(); }
  private sync(binding: GeneralImagePlannerEvidenceBinding): void {
    const previous = this.binding;
    if (!previous || !sameScope(previous, binding)) this.reset();
    else {
      const current = (id: string) => binding.assets.some(asset => asset.id === id && previous.assets.some(old => old.id === id && old.identity === asset.identity));
      this.crops = this.crops.filter(crop => current(crop.assetId));
      this.hostCrops = this.hostCrops.filter(crop => current(crop.assetId));
      this.records = this.records.filter(record => current(record.assetId));
      this.focused = new Set([...this.focused].filter(current));
    }
    this.binding = binding;
  }
  isCurrent(binding: GeneralImagePlannerEvidenceBinding, current: GeneralImagePlannerEvidenceBinding): boolean {
    return sameScope(binding, current) && binding.assets.length === current.assets.length && binding.assets.every(asset => current.assets.some(item => item.id === asset.id && item.identity === asset.identity));
  }
  read(binding: GeneralImagePlannerEvidenceBinding): readonly GeneralImagePreview[] {
    this.sync(binding);
    const model = this.crops.slice(-maxCrops());
    return [...model, ...this.hostCrops.slice(Math.max(0, this.hostCrops.length - (maxCrops() - model.length)))];
  }
  /** A reused host crop becomes model evidence, so model-priority retention keeps the reattached image in the request. */
  private promote(crop: GeneralImagePreview): void {
    this.hostCrops = Object.freeze(this.hostCrops.filter(item => item !== crop));
    this.crops = Object.freeze([...this.crops.filter(item => item !== crop), crop]);
  }
  feedback(binding: GeneralImagePlannerEvidenceBinding, previews: readonly GeneralImagePreview[]): string {
    this.sync(binding);
    if (!this.records.length) return '';
    return `Host capture records for unchanged task inputs (capture geometry only, no visual conclusions): ${JSON.stringify(this.records.map(record => ({ assetId: record.assetId, rect: [record.crop.x, record.crop.y, record.crop.width, record.crop.height], source: [record.crop.sourceWidth, record.crop.sourceHeight], attached: previews.some(preview => preview.assetId === record.assetId && preview.crop && sameRect(preview.crop, record.crop)) })))}. Only records marked attached have images in this request. Reuse prior evidence when sufficient; uncovered detail or one focused native-covered view per asset remains eligible.`;
  }
  inspection(binding: GeneralImagePlannerEvidenceBinding, proposal: Inspection, request: Pick<GeneralImageModelRequest, 'previews'>): Readonly<{ proposal: Inspection; focused: readonly string[] }> | null {
    this.sync(binding);
    if (proposal.views.some(view => view.assetId.startsWith('diagnostic-'))) return { proposal, focused: [] };
    const focused: string[] = [];
    const views = proposal.views.filter(({ assetId, rect, zoom }, index) => {
      const requestedZoom = zoom ?? 1;
      if (proposal.views.slice(0, index).some(view => view.assetId === assetId && sameRect(view.rect, rect) && (view.zoom ?? 1) === requestedZoom)) return false;
      const asset = binding.assets.find(item => item.id === assetId);
      if (!asset) return true;
      const captures = this.records.filter(record => record.assetId === assetId);
      if (captures.some(crop => sameZoomedRect(crop.crop, { ...rect, zoom }))) {
        const reusable = [...this.crops, ...this.hostCrops].find(crop => crop.assetId === assetId && sameZoomedRect(crop.crop!, { ...rect, zoom }));
        if (reusable) { this.promote(reusable); return false; }
        const attached = request.previews.some(preview => preview.assetId === assetId && preview.crop && sameZoomedRect(preview.crop, { ...rect, zoom }));
        return !attached;
      }
      // A zoom inside a retained or attached native crop of equal or higher zoom on the same asset shows no new detail; reattach the container instead.
      const container = [...this.crops, ...this.hostCrops].find(crop => crop.assetId === assetId && (crop.crop!.zoom ?? 1) >= requestedZoom && contains(crop.crop!, rect));
      if (container) { this.promote(container); return false; }
      if (request.previews.some(preview => preview.assetId === assetId && preview.crop && (preview.crop.zoom ?? 1) >= requestedZoom && preview.crop.sourceWidth === asset.pixels.width && preview.crop.sourceHeight === asset.pixels.height && contains(preview.crop, rect))) return false;
      const native = request.previews.flatMap<GeneralImageInspectionRect>(preview => {
        if (preview.assetId !== assetId) return [];
        const crop = preview.crop;
        if (crop) {
          const z = crop.zoom ?? 1;
          return z >= requestedZoom && crop.sourceWidth === asset.pixels.width && crop.sourceHeight === asset.pixels.height && preview.width === crop.width * z && preview.height === crop.height * z ? [crop] : [];
        }
        return requestedZoom === 1 && preview.width === asset.pixels.width && preview.height === asset.pixels.height ? [{ x: 0, y: 0, width: preview.width, height: preview.height }] : [];
      });
      if (!covered(rect, native)) return true;
      if (native.some(item => sameRect(item, rect)) || this.focused.has(assetId) || focused.includes(assetId)) return false;
      focused.push(assetId); return true;
    });
    return views.length ? { proposal: { ...proposal, views }, focused } : null;
  }
  retain(binding: GeneralImagePlannerEvidenceBinding, captures: readonly GeneralImagePreview[], focused: readonly string[]): void {
    this.sync(binding);
    const retained = [...this.crops];
    const records = [...this.records];
    for (const capture of captures) {
      if (!capture.crop || !binding.assets.some(asset => asset.id === capture.assetId)) continue;
      if (!records.some(record => record.assetId === capture.assetId && sameZoomedRect(record.crop, capture.crop!))) records.push({ assetId: capture.assetId, crop: Object.freeze({ ...capture.crop }), width: capture.width, height: capture.height });
      const host = this.hostCrops.find(crop => crop.assetId === capture.assetId && sameZoomedRect(crop.crop!, capture.crop!));
      if (host) this.hostCrops = Object.freeze(this.hostCrops.filter(crop => crop !== host));
      if (!retained.some(crop => crop.assetId === capture.assetId && sameZoomedRect(crop.crop!, capture.crop!))) retained.push(host ?? Object.freeze({ ...capture, crop: Object.freeze({ ...capture.crop }) }));
    }
    this.crops = Object.freeze(retained.slice(-maxCrops()));
    this.records = Object.freeze(records.slice(-maxRecords()));
    focused.forEach(id => this.focused.add(id));
  }
  /** Host-attached crops spend no inspection, record no capture and never displace a model-requested crop. */
  retainHost(binding: GeneralImagePlannerEvidenceBinding, captures: readonly GeneralImagePreview[]): void {
    this.sync(binding);
    const retained = [...this.hostCrops];
    for (const capture of captures) {
      if (!capture.crop || !binding.assets.some(asset => asset.id === capture.assetId)) continue;
      if (![...this.crops, ...retained].some(crop => crop.assetId === capture.assetId && sameRect(crop.crop!, capture.crop!))) retained.push(Object.freeze({ ...capture, crop: Object.freeze({ ...capture.crop }) }));
    }
    this.hostCrops = Object.freeze(retained.slice(-MAX_HOST_CROPS));
  }
}
