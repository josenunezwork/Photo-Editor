import { SALIENT_OBJECT_MODEL, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import {
  admittedMatteConfidence, assessSubjectMatte, consolidateSubjectMatte, resampleAlphaArea, type deriveClassicalSubject, type SubjectMatteMeasures,
} from '@/lib/automation/generalImage/methodLocalSubject';

/**
 * The on-device object model as a subject evidence source for saved methods, in the browser and on the command line.
 * It answers only where the classical routes found one subject but could not separate it cleanly, or found none on a
 * quiet frame; it never answers a scene the classical routes judged busy or multi-product, a clipped product, or a
 * photo that already carries its own alpha. Its matte must then pass the same independent photographic checks as any
 * other model matte, plus the person check, before a method may use it.
 */
export const LOCAL_OBJECT_ROUTE = 'local-object-model';

type Source = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
type Classical = ReturnType<typeof deriveClassicalSubject>;

export interface LocalObjectModelPorts {
  /** The object model's probability plane for the whole frame. */
  readonly segmentObject: (source: Source) => Promise<SalientObjectProbability>;
  /**
   * A person mask on the raster it is given (the method's working grid; any value >= 128 is a person) from the bundled
   * person model, or null when it found none.
   */
  readonly segmentPeople: (working: Source) => Promise<Uint8Array | null>;
}

export interface LocalObjectAttempt {
  readonly route: typeof LOCAL_OBJECT_ROUTE;
  readonly reason: string | null;
  readonly measures?: SubjectMatteMeasures;
}

export type LocalObjectOutcome =
  | { readonly status: 'admitted'; readonly alpha: Uint8Array; readonly confidence: number; readonly attempt: LocalObjectAttempt }
  | { readonly status: 'refused'; readonly reason: string; readonly attempt: LocalObjectAttempt };

/** The runner's own rule: any helper beyond measuring the source, or any subject or background check, needs a subject. */
export function methodRequiresSubject(definition: unknown): boolean {
  const parsed = parseStoredGeneralImageMethodDefinition(definition);
  if (!parsed || parsed.schema !== 'general-image-method-v6') return false;
  const { artifact } = parsed;
  return artifact.helpers.some(h => h.op !== 'measure-source' && h.op !== 'reference-tone') || artifact.checks.some(c => c.scope === 'subject' || c.scope === 'background');
}

/** Classical refusals the object model may answer: low separation, nothing found, or a mask of an implausible size. */
export function localObjectModelMayAnswer(classical: Classical): boolean {
  const reason = classical.evidence.reason;
  if (!reason || classical.hasAlpha || classical.busy || classical.evidence.route === 'busy-scene') return false;
  return reason === 'not-separated' || reason === 'no-subject' || reason.startsWith('mask covers');
}

/**
 * Share of the matte's own area where the model was decisive (probability outside 0.15..0.85). Clean single products
 * measured 0.97 to 0.98; a crowded display the model was unsure about measured 0.85, and grass, water or a busy
 * shelf lower still.
 */
export function objectModelDecisiveness(probability: Uint8Array): number {
  let on = 0, unsure = 0;
  for (const v of probability) { if (v >= 128) on++; if (v > 38 && v < 217) unsure++; }
  return on ? Math.max(0, 1 - unsure / on) : 0;
}

/**
 * Runs the object model for one source the classical routes refused, and admits its matte only through the shared
 * checks. Returns null when the model may not answer this refusal at all; a model or download failure is a refusal
 * that names itself, never a silent fallback to a weaker matte.
 */
export async function resolveLocalObjectSubject(source: Source, classical: Classical, ports: LocalObjectModelPorts): Promise<LocalObjectOutcome | null> {
  if (!localObjectModelMayAnswer(classical)) return null;
  const refuse = (reason: string, measures?: SubjectMatteMeasures): LocalObjectOutcome => ({ status: 'refused', reason, attempt: { route: LOCAL_OBJECT_ROUTE, reason, ...(measures ? { measures } : {}) } });
  const { working } = classical;
  let probability: SalientObjectProbability, people: Uint8Array | null;
  // In turn, not together: both share one LiteRT runtime, and the person check is cheap beside the object model.
  try { probability = await ports.segmentObject(source); people = await ports.segmentPeople({ width: working.width, height: working.height, rgba: working.data }); }
  catch { return refuse('local-object-model-unavailable'); }
  if (probability.width !== SALIENT_OBJECT_MODEL.size || probability.height !== SALIENT_OBJECT_MODEL.size || probability.alpha.length !== probability.width * probability.height) return refuse('local-object-model-unavailable');
  if (people && people.length !== working.width * working.height) return refuse('local-object-model-unavailable');
  const small = resampleAlphaArea(probability.alpha, probability.width, probability.height, working.width, working.height);
  const consolidated = consolidateSubjectMatte(small, working.width, working.height);
  const excluded = people ? [people] : [];
  const { measures, reason } = assessSubjectMatte(working, consolidated.mask, {
    pieces: consolidated.pieces, classical: classical.workingAlpha, excluded, modelScore: { kind: 'object', value: objectModelDecisiveness(small) },
  });
  if (reason) return refuse(reason, measures);
  // The assessed piece at full size, with the model's own soft edge inside it: specks the consolidation removed stay out.
  const keep = upsampleAlpha8Bilinear(consolidated.mask, working.width, working.height, source.width, source.height);
  const soft = upsampleAlpha8Bilinear(probability.alpha, probability.width, probability.height, source.width, source.height);
  const alpha = new Uint8Array(keep.length);
  for (let i = 0; i < alpha.length; i++) alpha[i] = Math.min(keep[i]!, soft[i]!);
  return { status: 'admitted', alpha, confidence: admittedMatteConfidence(measures), attempt: { route: LOCAL_OBJECT_ROUTE, reason: null, measures } };
}
