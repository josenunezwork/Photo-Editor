/** How a batch command writes `<out>/run-v1/` beside its own reports. What each command's words mean is in answers.ts. */
import { createHash, randomUUID } from 'node:crypto';
import { sep } from 'node:path';

import { runAnswer, runInputText, RunWriter, type RunBox, type RunCost, type RunOutput, type RunPhoto, type RunRecord, type RunSize } from '@/lib/run/contract';
import { batchDigest, batchRead } from '../catalogue/batchJournal';
import type { PhotoAnswer } from './answers';
import { noteRun } from './exitCodes';
import { liveRunIn } from './live';
import { replacedFiles } from './replaced';
import { saveRequest } from './request';
import { openRunFolder } from './runFolder';

export interface ToolRun {
  /** The npm script. */
  readonly tool: string;
  /** Raise it, or let it follow the tool's own revision, when the same photo and settings can come out different. */
  readonly version: string;
  readonly kind: 'make' | 'check';
  /** Everything the person chose that decides a result, without paths of this computer. */
  readonly settings: unknown;
  readonly photos: readonly { readonly key: string; readonly sha256: string | null }[];
  /** The tool's own reports. */
  readonly details: readonly string[];
  /** The full path of the folder of originals, for a command that is not given it. Only request.json holds it. */
  readonly input?: string;
  readonly leftOut?: RunRecord['leftOut'];
  readonly answers?: RunRecord['answers'];
  /** Money that no single photo carries, asked for when the run ends. */
  readonly otherCost?: () => RunCost | undefined;
}

export interface ToolPhoto {
  readonly key: string;
  readonly sha256: string | null;
  readonly answer: PhotoAnswer;
  readonly outputs: readonly RunOutput[];
  /** Earlier files that the tool itself keeps beside the new ones; those it set aside are found without this. */
  readonly earlier?: RunPhoto['replaced'];
  readonly ms?: number | null;
  readonly cost?: RunPhoto['cost'];
}

export interface RunRecorder { photo(photo: ToolPhoto): Promise<void> }

const slashed = (path: string) => path.split(sep).join('/');
const sentence = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n', 1)[0]!.trim().slice(0, 500) || 'The tool stopped.';

/** The part of a box that is on the photo. The record refuses any other box, and one rounded past the edge must not end the record. */
function onPhoto(box: RunBox, size: RunSize = { width: Infinity, height: Infinity }): RunBox | undefined {
  const x = Math.max(0, box.x), y = Math.max(0, box.y);
  const width = Math.min(box.x + box.width, size.width) - x, height = Math.min(box.y + box.height, size.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}
function boxesOnPhoto({ at, cleared, ...answer }: PhotoAnswer): PhotoAnswer {
  const places = at?.flatMap(({ box: found, ...place }) => {
    const box = found && onPhoto(found, answer.size);
    return box || place.value !== undefined ? [{ ...place, ...(box ? { box } : {}) }] : [];
  });
  const areas = cleared?.flatMap(area => { const box = onPhoto(area.box, answer.size); return box ? [{ ...area, box }] : []; });
  return { ...answer, ...(places?.length ? { at: places } : {}), ...(areas?.length ? { cleared: areas } : {}) };
}

/** What the contract asks of an answer, whatever the tool said: without the photo's bytes nothing was judged. */
function settled({ key, sha256, answer, outputs, ms = null, cost, earlier = [] }: ToolPhoto, aside: NonNullable<RunPhoto['replaced']>): Omit<RunPhoto, 'settings'> {
  const judged = sha256 === null && answer.verdict !== 'failed' ? runAnswer('batchJournal', 'failed', ['source-unreadable', ...(answer.detail ? [answer.detail] : [])])! : boxesOnPhoto(answer);
  const replaced = [...earlier.map(file => ({ ...file, path: slashed(file.path) })), ...aside];
  return {
    key: slashed(key), source: { path: slashed(key), sha256 }, ...judged,
    outputs: judged.verdict === 'failed' ? [] : outputs.map(output => ({ ...output, path: slashed(output.path) })), ms: ms === null ? null : Math.round(ms),
    ...(replaced.length ? { replaced } : {}), ...(cost ? { cost } : {}),
  };
}

/** The digest of every photo a run sets out to do, or null for one that cannot be read. */
export async function photoDigests(photos: readonly { readonly key: string; readonly path: string }[]): Promise<ToolRun['photos']> {
  const digests: { key: string; sha256: string | null }[] = [];
  // One at a time: a folder of large originals must not be in memory at once.
  for (const { key, path } of photos) {
    digests.push({ key, sha256: await batchRead(path).then(bytes => createHash('sha256').update(bytes).digest('hex'), () => null) });
  }
  return digests;
}

export interface OpenRunRecord extends RunRecorder {
  finish(): Promise<void>;
  /** The run did not get to its end. */
  stop(problem: unknown): Promise<void>;
}

/**
 * Starts the record. Call it inside the tool's lock, after the tool's first file. The tool's own reports and result never
 * depend on it: when it cannot be written, that is said on standard error, and only `--exit-codes run-v1` counts it as a
 * run that did not finish.
 */
export async function openRunRecord(out: string, run: ToolRun): Promise<OpenRunRecord> {
  let writer = null as RunWriter | null;
  const attempt = async (step: () => Promise<unknown>): Promise<void> => {
    try { await step(); } catch (error) {
      process.stderr.write('The run-v1 record could not be written: ' + sentence(error) + '\n');
      const broken = writer;
      writer = null;
      await broken?.stop('The record could not be written: ' + sentence(error)).catch(() => undefined);
    }
  };
  noteRun('open');
  await liveRunIn(out)?.expects(run.photos.map(photo => photo.key));
  await attempt(async () => {
    const photos = run.photos.map(photo => ({ ...photo, key: slashed(photo.key) }));
    writer = await RunWriter.open(await openRunFolder(out), {
      runId: randomUUID(), tool: run.tool, toolVersion: run.version, kind: run.kind, settings: batchDigest({ tool: run.tool, version: run.version, settings: run.settings }),
      inputSha256: createHash('sha256').update(runInputText(photos)).digest('hex'), photos: photos.map(photo => photo.key), details: run.details, leftOut: run.leftOut, answers: run.answers,
    });
    // The record is good without it, so a command that cannot be saved does not end the record.
    await saveRequest(out, { runId: writer.runId, tool: run.tool, input: run.input, answers: run.answers }).catch((error: unknown) => {
      process.stderr.write('The command could not be saved beside the run-v1 record: ' + sentence(error) + '\n');
    });
  });
  return {
    photo: photo => attempt(async () => { await writer?.record(settled(photo, await replacedFiles(out, photo.key))); }),
    finish: () => attempt(async () => { if (writer) noteRun(await writer.finish(run.otherCost?.())); }),
    stop: problem => attempt(async () => { if (writer) noteRun(await writer.stop(sentence(problem), run.otherCost?.())); }),
  };
}

/** `openRunRecord` around a tool's `work`, which answers every photo or throws. */
export async function withRunRecord<R>(out: string, run: ToolRun, work: (recorder: RunRecorder) => Promise<R>): Promise<R> {
  if (!run.photos.length) return work({ photo: async () => undefined });
  const record = await openRunRecord(out, run);
  let result: R;
  try { result = await work(record); } catch (error) { await record.stop(error); throw error; }
  await record.finish();
  return result;
}
