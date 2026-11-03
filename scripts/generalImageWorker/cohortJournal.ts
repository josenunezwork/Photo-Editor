/**
 * Node-only, operator-owned cohort spending journal (ADR 0093).
 * A resolved record is fsynced before its caller may dispatch paid work.
 * Restart revokes historical grants; dispatched uncertainty retains its full
 * reservation. Corrupt tails, capacity exhaustion and uncertain writes close
 * admission instead of truncating evidence or retrying a paid operation.
 */
import { constants } from 'node:fs';
import { mkdir, open, readFile, readdir, lstat, unlink, rmdir, type FileHandle } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, isAbsolute } from 'node:path';
import { ensureDurableJournalDirectory } from './durableJournalDirectory';
import { isRecord } from '@/lib/guards';

interface Identity { readonly eventId: string; readonly cohortId: string }
export type CohortJournalEvent = Identity & (
  | { readonly kind: 'admission'; readonly manifestDigest: string; readonly modelMicros: number; readonly imageMicros: number; readonly totalMicros: number }
  | { readonly kind: 'reserve'; readonly taskId: string; readonly reservationId: string; readonly category: 'model' | 'image'; readonly amountMicros: number }
  | { readonly kind: 'dispatch'; readonly reservationId: string }
  | { readonly kind: 'settle'; readonly reservationId: string; readonly actualMicros: number }
  | { readonly kind:'selection-start'; readonly selectionId:string; readonly reservationId:string; readonly selectionPolicyDigest:string; readonly sheetDigest:string; readonly inputDigest:string; readonly routingPolicyId:string; readonly model:string }
  | { readonly kind:'selection-outcome'; readonly selectionId:string; readonly reservationId:string; readonly status:'selected'|'blocked'; readonly chosenIndex:number|null; readonly chosenItemId:string|null; readonly selectionKind:'model-choice'|'first-photo-fallback'|null; readonly reason:'unsupported'|'uncertain'|'schema-invalid'|'transport-uncertain'|'accounting-uncertain'|'stopped'|'policy-changed'|'budget-exhausted'|'provider-unavailable'|null; readonly retainedMicros:number }
  | { readonly kind: 'revoke'; readonly manifestDigest: string }
);
export interface CohortJournalOptions { readonly maxBytes?: number; readonly maxEvents?: number; readonly maxCohorts?: number }
export interface CohortJournal {
  readonly status: 'ready';
  events(): readonly CohortJournalEvent[];
  record(event: CohortJournalEvent): Promise<void>;
  close(): Promise<void>;
}
interface Lease { readonly pid: number; readonly token: string }
interface Reservation { readonly event: Extract<CohortJournalEvent, { kind: 'reserve' }>; dispatched: boolean; settled: boolean; actualMicros:number|null }
const GENESIS = '0'.repeat(64);
const MAX_RECORD_BYTES = 2048;
const opaque = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const micros = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const keys = (value: Record<string, unknown>, expected: readonly string[]) => Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
const fault = () => new Error('Cohort journal is unavailable or invalid.');
function code(error: unknown): string | undefined { return isRecord(error) && typeof error.code === 'string' ? error.code : undefined; }

