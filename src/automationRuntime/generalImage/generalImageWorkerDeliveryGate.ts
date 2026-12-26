import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { bytesToBase64, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageDeliveryGatePrepareResult, parseGeneralImageDeliveryGateEvaluateResult } from '@/lib/automation/generalImage/deliveryGateProtocol';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2, GENERAL_IMAGE_LAYER_PROGRAM_PRODUCT_PROMPT_LIMIT, type GeneralImageDeliveryGateEvaluateVersion, type GeneralImageDeliveryGatePrepareResult } from '@/lib/automation/generalImage/deliveryGateTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageDeliveryGateResult, GeneralImagePixels, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { generalImageDeliveryGateError } from './generalImageBestEffortDelivery';

export interface GeneralImageDeliveryGateContext {
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly source: GeneralImageAsset;
  readonly target: GeneralImageAsset | null;
  readonly signal: AbortSignal;
}
export const GENERAL_IMAGE_DELIVERY_GATE_TIMEOUT_MS = 60_000;
export const GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY = 'The host identity check found the product or a person changed from the original, so this result was not accepted.';
/** The check itself failed to run: the result is still not accepted, but nothing was measured, so the planner is not told a change was found. */
export const GENERAL_IMAGE_DELIVERY_GATE_UNAVAILABLE_COPY = 'The host identity check could not run, so this result was not accepted. Nothing was measured: do not repair an identity change on this account.';
/** Held for human review when source detection or a targeted person segmentation region expects people that could not be measured in the candidate. */
export const GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY = 'People could not be checked automatically — review the people in the photo before keeping.';
const PERSON_SEGMENTATION_CLASSES = new Set([
  'person', 'people', 'human', 'humans',
  'man', 'men', 'woman', 'women',
  'child', 'children', 'boy', 'boys', 'girl', 'girls',
  'worker', 'workers', 'employee', 'employees', 'pedestrian', 'pedestrians',
  'face', 'faces',
]);
/** True only when a segmentation tool's own class/prompt category (not free-form user request text) resolves to a person class. */
export function isGeneralImagePersonSegmentationClass(label: string | null | undefined): boolean {
  if (typeof label !== 'string') return false;
  const normalized = label.trim().toLowerCase().replace(/^(?:a|an|the|two|three|four|both|all)\s+/u, '').trim();
  return PERSON_SEGMENTATION_CLASSES.has(normalized);
}
/** False when the check itself failed or has not answered yet: it found nothing, because it measured nothing. */
export const generalImageDeliveryGateMeasured = (result: GeneralImageDeliveryGateResult): boolean =>
  !(result.failures.length > 0 && result.failures.every(failure => failure.startsWith('gate-error:') || failure === 'gate-pending'));
export const generalImageDeliveryGateVetoCopy = (result: GeneralImageDeliveryGateResult): string =>
  generalImageDeliveryGateMeasured(result) ? GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY : GENERAL_IMAGE_DELIVERY_GATE_UNAVAILABLE_COPY;

export interface GeneralImageDeliveryGateNumericMetrics {
  readonly productsDeP95: number | null;
  readonly productsSsim: number | null;
  readonly peopleDeP95: number | null;
  readonly peopleSsim: number | null;
}
export interface GeneralImageDeliveryGatePeopleMeta {
  /** True when the delivery-gate source detector admitted at least one person instance on the source image. */
  readonly sourceDetectedPerson: boolean;
  /** True when people were detected in the source or reported unchecked and could not be measured in the candidate. */
  readonly peopleUnchecked: boolean;
}
const EMPTY_NOTES: readonly string[] = Object.freeze([]);
const gateNumericMetrics = new WeakMap<GeneralImageDeliveryGateResult, GeneralImageDeliveryGateNumericMetrics>();
const gatePeopleMeta = new WeakMap<GeneralImageDeliveryGateResult, GeneralImageDeliveryGatePeopleMeta>();
const gateNotes = new WeakMap<GeneralImageDeliveryGateResult, readonly string[]>();
const layerProgramPrompts = new WeakMap<GeneralImagePixels, readonly string[]>();

