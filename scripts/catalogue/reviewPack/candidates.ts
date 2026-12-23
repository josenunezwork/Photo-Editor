import { join, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import { reasonCodeOf } from '@/lib/run/contract';
import { batchRead, missing } from '../batchJournal';
import type { MethodRunRow } from '../methodRun';
import type { DecidableRow } from '../releaseDecisions';
import type { ReviewCandidate, ReviewFile } from './runs';

/**
 * Where a stuck photo's candidates come from. A new maker of pictures adds its files here and nothing else: it says which
 * files it made and why they were held, and never which tool made them, because the reviewer must not know.
 */
const PICTURE = /\.(png|jpe?g|webp)$/iu;

/** Null unless it is exactly one picture: a reviewer's answer covers only what they saw. */
function candidate(files: readonly { readonly path: string; readonly sha256: string }[], heldFor: readonly string[]): ReviewCandidate[] {
  const kept = files.map(({ path, sha256 }): ReviewFile => ({ path: path.split(sep).join('/'), sha256 }));
  const pictures = kept.filter(file => PICTURE.test(file.path));
  return pictures.length === 1 ? [{ files: kept, picture: pictures[0]!, heldFor }] : [];
}

/** The same picture is offered once, and nothing is offered as "one of several" that only the frame speaks against. */
function offered(candidates: readonly ReviewCandidate[]): ReviewCandidate[] {
  const once = candidates.filter((item, index) => candidates.findIndex(other => other.picture.sha256 === item.picture.sha256) === index);
  // The method text tells the reviewer to pass over the placement when there are several; one misplaced picture would slip through.
  const placed = once.filter(item => !item.heldFor.some(reason => ['wrong-position', 'product-cut-off', 'crop-too-close'].includes(reasonCodeOf(reason) ?? '')));
  return once.length > 1 && placed.length ? placed : once.slice(0, 1);
}

/** A release's row has the picture of the last stage that made one, model outlines included; a released row has its own. */
export const releaseCandidates = (row: DecidableRow & { readonly reasons: readonly string[] }): ReviewCandidate[] =>
  offered(candidate(row.status === 'held' ? row.draft?.outputs ?? [] : row.outputs, row.reasons));

/** The pictures `method run` keeps beside its receipt when another on-device model outlined a held photo again. */
export async function readSecondOutlines(root: string): Promise<ReadonlyMap<string, readonly ReviewFile[]>> {
  const bytes = await batchRead(join(root, 'second-outline.json')).catch(error => { if (missing(error)) return null; throw error; });
  const value: unknown = bytes && JSON.parse(bytes.toString('utf8'));
  if (!isRecord(value) || value.schema !== 'method-second-outline-v1' || !Array.isArray(value.pictures)) return new Map();
  return new Map((value.pictures as { source: string; outputs: ReviewFile[] }[]).map(({ source, outputs }) => [source, outputs]));
}

export function lookCandidates(row: MethodRunRow, second: ReadonlyMap<string, readonly ReviewFile[]>): ReviewCandidate[] {
  if (row.status === 'written') return offered(candidate(row.outputs, []));
  return offered([...candidate(row.outputs.filter(output => output.path.startsWith('needs-check' + sep)), row.failures), ...candidate(second.get(row.source) ?? [], [])]);
}
