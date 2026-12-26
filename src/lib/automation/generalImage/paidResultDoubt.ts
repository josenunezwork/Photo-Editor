import type { Doubt, Layer, LayerProgram, MatteExpr, Primitive, Verdict } from './layerProgramTypes';
import { paidMarkSourceScope } from './paidMarkFootprint';
import type { PaidSecondTryReason } from './paidPatchPrompt';
import { compositeWithInwardMaskLock, enforceServiceCandidatePixelLock, type ServiceCandidatePixelLockOutcome } from './pixelLock';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { shortenRemovalTarget } from './removalTargetWords';
import type { GeneralImagePixels } from './types';

/**
 * A picture the person has paid for is shown to them, whatever a check of ours finds doubtful about it: the finding
 * becomes one sentence beside the picture, and Keep, Try Again and Refine stay theirs. Refused, and so without a kind
 * here, are only a reply that is empty or broken, one of another size, and what the image service's safety rules stop.
 */

/** What a check can doubt, gravest first: when several do, the first is the one told. */
export const PAID_RESULT_DOUBT_KINDS = Object.freeze([
  'something-new', 'still-there', 'neighbour-gone', 'details', 'surround', 'out-of-place', 'edge', 'tone', 'shadow-left', 'surface', 'free-as-good',
] as const);
export type PaidResultDoubtKind = (typeof PAID_RESULT_DOUBT_KINDS)[number];

/** The measurement a worker's answer carries its checks' doubts in: one bit for each kind, absent when there is none. */
export const PAID_RESULT_DOUBT_MEASUREMENT = 'paidResultDoubt';

export const paidResultDoubtBit = (kind: PaidResultDoubtKind): number => 1 << PAID_RESULT_DOUBT_KINDS.indexOf(kind);

/** The doubts of the picture an object stands for: the crop a paid call returned, then the Source it was made for. */
const doubtsOf = new WeakMap<object, number>();

/** Adds doubts to those already known; anything that is not a set of kinds (an older worker's answer) adds none. */
export function notePaidResultDoubt(picture: object, bits: number | undefined): void {
  const known = (bits ?? 0) & (1 << PAID_RESULT_DOUBT_KINDS.length) - 1;
  if (known) doubtsOf.set(picture, (doubtsOf.get(picture) ?? 0) | known);
}

export const paidResultDoubtBits = (picture: object): number => doubtsOf.get(picture) ?? 0;

/** The device's reasons that say a reply is empty (the photo or the free draft came back), broken, or of another size: never shown. */
const NOT_SHOWN: ReadonlySet<string> = new Set(['aborted', 'measured checks failed', 'no-op-on-source', 'identical-to-local', 'off-grid']);

const DOUBT_OF_REASON: Readonly<Record<string, PaidResultDoubtKind>> = Object.freeze({
  'hallucination-flagged': 'something-new',
  'retained-mark-contour': 'still-there', 'residual-ink-chroma': 'still-there', 'mark-removal-regressed': 'still-there', 'lettering-left': 'still-there',
  'landmark-corrupted': 'details', 'detail-retention veto': 'details', 'detail-lost': 'details',
  'covers-product': 'surround', 'composite-grounding-regressed': 'surround', 'escaped surgical scope': 'surround', 'hard-check-failed': 'surround',
  'boundary-flux-regressed': 'edge', 'seam-regressed': 'edge', seam: 'edge',
  'color-regressed': 'tone', 'chroma-regressed': 'tone',
  'texture-regressed': 'surface', 'grain-regressed': 'surface',
});

const DOUBT_OF_CAUSE: Readonly<Record<PaidSecondTryReason, PaidResultDoubtKind>> = Object.freeze({
  'still-there': 'still-there', 'neighbour-changed': 'surround', 'something-new': 'something-new', 'tone-changed': 'tone', 'shadow-left': 'shadow-left',
});

/**
 * What to say about a paid picture the device's comparison with the free one would have dropped for `reason`; null when it
 * stays refused. `cause` is the plain cause the removal checks name, when they name one; `freeDraft` is false when the
 * device made no draft of its own to compare with. A reason this list does not know is a doubt like any other, so a new
 * check can never throw a paid picture away unseen.
 */
export function paidResultDoubtOfLoss(reason: string, cause: PaidSecondTryReason | null, freeDraft: boolean): PaidResultDoubtKind | null {
  if (NOT_SHOWN.has(reason)) return null;
  return DOUBT_OF_REASON[reason] ?? (cause && DOUBT_OF_CAUSE[cause]) ?? (reason === 'witness' || !freeDraft ? 'surface' : 'free-as-good');
}

