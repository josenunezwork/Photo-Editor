import { sameFrameSize } from '@/lib/automation/generalImage/framing';
import { renderGeneralImageFrame, warpGeneralImageFrameMask } from '@/lib/automation/generalImage/framingRaster';
import { runWorkerRaster } from './computePool';
import { cleanSamMask } from './samMaskCleanup';
import { createHash } from 'node:crypto';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { decodeGeneralImageBytes, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageDeliveryGatePrepareRequest, parseGeneralImageDeliveryGateEvaluateRequest, parseGeneralImageDeliveryGateEvaluateResult } from '@/lib/automation/generalImage/deliveryGateProtocol';
import { GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE, GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_NOTE } from '@/lib/automation/generalImage/deliveryGateCopy';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as SCHEMA, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as SCHEMA_V2, GENERAL_IMAGE_DELIVERY_GATE_DEFAULT_PRODUCT_PROMPTS as DEFAULT_PROMPTS, GENERAL_IMAGE_DELIVERY_GATE_LIMITS, GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS, GENERAL_IMAGE_LAYER_PROGRAM_PRODUCT_PROMPT_LIMIT, type GeneralImageDeliveryGateStatus, type GeneralImageDeliveryGatePrepareRequest, type GeneralImageDeliveryGatePrepareResult, type GeneralImageDeliveryGateEvaluateRequest, type GeneralImageDeliveryGateEvaluateResult, type GeneralImageDeliveryGateInstance, type GeneralImageDeliveryGateCheck } from '@/lib/automation/generalImage/deliveryGateTypes';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256, SAM31_MAX_TEXT_CANDIDATES, type Sam31Request, type Sam31Response, type Sam31TextRequest } from '@/lib/segmentation/sam31Protocol';
import { IDENTITY_GATE_HARD_RULES, IDENTITY_GATE_VERSION, evaluateIdentityGate, type IdentityInstance } from './identityGate';

export interface DeliveryGateSegmenter { segment(request: Sam31Request, signal: AbortSignal): Promise<Sam31Response>; segmentTextBatch?(requests: readonly Sam31TextRequest[], signal: AbortSignal): Promise<readonly Sam31Response[]>; readonly failed?: boolean }
export const DELIVERY_GATE_ADMISSION = Object.freeze({ minScore: 0.8, minArea: 5e-4, minPersonPx: 32, maxArea: 0.6, maxPersonArea: 1.0, dedupeIou: 0.85, maxPerKind: Object.freeze({ product: 12, person: 4 }) });
/**
 * A bare face or hand hit is not a person: watch dials, clock hands and packaging art score 0.94 as a "face". A part
 * counts only when it sits on a detected person, or when a face alone fills this much of the frame (a close-up portrait
 * where the person search itself missed).
 */
export const DELIVERY_GATE_PART_ANCHOR = Object.freeze({ minPersonOverlap: 0.3, closeUpFaceAreaFraction: 0.15 });
export class DeliveryGateUnavailableError extends Error {
  constructor() { super('The local identity check is unavailable.'); this.name = 'DeliveryGateUnavailableError'; }
}
interface Mask { readonly mask: Uint8Array; readonly area: number; readonly score: number }
interface Instance extends Mask { readonly id: string; readonly kind: 'product' | 'person' }
interface Entry {
  readonly width: number; readonly height: number; readonly source: Uint8Array;
  readonly instances: readonly Instance[]; readonly result: GeneralImageDeliveryGatePrepareResult; readonly bytes: number;
}
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const keyOf = (value: { sourceSha256: string; promptsSha256: string }) => `${value.sourceSha256}:${value.promptsSha256}`;
function iou(a: Uint8Array, b: Uint8Array): number {
  let intersection = 0, union = 0;
  for (let i = 0; i < a.length; i++) { if (a[i] && b[i]) intersection++; if (a[i] || b[i]) union++; }
  return union ? intersection / union : 0;
}

