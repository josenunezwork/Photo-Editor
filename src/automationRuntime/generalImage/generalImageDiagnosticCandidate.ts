/** Observed output maps have their own cursor; reading them never selects an execution input. */
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { createGeneralImagePreviewCrop } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageInspectionRect, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA as SCHEMA, type GeneralImageDiagnosticCandidateDescriptor, type GeneralImageDiagnosticCandidatePreviewTriplet, type GeneralImageDiagnosticCandidateProposal, type GeneralImageDiagnosticCandidateRecord, type GeneralImageDiagnosticCandidateRequest, type GeneralImageDiagnosticCandidateRetireRequest, type GeneralImageDiagnosticCandidateTarget } from '@/lib/automation/generalImage/diagnosticCandidateTypes';
import { describeGeneralImageDiagnosticCandidate, digestGeneralImageDiagnosticCandidateRaster, parseGeneralImageDiagnosticCandidateRequest, parseGeneralImageDiagnosticCandidateResult } from '@/lib/automation/generalImage/diagnosticCandidateProtocol';
import { generalImageWorkingContextKey, type GeneralImageWorkingContext } from './generalImageWorkingScope';
import type { GeneralImageDiagnosticSelection, GeneralImageWorkingInputs } from './generalImageWorkingInput';

export const GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_COPY = Object.freeze({
  unavailable: 'Diagnostic observation is unavailable for the offered output or remaining capacity.',
  retained: 'A computed map is available with matching original and observed-output crops. It is not an edit or correctness proof.',
  refused: 'The output diagnostic returned no map. Its experiment allowance remains consumed.',
  invalid: 'The computed map did not match the live observed output, source or permission.',
  failed: 'Output observation failed. No candidate was created.',
});
export interface GeneralImageDiagnosticCandidateContext {
  readonly working: GeneralImageWorkingContext;
  readonly assets: readonly GeneralImageAsset[];
  readonly isCurrent: () => boolean;
}
interface Offered {
  readonly candidateId: string;
  readonly pixels: GeneralImageCandidate['pixels'];
  readonly source: GeneralImageAsset;
  readonly mask: GeneralImageAsset | null;
  readonly key: string;
  readonly revision: number;
  readonly context: GeneralImageDiagnosticCandidateContext;
  read: GeneralImageDiagnosticSelection | null;
}
interface Pending {
  readonly offered: Offered;
  readonly request: GeneralImageDiagnosticCandidateRequest;
  readonly permissionDigest: string | null;
}
interface Retained { readonly record: GeneralImageDiagnosticCandidateRecord; readonly triplet: GeneralImageDiagnosticCandidatePreviewTriplet; readonly offered: Offered }
const sameRect = (a: GeneralImageInspectionRect, b: GeneralImageInspectionRect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const bounded = (preview: GeneralImagePreview) => preview.dataUrl.length <= 1_500_000;
const observationRole = (preview: GeneralImagePreview) => preview.role === 'diagnostic-output' || preview.role === 'diagnostic-map';

export class GeneralImageDiagnosticCandidates {
  private revision = 0;
  private terminal = false;
  private offered: Offered | null = null;
  private pending: Pending | null = null;
  private binding: GeneralImageDiagnosticCandidateRetireRequest | null = null;
  private readonly records = new Map<string, Retained>();
  constructor(private readonly notifyRetirement: (binding: GeneralImageDiagnosticCandidateRetireRequest) => void) {}
  reset(): void { this.retire(); this.terminal = false; }
  retire(terminal = true): void {
    const binding = this.binding;
    this.revision++; this.terminal = this.terminal || terminal; this.binding = null; this.offered = null; this.pending = null; this.records.clear();
    if (binding) this.notifyRetirement(binding);
  }
  private current(offered: Offered): boolean { return !this.terminal && this.offered === offered && this.revision === offered.revision && offered.context.isCurrent() && offered.read?.isCurrent() === true; }
  async offer(candidate: GeneralImageCandidate | null, context: GeneralImageDiagnosticCandidateContext | null, inputs: GeneralImageWorkingInputs, signal: AbortSignal): Promise<GeneralImageDiagnosticSelection | null> {
    if (this.terminal) return null;
    if (!candidate || !context || !context.isCurrent()) { if (this.offered) this.retire(false); return null; }
    const key = generalImageWorkingContextKey(context.working);
    if (this.offered && (this.offered.candidateId !== candidate.id || this.offered.pixels !== candidate.pixels || this.offered.source !== context.working.source || this.offered.mask !== context.working.mask || this.offered.key !== key || !this.current(this.offered))) this.retire(false);
    if (!this.offered) { this.revision++; this.offered = { candidateId: candidate.id, pixels: candidate.pixels, source: context.working.source, mask: context.working.mask, key, revision: this.revision, context, read: null }; }
    const offered = this.offered;
    const current = () => !this.terminal && this.offered === offered && this.revision === offered.revision && context.isCurrent();
    const read = await inputs.diagnosticSelection(candidate, context.working, offered.revision, signal, current);
    if (!current()) return null;
    if (!read) { this.retire(false); return null; }
    offered.read = read;
    this.binding = Object.freeze({ version: SCHEMA, taskId: context.working.taskId, intentEpoch: context.working.intentEpoch, sourceDigest: read.output.sourceSha256, throughObservationRevision: offered.revision });
    return read;
  }
  target(): GeneralImageDiagnosticCandidateTarget | null {
    const offered = this.offered;
    if (!offered || !this.current(offered)) return null;
    const output = offered.read!.output;
    return Object.freeze({ outputId: output.outputId, scopeDigest: output.scopeDigest, observationRevision: offered.revision, observedPixelDigest: output.candidatePixelDigest, observedPngDigest: output.candidatePngDigest, width: output.width, height: output.height });
  }
  available(otherRetained: number): boolean { return this.target() !== null && this.pending === null && otherRetained + this.records.size < 2; }
  snapshot() {
    const target = this.target();
    return { target, records: Object.freeze(target ? [...this.records.values()].map(entry => entry.record) : []), previews: Object.freeze(target ? [...this.records.values()].map(entry => entry.triplet) : []) };
  }
  async prepare(proposal: GeneralImageDiagnosticCandidateProposal, retainedPixels: number, otherRetained: number): Promise<Pending | null> {
    const offered = this.offered;
    if (!offered || !this.available(otherRetained) || retainedPixels + proposal.rect.width * proposal.rect.height * 2 + [...this.records.values()].reduce((sum, entry) => sum + entry.record.width * entry.record.height * 2, 0) > GENERAL_IMAGE_LIMITS.maxTotalPixels) return null;
    const read = offered.read!;
    const [sourceDigest, permissionDigest] = await Promise.all([digestGeneralImagePixels(offered.source), offered.mask ? digestGeneralImagePixels(offered.mask) : null]);
    if (!this.current(offered) || !this.available(otherRetained) || sourceDigest !== read.output.sourceSha256 || permissionDigest !== read.output.protectionMaskSha256) return null;
    const request = parseGeneralImageDiagnosticCandidateRequest({ version: SCHEMA, taskId: offered.context.working.taskId, intentEpoch: offered.context.working.intentEpoch, sourceDigest, assets: offered.context.assets, selection: read.selection, program: proposal.program, rect: proposal.rect, label: proposal.label, encoding: proposal.encoding });
    if (!request) return null;
    this.pending = { offered, request, permissionDigest }; return this.pending;
  }
  canDispatch(pending: Pending): boolean { return this.pending === pending && this.current(pending.offered); }
  cancel(pending: Pending): void { if (this.pending === pending) this.pending = null; }
  async complete(pending: Pending, value: unknown): Promise<'retained' | 'refused' | 'invalid' | 'stale'> {
    const current = () => this.canDispatch(pending);
    if (!current()) return 'stale';
    try {
      const result = parseGeneralImageDiagnosticCandidateResult(value);
      if (!result) return 'invalid';
      if (result.kind === 'refused') return 'refused';
      const record = result.record, request = pending.request, target = this.target();
      if (!target || this.records.has(record.id)
        || record.taskId !== request.taskId || record.intentEpoch !== request.intentEpoch || record.sourceDigest !== request.sourceDigest || record.permissionDigest !== pending.permissionDigest
        || record.sourceWidth !== pending.offered.source.width || record.sourceHeight !== pending.offered.source.height || !sameRect(record.rect, request.rect) || record.label !== request.label || record.encoding !== request.encoding
        || record.basis.outputId !== target.outputId || record.basis.scopeDigest !== target.scopeDigest || record.basis.observationRevision !== target.observationRevision || record.basis.observedPixelDigest !== target.observedPixelDigest || record.basis.observedPngDigest !== target.observedPngDigest) return 'invalid';
      const [mapDigest, sourceDigest, permissionDigest, observedDigest] = await Promise.all([digestGeneralImageDiagnosticCandidateRaster(record), digestGeneralImagePixels(pending.offered.source), pending.offered.mask ? digestGeneralImagePixels(pending.offered.mask) : null, digestGeneralImagePixels(pending.offered.pixels)]);
      if (!current()) return 'stale';
      if (mapDigest !== record.rasterDigest || sourceDigest !== record.sourceDigest || permissionDigest !== record.permissionDigest || observedDigest !== record.basis.observedPixelDigest) return 'invalid';
      const triplet = await this.render(pending.offered, record, record.rect);
      if (!current()) return 'stale';
      if (!triplet) return 'invalid';
      this.records.set(record.id, { record, triplet, offered: pending.offered }); return 'retained';
    } finally { this.cancel(pending); }
  }
  private async verified(entry: Retained): Promise<boolean> {
    if (!this.current(entry.offered) || this.records.get(entry.record.id) !== entry) return false;
    const [source, mask, observed, raster] = await Promise.all([digestGeneralImagePixels(entry.offered.source), entry.offered.mask ? digestGeneralImagePixels(entry.offered.mask) : null, digestGeneralImagePixels(entry.offered.pixels), digestGeneralImageDiagnosticCandidateRaster(entry.record)]);
    return this.current(entry.offered) && this.records.get(entry.record.id) === entry && source === entry.record.sourceDigest && mask === entry.record.permissionDigest && observed === entry.record.basis.observedPixelDigest && raster === entry.record.rasterDigest;
  }
  async evidence(base: readonly GeneralImagePreview[], maxImages: number) {
    const clean = base.filter(preview => !observationRole(preview));
    const offered = this.offered, previews = [...clean], descriptors: GeneralImageDiagnosticCandidateDescriptor[] = [];
    for (const entry of this.records.values()) {
      if (!await this.verified(entry)) continue;
      const triplet = entry.triplet;
      if (!triplet || !await this.verified(entry)) continue;
      const additional = [triplet.original, triplet.observed, triplet.map].filter(preview => !previews.some(existing => existing.assetId === preview.assetId && existing.role === preview.role && existing.dataUrl === preview.dataUrl && existing.crop && preview.crop && sameRect(existing.crop, preview.crop)));
      if (previews.length + additional.length <= maxImages) previews.push(...additional);
      descriptors.push(describeGeneralImageDiagnosticCandidate(entry.record));
    }
    if (!offered || !this.current(offered)) return { previews: Object.freeze(clean), descriptors: Object.freeze([]) };
    return { previews: Object.freeze(previews), descriptors: Object.freeze(descriptors) };
  }
  private async render(offered: Offered, record: GeneralImageDiagnosticCandidateRecord, rect: GeneralImageInspectionRect): Promise<GeneralImageDiagnosticCandidatePreviewTriplet | null> {
    if (rect.x < record.rect.x || rect.y < record.rect.y || rect.x + rect.width > record.rect.x + record.rect.width || rect.y + rect.height > record.rect.y + record.rect.height) return null;
    const [original, observed, local] = await Promise.all([createGeneralImagePreviewCrop(offered.source, offered.source.id, 'source', rect), createGeneralImagePreviewCrop(offered.pixels, record.basis.basisId, 'diagnostic-output', rect), createGeneralImagePreviewCrop(record, record.id, 'diagnostic-map', { ...rect, x: rect.x - record.rect.x, y: rect.y - record.rect.y })]);
    const map = Object.freeze({ ...local, crop: Object.freeze({ ...rect, sourceWidth: offered.source.width, sourceHeight: offered.source.height }) });
    return bounded(original) && bounded(observed) && bounded(map) ? Object.freeze({ recordId: record.id, basisId: record.basis.basisId, original: Object.freeze(original), observed: Object.freeze(observed), map }) : null;
  }
}
