/**
 * What a look result was made from (its basis), the two digests over it, and what makes a recorded result out of
 * date. Code changes move the basis digest and never the intent digest, so a new app build never makes a kept photo
 * look as if it would change.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import type { ProjectAdjustmentOutcome } from '@/lib/automation/project/context/projectInference';
import {
  decodePhotoPlace, decodeSourceWitnessKey, sameSourceHead, type PhotoPlaceV1, type SourceHeadV1, type SourceWitnessKeyV1,
} from './photoIdentity';
import { isRecordHash, isRecordText, recordDigest } from './recordPrimitives';

export const MAX_APPLIED_FIXES = 16;

/** A remembered choice that acted on one result. */
export interface AppliedFixRefV1 {
  readonly id: string;
  readonly actionDigest: Sha256Hex;
}

export interface BasisLookV1 {
  readonly lookMethodId: string;
  /** The look version's `contentDigest`. */
  readonly lookContentDigest: Sha256Hex;
  /** The run proof's `invocationDigest`. */
  readonly invocationDigest: Sha256Hex;
}

/** Inputs learned from the whole set. Recorded so a rebuild can be exact. Never a reason to refuse Keep. */
export interface BasisSetInputsV1 {
  readonly photoSetDigest: Sha256Hex | null;
  readonly markSetDigest: Sha256Hex | null;
  readonly setSummaryDigest: Sha256Hex | null;
}

export interface BasisCodeV1 {
  /** `LOCAL_METHOD_IMPLEMENTATION_DIGEST` at the time of the run. Passed in by the caller; this folder does not import it. */
  readonly implementationDigest: Sha256Hex;
  readonly catalogDigest: Sha256Hex;
}

export interface ResultBasisPartsV1 {
  readonly source: SourceWitnessKeyV1;
  readonly look: BasisLookV1;
  /** The choice applied to this photo, by the person or by a remembered choice. Null when none. */
  readonly override: ProjectAdjustmentOutcome | null;
  /** The remembered choices that acted on this result, sorted by `id`. At most MAX_APPLIED_FIXES. */
  readonly fixes: readonly AppliedFixRefV1[];
  readonly setInputs: BasisSetInputsV1;
  readonly code: BasisCodeV1;
}

/** A basis exists only for look results; every other kind of result stores `basis: null`. */
export interface ResultBasisV1 {
  readonly v: 1;
  readonly place: PhotoPlaceV1;
  readonly parts: ResultBasisPartsV1;
}

/** What is known now, to compare with a recorded basis. The source may be known only by its head. */
export interface CurrentBasisPartsV1 {
  readonly source: SourceWitnessKeyV1 | { readonly head: SourceHeadV1 };
  readonly look: BasisLookV1;
  readonly override: ProjectAdjustmentOutcome | null;
  readonly fixes: readonly AppliedFixRefV1[];
  readonly setInputs: BasisSetInputsV1;
  readonly code: BasisCodeV1;
}

export type StaleCause = 'source-changed' | 'look-changed' | 'fixes-changed' | 'code-changed' | 'set-changed';

const OVERRIDES: ReadonlySet<string> = new Set<ProjectAdjustmentOutcome>(['keep-size', 'smaller-result', 'margin-text-leave-out']);
/** A `ProjectAdjustmentOutcome`, read from stored data. */
export const isAdjustmentOutcome = (value: unknown): value is ProjectAdjustmentOutcome => typeof value === 'string' && OVERRIDES.has(value);
const isNullableHash = (value: unknown): value is Sha256Hex | null => value === null || isRecordHash(value);

export function decodeAppliedFixRef(value: unknown): AppliedFixRefV1 | null {
  const r = readExactDataRecord(value, { required: ['id', 'actionDigest'] });
  if (!r || !isRecordText(r.id) || !isRecordHash(r.actionDigest)) return null;
  return { id: r.id, actionDigest: r.actionDigest };
}

/** A list of applied fixes: at most `max`, every entry valid, sorted by `id` ascending with no id twice. */
export function decodeAppliedFixList(value: unknown, max: number = MAX_APPLIED_FIXES): readonly AppliedFixRefV1[] | null {
  const list = readDenseDataArray(value, max);
  if (!list) return null;
  const out: AppliedFixRefV1[] = [];
  for (const entry of Array.from(list)) {
    const fix = decodeAppliedFixRef(entry);
    if (!fix) return null;
    if (out.length > 0 && !(out[out.length - 1]!.id < fix.id)) return null;
    out.push(fix);
  }
  return out;
}

export function decodeBasisLook(value: unknown): BasisLookV1 | null {
  const r = readExactDataRecord(value, { required: ['lookMethodId', 'lookContentDigest', 'invocationDigest'] });
  if (!r || !isRecordText(r.lookMethodId) || !isRecordHash(r.lookContentDigest) || !isRecordHash(r.invocationDigest)) return null;
  return { lookMethodId: r.lookMethodId, lookContentDigest: r.lookContentDigest, invocationDigest: r.invocationDigest };
}

function decodeSetInputs(value: unknown): BasisSetInputsV1 | null {
  const r = readExactDataRecord(value, { required: ['photoSetDigest', 'markSetDigest', 'setSummaryDigest'] });
  if (!r || !isNullableHash(r.photoSetDigest) || !isNullableHash(r.markSetDigest) || !isNullableHash(r.setSummaryDigest)) return null;
  return { photoSetDigest: r.photoSetDigest, markSetDigest: r.markSetDigest, setSummaryDigest: r.setSummaryDigest };
}