/** A face or hand mask is protected only when a detected person contains it, or as a close-up face (see DELIVERY_GATE_PART_ANCHOR). */
function isAnchoredPart(part: Mask, text: string | undefined, instances: readonly Instance[], pixels: number): boolean {
  if (text === undefined || !/\b(face|hand)\b/i.test(text)) return true;
  for (const person of instances) {
    if (person.kind !== 'person') continue;
    let inside = 0;
    for (let i = 0; i < part.mask.length; i++) if (part.mask[i] && person.mask[i]) inside++;
    if (inside >= part.area * DELIVERY_GATE_PART_ANCHOR.minPersonOverlap) return true;
  }
  return /\bface\b/i.test(text) && part.area >= DELIVERY_GATE_PART_ANCHOR.closeUpFaceAreaFraction * pixels;
}

/** Source masks stay private to the service; failed preparations never become reusable entries. */
export class GeneralImageDeliveryGateCache {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, { width: number; height: number; promise: Promise<GeneralImageDeliveryGatePrepareResult> }>();
  private readonly maxCacheBytes: number;
  private cacheBytes = 0;
  private sequence = 0;
  private serial: Promise<unknown> = Promise.resolve();
  constructor(private readonly options: { segmenter: DeliveryGateSegmenter; maxCacheBytes?: number }) {
    this.maxCacheBytes = options.maxCacheBytes ?? 128 * 1024 * 1024;
    if (!Number.isSafeInteger(this.maxCacheBytes) || this.maxCacheBytes < 0) throw new RangeError('Invalid identity check cache budget.');
  }

