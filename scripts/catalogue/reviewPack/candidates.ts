import { join, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import { batchRead, missing } from '../batchJournal';
import type { MethodRunRow } from '../methodRun';
import type { DecidableRow } from '../releaseDecisions';
import type { ReviewCandidate, ReviewFile } from './runs';

/**
 * Where a stuck photo's candidates come from. A new maker of pictures adds its files here and nothing else: it says which
 * files it made and never which tool made them, because the reviewer must not know.
 */
const PICTURE = /\.(png|jpe?g|webp)$/iu;

/** Null unless it is exactly one picture: a reviewer's answer covers only what they saw. */
function candidate(files: readonly { readonly path: string; readonly sha256: string }[]): ReviewCandidate[] {
  const kept = files.map(({ path, sha256 }): ReviewFile => ({ path: path.split(sep).join('/'), sha256 }));
  const pictures = kept.filter(file => PICTURE.test(file.path));
  return pictures.length === 1 ? [{ files: kept, picture: pictures[0]! }] : [];
}

/** The same picture is offered once. */
const offered = (candidates: readonly ReviewCandidate[]): ReviewCandidate[] =>
  candidates.filter((item, index) => candidates.findIndex(other => other.picture.sha256 === item.picture.sha256) === index);

/** One picture at most: a release's row keeps only that of the last stage that made one, model outlines included; a shown outline stands alone. */
export const releaseCandidates = (row: DecidableRow, shown?: readonly ReviewFile[]): ReviewCandidate[] =>
  row.status === 'held' && shown ? candidate(shown) : candidate(row.status === 'held' ? row.draft?.outputs ?? [] : row.outputs);

/** The pictures `method run` keeps beside its receipt when another on-device model outlined a held photo again. */
export async function readSecondOutlines(root: string): Promise<ReadonlyMap<string, readonly ReviewFile[]>> {
  const bytes = await batchRead(join(root, 'second-outline.json')).catch(error => { if (missing(error)) return null; throw error; });
  const value: unknown = bytes && JSON.parse(bytes.toString('utf8'));
  if (!isRecord(value) || value.schema !== 'method-second-outline-v1' || !Array.isArray(value.pictures)) return new Map();
  return new Map((value.pictures as { source: string; outputs: ReviewFile[] }[]).map(({ source, outputs }) => [source, outputs]));
}

/** A picture made from an outline somebody showed (`method show`) stands alone: beside another one, a reviewer would only compare outlines. */
export function lookCandidates(row: MethodRunRow, second: ReadonlyMap<string, readonly ReviewFile[]>, shown?: readonly ReviewFile[]): ReviewCandidate[] {
  if (row.status === 'written') return candidate(row.outputs);
  if (shown) return candidate(shown);
  return offered([...candidate(row.outputs.filter(output => output.path.startsWith('needs-check' + sep))), ...candidate(second.get(row.source) ?? [])]);
}
