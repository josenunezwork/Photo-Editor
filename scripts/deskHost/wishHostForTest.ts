/**
 * A host that does a wish, for desktop/src/sections/desk.test.ts alone, until the one in the app can: the runner of the command line behind the same wire, the
 * same rows and the same watch over processes. One job, in the folder that it is given.
 */
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { goInOneGo } from '../../desktop/scripts/pydesk/oneGo';
import type { AnyDeskRow, DeskFile, DeskJob } from '../../desktop/scripts/pydesk/deskRows';
import { deskTools } from '../../desktop/scripts/askHarness/pyDeskTools';
import { askOverWire, type FromHost, type ToHost } from './hostWire';
import { seeEveryStart, watchProcesses, type ProcessWatch } from './jobProcesses';
import { JOB_FILE, jobRows, type JobRows } from './jobRows';

const root = realpathSync(process.argv[2]!), post = (message: FromHost): void => { process.send!(message); }, asker = askOverWire(post), jobs = new Map<string, { readonly rows: JobRows; readonly stop: AbortController; readonly watch: ProcessWatch }>();
type Given = Extract<ToHost, { is: 'call' }>['given'] & { readonly id: string; readonly job: Extract<DeskJob, { is: 'wish' }>; readonly name: string; readonly words: Uint8Array; readonly from: number; readonly waitMs?: number };

async function work({ id, photos, wish }: Given['job'], folder: string): Promise<void> {
  const { rows, stop, watch } = jobs.get(id)!, tell = (row: object): void => { rows.tell({ at: Date.now(), ...row } as AnyDeskRow); }, file = (path: string): DeskFile => ({ file: relative(folder, path), name: path.split('/').at(-1)!, width: 1, height: 1 });
  tell({ is: 'started', version: 1, job: id, does: 'wish', wish, photos: photos.length });
  try {
    const { end, record } = await watch.run(() => goInOneGo({ wish, photos: photos.map((name) => join(folder, 'handed', name)), folder, tools: deskTools(join(folder, 'cuts')), ask: asker.of(id), signal: stop.signal, onStep: (says) => { tell({ is: 'step', does: 'run', says, stage: null, of: null, title: null, why: null }); } }));
    tell({ is: 'ended', end: end.end, engine: 'python', model: null, tools: [], files: end.files.map(file), note: end.note, stages: record.ran.length, redos: 0, answers: record.answers.length, usd: 0, seconds: 0 });
  } catch (error) { tell({ is: 'stopped', by: 'trouble', why: error instanceof Error ? error.message : String(error) }); }
}
const calls: Readonly<Record<string, (given: Given, folder: string) => unknown>> = {
  status: () => ({ lacks: null, jobs: [] }),
  give: ({ name, words }, folder) => { mkdirSync(join(folder, 'handed'), { recursive: true }); writeFileSync(join(folder, 'handed', name), words); return null; },
  start: ({ job }) => {
    const folder = join(root, job.id), rows = jobRows(folder, (row, at) => { post({ is: 'row', id: job.id, at, row }); });
    writeFileSync(join(folder, JOB_FILE), JSON.stringify(job));
    jobs.set(job.id, { rows, stop: new AbortController(), watch: watchProcesses((one, went) => { rows.tell({ is: 'process', at: Date.now(), ...one, went }); }) });
    void work(job, folder);
    return null;
  },
  stop: ({ id }) => { const { rows, stop, watch } = jobs.get(id)!; rows.tell({ is: 'stopped', at: Date.now(), by: 'person', why: null }); stop.abort(new Error('Stopped.')); watch.end(); return null; },
  rows: ({ from, id, waitMs = 0 }) => jobs.get(id)!.rows.from(from, waitMs),
};
seeEveryStart();
process.on('message', (message: ToHost) => {
  if (message.is === 'said') asker.said(message);
  else if (message.is === 'end') process.exit(0);
  else { const given = message.given as Given; void Promise.resolve(calls[message.call]!(given, join(root, given.id ?? ''))).then((value) => { post({ is: 'reply', n: message.n, reply: { ok: true, value: value as null } }); }); }
});
process.once('disconnect', () => { process.exit(0); });
post({ is: 'ready', lacks: null, cutOff: [] });
