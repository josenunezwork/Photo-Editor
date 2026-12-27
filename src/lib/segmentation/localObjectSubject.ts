import { SALIENT_OBJECT_SIZE, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import {
  admittedMatteConfidence, assessSubjectMatte, consolidateSubjectMatte, countSubjectMattePieces, LOCAL_OBJECT_ROUTE, localObjectModelMayAnswer,
  resampleAlphaArea, type deriveClassicalSubject, type SubjectMatteMeasures,
} from '@/lib/automation/generalImage/methodLocalSubject';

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
 * that names itself, never a silent fallback to a weaker matte. `studioLeak`: the caller measured a studio outline
 * that leaked behind a busy reading (methodLocalSam's leaked-outline gate), so the busy bar does not apply; every
 * matte check still does. `closer`: the classical outline was admitted but the Look would hold it, and the model's is
 * wanted only as the same product drawn closer; it is given both masks on the working grid and says why not. That route
 * never looks for people, and the person model claims part of many a mug and shoe, so it decides about people too.
 * `redraw` puts the model's outline right by the photo's colors, on the working grid, and says what it added; it is the
 * better witness, so the quick outline is not asked. Null from it refuses.
 */
export async function resolveLocalObjectSubject(source: Source, classical: Classical, ports: LocalObjectModelPorts, signal?: AbortSignal,
  options: { readonly studioLeak?: boolean; readonly closer?: (mask: Uint8Array, people: Uint8Array | null) => string | null;
    readonly redraw?: (mask: Uint8Array) => { readonly mask: Uint8Array; readonly added: Uint8Array } | null } = {}): Promise<LocalObjectOutcome | null> {
  if (!options.studioLeak && !options.closer && !localObjectModelMayAnswer(classical)) return null;
  const refuse = (reason: string, measures?: SubjectMatteMeasures): LocalObjectOutcome => ({ status: 'refused', reason, attempt: { route: LOCAL_OBJECT_ROUTE, reason, ...(measures ? { measures } : {}) } });
  const { working } = classical;
  let probability: SalientObjectProbability, people: Uint8Array | null;
  // In turn, not together: both share one LiteRT runtime, and the person check is cheap beside the object model.
  try {
    signal?.throwIfAborted();
    probability = await ports.segmentObject(source);
    signal?.throwIfAborted();
    people = await ports.segmentPeople({ width: working.width, height: working.height, rgba: working.data });
    signal?.throwIfAborted();
  } catch {
    signal?.throwIfAborted();
    return refuse('local-object-model-unavailable');
  }
  if (probability.width !== SALIENT_OBJECT_SIZE || probability.height !== SALIENT_OBJECT_SIZE || probability.alpha.length !== probability.width * probability.height) return refuse('local-object-model-unavailable');
  if (people && people.length !== working.width * working.height) return refuse('local-object-model-unavailable');
  const small = resampleAlphaArea(probability.alpha, probability.width, probability.height, working.width, working.height);
  const consolidated = consolidateSubjectMatte(small, working.width, working.height);
  const excluded = people && !options.closer ? [people] : [];
  const redrawn = options.redraw ? options.redraw(consolidated.mask) : null, outline = redrawn?.mask ?? consolidated.mask;
  if (options.redraw && !redrawn) return refuse('contradicts-classical-mask');
  const { measures, reason: refused } = assessSubjectMatte(working, outline, {
    pieces: redrawn ? countSubjectMattePieces(outline, working.width, working.height) : consolidated.pieces, classical: redrawn ? null : classical.workingAlpha, excluded, modelScore: { kind: 'object', value: objectModelDecisiveness(small) },
  });
  const reason = refused ?? options.closer?.(outline, people) ?? null;
  if (reason) return refuse(reason, measures);
  // The assessed piece at full size, with the model's own soft edge inside it: specks the consolidation removed stay out.
  const keep = upsampleAlpha8Bilinear(outline, working.width, working.height, source.width, source.height);
  const soft = upsampleAlpha8Bilinear(probability.alpha, probability.width, probability.height, source.width, source.height);
  const alpha = new Uint8Array(keep.length);
  // The model knows nothing of what the colors added.
  const own = redrawn && upsampleAlpha8Bilinear(redrawn.added.map(v => v * 255), working.width, working.height, source.width, source.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = Math.max(Math.min(keep[i]!, soft[i]!), own ? own[i]! : 0);
  return { status: 'admitted', alpha, confidence: admittedMatteConfidence(measures), attempt: { route: LOCAL_OBJECT_ROUTE, reason: null, measures } };
}