  prepare(request: GeneralImageDeliveryGatePrepareRequest, signal: AbortSignal): Promise<GeneralImageDeliveryGatePrepareResult> {
    if (signal.aborted) return Promise.reject(new DeliveryGateUnavailableError());
    const source = decodeGeneralImagePixels(request.source);
    if (!source) return Promise.reject(new DeliveryGateUnavailableError());
    const people: readonly string[] = request.layerProgram ? GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS : ['person'];
    const products = request.layerProgram
      ? [...new Set(['text', ...request.productPrompts].map(text => text.toLowerCase()))]
          .filter(text => !people.includes(text)).slice(0, GENERAL_IMAGE_LAYER_PROGRAM_PRODUCT_PROMPT_LIMIT).sort()
      : [...new Set([...DEFAULT_PROMPTS, ...request.productPrompts])].sort();
    const sourceSha256 = sha256(source), promptsSha256 = sha256(JSON.stringify({ products, people }));
    const key = keyOf({ sourceSha256, promptsSha256 });
    const known = this.entries.get(key) ?? this.pending.get(key);
    if (known && (known.width !== request.source.width || known.height !== request.source.height)) return Promise.reject(new DeliveryGateUnavailableError());
    const entry = this.entries.get(key);
    if (entry) { this.touch(key, entry); return Promise.resolve(entry.result); }
    const pending = this.pending.get(key);
    if (pending) return pending.promise;
    // Serial preparation also protects the single-request SAM child when different source keys arrive together.
    const promise = this.serial.then(async () => {
      try {
        const instances: Instance[] = [];
        const { width, height, rgbaBase64 } = request.source;
        const samSource = { width, height, rgbaBase64, sha256: sourceSha256 };
        // Keep each source person search independent of the edit and give face and hand masks their own slots.
        const groups = [
          { kind: 'product' as const, texts: products, limit: request.layerProgram ? 4 : DELIVERY_GATE_ADMISSION.maxPerKind.product },
          ...people.map((text, index) => ({ kind: 'person' as const, texts: [text], limit: index === 0 ? DELIVERY_GATE_ADMISSION.maxPerKind.person : 4 })),
        ].map(group => ({ ...group, queries: group.texts.map((text): Sam31TextRequest => ({
          version: SAM31_VERSION, requestId: `delivery-gate-${++this.sequence}`, source: samSource, mode: 'text', text,
        })) }));
        const queries = groups.flatMap(group => group.queries);
        const batch = request.layerProgram ? await this.options.segmenter.segmentTextBatch?.(queries, signal) : undefined;
        if (batch && batch.length !== queries.length) throw new DeliveryGateUnavailableError();
        let batchIndex = 0;
        let personCount = 0;
        for (const { kind, queries, limit, texts: [text] } of groups) {
          const admitted: Mask[] = [];
          for (const query of queries) {
            signal.throwIfAborted();
            const { requestId } = query;
            const response = batch ? batch[batchIndex++]! : await this.options.segmenter.segment(query, signal);
            signal.throwIfAborted();
            await runWorkerRaster(signal, () => {
              if (response.version !== SAM31_VERSION || response.requestId !== requestId || response.mode !== 'text' || response.sourceSha256 !== sourceSha256 || response.width !== width || response.height !== height || response.modelId !== SAM31_MODEL_ID || response.checkpointSha256 !== SAM31_CHECKPOINT_SHA256) throw new DeliveryGateUnavailableError();
              const masks = readDenseDataArray(response.masks, SAM31_MAX_TEXT_CANDIDATES);
              if (!masks) throw new DeliveryGateUnavailableError();
              for (const raw of masks) {
                const m = readExactDataRecord(raw, { required: ['alpha8Base64', 'score', 'scoreKind'] });
                if (!m || typeof m.alpha8Base64 !== 'string' || typeof m.score !== 'number' || !Number.isFinite(m.score) || m.score < 0 || m.score > 1 || m.scoreKind !== 'detector-confidence') throw new DeliveryGateUnavailableError();
                const decoded = decodeGeneralImageBytes(m.alpha8Base64, width * height);
                if (!decoded) throw new DeliveryGateUnavailableError();
                // The same cleanup every other SAM 3.1 mask gets: a stray speck is not part of the product the gate protects.
                const mask = Uint8Array.from(cleanSamMask(decoded, width, height).alpha);
                let area = 0;
                for (let i = 0; i < mask.length; i++) { mask[i] = mask[i]! > 127 ? 1 : 0; area += mask[i]!; }
                const minRequiredArea = kind === 'person'
                  ? Math.min(DELIVERY_GATE_ADMISSION.minArea * mask.length, DELIVERY_GATE_ADMISSION.minPersonPx)
                  : DELIVERY_GATE_ADMISSION.minArea * mask.length;
                const maxAllowedArea = (kind === 'person' ? DELIVERY_GATE_ADMISSION.maxPersonArea : DELIVERY_GATE_ADMISSION.maxArea) * mask.length;
                if (m.score < DELIVERY_GATE_ADMISSION.minScore || area < minRequiredArea || area > maxAllowedArea) continue;
                admitted.push({ mask, area, score: m.score });
              }
            });
          }
          const kept: Mask[] = [];
          const anchored = kind === 'product' || text === 'person' ? admitted : admitted.filter(part => isAnchoredPart(part, text, instances, width * height));
          for (const mask of anchored.sort((a, b) => a.area - b.area)) {
            if (kept.some(prior => iou(mask.mask, prior.mask) > DELIVERY_GATE_ADMISSION.dedupeIou)) continue;
            kept.push(mask);
            if (kept.length === limit) break;
          }
          instances.push(...kept.map((mask, index) => ({ ...mask, kind, id: `${kind}-${kind === 'person' ? personCount + index : index}` })));
          if (kind === 'person') personCount += kept.length;
        }
        signal.throwIfAborted();
        const metadata: readonly GeneralImageDeliveryGateInstance[] = Object.freeze(instances.map(i => Object.freeze({ id: i.id, kind: i.kind, areaFraction: i.area / (width * height), score: i.score })));
        const result = Object.freeze({ version: SCHEMA, sourceSha256, promptsSha256, instances: metadata });
        const entry: Entry = { width, height, source, instances, result, bytes: source.byteLength + instances.reduce((total, i) => total + i.mask.byteLength, 0) };
        this.entries.set(key, entry); this.cacheBytes += entry.bytes;
        while (this.cacheBytes > this.maxCacheBytes && this.entries.size > 1) {
          const oldest = this.entries.keys().next().value!;
          this.cacheBytes -= this.entries.get(oldest)!.bytes; this.entries.delete(oldest);
        }
        return result;
      } catch { throw new DeliveryGateUnavailableError(); }
      finally { this.pending.delete(key); }
    });
    this.pending.set(key, { width: request.source.width, height: request.source.height, promise });
    this.serial = promise.catch(() => undefined);
    return promise;
  }