function parseEvent(value: unknown): CohortJournalEvent {
  if (!isRecord(value) || !opaque(value.eventId) || !opaque(value.cohortId)) throw fault();
  const base = { eventId: value.eventId, cohortId: value.cohortId };
  switch (value.kind) {
    case 'admission':
      if (keys(value, ['eventId', 'cohortId', 'kind', 'manifestDigest', 'modelMicros', 'imageMicros', 'totalMicros']) && digest(value.manifestDigest) && micros(value.modelMicros) && micros(value.imageMicros) && micros(value.totalMicros)) return { ...base, kind: value.kind, manifestDigest: value.manifestDigest, modelMicros: value.modelMicros, imageMicros: value.imageMicros, totalMicros: value.totalMicros };
      break;
    case 'reserve':
      if (keys(value, ['eventId', 'cohortId', 'kind', 'taskId', 'reservationId', 'category', 'amountMicros']) && opaque(value.taskId) && opaque(value.reservationId) && (value.category === 'model' || value.category === 'image') && micros(value.amountMicros)) return { ...base, kind: value.kind, taskId: value.taskId, reservationId: value.reservationId, category: value.category, amountMicros: value.amountMicros };
      break;
    case 'dispatch':
      if (keys(value, ['eventId', 'cohortId', 'kind', 'reservationId']) && opaque(value.reservationId)) return { ...base, kind: value.kind, reservationId: value.reservationId };
      break;
    case 'settle':
      if (keys(value, ['eventId', 'cohortId', 'kind', 'reservationId', 'actualMicros']) && opaque(value.reservationId) && micros(value.actualMicros)) return { ...base, kind: value.kind, reservationId: value.reservationId, actualMicros: value.actualMicros };
      break;
    case 'selection-start':
      if(keys(value,['eventId','cohortId','kind','selectionId','reservationId','selectionPolicyDigest','sheetDigest','inputDigest','routingPolicyId','model']) && opaque(value.selectionId) && opaque(value.reservationId) && digest(value.selectionPolicyDigest) && digest(value.sheetDigest) && digest(value.inputDigest) && digest(value.routingPolicyId) && typeof value.model==='string' && /^[A-Za-z0-9._-]{1,100}$/.test(value.model)) return {...base,kind:value.kind,selectionId:value.selectionId,reservationId:value.reservationId,selectionPolicyDigest:value.selectionPolicyDigest,sheetDigest:value.sheetDigest,inputDigest:value.inputDigest,routingPolicyId:value.routingPolicyId,model:value.model};
      break;
    case 'selection-outcome': {
      const reason=value.reason;
      const common=keys(value,['eventId','cohortId','kind','selectionId','reservationId','status','chosenIndex','chosenItemId','selectionKind','reason','retainedMicros']) && opaque(value.selectionId) && opaque(value.reservationId) && micros(value.retainedMicros);
      const selected=value.status==='selected' && Number.isSafeInteger(value.chosenIndex) && typeof value.chosenIndex==='number' && value.chosenIndex>=0 && value.chosenIndex<12 && opaque(value.chosenItemId) && (value.selectionKind==='model-choice' ? reason===null : value.selectionKind==='first-photo-fallback' && value.chosenIndex===0 && ['unsupported','uncertain','schema-invalid'].includes(reason as string));
      const blocked=value.status==='blocked' && value.chosenIndex===null && value.chosenItemId===null && value.selectionKind===null && ['transport-uncertain','accounting-uncertain','stopped','policy-changed','budget-exhausted','provider-unavailable'].includes(reason as string);
      if(common && (selected || blocked)) return {...base,kind:'selection-outcome',selectionId:value.selectionId,reservationId:value.reservationId,status:value.status,chosenIndex:value.chosenIndex,chosenItemId:value.chosenItemId,selectionKind:value.selectionKind,reason,retainedMicros:value.retainedMicros} as CohortJournalEvent;
      break;
    }
    case 'revoke':
      if (keys(value, ['eventId', 'cohortId', 'kind', 'manifestDigest']) && digest(value.manifestDigest)) return { ...base, kind: value.kind, manifestDigest: value.manifestDigest };
  }
  throw fault();
}

async function syncDirectory(path: string): Promise<void> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { await handle.sync(); } finally { await handle.close(); }
}
function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { if (code(error) === 'ESRCH') return false; throw fault(); }
}
async function readLease(path: string): Promise<Lease> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256) throw fault();
  const value: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (!isRecord(value) || !keys(value, ['pid', 'token']) || !Number.isSafeInteger(value.pid) || typeof value.pid !== 'number' || value.pid <= 0 || !opaque(value.token)) throw fault();
  return { pid: value.pid, token: value.token };
}

