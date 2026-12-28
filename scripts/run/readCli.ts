/**
 * `npm run run:read -- <out>`: what the last run in a folder did or is doing, in plain words, and every photo that needs a person.
 * It reads and writes nothing else.
 */
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { shellQuote } from '../catalogue/storage';

import { RUN_EXIT, RUN_FOLDER, type ReadRun, type RunPhoto } from '@/lib/run/contract';
import { whoHolds } from '../catalogue/batchJournal';
import { readNow, readRunIn, runStatus, type RunStatus } from './live';
import { placeAndNext } from './photoLine';

const POLL_MS = 1000, STILL_RUNNING = 124;
/** A command that was started just before `--wait` needs a moment to claim its folder. */
const START_MS = 30_000;
const USAGE = `Usage: npm run run:read -- <out> [--json] [--wait [--timeout SECONDS]]
<out> is the output folder of a batch command. Says whether its last run is running, finished, was stopped by you, died or did
not finish, from <out>/${RUN_FOLDER}/ (docs/run-contract.md), and lists each photo that needs you: failed first, then held, then look.
--json     One object instead: state (running, finished, stopped-by-you, died, did-not-finish), process, problem, goOn (what to run
           to get the rest), total, how many photos this run has done, how many an earlier run finished and this one has not
           checked yet (doneEarlier) and how many are left, and the record itself as run and photos. A count is null when it is
           not known. run is null when there is no record: the first run is still getting ready, or its command keeps none
           (catalogue:release, catalogue:prepare).
--wait     Answer only when no run is working in the folder any more. Start the batch command first: a folder that holds no run
           yet is given ${START_MS / 1000} seconds, but one that holds an earlier run answers for that one until the new run has begun.
--timeout  Answer after so many seconds at the latest.
Exit 0 when a record was read, whatever it says; 1 when there is none or it cannot be read; ${STILL_RUNNING} when --timeout passed and the
run is still going; 64 for bad arguments.`;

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

function stateText({ state, process: pid, done, doneEarlier, left, total, problem, stopping }: RunStatus): string {
  const earlier = doneEarlier ? `, ${doneEarlier} more done by an earlier run and not checked in this one` : '', rest = `${earlier}, ${left} left`;
  switch (state) {
    case 'running': return `running (process ${pid})${done === null ? '. How many photos are done is not known' : total === null ? ', no photo done yet'
      : `, ${done} of ${total} photos done${rest}`}${stopping ? '. Stopping, as you asked' : ''}`;
    case 'finished': return 'finished';
    case 'stopped-by-you': return `stopped by you${total === null ? ' before it came to a photo' : ` after ${done} of ${total} photos${rest}`}`;
    // The numbers may be a second old.
    case 'died': return `died${done === null ? '' : total === null ? ' before it came to a photo' : ` after at least ${done} of ${total} photos${earlier}`} (its process is gone)`;
    case 'did-not-finish': return 'did not finish' + (problem ? ': ' + problem : '');
  }
}

export function runText(read: ReadRun | null, status: RunStatus = runStatus(read)): string {
  if (!read) return `${stateText(status)}\n`;
  const { run, photos } = read;
  const usd = (micros: number) => '$' + (micros / 1_000_000).toFixed(2);
  const lines = [
    `${run.tool}: ${stateText(status)}`,
    photos.length ? `${photos.length} of ${run.inputs.photos} photos have an answer: ${(['pass', 'look', 'held', 'failed'] as const)
      .map(verdict => `${photos.filter(photo => photo.verdict === verdict).length} ${verdict}`).join(', ')}` : 'No answers yet. Some commands judge all photos together at the end.',
    ...(photos.length && status.state !== 'finished' ? ['An answer below may be from an earlier run.'] : []),
    ...(['finished', 'running'].includes(status.state) ? [] : [status.goOn ?? 'Run the same command again to finish.']),
    ...(run.cost ? [`Paid: ${usd(run.cost.usdMicros)}${run.cost.unsureUsdMicros ? `, and up to ${usd(run.cost.unsureUsdMicros)} more that is not certain` : ''}`] : []),
  ];
  for (const [verdict, title] of [['failed', 'Failed: not judged'], ['held', 'Held: do not use'], ['look', 'Look at these first']] as const) {
    const group = photos.filter(photo => photo.verdict === verdict);
    if (group.length) lines.push('', `${title} (${group.length})`, ...group.flatMap(photoText));
  }
  return lines.map(plain).join('\n') + '\n';
}

/** The record and what became of its run, read so that a run that starts or ends meanwhile cannot make a live one look dead. */
async function lookAt(out: string): Promise<{ read: ReadRun | null; status: RunStatus }> {
  for (;;) {
    const holders = await whoHolds(out);
    const read = await readRunIn(out).catch((error: unknown) => { if (holders.length) return null; throw error; });
    const now = await readNow(out);
    if (!read && !now && !holders.length) {
      const isRelease = await access(join(out, 'report.json')).then(() => true, () => false)
        || await access(join(out, 'release-tree.json')).then(() => true, () => false);
      if (isRelease) {
        throw new Error(`There is no ${RUN_FOLDER} record in ${out}: catalogue:release writes report.json instead. Check holds with: npm run catalogue:holds -- --report ${shellQuote(out)}`);
      }
      throw new Error(`There is no ${RUN_FOLDER} record in ${out}`);
    }
    if (holders.length || !(await whoHolds(out)).length) return { read, status: runStatus(read, holders, now) };
  }
}

export async function main(args: readonly string[]): Promise<number> {
  const bad = () => { process.stderr.write(USAGE + '\n'); return RUN_EXIT.badArguments; };
  let given;
  try {
    given = parseArgs({ args: [...args], allowPositionals: true, options: {
      help: { type: 'boolean', short: 'h' }, json: { type: 'boolean' }, wait: { type: 'boolean' }, timeout: { type: 'string' },
    } });
  } catch { return bad(); }
  const { values, positionals: [out, ...more] } = given;
  if (values.help) { process.stdout.write(USAGE + '\n'); return 0; }
  const seconds = values.timeout === undefined ? Infinity : Number(values.timeout);
  if (out === undefined || more.length || values.timeout !== undefined && !(values.wait && values.timeout.trim() && seconds >= 0)) return bad();
  const began = performance.now(), passed = () => performance.now() - began;
  try {
    for (;;) {
      const timedOut = passed() >= seconds * 1000;
      const found = await lookAt(out).catch((error: unknown) => { if (!values.wait || timedOut || passed() > START_MS) throw error; });
      if (found && (!values.wait || timedOut || found.status.state !== 'running')) {
        const { read, status } = found;
        // A named reviewer's picks are no answer of the tool's: every photo keeps its verdict, and these are counted beside them.
        const named = status.state === 'finished' ? await (await import('../catalogue/reviewPack/report')).namedCounts(out) : null;
        process.stdout.write(values.json ? JSON.stringify({ ...status, run: read?.run ?? null, photos: read?.photos ?? [], ...(named ? { named: named.counts } : {}) }) + '\n'
          : runText(read, status) + (named ? `\nWith the reviewers' answers: ${named.text}\n` : ''));
        return values.wait && status.state === 'running' ? STILL_RUNNING : 0;
      }
      await sleep(Math.min(POLL_MS, Math.max(0, seconds * 1000 - passed())));
    }
  } catch (error) { process.stderr.write(plain(error instanceof Error ? error.message : String(error)) + '\n'); return 1; }
}
