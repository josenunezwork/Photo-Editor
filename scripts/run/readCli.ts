/** `npm run run:read -- <out>`: one run in plain words, and every photo that needs a person. It reads and writes nothing else. */
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { PHOTOS_FILE, readRun, RUN_EXIT, RUN_FILE, RUN_FOLDER, type ReadRun, type RunPhoto } from '@/lib/run/contract';
import { batchRead } from '../catalogue/batchJournal';
import { placeAndNext } from './photoLine';

const USAGE = `Usage: npm run run:read -- <out>
<out> is the output folder of a batch command. Shows what its last run did, from <out>/${RUN_FOLDER}/ (docs/run-contract.md),
and lists each photo that needs you: failed first, then held, then look.
Exit 0 when a record was read, whatever it says; 1 when there is none or it cannot be read; 64 for bad arguments.`;

/** File names come from other people: a control character in one must not reach the terminal. */
const plain = (text: string) => text.replace(/\p{Cc}/gu, '?');

function photoText(photo: RunPhoto): string[] {
  const files = photo.outputs.map(output => output.path);
  return [`  ${photo.key}: ${photo.reason ?? ''} [${photo.code ?? ''}]`,
    ...placeAndNext(photo),
    ...(photo.notes ?? []).map(note => `      also: ${note.reason}`),
    ...(files.length ? [`      ${photo.verdict === 'look' ? 'file' : 'for inspection only'}: ${files.join(', ')}`] : []),
    ...(photo.replaced?.length ? [`      earlier files kept: ${photo.replaced.map(file => file.path).join(', ')}`] : [])];
}

export function runText({ run, photos, finished }: ReadRun): string {
  const usd = (micros: number) => '$' + (micros / 1_000_000).toFixed(2);
  const lines = [
    `${run.tool}: ${finished ? 'finished' : run.state === 'running' ? 'did not finish (still running, or killed)' : 'did not finish'}${run.problem ? ': ' + run.problem : ''}`,
    `${photos.length} of ${run.inputs.photos} photos have an answer: ${(['pass', 'look', 'held', 'failed'] as const)
      .map(verdict => `${photos.filter(photo => photo.verdict === verdict).length} ${verdict}`).join(', ')}`,
    ...(finished ? [] : ['An answer below may be from an earlier run. Run the same command again to finish.']),
    ...(run.cost ? [`Paid: ${usd(run.cost.usdMicros)}${run.cost.unsureUsdMicros ? `, and up to ${usd(run.cost.unsureUsdMicros)} more that is not certain` : ''}`] : []),
  ];
  for (const [verdict, title] of [['failed', 'Failed: not judged'], ['held', 'Held: do not use'], ['look', 'Look at these first']] as const) {
    const group = photos.filter(photo => photo.verdict === verdict);
    if (group.length) lines.push('', `${title} (${group.length})`, ...group.flatMap(photoText));
  }
  return lines.map(plain).join('\n') + '\n';
}

/** The record in an output folder, or a plain sentence that says why there is none. */
export async function readRunIn(out: string): Promise<ReadRun> {
  const folder = await realpath(join(out, RUN_FOLDER)).catch(() => { throw new Error(`There is no ${RUN_FOLDER} record in ${out}`); });
  const [run, photos] = await Promise.all([RUN_FILE, PHOTOS_FILE].map(async name => (await batchRead(join(folder, name))).toString('utf8')));
  const read = readRun({ run: run!, photos: photos! });
  if (!read.ok) throw new Error('The record cannot be used: ' + read.problem);
  return read.value;
}

export async function main(args: readonly string[]): Promise<number> {
  if (args.includes('--help') || args.includes('-h')) { process.stdout.write(USAGE + '\n'); return 0; }
  if (args.length !== 1 || args[0]!.startsWith('-')) { process.stderr.write(USAGE + '\n'); return RUN_EXIT.badArguments; }
  try { process.stdout.write(runText(await readRunIn(args[0]!))); return 0; }
  catch (error) { process.stderr.write(plain(error instanceof Error ? error.message : String(error)) + '\n'); return 1; }
}