  /**
   * Evaluates a candidate against the prepared source instances. Protects people the detector finds from being changed
   * differently from their surroundings and from local damage; a person the detector misses (for example when only a
   * product mask is detected) is not checked, a one-pixel change is below what it detects, and it cannot judge
   * likeness or expression changes produced by a generative model beyond pixel and structure measures.
   */
  evaluate(request: GeneralImageDeliveryGateEvaluateRequest): GeneralImageDeliveryGateEvaluateResult | 'unprepared' {
    const key = keyOf(request), entry = this.entries.get(key);
    if (!entry) return 'unprepared';
    this.touch(key, entry);
    const candidate = decodeGeneralImagePixels(request.candidate);
    if (!candidate) throw new DeliveryGateUnavailableError();
    const frame = request.frame;
    const aligned = frame && sameFrameSize(frame.source, entry) && sameFrameSize(frame.output, request.candidate) && request.targetAlpha8Base64 === null ? frame : null;
    const size = aligned?.output ?? entry;
    const dimensionsMatch = (!frame || aligned !== null) && sameFrameSize(request.candidate, size);
    const source = aligned ? renderGeneralImageFrame({ width: entry.width, height: entry.height, data: entry.source }, size, aligned, null) : entry.source;
    let clippedPerson = false;
    const alignedInstances = aligned ? entry.instances.map(instance => {
      const { mask, retained } = warpGeneralImageFrameMask(instance.mask, aligned);
      if (instance.kind === 'person' && (retained < 0.99 || !mask.some(Boolean))) clippedPerson = true;
      return { ...instance, mask };
    }) : entry.instances;
    const target = request.targetAlpha8Base64 === null ? null : decodeGeneralImageBytes(request.targetAlpha8Base64, request.candidate.width * request.candidate.height);
    if (request.targetAlpha8Base64 !== null && !target) throw new DeliveryGateUnavailableError();
    const personInstances = alignedInstances.filter(instance => instance.kind === 'person');
    const instances: IdentityInstance[] = alignedInstances.map(instance => {
      let overlap = 0;
      // Only products can be exempted as recolour targets; people remain protected even when a harmonisation mask covers them,
      // and a product mask overlapping a detected person (>= 30%) is never exempted in targetInstanceIds.
      // Protected product masks still exclude dilate(targetMask, 3) inside evaluateIdentityGate so edits confined to the
      // approved area (glass panes, red text, badges, or a locker next to a person) are not vetoed as product-hue drift.
      let overlapsPerson = false;
      if (instance.kind === 'product' && dimensionsMatch && target) {
        for (const person of personInstances) {
          let pOverlap = 0;
          for (let i = 0; i < instance.mask.length; i++) if (instance.mask[i] && person.mask[i]) pOverlap++;
          if (pOverlap >= instance.area * 0.3) { overlapsPerson = true; break; }
        }
        if (!overlapsPerson) {
          for (let i = 0; i < instance.mask.length; i++) if (instance.mask[i] && target[i]! > 0) overlap++;
        }
      }
      return { id: instance.id, kind: instance.kind, mask: instance.mask, role: instance.kind === 'product' && !overlapsPerson && overlap >= instance.area * 0.5 ? 'target' : 'protected' };
    });
    // Equal byte counts do not prove equal grids; the core accepts only buffers and needs a size refusal here.
    // Delivery gate hard-vetoes person-identity only; outside-matte equality is enforced by LayerProgram arithmetic.
    const comparison = evaluateIdentityGate(
      { source, candidate: dimensionsMatch ? candidate : new Uint8Array(), width: size.width, height: size.height, instances, targetMask: dimensionsMatch ? target : null },
      { hardRules: IDENTITY_GATE_HARD_RULES },
    );
    const result = clippedPerson && !comparison.failures.includes('person-identity')
      ? { ...comparison, pass: false, failures: [...comparison.failures, 'person-identity'], reasons: [...comparison.reasons, 'A detected person is clipped by the new frame.'] }
      : comparison;
    const unmeasured: Partial<Record<GeneralImageDeliveryGateCheck, string>> = {};
    for (const check of ['product-hue', 'product-lettering', 'person-identity'] as const) {
      const reason = result.metrics.unmeasured[check];
      if (reason !== undefined) unmeasured[check] = reason.slice(0, GENERAL_IMAGE_DELIVERY_GATE_LIMITS.maxUnmeasuredCharacters);
    }
    const isV2 = request.version === SCHEMA_V2;
    const failureReasons = isV2 && !result.pass && result.reasons.length > 0
      ? [...new Set(result.reasons.map(reason => reason.slice(0, GENERAL_IMAGE_DELIVERY_GATE_LIMITS.maxFailureReasonCharacters)).filter(Boolean))].slice(0, GENERAL_IMAGE_DELIVERY_GATE_LIMITS.maxFailureReasons)
      : undefined;
    let targetIncludesPerson = false;
    if (isV2 && dimensionsMatch && target && personInstances.length > 0) {
      for (const person of personInstances) {
        for (let i = 0; i < person.mask.length; i++) {
          if (person.mask[i] && target[i]! > 0) {
            targetIncludesPerson = true;
            break;
          }
        }
        if (targetIncludesPerson) break;
      }
    }
    const rawNotes = [...(result.notes ?? [])];
    if (
      targetIncludesPerson
      && !rawNotes.includes(GENERAL_IMAGE_DELIVERY_GATE_REGIONAL_PEOPLE_NOTE)
      && !rawNotes.includes(GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE)
    ) {
      rawNotes.push(GENERAL_IMAGE_DELIVERY_GATE_INCLUDES_PERSON_NOTE);
    }
    const notes = isV2 && rawNotes.length > 0
      ? [...new Set(rawNotes.map(note => note.trim().slice(0, GENERAL_IMAGE_DELIVERY_GATE_LIMITS.maxNoteCharacters)).filter(Boolean))].slice(0, GENERAL_IMAGE_DELIVERY_GATE_LIMITS.maxNotes)
      : undefined;
    const parsed = parseGeneralImageDeliveryGateEvaluateResult({ version: request.version, gateVersion: IDENTITY_GATE_VERSION, pass: result.pass, failures: result.failures, ...(failureReasons && failureReasons.length > 0 ? { failureReasons } : {}), ...(notes && notes.length > 0 ? { notes } : {}), measured: result.measured, unmeasured,
      targetInstanceIds: instances.filter(i => i.role === 'target').map(i => i.id!),
      products: result.metrics.products ? { dePixelP95: result.metrics.products.de_p95, ssim: result.metrics.products.ssim, edgeF1: result.metrics.lettering?.edge_f1 ?? null } : null,
      people: result.metrics.people ? { dePixelP95: result.metrics.people.de_p95, ssim: result.metrics.people.ssim } : null });
    if (!parsed) throw new DeliveryGateUnavailableError();
    return parsed;
  }

