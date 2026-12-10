import { inflateSync } from 'fflate';
import { localMethodWorkingSource, type deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { readValidPhotoPrep, type PreparedClassicalSubject } from './projectPhotoPrepStore';
import type { LibraryProject } from './types';

type ClassicalSubject = ReturnType<typeof deriveClassicalSubject>;
type Source = Parameters<typeof deriveClassicalSubject>[0];

function unpack(mask: PreparedClassicalSubject['alpha'], expected: number): Uint8Array | null {
  if (!mask) return null;
  if (mask.length !== expected || expected > 64_000_000 || !(mask.bytes instanceof Uint8Array)) throw new Error('Invalid prepared matte.');
  const alpha = inflateSync(mask.bytes, { out: new Uint8Array(expected + 1) });
  if (alpha.length !== expected) throw new Error('Invalid prepared matte.');
  return alpha;
}

export function unpackPreparedProjectClassical(
  cached: PreparedClassicalSubject | undefined, source: Source, anchorClipped: boolean,
): ClassicalSubject | undefined {
  if (!cached || (anchorClipped && cached.hasAlpha && cached.evidence.reason === 'cropped-at-source-frame')) return undefined;
  try {
    const working = localMethodWorkingSource(source);
    return {
      working,
      workingAlpha: unpack(cached.workingAlpha, working.width * working.height),
      hasAlpha: cached.hasAlpha,
      busy: cached.busy,
      // Only a literal true counts: an older row, or a malformed value, keeps the busy bar.
      ...(cached.busy && cached.quietBusy === true ? { quietBusy: true as const } : {}),
      evidence: { ...cached.evidence, alpha: unpack(cached.alpha, source.width * source.height) },
    };
  } catch { return undefined; }
}

/** Jobs supply the witness computed from the pixels they just read. */
export async function readPreparedProjectClassical(
  project: Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>, refId: string, source: Source, witness: MethodSampleWitness,
  anchorClipped: boolean, signal?: AbortSignal,
): Promise<ClassicalSubject | undefined> {
  const prep = await readValidPhotoPrep(project, refId, { mattes: true, signal });
  if (!prep || prep.witness.pixelDigest !== witness.pixelDigest
    || prep.witness.width !== source.width || prep.witness.height !== source.height
    || signal?.aborted) return undefined;
  return unpackPreparedProjectClassical(prep.mattes?.classical, source, anchorClipped);
}