/**
 * The device's pixel lock for a paid reply. With `showDoubts`, a reply its alignment or boundary check doubts is still
 * written inside the area, every pixel outside it the photo's own, and the outcome names the doubt.
 */
export function lockPaidReply(
  photo: GeneralImagePixels, reply: GeneralImagePixels, mask: GeneralImagePixels, options: Readonly<{ inwardFeatherPx?: number }>, showDoubts: boolean,
): ServiceCandidatePixelLockOutcome & { readonly doubt?: PaidResultDoubtKind } {
  const locked = enforceServiceCandidatePixelLock(photo, reply, mask, { ...options, mutate: true });
  if (locked.ok || !showDoubts || locked.reason !== 'misaligned-candidate' && locked.reason !== 'boundary-spill-rejected') return locked;
  const before = decodeGeneralImagePixels(photo), after = decodeGeneralImagePixels(reply), area = decodeGeneralImagePixels(mask);
  if (!before || !after || !area) return locked;
  const composite = compositeWithInwardMaskLock(before, after, area, photo.width, photo.height, options.inwardFeatherPx);
  const pixels = encodeGeneralImagePixels(photo.width, photo.height, composite.pixels);
  return pixels ? { ok: true, pixels, composite, doubt: locked.reason === 'misaligned-candidate' ? 'out-of-place' : 'edge' } : locked;
}

const PRIMITIVE_OF: Readonly<Record<PaidResultDoubtKind, Primitive>> = Object.freeze({
  'something-new': 'surface', 'still-there': 'surface', 'neighbour-gone': 'protected-detail', details: 'protected-detail', surround: 'protected-detail',
  'out-of-place': 'seam', edge: 'seam', tone: 'surface', 'shadow-left': 'surface', surface: 'surface', 'free-as-good': 'surface',
});

/** A longer name would push the doubt itself out of the bar's one line. */
const NOUN_MAX_CHARS = 32;

/** The one thing a removal layer takes out of the photo, as the request names it; null when it names none, or several. */
function removedThing(program: LayerProgram, layer: Layer): string | null {
  if (layer.kind !== 'patch' || !paidMarkSourceScope(layer.source)) return null;
  const nouns = new Set<string>();
  const visit = (where: MatteExpr): void => {
    if ('union' in where) where.union.forEach(visit);
    else if ('minus' in where) visit(where.minus[0]);
    else if ('part' in where) {
      const query = program.queries.find(entry => entry.id === where.part)?.query;
      if (query?.kind === 'find') nouns.add(shortenRemovalTarget(query.noun, NOUN_MAX_CHARS).replace(/^(?:whole|entire|complete)\s+/iu, ''));
    }
  };
  visit(layer.where);
  const [noun] = nouns;
  return nouns.size === 1 && noun ? noun : null;
}

/** One plain sentence and what to do about it. "Used to be" reads right for one thing and for several. */
function doubtSentence(kind: PaidResultDoubtKind, noun: string | null): string {
  const place = noun ? `where the ${noun} used to be` : 'in the edited area';
  switch (kind) {
    case 'something-new': return `Something new may have been drawn ${place}. Look closely.`;
    case 'still-there': return `Some of ${noun ? `the ${noun}` : 'what you asked to remove'} may still show. Look closely.`;
    case 'neighbour-gone': return `Something next to the ${noun ?? 'edited area'} may be gone too. Look closely.`;
    case 'details': return `Small details ${place} may be wrong. Look closely.`;
    case 'surround': return 'Details around the edited area may have changed. Look closely.';
    case 'out-of-place': return 'The new part may not line up with your photo. Look closely.';
    case 'edge': return `The edge ${noun ? place : 'of the edited area'} may look smeared. Look closely.`;
    case 'tone': return `The color or brightness ${place} may not match your photo. Look closely.`;
    case 'shadow-left': return `${noun ? `The shadow of the ${noun}` : 'A shadow'} may still be there. Look closely.`;
    case 'surface': return `The surface ${place} may look different from what is around it. Look closely.`;
    case 'free-as-good': return 'The on-device version may look just as good. Compare the two before keeping.';
  }
}