function decodeCode(value: unknown): BasisCodeV1 | null {
  const r = readExactDataRecord(value, { required: ['implementationDigest', 'catalogDigest'] });
  if (!r || !isRecordHash(r.implementationDigest) || !isRecordHash(r.catalogDigest)) return null;
  return { implementationDigest: r.implementationDigest, catalogDigest: r.catalogDigest };
}

export function decodeResultBasis(value: unknown): ResultBasisV1 | null {
  const r = readExactDataRecord(value, { required: ['v', 'place', 'parts'] });
  if (!r || r.v !== 1) return null;
  const place = decodePhotoPlace(r.place);
  const p = readExactDataRecord(r.parts, { required: ['source', 'look', 'override', 'fixes', 'setInputs', 'code'] });
  if (!place || !p) return null;
  const source = decodeSourceWitnessKey(p.source);
  const look = decodeBasisLook(p.look);
  const fixes = decodeAppliedFixList(p.fixes);
  const setInputs = decodeSetInputs(p.setInputs);
  const code = decodeCode(p.code);
  if (!source || !look || !fixes || !setInputs || !code || (p.override !== null && !isAdjustmentOutcome(p.override))) return null;
  return { v: 1, place, parts: { source, look, override: p.override, fixes, setInputs, code } };
}

const lookLiteral = (look: BasisLookV1) =>
  ({ lookMethodId: look.lookMethodId, lookContentDigest: look.lookContentDigest, invocationDigest: look.invocationDigest });
const fixesLiteral = (fixes: readonly AppliedFixRefV1[]) => fixes.map(f => ({ id: f.id, actionDigest: f.actionDigest }));

/** What was asked of this photo. Does not move when the app's code changes. */
export function intentDigestOf(parts: Pick<ResultBasisPartsV1, 'look' | 'override' | 'fixes'>): Promise<Sha256Hex> {
  return recordDigest('intent', { v: 1, look: lookLiteral(parts.look), override: parts.override, fixes: fixesLiteral(parts.fixes) });
}

/** Everything the result was made from, at one place. */
export function basisDigestOf(basis: ResultBasisV1): Promise<Sha256Hex> {
  const { place, parts } = basis;
  const { source, setInputs, code } = parts;
  return recordDigest('basis', {
    v: 1,
    place: { projectId: place.projectId, projectCreatedAt: place.projectCreatedAt, refId: place.refId, replacementEpoch: place.replacementEpoch },
    source: {
      head: { headTileDocumentId: source.head.headTileDocumentId, revisionAtAdd: source.head.revisionAtAdd, versionCount: source.head.versionCount },
      decoder: source.decoder, sourceRasterDigest: source.sourceRasterDigest, fileDigest: source.fileDigest,
      fileByteLength: source.fileByteLength, width: source.width, height: source.height,
    },
    look: lookLiteral(parts.look),
    override: parts.override,
    fixes: fixesLiteral(parts.fixes),
    setInputs: { photoSetDigest: setInputs.photoSetDigest, markSetDigest: setInputs.markSetDigest, setSummaryDigest: setInputs.setSummaryDigest },
    code: { implementationDigest: code.implementationDigest, catalogDigest: code.catalogDigest },
  });
}

const sameLook = (a: BasisLookV1, b: BasisLookV1) =>
  a.lookMethodId === b.lookMethodId && a.lookContentDigest === b.lookContentDigest && a.invocationDigest === b.invocationDigest;

/** The first difference between a recorded basis and now, in the fixed order below. Null when nothing differs. */
export function staleCauseOf(recorded: ResultBasisPartsV1, current: CurrentBasisPartsV1): StaleCause | null {
  const was = recorded.source;
  const now = current.source;
  if (!sameSourceHead(was.head, now.head)) return 'source-changed';
  if ('decoder' in now && (was.decoder !== now.decoder || was.sourceRasterDigest !== now.sourceRasterDigest
    || was.fileDigest !== now.fileDigest || was.fileByteLength !== now.fileByteLength
    || was.width !== now.width || was.height !== now.height)) return 'source-changed';
  if (!sameLook(recorded.look, current.look)) return 'look-changed';
  if (recorded.override !== current.override || recorded.fixes.length !== current.fixes.length
    || recorded.fixes.some((fix, i) => fix.id !== current.fixes[i]!.id || fix.actionDigest !== current.fixes[i]!.actionDigest)) return 'fixes-changed';
  if (recorded.code.implementationDigest !== current.code.implementationDigest
    || recorded.code.catalogDigest !== current.code.catalogDigest) return 'code-changed';
  const a = recorded.setInputs;
  const b = current.setInputs;
  if (a.photoSetDigest !== b.photoSetDigest || a.markSetDigest !== b.markSetDigest || a.setSummaryDigest !== b.setSummaryDigest) return 'set-changed';
  return null;
}

/** True for every cause except 'set-changed' and null. */
export function blocksKeep(cause: StaleCause | null): boolean {
  return cause !== null && cause !== 'set-changed';
}

/** What a kept result was asked to be. */
export interface KeptIntentV1 {
  readonly look: BasisLookV1;
  readonly override: ProjectAdjustmentOutcome | null;
  readonly appliedFixIds: readonly string[];
}

/**
 * True when running the photo again now would ask for something else. Code changes never count, and a newly
 * remembered choice never counts either: a remembered choice applies only to photos without a kept result.
 */
export function keptWouldChange(kept: KeptIntentV1, current: { readonly look: BasisLookV1; readonly activeFixIds: ReadonlySet<string> }): boolean {
  return !sameLook(kept.look, current.look) || kept.appliedFixIds.some(id => !current.activeFixIds.has(id));
}