export function setLayerProgramDeliveryPrompts(pixels: GeneralImagePixels, goal: string, scene: LayerProgramWireScene, program: LayerProgram): void {
  const names = [...program.queries.flatMap(({ query }) => query.kind === 'find' ? [query.noun] : []),
    ...scene.parts.flatMap(part => part.reliable && part.kind !== 'backdrop' ? [part.label] : [])];
  const words = (value: string) => ` ${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const request = words(goal);
  const mentioned = names.map(name => name.trim().toLowerCase()).filter(name =>
    name.length > 0 && name.length <= 120 && words(name) !== '  ' && request.includes(words(name)));
  layerProgramPrompts.set(pixels, Object.freeze([...new Set(['text', ...mentioned])].slice(0, GENERAL_IMAGE_LAYER_PROGRAM_PRODUCT_PROMPT_LIMIT)));
}
export const readGeneralImageDeliveryGateNumericMetrics = (result: GeneralImageDeliveryGateResult | null | undefined): GeneralImageDeliveryGateNumericMetrics | null =>
  result ? gateNumericMetrics.get(result) ?? null : null;
export const readGeneralImageDeliveryGatePeopleMeta = (result: GeneralImageDeliveryGateResult | null | undefined): GeneralImageDeliveryGatePeopleMeta | null =>
  result ? gatePeopleMeta.get(result) ?? null : null;
export const readGeneralImageDeliveryGateNotes = (result: GeneralImageDeliveryGateResult | null | undefined): readonly string[] =>
  result ? gateNotes.get(result) ?? EMPTY_NOTES : EMPTY_NOTES;
export function attachGeneralImageDeliveryGatePeopleMeta<T extends GeneralImageDeliveryGateResult>(result: T, meta: GeneralImageDeliveryGatePeopleMeta): T {
  gatePeopleMeta.set(result, Object.freeze({ sourceDetectedPerson: meta.sourceDetectedPerson, peopleUnchecked: meta.peopleUnchecked }));
  return result;
}
export function attachGeneralImageDeliveryGateNotes<T extends GeneralImageDeliveryGateResult>(result: T, notes: readonly string[]): T {
  const clean = [...new Set(notes.map(note => note.trim()).filter(Boolean))];
  if (clean.length > 0) gateNotes.set(result, Object.freeze(clean));
  return result;
}

/** The opt-in veto admits only the existing persisted three-key result shape. */
export function checkedGeneralImageDeliveryGateResult(value: unknown): GeneralImageDeliveryGateResult {
  const v = readExactDataRecord(value, { required: ['pass', 'failures', 'measured'] });
  const failures = v ? readDenseDataArray(v.failures, 16) : null;
  const measured = v ? readDenseDataArray(v.measured, 16) : null;
  const strings = (items: readonly unknown[] | null): items is readonly string[] => items !== null && items.every(item => typeof item === 'string' && item.length > 0 && item.length <= 2000) && new Set(items).size === items.length;
  if (!(v && typeof v.pass === 'boolean' && strings(failures) && strings(measured) && v.pass === (failures.length === 0))) {
    return generalImageDeliveryGateError('invalid gate result');
  }
  const out = Object.freeze({ pass: v.pass, failures: Object.freeze([...failures]), measured: Object.freeze([...measured]) });
  const metrics = gateNumericMetrics.get(value as GeneralImageDeliveryGateResult);
  if (metrics) gateNumericMetrics.set(out, metrics);
  const peopleMeta = gatePeopleMeta.get(value as GeneralImageDeliveryGateResult);
  if (peopleMeta) gatePeopleMeta.set(out, peopleMeta);
  const notes = gateNotes.get(value as GeneralImageDeliveryGateResult);
  if (notes) gateNotes.set(out, notes);
  return out;
}

export function createGeneralImageWorkerDeliveryGate(worker: Pick<GeneralImageWorkerPort, 'prepareDeliveryGate' | 'evaluateDeliveryGate'>, options: { productPrompts?: readonly string[]; timeoutMs?: number } = {}): (candidate: GeneralImageCandidate, context?: GeneralImageDeliveryGateContext) => Promise<GeneralImageDeliveryGateResult> {
  const prepared = new WeakMap<GeneralImageAsset, Map<string, Promise<GeneralImageDeliveryGatePrepareResult>>>();
  const productPrompts = Object.freeze([...(options.productPrompts ?? [])]);
  let evaluateVersion: GeneralImageDeliveryGateEvaluateVersion = GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2;
  return async (candidate, context) => {
    if (!context || !worker.prepareDeliveryGate || !worker.evaluateDeliveryGate) throw new Error('The worker identity check is unavailable.');
    try {
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(options.timeoutMs ?? GENERAL_IMAGE_DELIVERY_GATE_TIMEOUT_MS)]);
      signal.throwIfAborted();
      const prompts = candidate.layerProgram ? layerProgramPrompts.get(candidate.pixels) ?? ['text'] : productPrompts;
      const key = JSON.stringify([candidate.layerProgram === true, prompts]);
      let byPrompt = prepared.get(context.source);
      if (!byPrompt) { byPrompt = new Map(); prepared.set(context.source, byPrompt); }
      const preparations = byPrompt;
      const prepare = () => {
        const known = preparations.get(key);
        if (known) return known;
        const { width, height, rgbaBase64 } = context.source;
        const promise = Promise.resolve().then(() => worker.prepareDeliveryGate!({ version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, taskId: context.taskId, source: { width, height, rgbaBase64 }, productPrompts: prompts, ...(candidate.layerProgram ? { layerProgram: true as const } : {}) }, signal)).then(value => {
          signal.throwIfAborted();
          const result = parseGeneralImageDeliveryGatePrepareResult(value);
          if (!result) throw new Error('Invalid identity check preparation.');
          return result;
        });
        if (preparations.size >= 8) preparations.delete(preparations.keys().next().value!);
        preparations.set(key, promise);
        void promise.catch(() => { if (preparations.get(key) === promise) preparations.delete(key); });
        return promise;
      };
      let targetAlpha8Base64: string | null = null;
      // Framed identity checks align source to output via `frame` and require `targetAlpha8Base64: null`
      // (`deliveryGateProtocol.ts`); `context.target` stays on the pre-reframe source grid even when dimensions match.
      if (!candidate.frame && context.target && context.target.width === candidate.pixels.width && context.target.height === candidate.pixels.height) {
        const rgba = decodeGeneralImagePixels(context.target);
        if (!rgba) throw new Error('Invalid identity check target.');
        const alpha = new Uint8Array(rgba.length / 4);
        for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]!;
        targetAlpha8Base64 = bytesToBase64(alpha);
      }
      let reprepareUsed = false;
      for (; ;) {
        const preparation = await prepare();
        signal.throwIfAborted();
        try {
          if (candidate.frame && evaluateVersion !== GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2) throw new Error('The worker does not support framed identity checks.');
          const value = await worker.evaluateDeliveryGate({ version: evaluateVersion, taskId: context.taskId, sourceSha256: preparation.sourceSha256, promptsSha256: preparation.promptsSha256, candidate: candidate.pixels, targetAlpha8Base64, ...(candidate.frame ? { frame: candidate.frame } : {}) }, signal);
          signal.throwIfAborted();
          const result = parseGeneralImageDeliveryGateEvaluateResult(value);
          if (!result) throw new Error('Invalid identity check result.');
          const failures = [...new Set([...result.failures, ...(result.failureReasons ?? [])])];
          const out = Object.freeze({ pass: result.pass, failures: Object.freeze(failures), measured: Object.freeze([...result.measured]) });
          gateNumericMetrics.set(out, Object.freeze({
            productsDeP95: result.products?.dePixelP95 ?? null,
            productsSsim: result.products?.ssim ?? null,
            peopleDeP95: result.people?.dePixelP95 ?? null,
            peopleSsim: result.people?.ssim ?? null,
          }));
          const sourceDetectedPerson = preparation.instances.some(instance => instance.kind === 'person');
          const peopleUnchecked = result.unmeasured['person-identity'] === 'people could not be checked'
            || (sourceDetectedPerson && !result.measured.includes('person-identity'));
          gatePeopleMeta.set(out, Object.freeze({ sourceDetectedPerson, peopleUnchecked }));
          if (result.notes && result.notes.length > 0) attachGeneralImageDeliveryGateNotes(out, result.notes);
          return out;
        } catch (error) {
          if (!signal.aborted && error instanceof Error) {
            if (!candidate.frame && evaluateVersion === GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 && error.message.includes('(400')) {
              // Older worker only accepts v1 evaluate requests; downgrade cleanly and retry once.
              evaluateVersion = GENERAL_IMAGE_DELIVERY_GATE_SCHEMA;
              continue;
            }
            if (!reprepareUsed && error.message.includes('(409 delivery-gate-unprepared)')) {
              reprepareUsed = true;
              preparations.delete(key);
              continue;
            }
          }
          throw error;
        }
      }
    } catch (error) { return generalImageDeliveryGateError(error); }
  };
}