/** An advisory doubt with no box and no repair of its own: the person looks, then keeps, refines or tries again. */
const advisory = (layerId: string, primitive: Primitive, note: string): Doubt => Object.freeze({
  layerId, primitive, about: 'what' as const, box: null, from: 'measured' as const, gating: false, actionable: false, note,
});

const UNCHECKED = 'This picture could not be checked. Look closely.';
/** What the last check of the finished photo, its products and people, can doubt: the third is a check that could not run. */
export type PaidIdentityDoubt = 'changed' | 'people-unchecked' | 'unchecked';
const IDENTITY_DOUBT: Readonly<Record<PaidIdentityDoubt, string>> = Object.freeze({
  changed: 'A product or a person may look different from before. Look closely.',
  'people-unchecked': 'The people in this picture could not be checked. Look closely.',
  unchecked: UNCHECKED,
});
/** Told of a paid picture whose review could not finish. */
export const uncheckedPaidResultDoubt = (layerId: string): Doubt => advisory(layerId, 'intent', UNCHECKED);

/** The layers of `program` a picture was paid for. */
const paidLayers = (program: LayerProgram | null): readonly Extract<Layer, { kind: 'patch' }>[] => !program ? []
  : [...program.pre, ...program.post].filter((layer): layer is Extract<Layer, { kind: 'patch' }> => layer.kind === 'patch' && 'generative' in layer.source);

/** What the checks doubt about the paid pictures in `program`: at most one advisory doubt for each layer, never a gate. */
export function paidResultDoubts(program: LayerProgram | null): readonly Doubt[] {
  return paidLayers(program).flatMap((layer): Doubt[] => {
    const bits = paidResultDoubtBits(layer.source);
    const kind = PAID_RESULT_DOUBT_KINDS.find(known => bits & paidResultDoubtBit(known));
    return kind ? [advisory(layer.id, PRIMITIVE_OF[kind], doubtSentence(kind, removedThing(program!, layer)))] : [];
  });
}

/** `verdict` with what the last check doubts: a change it found is told first, a check that did not run after what others found. */
export function withIdentityDoubt(program: LayerProgram, verdict: Verdict | null, found: PaidIdentityDoubt): Verdict {
  const known = verdict?.doubts ?? [];
  const note = IDENTITY_DOUBT[found];
  if (verdict && known.some(doubt => doubt.note === note)) return verdict;
  const doubt = advisory(paidLayers(program)[0]?.id ?? program.intent[0]?.layerId ?? '', found === 'changed' ? 'protected-detail' : 'intent', note);
  return Object.freeze({ ...verdict, state: verdict && verdict.state !== 'clean' ? verdict.state : 'look' as const,
    doubts: Object.freeze(found === 'changed' ? [doubt, ...known] : [...known, doubt]) });
}

/** `draft` with the doubt of its paid picture as its own note, so whichever way the run ends the sentence stays with it. */
export function withPaidDoubtNote<T extends { readonly verificationNotes?: readonly string[] }>(draft: T, note: string | null | undefined): T {
  return !note || draft.verificationNotes?.includes(note) ? draft
    : { ...draft, verificationNotes: Object.freeze([note, ...(draft.verificationNotes ?? [])]) };
}

/**
 * How a checked result with a paid picture reads to the person. `note` is the doubt told of the picture: a check's own
 * first, else the review's first remark on it; null when nobody doubts it. `met` are the parts of the request the result
 * answers although something is doubted: a paid picture with a remark is an answer, so it reads as the doubt and not as
 * "Not done". A part another layer does, and that is doubted there, stays open, as does everything a gating finding holds.
 */
export function paidResultReading(program: LayerProgram | null, verdict: Verdict): Readonly<{ note: string | null; met: readonly string[] }> {
  const paid = new Set(paidLayers(program).map(layer => layer.id));
  if (!program || !paid.size || verdict.state === 'clean') return { note: null, met: [] };
  const checks = new Set([...Object.values(IDENTITY_DOUBT), ...paidResultDoubts(program).map(doubt => doubt.note)]);
  const told = verdict.doubts.find(doubt => doubt.from === 'measured' && paid.has(doubt.layerId) && checks.has(doubt.note))
    ?? verdict.doubts.find(doubt => doubt.from === 'review' && paid.has(doubt.layerId));
  const met = !told || verdict.state !== 'look' ? [] : program.intent.flatMap(item =>
    verdict.doubts.some(doubt => doubt.layerId === item.layerId && (doubt.gating || !paid.has(doubt.layerId))) ? [] : [item.id]);
  return { note: told?.note ?? null, met };
}
