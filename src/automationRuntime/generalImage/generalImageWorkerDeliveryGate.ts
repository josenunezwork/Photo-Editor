import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { bytesToBase64, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageDeliveryGatePrepareResult, parseGeneralImageDeliveryGateEvaluateResult } from '@/lib/automation/generalImage/deliveryGateProtocol';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2, type GeneralImageDeliveryGateEvaluateVersion, type GeneralImageDeliveryGatePrepareResult } from '@/lib/automation/generalImage/deliveryGateTypes';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageDeliveryGateResult, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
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
/** Held for human review when the request, plan or targeted regions mention people but person detection returned none. */
export const GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY = 'People could not be checked automatically — review the people in the photo before keeping.';
const PEOPLE_MENTION_RE = /\b(?:person|people|man|men|woman|women|worker|workers|face|faces|portrait|portraits|child|children|boy|boys|girl|girls|human|humans|model|models|employee|employees|staff|guy|guys|lady|ladies)\b/iu;
export function generalImageExpectsPeople(texts: readonly (string | null | undefined)[]): boolean {
  return texts.some(text => typeof text === 'string' && PEOPLE_MENTION_RE.test(text));
}
export const generalImageDeliveryGateVetoCopy = (result: GeneralImageDeliveryGateResult): string => result.failures.length > 0 && result.failures.every(failure => failure.startsWith('gate-error:') || failure === 'gate-pending') ? GENERAL_IMAGE_DELIVERY_GATE_UNAVAILABLE_COPY : GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY;

export interface GeneralImageDeliveryGateNumericMetrics {
  readonly productsDeP95: number | null;
  readonly productsSsim: number | null;
  readonly peopleDeP95: number | null;
  readonly peopleSsim: number | null;
}
const gateNumericMetrics = new WeakMap<GeneralImageDeliveryGateResult, GeneralImageDeliveryGateNumericMetrics>();
export const readGeneralImageDeliveryGateNumericMetrics = (result: GeneralImageDeliveryGateResult | null | undefined): GeneralImageDeliveryGateNumericMetrics | null =>
  result ? gateNumericMetrics.get(result) ?? null : null;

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
  return out;
}

export function createGeneralImageWorkerDeliveryGate(worker: Pick<GeneralImageWorkerPort, 'prepareDeliveryGate' | 'evaluateDeliveryGate'>, options: { productPrompts?: readonly string[]; timeoutMs?: number } = {}): (candidate: GeneralImageCandidate, context?: GeneralImageDeliveryGateContext) => Promise<GeneralImageDeliveryGateResult> {
  const prepared = new WeakMap<GeneralImageAsset, Promise<GeneralImageDeliveryGatePrepareResult>>();
  const productPrompts = Object.freeze([...(options.productPrompts ?? [])]);
  let evaluateVersion: GeneralImageDeliveryGateEvaluateVersion = GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2;
  return async (candidate, context) => {
    if (!context || !worker.prepareDeliveryGate || !worker.evaluateDeliveryGate) throw new Error('The worker identity check is unavailable.');
    try {
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(options.timeoutMs ?? GENERAL_IMAGE_DELIVERY_GATE_TIMEOUT_MS)]);
      signal.throwIfAborted();
      const prepare = () => {
        const known = prepared.get(context.source);
        if (known) return known;
        const { width, height, rgbaBase64 } = context.source;
        const promise = Promise.resolve().then(() => worker.prepareDeliveryGate!({ version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, taskId: context.taskId, source: { width, height, rgbaBase64 }, productPrompts }, signal)).then(value => {
          signal.throwIfAborted();
          const result = parseGeneralImageDeliveryGatePrepareResult(value);
          if (!result) throw new Error('Invalid identity check preparation.');
          return result;
        });
        prepared.set(context.source, promise);
        void promise.catch(() => { if (prepared.get(context.source) === promise) prepared.delete(context.source); });
        return promise;
      };
      let targetAlpha8Base64: string | null = null;
      if (context.target && context.target.width === candidate.pixels.width && context.target.height === candidate.pixels.height) {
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
          const value = await worker.evaluateDeliveryGate({ version: evaluateVersion, taskId: context.taskId, sourceSha256: preparation.sourceSha256, promptsSha256: preparation.promptsSha256, candidate: candidate.pixels, targetAlpha8Base64 }, signal);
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
          return out;
        } catch (error) {
          if (!signal.aborted && error instanceof Error) {
            if (evaluateVersion === GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 && error.message.includes('(400')) {
              // Older worker only accepts v1 evaluate requests; downgrade cleanly and retry once.
              evaluateVersion = GENERAL_IMAGE_DELIVERY_GATE_SCHEMA;
              continue;
            }
            if (!reprepareUsed && error.message.includes('(409 delivery-gate-unprepared)')) {
              reprepareUsed = true;
              prepared.delete(context.source);
              continue;
            }
          }
          throw error;
        }
      }
    } catch (error) { return generalImageDeliveryGateError(error); }
  };
}
