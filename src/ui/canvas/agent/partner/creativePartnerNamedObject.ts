import type { CreativeAssignmentScopeV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import {
  namedObjectFitV1, namedProductLooksLikePersonV1, namedProductV1, namedRecolorShowsV1, readNamedObjectRequestV1, type NamedObjectRequestV1,
} from '@/lib/automation/agent/creativePartner/regions/namedObject';
import { isSubjectNameV1, thingToFindV1, wordsAtPlaceV1 } from '@/lib/automation/agent/creativePartner/tapWish';
import { hasFinderByName } from '@/lib/segmentation/finderByName';
import type { Document } from '@/model/Document';
import { resolveActiveAskArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import type { createCreativePartnerSubjectBackground } from './creativePartnerSubjectBackground';

/*
 * One everyday object named in one plain sentence ("make the red chair blue"), as the canvas host serves it. The words
 * cannot say which thing in the photo is meant, so until the person's own mark says it, Ask looks before it drafts.
 */
export type { NamedObjectRequestV1 };
type Sample = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;
type Interpreted = ReturnType<typeof interpretCreativeAssignmentLocallyV1>;

export const readNamedObjectStepV1 = (request: Readonly<{ text: string; scope: CreativeAssignmentScopeV1; attempt: Readonly<{ origin: string }> }>): NamedObjectRequestV1 | null =>
  request.attempt.origin === 'local' && request.scope.kind === 'whole-photo' ? readNamedObjectRequestV1(request.text) : null;

/** An area mask as bytes, or null when it leaves nothing to edit or nothing to protect. */
export function areaMaskAlpha8V1(mask: Float32Array): Uint8Array | null {
  const out = new Uint8Array(mask.length);
  let hasEditable = false, hasProtected = false;
  for (let i = 0; i < out.length; i += 1) {
    const byte = Math.round(Math.max(0, Math.min(1, mask[i]!)) * 255);
    out[i] = byte;
    if (byte > 0) hasEditable = true;
    else hasProtected = true;
  }
  return hasEditable && hasProtected ? out : null;
}

/** Whether a mark sets something apart: one over the whole photo points at nothing. */
const setsApart = (mask: Float32Array | null): boolean => mask !== null && mask.some(value => value >= 1 / 510) && mask.some(value => value < 1 / 510);

/**
 * The one place that says whether Ask must still check the object: the request to check, or null once a mark is there and
 * settles it. Without a mark every named object is a new one, whatever is on screen. Once settled nothing may ask for the
 * click again, and what cannot be drafted is refused as for main's own names.
 */
export const unsettledNamedObjectV1 = (named: NamedObjectRequestV1 | null, mark: Float32Array | null): NamedObjectRequestV1 | null => setsApart(mark) ? null : named;

/** The project run's on-device people check on the small sample; null when it could not run. */
async function photoPeople({ width, height, data }: Sample, signal: AbortSignal) {
  try {
    const { runPeopleCheckWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    return await runPeopleCheckWorker({ width, height, rgba: new Uint8Array(data) }, signal);
  } catch { return null; }
}

/**
 * Never act on a person, a busy backdrop, or one of several objects. `ask`: the person's click must say which one.
 * `ordinary`: no product was found, so a look keeps the reading it has for any other name; a colour needs its object.
 */
export async function checkNamedObjectV1({ named, preparation, sample, source, signal }: Readonly<{
  named: NamedObjectRequestV1; preparation: ReturnType<typeof createCreativePartnerSubjectBackground>; sample: Sample | null;
  source: Readonly<{ width: number; height: number }>; signal: AbortSignal }>): Promise<'ask' | 'ordinary' | 'clear'> {
  // Where this computer finds things by their name, the photo itself says which one is meant (AskNamedArea).
  if (await hasFinderByName()) return 'ask';
  const { width, height } = source;
  const people = sample && await photoPeople(sample, signal);
  const subject = (await preparation.resolvePrepared('subject', signal, false))?.alpha8 ?? null;
  if (signal.aborted || people !== 'clear') return 'ask';
  if (subject && sample) {
    return namedProductLooksLikePersonV1(sample, namedProductV1(sample, subject, width, height))
      || namedObjectFitV1({ request: named, sample, subject, width, height }) !== 'unknown' ? 'ask' : 'clear';
  }
  return named.recolor || preparation.subjectNeedsPick() || preparation.getRefusalReason() === 'more-than-one-product' ? 'ask' : 'ordinary';
}

/** Reads the product now, because the matte is then handed to the worker, which keeps it; answers once the recolour is prepared. */
export function namedRecolorCheckV1(sample: Sample | null, subject: Uint8Array, { width, height }: Readonly<{ width: number; height: number }>,
  destination: readonly [number, number, number]) {
  const look = sample && { sample, product: namedProductV1(sample, subject, width, height) };
  return (prepared: Readonly<{ alpha8: Uint8Array }> | null): boolean =>
    prepared !== null && (!look || namedRecolorShowsV1({ prepared, destination, ...look, width, height }));
}

type NamedWish = Readonly<{ request: Parameters<typeof readNamedObjectStepV1>[0]; document: Document | null }>;
/** The thing a wish for the open photo names, where this computer can look for it; '' otherwise, and once a place is marked. */
async function thingToLookForV1({ request, document }: NamedWish): Promise<string> {
  const thing = request.attempt.origin === 'local' && request.scope.kind === 'whole-photo' && document && !resolveActiveAskArea(document).hasArea ? thingToFindV1(request.text) : '';
  return thing && await hasFinderByName() ? thing : '';
}

/**
 * Where this computer finds things by their name, a wish for "the bottle" or "the dog" is for that thing, never for the
 * photo's main subject in its stead: the words with which it waits for its place, which Ask then looks for. Else null.
 */
export async function namedWishWaitsV1(wish: NamedWish): Promise<string | null> {
  const thing = await thingToLookForV1(wish);
  return thing && isSubjectNameV1(thing) ? wordsAtPlaceV1(wish.request.text) : null;
}

/**
 * The same for every other thing: `step` reads the wish, or leaves it waiting with the words it is given. All of the photo
 * is not brightened in the thing's stead. What the app's own readers serve (sky, face, hair, backdrop, a scene) stays.
 */
export async function namedThingFirstV1<T extends Interpreted>({ request, document, signal, step }: NamedWish & Readonly<{ signal: AbortSignal; step: (waitingWords?: string) => Promise<T> }>): Promise<T> {
  const drafted = await step(), thing = await thingToLookForV1({ request, document });
  if (!document || !thing || signal.aborted) return drafted;
  const words = wordsAtPlaceV1(request.text);
  if (drafted.code === 'interpreted') {
    const own = drafted.brief.clauses.filter(({ clauseId }) => drafted.submittedClauseIds.includes(clauseId)), served = own.filter(({ support }) => support === 'executable');
    if (served.length > 0) {
      const brightensAll = served.every(({ operation, scope }) => operation?.kind === 'exposure' && scope.kind === 'whole-photo');
      if (!brightensAll || !await (await import('@/ui/automation/agentRun/creative/partner/namedThingOnPhoto')).standsInPhoto(document, thing, signal).catch(() => false)) return drafted;
    } else if (words === request.text && own.some(({ support }) => support === 'needs-target')) return drafted;
  }
  return signal.aborted ? drafted : step(words);
}

/** The brief without the question this request answers. */
export const withoutNamedQuestionV1 = <T extends Readonly<{ clauses: readonly Readonly<{ support: string; wording: string }>[] }>>(brief: T, named: NamedObjectRequestV1): T => ({
  ...brief, clauses: brief.clauses.filter(clause => clause.support !== 'needs-target' || readNamedObjectRequestV1(clause.wording)?.wording !== named.wording) });

/** The submitted clauses keep the person's own words, not the ones the readers were given. */
export const withPersonsWordsV1 = (drafted: Interpreted, wording: string): Interpreted => drafted.code !== 'interpreted' ? drafted : { ...drafted, brief: { ...drafted.brief,
  clauses: drafted.brief.clauses.map(clause => drafted.submittedClauseIds.includes(clause.clauseId) ? { ...clause, wording } : clause) } };