  private touch(key: string, entry: Entry): void { this.entries.delete(key); this.entries.set(key, entry); }
}

export function deliveryGateStatus(segmenter: DeliveryGateSegmenter | undefined): GeneralImageDeliveryGateStatus {
  // A stopped segmentation child stays stopped: reporting ready then would have every candidate fail the identity check.
  const ready = typeof segmenter?.segment === 'function' && segmenter.failed !== true;
  return Object.freeze({ version: SCHEMA, ready, segmentation: ready ? SAM31_MODEL_ID : null, gateVersion: IDENTITY_GATE_VERSION });
}
/** Parsing precedes scheduling, so malformed requests never consume a native slot or register a task. */
export function parseDeliveryGateOperation(path: string, value: unknown) {
  if (path === '/v1/delivery-gate/prepare') {
    // Additive v1 prepare options can be ignored by older workers without changing the identity rules.
    const input = parseGeneralImageDeliveryGatePrepareRequest(value, { ignoreUnknownKeys: true });
    return input ? { kind: 'prepare' as const, taskId: input.taskId, run: (cache: GeneralImageDeliveryGateCache, signal: AbortSignal) => cache.prepare(input, signal) } : null;
  }
  const input = parseGeneralImageDeliveryGateEvaluateRequest(value);
  return input ? { kind: 'evaluate' as const, taskId: input.taskId, input, run: (cache: GeneralImageDeliveryGateCache, _signal: AbortSignal) => cache.evaluate(input) } : null;
}