async function acquireLease(path: string): Promise<() => Promise<void>> {
  const ownerPath = `${path}/owner`;
  let ownerlessDirectory: { readonly dev: number; readonly ino: number } | null = null;
  try { await mkdir(path, { mode: 0o700 }); }
  catch (error) {
    if (code(error) !== 'EEXIST') throw error;
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw fault();
    const entries = await readdir(path);
    // An empty directory has no lease; contenders still compete through exclusive owner creation.
    if (entries.length === 0) {
      try { await lstat(ownerPath); throw fault(); } catch (error) { if (code(error) !== 'ENOENT') throw error; }
      ownerlessDirectory = stat;
    } else {
      if (entries.length !== 1 || entries[0] !== 'owner') throw fault();
      const owner = await readLease(ownerPath);
      if (alive(owner.pid)) throw fault();
      // This marker serializes stale reclamation; re-reading the token prevents
      // a contender that observed the old directory from removing a new lease.
      const reclaimPath = `${path}/reclaim`;
      const reclaim = await open(reclaimPath, 'wx', 0o600);
      try {
        const current = await readLease(ownerPath);
        if (current.token !== owner.token || current.pid !== owner.pid || alive(current.pid)) throw fault();
        await unlink(ownerPath);
      } catch (error) {
        await reclaim.close();
        await unlink(reclaimPath);
        throw error;
      }
      await reclaim.close();
      await unlink(reclaimPath);
      await rmdir(path);
      await mkdir(path, { mode: 0o700 });
    }
  }
  const verifyOwnerlessDirectory = async () => {
    if (!ownerlessDirectory) return;
    const current = await lstat(path);
    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== ownerlessDirectory.dev || current.ino !== ownerlessDirectory.ino) throw fault();
  };
  await verifyOwnerlessDirectory();
  const lease = { pid: process.pid, token: randomUUID() };
  const handle = await open(ownerPath, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(lease)); await handle.sync(); } finally { await handle.close(); }
  await syncDirectory(path);
  await syncDirectory(dirname(path));
  await verifyOwnerlessDirectory();
  if (ownerlessDirectory) {
    const entries = await readdir(path);
    if (entries.length !== 1 || entries[0] !== 'owner') throw fault();
    const current = await readLease(ownerPath);
    if (current.token !== lease.token || current.pid !== lease.pid) throw fault();
  }
  return async () => {
    const current = await readLease(ownerPath);
    if (current.token !== lease.token || current.pid !== lease.pid) throw fault();
    await unlink(ownerPath);
    await rmdir(path);
    await syncDirectory(dirname(path));
  };
}

