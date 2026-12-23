import type { CreativeAssignmentGraphV1, CreativeAssignmentRegionV1, CreativeAssignmentScopeV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import {
  namedObjectFitV1, namedProductLooksLikePersonV1, namedProductV1, namedRecolorShowsV1, readNamedObjectRequestV1, namedThingV1, type NamedObjectRequestV1,
} from '@/lib/automation/agent/creativePartner/regions/namedObject';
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

/**
 * Regions made from the person's own mark, by acceptance id and in the order they were asked for, with the object their
 * request named: the noun, or null when it named none, and every description it may be called by.
 */
export type MarkedObjectRegionsV1 = Map<string, Readonly<{ noun: string | null; described: readonly string[]; mark: Float32Array | null }>>;

/** A later request that names nothing ("brighten the subject") leaves the name the area already has. */
export function noteMarkedObjectV1(regions: MarkedObjectRegionsV1, { acceptanceId }: CreativeAssignmentRegionV1, text: string, mark: Float32Array | null): void {
  const request = readNamedObjectRequestV1(text), before = regions.get(acceptanceId);
  const noun = namedThingV1(text) ?? before?.noun ?? null;
  // The colour a request applies describes the object from then on: "make the red chair blue", then "the blue chair".
  const described = [...(before?.noun === noun ? before.described : []), ...(request ? [request.described] : []), ...(request?.recolor ? [request.recolor.destinationText] : [])];
  regions.delete(acceptanceId);
  regions.set(acceptanceId, { noun, described, mark });
}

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
 * The one place that says whether Ask must still check the object: `unsettled` is the request to check, or null. A mark
 * settles it. So does a look that goes on adjusting the draft on screen in the `area` a mark gave it, but only when it
 * names the object that area was marked for: another noun or another description is another object, checked like a first
 * request. Once settled nothing may ask for the click again, and what cannot be drafted is refused as for main's names.
 */
export function settleNamedObjectV1({ named, mark, graph, region, markedRegions }: Readonly<{
  named: NamedObjectRequestV1 | null; mark: Float32Array | null; graph: CreativeAssignmentGraphV1;
  region: CreativeAssignmentRegionV1 | undefined; markedRegions: MarkedObjectRegionsV1 }>)
  : Readonly<{ unsettled: NamedObjectRequestV1 | null; area: CreativeAssignmentRegionV1 | null }> {
  if (!named || setsApart(mark)) return { unsettled: null, area: null };
  const onScreen = (id: string) => graph.regions.find(item => item.acceptanceId === id
    && graph.operations.some(operation => operation.scope.kind === 'region' && operation.scope.regionId === item.regionId));
  const same = named.recolor ? undefined : [...markedRegions].reverse().find(([id, made]) => made.noun === named.noun
    && (named.described === '' || made.described.includes(named.described)) && onScreen(id));
  if (!same) return { unsettled: named, area: null };
  // A recolour has an area of its own. A look already on the same marked object is adjusted there, not laid over it again.
  const look = region && markedRegions.get(region.acceptanceId)?.mark === same[1].mark ? onScreen(region.acceptanceId) : undefined;
  return { unsettled: null, area: look ?? onScreen(same[0]) ?? null };
}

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

/** The brief without the question this request answers. */
export const withoutNamedQuestionV1 = <T extends Readonly<{ clauses: readonly Readonly<{ support: string; wording: string }>[] }>>(brief: T, named: NamedObjectRequestV1): T => ({
  ...brief, clauses: brief.clauses.filter(clause => clause.support !== 'needs-target' || readNamedObjectRequestV1(clause.wording)?.wording !== named.wording) });

/** The submitted clauses keep the person's own words, not the ones the readers were given. */
export const withPersonsWordsV1 = (drafted: Interpreted, wording: string): Interpreted => drafted.code !== 'interpreted' ? drafted : { ...drafted, brief: { ...drafted.brief,
  clauses: drafted.brief.clauses.map(clause => drafted.submittedClauseIds.includes(clause.clauseId) ? { ...clause, wording } : clause) } };
