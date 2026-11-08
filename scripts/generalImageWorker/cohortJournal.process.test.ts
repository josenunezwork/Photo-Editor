import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, writeFile, stat, rm, mkdir, symlink, realpath, open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ts from 'typescript';
import { openCohortJournal, type CohortJournal, type CohortJournalEvent } from './cohortJournal';

const run = promisify(execFile);
const directories: string[] = [];
const journals: CohortJournal[] = [];
const manifestDigest = 'a'.repeat(64);
const admission: CohortJournalEvent = { kind: 'admission', eventId: 'admit-1', cohortId: 'cohort-1', manifestDigest, modelMicros: 100, imageMicros: 200, totalMicros: 250 };
const reserve: CohortJournalEvent = { kind: 'reserve', eventId: 'reserve-1', cohortId: 'cohort-1', taskId: 'task-1', reservationId: 'reservation-1', category: 'image', amountMicros: 200 };
const dispatch: CohortJournalEvent = { kind: 'dispatch', eventId: 'dispatch-1', cohortId: 'cohort-1', reservationId: 'reservation-1' };
const settle = (actualMicros: number): CohortJournalEvent => ({ kind: 'settle', eventId: 'settle-1', cohortId: 'cohort-1', reservationId: 'reservation-1', actualMicros });
async function location(): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'cohort-journal-')));
  directories.push(directory);
  return join(directory, 'spending.jsonl');
}
async function opened(path: string, options?: Parameters<typeof openCohortJournal>[1]): Promise<CohortJournal> {
  const journal = await openCohortJournal(path, options);
  journals.push(journal);
  return journal;
}
async function crashAfter(path: string, events: readonly CohortJournalEvent[]): Promise<void> {
  const directory = join(path, '..');
  const script = join(directory, 'crash.mjs');
  const source = (await readFile(resolve('scripts/generalImageWorker/cohortJournal.ts'), 'utf8'))
    .replace('@/lib/guards', './guards.mjs')
    .replace('./durableJournalDirectory', './durableJournalDirectory.mjs');
  const guards = await readFile(resolve('src/lib/guards.ts'), 'utf8');
  const durableDirectory = await readFile(resolve('scripts/generalImageWorker/durableJournalDirectory.ts'), 'utf8');
  const transpile = (text: string) => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
  await writeFile(join(directory, 'journal.mjs'), transpile(source));
  await writeFile(join(directory, 'guards.mjs'), transpile(guards));
  await writeFile(join(directory, 'durableJournalDirectory.mjs'), transpile(durableDirectory));
  await writeFile(script, `import { openCohortJournal } from './journal.mjs';\nconst journal = await openCohortJournal(${JSON.stringify(path)});\nfor (const event of ${JSON.stringify(events)}) await journal.record(event);\nprocess.exit(0);\n`);
  await run(process.execPath, [script], { cwd: process.cwd(), timeout: 20000 });
}
afterEach(async () => {
  await Promise.all(journals.splice(0).map(journal => journal.close()));
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('durable cohort spending journal', () => {
  it('persists compact selection identity and chosen outcome without restoring authority on reopen',async()=>{
    const path=await location(),journal=await opened(path);
    const selectedReserve:CohortJournalEvent={kind:'reserve',eventId:'selection-reserve',cohortId:'cohort-1',taskId:'selection-1',reservationId:'selection-reservation',category:'model',amountMicros:10};
    const start:CohortJournalEvent={kind:'selection-start',eventId:'selection-start',cohortId:'cohort-1',selectionId:'selection-1',reservationId:'selection-reservation',selectionPolicyDigest:'b'.repeat(64),sheetDigest:'c'.repeat(64),inputDigest:'d'.repeat(64),routingPolicyId:'e'.repeat(64),model:'routine'};
    const outcome:CohortJournalEvent={kind:'selection-outcome',eventId:'selection-outcome',cohortId:'cohort-1',selectionId:'selection-1',reservationId:'selection-reservation',status:'selected',chosenIndex:1,chosenItemId:'item-1',selectionKind:'model-choice',reason:null,retainedMicros:10};
    await journal.record(admission);await journal.record(selectedReserve);await journal.record(start);
    await journal.record({kind:'dispatch',eventId:'selection-dispatch',cohortId:'cohort-1',reservationId:'selection-reservation'});
    await journal.record({kind:'settle',eventId:'selection-settle',cohortId:'cohort-1',reservationId:'selection-reservation',actualMicros:10});await journal.record(outcome);
    const serialized=await readFile(path,'utf8');expect(serialized).not.toContain('sheetPngBase64');expect(serialized).not.toContain('data:image');
    await journal.close();const reopened=await opened(path);expect(reopened.events()).toContainEqual(outcome);expect(reopened.events().at(-1)?.kind).toBe('revoke');
    await expect(reopened.record({...start,eventId:'selection-again',selectionId:'selection-2'})).rejects.toThrow();
  });
  it('refuses selection completion without exact settled accounting and forbids a second selection',async()=>{
    const journal=await opened(await location());
    const selectedReserve:CohortJournalEvent={kind:'reserve',eventId:'selection-reserve',cohortId:'cohort-1',taskId:'selection-1',reservationId:'selection-reservation',category:'model',amountMicros:10};
    const start:CohortJournalEvent={kind:'selection-start',eventId:'selection-start',cohortId:'cohort-1',selectionId:'selection-1',reservationId:'selection-reservation',selectionPolicyDigest:'b'.repeat(64),sheetDigest:'c'.repeat(64),inputDigest:'d'.repeat(64),routingPolicyId:'e'.repeat(64),model:'routine'};
    const outcome:CohortJournalEvent={kind:'selection-outcome',eventId:'selection-outcome',cohortId:'cohort-1',selectionId:'selection-1',reservationId:'selection-reservation',status:'blocked',chosenIndex:null,chosenItemId:null,selectionKind:null,reason:'accounting-uncertain',retainedMicros:10};
    await journal.record(admission);await journal.record(selectedReserve);await journal.record(start);
    await expect(journal.record(outcome)).rejects.toThrow();
    await journal.record({kind:'dispatch',eventId:'selection-dispatch',cohortId:'cohort-1',reservationId:'selection-reservation'});
    await journal.record({kind:'settle',eventId:'selection-settle',cohortId:'cohort-1',reservationId:'selection-reservation',actualMicros:10});
    await expect(journal.record({...outcome,retainedMicros:0})).rejects.toThrow();await journal.record(outcome);
    await journal.record({...selectedReserve,eventId:'selection-reserve-2',taskId:'selection-2',reservationId:'selection-reservation-2'});
    await expect(journal.record({...start,eventId:'selection-start-2',selectionId:'selection-2',reservationId:'selection-reservation-2'})).rejects.toThrow();
  });
  it('persists ordered evidence before acknowledging and protects permissions', async () => {
    const path = await location();
    const journal = await opened(path);
    const admissions = journal.record(admission);
    const reservation = journal.record(reserve);
    const dispatched = journal.record(dispatch);
    await Promise.all([admissions, reservation, dispatched]);
    expect(journal.status).toBe('ready');
    const lines = (await readFile(path, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { sequence: number; event: CohortJournalEvent });
    expect(lines.map(line => line.sequence)).toEqual([1, 2, 3]);
    expect(lines.map(line => line.event.kind)).toEqual(['admission', 'reserve', 'dispatch']);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect((await stat(join(path, '..'))).mode & 0o777).toBe(0o700);
  });
  it('makes identical repeated deliveries idempotent and refuses conflicting identities', async () => {
    const path = await location();
    const journal = await opened(path);
    await Promise.all([journal.record(admission), journal.record(admission)]);
    expect(journal.events()).toHaveLength(1);
    await expect(journal.record({ ...admission, totalMicros: 1 })).rejects.toThrow();
    expect((await readFile(path, 'utf8')).split('\n')).toHaveLength(2);
  });
  it('allows only proven never-dispatched release and records observed overage in full', async () => {
    const journal = await opened(await location());
    await journal.record(admission);
    await journal.record(reserve);
    await expect(journal.record(settle(1))).rejects.toThrow();
    await journal.record(dispatch);
    await expect(journal.record(settle(0))).rejects.toThrow();
    await expect(journal.record(settle(199))).rejects.toThrow();
    await journal.record(settle(450));
    expect(journal.events().at(-1)).toEqual(settle(450));
    await journal.record(settle(450));
    await expect(journal.record({ ...dispatch, eventId: 'dispatch-again' })).rejects.toThrow();
  });
  it('releases a reserved call with no dispatch evidence', async () => {
    const journal = await opened(await location());
    await journal.record(admission);
    await journal.record(reserve);
    await journal.record(settle(0));
    await expect(journal.record(dispatch)).rejects.toThrow();
  });
  it.each([false, true])('recovers a dead writer with dispatch=%s without minting fresh spend', async dispatched => {
    const path = await location();
    await crashAfter(path, dispatched ? [admission, reserve, dispatch] : [admission, reserve]);
    const journal = await opened(path);
    expect(journal.events().at(-1)).toMatchObject({ kind: 'revoke', cohortId: admission.cohortId });
    expect(journal.events().some(event => event.kind === 'settle')).toBe(false);
    expect(journal.events().some(event => event.kind === 'dispatch')).toBe(dispatched);
    await expect(journal.record({ ...admission, eventId: 'new-admission' })).rejects.toThrow();
    await expect(journal.record({ ...reserve, eventId: 'new-reserve', reservationId: 'new-reservation' })).rejects.toThrow();
    if (dispatched) await expect(journal.record(settle(0))).rejects.toThrow();
    else await expect(journal.record(dispatch)).rejects.toThrow();
  });
  it('refuses a concurrent live writer and preserves its lease and evidence', async () => {
    const path = await location();
    const journal = await opened(path);
    await journal.record(admission);
    const owner = await readFile(`${path}.lock/owner`, 'utf8');
    await expect(openCohortJournal(path)).rejects.toThrow();
    expect(await readFile(`${path}.lock/owner`, 'utf8')).toBe(owner);
    await journal.record(reserve);
    await journal.close();
    const successor = await opened(path);
    expect(successor.events().map(event => event.kind)).toEqual(['admission', 'reserve', 'revoke']);
  });
  it.each(['partial', 'changed', 'unknown', 'missing-line'])('fails closed on %s corruption without changing evidence', async damage => {
    const path = await location();
    const journal = await opened(path);
    await journal.record(admission);
    await journal.record(reserve);
    await journal.close();
    const clean = await readFile(path, 'utf8');
    const bad = damage === 'partial' ? clean + '{' : damage === 'changed' ? clean.replace('"amountMicros":200', '"amountMicros":1') : damage === 'unknown' ? clean.replace('"kind":"admission"', '"prompt":"secret","kind":"admission"') : clean.split('\n').slice(1).join('\n');
    await writeFile(path, bad);
    await expect(openCohortJournal(path)).rejects.toThrow();
    expect(await readFile(path, 'utf8')).toBe(bad);
  });
  it('bounds byte/event/cohort growth without evicting unresolved reservations', async () => {
    const path = await location();
    const journal = await opened(path, { maxEvents: 2, maxCohorts: 1 });
    await journal.record(admission);
    await expect(journal.record({ ...admission, eventId: 'admit-2', cohortId: 'cohort-2' })).rejects.toThrow();
    await journal.record(reserve);
    await expect(journal.record(dispatch)).rejects.toThrow();
    await journal.close();
    await expect(openCohortJournal(path, { maxEvents: 2 })).rejects.toThrow();
    const bounded = await opened(await location(), { maxBytes: 16 });
    await expect(bounded.record(admission)).rejects.toThrow();
    expect(bounded.events()).toEqual([]);
  });
  it('rejects non-closed events, secrets, invalid counters and cross-cohort reservations', async () => {
    const journal = await opened(await location());
    await expect(journal.record({ ...admission, prompt: 'private' } as CohortJournalEvent)).rejects.toThrow();
    await expect(journal.record({ ...admission, totalMicros: Infinity })).rejects.toThrow();
    await expect(journal.record({ ...admission, cohortId: 'project name.jpg' })).rejects.toThrow();
    await journal.record(admission);
    await expect(journal.record({ ...reserve, cohortId: 'other' })).rejects.toThrow();
    expect(journal.events()).toHaveLength(1);
    expect(Object.isFrozen(journal.events()[0])).toBe(true);
  });
  it('drains already queued writes on close and refuses new writes', async () => {
    const journal = await opened(await location());
    const pending = journal.record(admission);
    const closing = journal.close();
    await pending;
    await expect(journal.record(reserve)).rejects.toThrow();
    await closing;
    await journal.close();
    expect(journal.events()).toEqual([admission]);
  });
  it('poisons admission after an uncertain fsync and retains written evidence on restart', async () => {
    const path = await location();
    const journal = await opened(path);
    await journal.record(admission);
    const probe = await open(path, 'r');
    const sync = vi.spyOn(Object.getPrototypeOf(probe) as { sync(): Promise<void> }, 'sync').mockRejectedValueOnce(new Error('injected fsync failure'));
    try { await expect(journal.record(reserve)).rejects.toThrow(); }
    finally { sync.mockRestore(); await probe.close(); }
    expect(journal.events()).toEqual([admission]);
    await expect(journal.record(dispatch)).rejects.toThrow();
    await journal.close();
    const recovered = await opened(path);
    expect(recovered.events().map(event => event.kind)).toEqual(['admission', 'reserve', 'revoke']);
  });
  it('rejects symlink journal and symlink lease paths', async () => {
    const path = await location();
    const target = `${path}-target`;
    await writeFile(target, '', { mode: 0o600 });
    await symlink(target, path);
    await expect(openCohortJournal(path)).rejects.toThrow();
    await rm(path);
    const directory = `${path}-directory`;
    await mkdir(directory, { mode: 0o700 });
    await symlink(directory, `${path}.lock`);
    await expect(openCohortJournal(path)).rejects.toThrow();
  });
});