/** The path is supplied by the operator, never a request or model payload. */
export async function openCohortJournal(operatorFilePath: string, options: CohortJournalOptions = {}): Promise<CohortJournal> {
  if (!isAbsolute(operatorFilePath)) throw fault();
  const maxBytes = options.maxBytes ?? 8 * 1024 * 1024;
  const maxEvents = options.maxEvents ?? 20000;
  const maxCohorts = options.maxCohorts ?? 1024;
  if (![maxBytes, maxEvents, maxCohorts].every(value => Number.isSafeInteger(value) && value > 0) || maxBytes > 8 * 1024 * 1024 || maxEvents > 20000 || maxCohorts > 1024) throw fault();
  const directory = dirname(operatorFilePath);
  await ensureDurableJournalDirectory(directory);
  const directoryStat = await lstat(directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink() || (directoryStat.mode & 0o777) !== 0o700 || (process.getuid && directoryStat.uid !== process.getuid())) throw fault();
  const release = await acquireLease(`${operatorFilePath}.lock`);
  let handle: FileHandle | undefined;
  try {
    handle = await open(operatorFilePath, constants.O_CREAT | constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
    const lease = await readLease(`${operatorFilePath}.lock/owner`);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o777) !== 0o600 || (process.getuid && stat.uid !== process.getuid()) || stat.size > maxBytes) throw fault();
    await handle.sync();
    await syncDirectory(directory);
    let byteLength = stat.size;
    let previous = GENESIS;
    const events: CohortJournalEvent[] = [];
    const seen = new Map<string, string>();
    const admissions = new Map<string, Extract<CohortJournalEvent, { kind: 'admission' }>>();
    const revoked = new Set<string>();
    const reservations = new Map<string, Reservation>();
    const selections=new Map<string,{start:Extract<CohortJournalEvent,{kind:'selection-start'}>;done:boolean}>();
    function validate(event: CohortJournalEvent): void {
      if (event.kind === 'admission') {
        if (admissions.has(event.cohortId) || admissions.size >= maxCohorts) throw fault();
        return;
      }
      const admission = admissions.get(event.cohortId);
      if (!admission) throw fault();
      if (event.kind === 'revoke') {
        if (event.manifestDigest !== admission.manifestDigest || revoked.has(event.cohortId)) throw fault();
        return;
      }
      if (event.kind === 'reserve') {
        if (revoked.has(event.cohortId) || reservations.has(event.reservationId)) throw fault();
        return;
      }
      if(event.kind==='selection-start') {
        const reservation=reservations.get(event.reservationId);
        if(revoked.has(event.cohortId) || selections.has(event.selectionId) || [...selections.values()].some(selection=>selection.start.cohortId===event.cohortId) || !reservation || reservation.event.cohortId!==event.cohortId || reservation.event.taskId!==event.selectionId || reservation.event.category!=='model' || reservation.dispatched || reservation.settled) throw fault();
        return;
      }
      if(event.kind==='selection-outcome') {
        const selection=selections.get(event.selectionId), reservation=reservations.get(event.reservationId);
        if(!selection || selection.done || selection.start.cohortId!==event.cohortId || selection.start.reservationId!==event.reservationId || !reservation || !reservation.settled || event.retainedMicros!==reservation.actualMicros || (event.status==='selected' && (revoked.has(event.cohortId) || !reservation.dispatched)) || (reservation.dispatched ? event.retainedMicros<reservation.event.amountMicros : event.retainedMicros!==0)) throw fault();
        return;
      }
      const reservation = reservations.get(event.reservationId);
      if (!reservation || reservation.event.cohortId !== event.cohortId || reservation.settled) throw fault();
      if (event.kind === 'dispatch') {
        if (revoked.has(event.cohortId) || reservation.dispatched) throw fault();
      } else if (reservation.dispatched ? event.actualMicros < reservation.event.amountMicros : event.actualMicros !== 0) throw fault();
    }
    function apply(event: CohortJournalEvent, serialized: string): void {
      events.push(Object.freeze(event));
      seen.set(event.eventId, serialized);
      if (event.kind === 'admission') admissions.set(event.cohortId, event);
      else if (event.kind === 'revoke') revoked.add(event.cohortId);
      else if (event.kind === 'reserve') reservations.set(event.reservationId, { event, dispatched: false, settled: false, actualMicros:null });
      else if(event.kind==='selection-start') selections.set(event.selectionId,{start:event,done:false});
      else if(event.kind==='selection-outcome') selections.get(event.selectionId)!.done=true;
      else {
        const reservation = reservations.get(event.reservationId)!;
        if (event.kind === 'dispatch') reservation.dispatched = true;
        else { reservation.settled = true; reservation.actualMicros=event.actualMicros; }
      }
    }
    const source = await handle.readFile('utf8');
    if (Buffer.byteLength(source) !== byteLength || source && !source.endsWith('\n')) throw fault();
    for (const line of source ? source.slice(0, -1).split('\n') : []) {
      if (Buffer.byteLength(line) + 1 > MAX_RECORD_BYTES || events.length >= maxEvents) throw fault();
      const value: unknown = JSON.parse(line);
      if (!isRecord(value) || !keys(value, ['version', 'sequence', 'previous', 'event', 'hash']) || value.version !== 1 || value.sequence !== events.length + 1 || value.previous !== previous || !digest(value.hash)) throw fault();
      const event = parseEvent(value.event);
      const serialized = JSON.stringify(event);
      const payload = JSON.stringify({ version: 1, sequence: value.sequence, previous, event });
      if (createHash('sha256').update(payload).digest('hex') !== value.hash || seen.has(event.eventId)) throw fault();
      validate(event);
      apply(event, serialized);
      previous = value.hash;
    }
    let closed = false;
    let closing = false;
    let closePromise: Promise<void> | undefined;
    let poisoned = false;
    let queue = Promise.resolve();
    const journalHandle = handle;
    // The descriptor alone can survive unlink or replacement; acknowledgments
    // require the operator path, private directory and lease to remain bound.
    async function verifyStorage(expectedBytes: number): Promise<void> {
      try {
        const current = await journalHandle.stat();
        const pathStat = await lstat(operatorFilePath);
        const parentStat = await lstat(directory);
        const owner = await readLease(`${operatorFilePath}.lock/owner`);
        if (!current.isFile() || current.dev !== stat.dev || current.ino !== stat.ino || current.nlink !== 1 || current.size !== expectedBytes || (current.mode & 0o777) !== 0o600 || current.uid !== stat.uid ||
            !pathStat.isFile() || pathStat.isSymbolicLink() || pathStat.dev !== stat.dev || pathStat.ino !== stat.ino || pathStat.size !== expectedBytes ||
            !parentStat.isDirectory() || parentStat.isSymbolicLink() || parentStat.dev !== directoryStat.dev || parentStat.ino !== directoryStat.ino || (parentStat.mode & 0o777) !== 0o700 || parentStat.uid !== directoryStat.uid ||
            owner.pid !== lease.pid || owner.token !== lease.token) throw fault();
      } catch { poisoned = true; throw fault(); }
    }
    await verifyStorage(byteLength);
    async function append(event: CohortJournalEvent): Promise<void> {
      if (closed || poisoned) throw fault();
      await verifyStorage(byteLength);
      const serialized = JSON.stringify(event);
      const prior = seen.get(event.eventId);
      if (prior !== undefined) { if (prior !== serialized) throw fault(); return; }
      validate(event);
      const payload = { version: 1, sequence: events.length + 1, previous, event };
      const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      const line = `${JSON.stringify({ ...payload, hash })}\n`;
      const bytes = Buffer.from(line);
      if (bytes.length > MAX_RECORD_BYTES || byteLength + bytes.length > maxBytes || events.length >= maxEvents) throw fault();
      try {
        let offset = 0;
        while (offset < bytes.length) {
          const result = await journalHandle.write(bytes, offset, bytes.length - offset);
          if (!result.bytesWritten) throw fault();
          offset += result.bytesWritten;
        }
        await journalHandle.sync();
        await verifyStorage(byteLength + bytes.length);
      } catch { poisoned = true; throw fault(); }
      byteLength += bytes.length;
      previous = hash;
      apply(event, serialized);
    }
    // Replayed admissions never authorize new work. The dispatch evidence is
    // retained verbatim, so an interrupted network call cannot be refunded.
    for (const admission of admissions.values()) {
      if (!revoked.has(admission.cohortId)) await append({ kind: 'revoke', eventId: randomUUID(), cohortId: admission.cohortId, manifestDigest: admission.manifestDigest });
    }
    return {
      status: 'ready',
      events: () => Object.freeze([...events]),
      record: input => {
        if (closing || closed) return Promise.reject(fault());
        let event: CohortJournalEvent;
        try { event = parseEvent(input); } catch { return Promise.reject(fault()); }
        const result = queue.then(() => append(event));
        queue = result.catch(() => undefined);
        return result;
      },
      close: () => {
        if (closePromise) return closePromise;
        closing = true;
        closePromise = (async () => {
          await queue;
          closed = true;
          await journalHandle.close();
          await release();
        })();
        return closePromise;
      },
    };
  } catch (error) {
    await handle?.close();
    await release();
    throw error;
  }
}
