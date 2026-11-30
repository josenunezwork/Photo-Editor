import { access, mkdtemp, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SANE_IMAGE_CHARGE_MICROS,
  SPEND_LEDGER_LOCKED_MESSAGE,
  SPEND_LEDGER_UNREADABLE_MESSAGE,
} from '@/lib/automation/generalImage/spendLedgerProtocol';
import {
  createInMemoryImageReservationLedger,
  deriveSpendLedgerLockPort,
  openImageReservationLedger,
  resolveSpendLedgerRealPath,
  type ImageReservationLedger,
} from './imageReservationLedger';

const openLedgers: ImageReservationLedger[] = [];
const openServers: Server[] = [];
let tempDir: string | null = null;

async function openTracked(filePath: string): Promise<ImageReservationLedger> {
  const ledger = await openImageReservationLedger(filePath);
  openLedgers.push(ledger);
  return ledger;
}

afterEach(async () => {
  while (openLedgers.length > 0) {
    await openLedgers.pop()?.close();
  }
  while (openServers.length > 0) {
    const server = openServers.pop();
    if (server) {
      await new Promise<void>(resolve => (server.listening ? server.close(() => resolve()) : resolve()));
    }
  }
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe('ImageReservationLedger (Rulings 1, 2, 3, 5, 6)', () => {
  it('checks the session cap before every reservation path across assignments', async () => {
    const ledger = createInMemoryImageReservationLedger();
    const signal = new AbortController().signal;
    const amount = 3_000_000;
    const budget = { modelMicros: amount, totalMicros: amount * 2 };
    await ledger.checkOrCreateAssignment('first', amount, budget);
    await ledger.checkOrCreateAssignment('second', amount, budget);
    const hold = (assignmentId: string, reservationId: string) =>
      ({ reservationId, assignmentId, taskId: assignmentId, reservedMicros: amount });

    expect(await ledger.reserveAssignmentCall('model', hold('first', 'a'), signal)).toBe(true);
    expect(await ledger.reserve(hold('second', 'b'))).toBe(false);
    expect(await ledger.reserveMany('second', 'second', [hold('second', 'c')])).toBe(false);
    expect(await ledger.reserveAssignmentCall('model', hold('second', 'd'), signal)).toBe(false);
    expect(ledger.assignmentSnapshot('second').calls).toHaveLength(0);

    await ledger.settle('a', { chargedMicros: 2_000_000, costStatus: 'reported', estimated: false });
    expect(await ledger.reserve(hold('second', 'e'))).toBe(true);
  });

  it('keeps settled charges in the current session after they age out of the rolling day', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.ensureAssignment('first', 3_000_000);
      await ledger.ensureAssignment('second', 3_000_000);
      const hold = (assignmentId: string) => ({ reservationId: assignmentId, assignmentId, taskId: assignmentId, reservedMicros: 3_000_000 });
      expect(await ledger.reserve(hold('first'))).toBe(true);
      await ledger.settle('first', { chargedMicros: 3_000_000, costStatus: 'reported', estimated: false });
      now.mockReturnValue(start + 24 * 60 * 60_000 + 1);
      expect(await ledger.reserve(hold('second'))).toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  it('persists changed worker caps and rechecks outstanding holds before dispatch', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-worker-caps-'));
    const path = join(tempDir, 'ledger.json');
    const ledger = await openTracked(path);
    await ledger.ensureAssignment('first', 3_000_000);
    const hold = { reservationId: 'a', assignmentId: 'first', taskId: 'first', reservedMicros: 3_000_000 };
    expect(await ledger.reserve(hold)).toBe(true);
    const caps = { sessionMicros: 4_000_000, dailyMicros: 2_000_000 };
    expect(await ledger.setSpendCaps(caps)).toBe(true);
    expect(await ledger.admitForDispatch('a')).toBe(false);
    expect(ledger.get('a')).toMatchObject({ status: 'released' });
    await ledger.close();

    const reopened = await openTracked(path);
    expect(reopened.spendCaps()).toEqual(caps);
    expect(await reopened.reserve({ ...hold, reservationId: 'b' })).toBe(false);
    expect(await reopened.setSpendCaps({ ...caps, dailyMicros: 4_000_000 })).toBe(true);
    expect(await reopened.reserve({ ...hold, reservationId: 'b' })).toBe(true);
  });

  it('enforces allowance - settled - held - unconfirmed per assignment and refuses mismatched start allowances', async () => {
    const ledger = createInMemoryImageReservationLedger();
    expect((await ledger.checkOrCreateAssignment('asg-1', 2_000_000)).ok).toBe(true);
    // Start request with a different allowance (higher or lower) must be refused with a snapshot refresh.
    const raised = await ledger.checkOrCreateAssignment('asg-1', 10_000_000);
    expect(raised.ok).toBe(false);
    expect(raised.snapshot?.allowanceMicros).toBe(2_000_000);
    const lowered = await ledger.checkOrCreateAssignment('asg-1', 1_000_000);
    expect(lowered.ok).toBe(false);
    expect(lowered.snapshot?.allowanceMicros).toBe(2_000_000);

    // Hold $1.50 for task 1
    expect(await ledger.reserve({ reservationId: 'res-1', assignmentId: 'asg-1', taskId: 'task-1', reservedMicros: 1_500_000 })).toBe(true);
    expect(ledger.assignmentSnapshot('asg-1')).toMatchObject({
      allowanceMicros: 2_000_000,
      settledMicros: 0,
      heldMicros: 1_500_000,
      unconfirmedMicros: 0,
      remainingMicros: 500_000,
    });

    // While res-1 is open, a second $1.50 hold on task-2 under the SAME assignment MUST be refused.
    expect(await ledger.reserve({ reservationId: 'res-2', assignmentId: 'asg-1', taskId: 'task-2', reservedMicros: 1_500_000 })).toBe(false);

    // Even if res-1 becomes unconfirmed, the $1.50 stays counted and blocks task-2.
    expect(await ledger.markUnconfirmed('res-1')).toBe(true);
    expect(ledger.assignmentSnapshot('asg-1')).toMatchObject({
      settledMicros: 0,
      heldMicros: 0,
      unconfirmedMicros: 1_500_000,
      remainingMicros: 500_000,
    });
    expect(await ledger.reserve({ reservationId: 'res-2', assignmentId: 'asg-1', taskId: 'task-2', reservedMicros: 1_500_000 })).toBe(false);

    // A late receipt settles an unconfirmed hold at actual usage ($0.047) and frees the remainder.
    const settled = await ledger.settle('res-1', { chargedMicros: 47_000, costStatus: 'actual', estimated: false });
    expect(settled).toMatchObject({ status: 'settled', chargedMicros: 47_000 });
    expect(ledger.assignmentSnapshot('asg-1')).toMatchObject({
      settledMicros: 47_000,
      heldMicros: 0,
      unconfirmedMicros: 0,
      remainingMicros: 1_953_000,
    });
    expect(await ledger.reserve({ reservationId: 'res-2', assignmentId: 'asg-1', taskId: 'task-2', reservedMicros: 1_500_000 })).toBe(true);
  });

  it('keeps unconfirmed holds counted across worker restart and requires exact assignmentId + reservationId to clear', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-ledger-restart-'));
    const filePath = join(tempDir, 'image-reservations.json');

    // First worker process holds $1.50 and shuts down without settling.
    const first = await openTracked(filePath);
    expect(first.health()).toBe('ready');
    expect((await first.checkOrCreateAssignment('asg-restart', 2_000_000)).ok).toBe(true);
    expect(await first.reserve({ reservationId: 'res-open', assignmentId: 'asg-restart', taskId: 'task-1', reservedMicros: 1_500_000 })).toBe(true);
    await first.markAllHeldUnconfirmed();
    await first.close();

    // Second worker process restarts from the same ledger file: hold stays counted as unconfirmed.
    const second = await openTracked(filePath);
    expect(second.health()).toBe('ready');
    expect(second.allUnconfirmed()).toEqual([
      expect.objectContaining({ reservationId: 'res-open', assignmentId: 'asg-restart', reservedMicros: 1_500_000, status: 'unconfirmed' }),
    ]);
    expect(await second.reserve({ reservationId: 'res-next', assignmentId: 'asg-restart', taskId: 'task-2', reservedMicros: 1_500_000 })).toBe(false);

    // Mismatched assignmentId MUST be refused.
    expect(await second.clearUnconfirmed('wrong-asg', 'res-open')).toBe(false);
    expect(second.allUnconfirmed()).toHaveLength(1);

    // Exact assignmentId + reservationId clears the unconfirmed hold.
    expect(await second.clearUnconfirmed('asg-restart', 'res-open')).toBe(true);
    expect(second.allUnconfirmed()).toEqual([]);
    expect(second.assignmentSnapshot('asg-restart').remainingMicros).toBe(2_000_000);

    // Ruling 5: a hold cleared by the person and later receipted is settled at the receipt (clear never erases a real charge).
    const lateSettled = await second.settle('res-open', { chargedMicros: 1_300_000, costStatus: 'actual', estimated: false });
    expect(lateSettled).toMatchObject({ status: 'settled', chargedMicros: 1_300_000, settledAfterClear: true });
    expect(second.assignmentSnapshot('asg-restart')).toMatchObject({
      settledMicros: 1_300_000,
      remainingMicros: 700_000,
    });
    expect(await second.reserve({ reservationId: 'res-next', assignmentId: 'asg-restart', taskId: 'task-2', reservedMicros: 1_500_000 })).toBe(false);
  });

  it('Ruling 1: fails closed on truncated, field-missing, unknown-version, and missing-but-expected ledgers until explicit reset', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-ledger-corrupt-'));
    const filePath = join(tempDir, 'image-reservations.json');

    // First-ever run creates marker and starts at zero.
    const initial = await openTracked(filePath);
    expect(initial.health()).toBe('ready');
    await access(`${filePath}.initialized`);
    await initial.checkOrCreateAssignment('asg-1', 2_000_000);
    expect(await initial.reserve({ reservationId: 'res-1', assignmentId: 'asg-1', taskId: 't-1', reservedMicros: 1_500_000 })).toBe(true);
    await initial.settle('res-1', { chargedMicros: 1_300_000, costStatus: 'actual', estimated: false });
    const intactRaw = await readFile(filePath, 'utf8');
    await initial.close();

    // Case A: Truncated JSON
    await writeFile(filePath, intactRaw.slice(0, Math.floor(intactRaw.length / 2)), 'utf8');
    const truncated = await openTracked(filePath);
    expect(truncated.health()).toBe('unreadable');
    expect(truncated.healthMessage()).toBe(SPEND_LEDGER_UNREADABLE_MESSAGE);
    expect(await truncated.reserve({ reservationId: 'res-2', assignmentId: 'asg-1', taskId: 't-2', reservedMicros: 1_500_000 })).toBe(false);
    // Must not move or alter the unreadable file on its own.
    expect(await readFile(filePath, 'utf8')).toBe(intactRaw.slice(0, Math.floor(intactRaw.length / 2)));
    await truncated.close();

    // Case B: Missing required field (chargedMicros) on settled record
    const parsed = JSON.parse(intactRaw) as { version: number; assignments: unknown[]; records: Record<string, unknown>[] };
    delete parsed.records[0]!.chargedMicros;
    await writeFile(filePath, JSON.stringify(parsed), 'utf8');
    const missingField = await openTracked(filePath);
    expect(missingField.health()).toBe('unreadable');
    expect(await missingField.reserve({ reservationId: 'res-3', assignmentId: 'asg-1', taskId: 't-3', reservedMicros: 1_500_000 })).toBe(false);
    await missingField.close();

    // Case C: Unknown version
    const wrongVersion = JSON.parse(intactRaw) as { version: number };
    wrongVersion.version = 99;
    await writeFile(filePath, JSON.stringify(wrongVersion), 'utf8');
    const badVersion = await openTracked(filePath);
    expect(badVersion.health()).toBe('unreadable');
    expect(await badVersion.reserve({ reservationId: 'res-4', assignmentId: 'asg-1', taskId: 't-4', reservedMicros: 1_500_000 })).toBe(false);

    // Explicit reset renames the unreadable file aside (kept!), sets priorSpendUnknown, and re-enables the ledger.
    const reset = await badVersion.resetUnreadable();
    expect(reset.ok).toBe(true);
    expect(reset.priorSpendUnknown).toBe(true);
    expect(reset.archivedPath).toBeTruthy();
    const filesAfterReset = await readdir(tempDir);
    expect(filesAfterReset.some(name => name.includes('.unreadable-'))).toBe(true);
    expect(badVersion.health()).toBe('ready');
    expect(badVersion.priorSpendUnknown()).toBe(true);
    await badVersion.close();

    // Case D: Missing-but-expected (ledger deleted while .initialized marker exists)
    await unlink(filePath);
    const missingFile = await openTracked(filePath);
    expect(missingFile.health()).toBe('unreadable');
    expect(await missingFile.reserve({ reservationId: 'res-5', assignmentId: 'asg-1', taskId: 't-5', reservedMicros: 1_500_000 })).toBe(false);
    await missingFile.close();

    // Case E: Released record carrying a charge -> unreadable (fail closed).
    const releasedWithCharge = JSON.parse(intactRaw) as { version: number; assignments: unknown[]; records: Record<string, unknown>[] };
    releasedWithCharge.records[0]!.status = 'released';
    await writeFile(filePath, JSON.stringify(releasedWithCharge), 'utf8');
    const badReleased = await openTracked(filePath);
    expect(badReleased.health()).toBe('unreadable');
    expect(await badReleased.reserve({ reservationId: 'res-6', assignmentId: 'asg-1', taskId: 't-6', reservedMicros: 1_500_000 })).toBe(false);
    await badReleased.close();

    // Case F: Settled record missing costStatus -> unreadable (fail closed).
    const settledMissingCostStatus = JSON.parse(intactRaw) as { version: number; assignments: unknown[]; records: Record<string, unknown>[] };
    delete settledMissingCostStatus.records[0]!.costStatus;
    await writeFile(filePath, JSON.stringify(settledMissingCostStatus), 'utf8');
    const badSettled = await openTracked(filePath);
    expect(badSettled.health()).toBe('unreadable');
    expect(await badSettled.reserve({ reservationId: 'res-7', assignmentId: 'asg-1', taskId: 't-7', reservedMicros: 1_500_000 })).toBe(false);
    await badSettled.close();

    // Case G: Record naming an assignmentId absent from assignments -> unreadable (fail closed).
    const orphanAssignment = JSON.parse(intactRaw) as { version: number; assignments: unknown[]; records: Record<string, unknown>[] };
    orphanAssignment.records[0]!.assignmentId = 'asg-missing';
    await writeFile(filePath, JSON.stringify(orphanAssignment), 'utf8');
    const badAssignment = await openTracked(filePath);
    expect(badAssignment.health()).toBe('unreadable');
    expect(await badAssignment.reserve({ reservationId: 'res-8', assignmentId: 'asg-1', taskId: 't-8', reservedMicros: 1_500_000 })).toBe(false);
    await badAssignment.close();
  });

  it('Ruling 2: enforces one writer via a kernel-owned loopback listener, writes no lock file, and cleans up leftover lock files', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-ledger-lock-'));
    const filePath = join(tempDir, 'image-reservations.json');

    const realPath = await resolveSpendLedgerRealPath(filePath);
    const port = deriveSpendLedgerLockPort(realPath);
    expect(port).toBeGreaterThanOrEqual(49_152);
    expect(port).toBeLessThanOrEqual(65_535);
    expect(deriveSpendLedgerLockPort(realPath)).toBe(port);

    // Plant an empty leftover lock file and a leftover .recover file from the old scheme.
    await writeFile(`${filePath}.lock`, '', 'utf8');
    await writeFile(`${filePath}.lock.recover`, '{}', 'utf8');

    const writer1 = await openTracked(filePath);
    expect(writer1.health()).toBe('ready');
    // Leftover lock files were ignored and removed; no lock file exists under the new scheme.
    const filesAfterOpen = await readdir(tempDir);
    expect(filesAfterOpen.some(name => name.endsWith('.lock') || name.endsWith('.lock.recover'))).toBe(false);
    await writer1.checkOrCreateAssignment('asg-lock', 2_000_000);

    // Second worker on the same ledger path MUST open locked with the exact message and refuse paid calls.
    const writer2 = await openTracked(filePath);
    expect(writer2.health()).toBe('locked');
    expect(writer2.healthMessage()).toBe('Another image engine is using this spending record.');
    expect(writer2.healthMessage()).toBe(SPEND_LEDGER_LOCKED_MESSAGE);
    expect(await writer2.reserve({ reservationId: 'res-w2', assignmentId: 'asg-lock', taskId: 't-2', reservedMicros: 1_500_000 })).toBe(false);
    expect(await writer1.reserve({ reservationId: 'res-w1', assignmentId: 'asg-lock', taskId: 't-1', reservedMicros: 1_500_000 })).toBe(true);

    // Closing writer1 releases the loopback port; writer2 stays locked until explicit retryLock().
    await writer1.close();
    expect(writer2.health()).toBe('locked');
    expect(await writer2.retryLock()).toBe('ready');
    expect(writer2.health()).toBe('ready');
    expect(writer2.allUnconfirmed()).toEqual([expect.objectContaining({ reservationId: 'res-w1' })]);
    await writer2.close();
  });

  it('refuses and never touches the ledger when a foreign program holds the derived loopback port', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-ledger-foreign-port-'));
    const filePath = join(tempDir, 'image-reservations.json');
    const realPath = await resolveSpendLedgerRealPath(filePath);
    const port = deriveSpendLedgerLockPort(realPath);

    // Bind a foreign listener on the exact derived port.
    const foreign = createServer();
    openServers.push(foreign);
    await new Promise<void>((resolveListen, rejectListen) => {
      foreign.once('error', rejectListen);
      foreign.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
        foreign.off('error', rejectListen);
        resolveListen();
      });
    });

    const locked = await openTracked(filePath);
    expect(locked.health()).toBe('locked');
    expect(locked.healthMessage()).toBe('Another image engine is using this spending record.');
    expect(await locked.checkOrCreateAssignment('asg-foreign', 2_000_000)).toMatchObject({ ok: false, reason: 'ledger-locked' });
    expect(await locked.reserve({ reservationId: 'res-f1', assignmentId: 'asg-foreign', taskId: 't-1', reservedMicros: 1_500_000 })).toBe(false);
    // Must not have created the ledger file or initialization marker while locked.
    expect(await readdir(tempDir)).toEqual([]);
  });

  it('Ruling 3: checks admission at dispatch time against assignment totals including overages and releases queued options that no longer fit', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.setSpendCaps({ sessionMicros: 7_000_000, dailyMicros: 7_000_000 });
    await ledger.checkOrCreateAssignment('asg-over-queue', 6_000_000);
    expect(await ledger.reserve({ reservationId: 'res-run', assignmentId: 'asg-over-queue', taskId: 't-1', reservedMicros: 1_500_000 })).toBe(true);
    expect(await ledger.admitForDispatch('res-run')).toBe(true);
    expect(await ledger.reserveMany('asg-over-queue', 't-2', [
      { reservationId: 'opt-1', reservedMicros: 1_500_000 },
      { reservationId: 'opt-2', reservedMicros: 1_500_000 },
      { reservationId: 'opt-3', reservedMicros: 1_500_000 },
    ])).toBe(true);

    // Running call settles with overage: $2.100001 settled + $4.50 held = $6.600001 > $6.00.
    await ledger.settle('res-run', { chargedMicros: 2_100_001, costStatus: 'actual', estimated: false });

    // Option 1 no longer fits ($6.600001 > $6.00) -> refused and released as notSent!
    expect(await ledger.admitForDispatch('opt-1')).toBe(false);
    expect(ledger.get('opt-1')?.status).toBe('released');

    // Now $2.100001 + $3.00 = $5.100001 <= $6.00 -> options 2 and 3 fit and dispatch.
    expect(await ledger.admitForDispatch('opt-2')).toBe(true);
    expect(await ledger.admitForDispatch('opt-3')).toBe(true);
    expect(ledger.assignmentSnapshot('asg-over-queue')).toMatchObject({
      settledMicros: 2_100_001,
      heldMicros: 3_000_000,
      remainingMicros: 899_999,
    });
  });

  it('Ruling 5: settlement is write-once per hold id, records conflicts keeping the larger amount, and counts unmatched receipts', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-wonce', 2_000_000);
    expect(await ledger.reserve({ reservationId: 'res-1', assignmentId: 'asg-wonce', taskId: 't-1', reservedMicros: 1_500_000 })).toBe(true);

    const first = await ledger.settle('res-1', { chargedMicros: 1_300_000, costStatus: 'actual', estimated: false });
    expect(first).toMatchObject({ chargedMicros: 1_300_000 });

    // Identical duplicate is a no-op (no conflict recorded).
    const dup = await ledger.settle('res-1', { chargedMicros: 1_300_000, costStatus: 'actual', estimated: false });
    expect(dup?.conflictCount).toBeUndefined();
    expect(dup?.chargedMicros).toBe(1_300_000);

    // Different smaller receipt records a conflict and keeps $1.30 unchanged forever (does not reopen $1.50 hold!).
    const smaller = await ledger.settle('res-1', { chargedMicros: 47_000, costStatus: 'actual', estimated: false });
    expect(smaller).toMatchObject({ chargedMicros: 1_300_000, conflictCount: 1 });
    expect(smaller?.conflicts).toHaveLength(1);
    expect(smaller?.conflicts?.[0]).toMatchObject({ chargedMicros: 47_000 });
    expect(await ledger.reserve({ reservationId: 'res-2', assignmentId: 'asg-wonce', taskId: 't-2', reservedMicros: 1_500_000 })).toBe(false);

    // Different larger receipt ($1.75) appends to conflicts WITHOUT overwriting the first receipt ($1.30);
    // the amount that counts against the balance is the maximum ($1.75), derived on read.
    const larger = await ledger.settle('res-1', { chargedMicros: 1_750_000, costStatus: 'upper-bound', estimated: true });
    expect(larger).toMatchObject({ chargedMicros: 1_300_000, costStatus: 'actual', estimated: false, conflictCount: 2 });
    expect(larger?.conflicts).toHaveLength(2);
    expect(larger?.conflicts?.[1]).toMatchObject({ chargedMicros: 1_750_000, costStatus: 'upper-bound', estimated: true });
    expect(ledger.assignmentSnapshot('asg-wonce')).toMatchObject({
      settledMicros: 1_750_000,
      remainingMicros: 250_000,
    });

    // Identical replay of the original $1.30 or any already-recorded conflict ($0.047, $1.75) is a no-op!
    const replayOriginal = await ledger.settle('res-1', { chargedMicros: 1_300_000, costStatus: 'actual', estimated: false });
    expect(replayOriginal?.conflictCount).toBe(2);
    expect(replayOriginal?.conflicts).toHaveLength(2);
    const replaySmaller = await ledger.settle('res-1', { chargedMicros: 47_000, costStatus: 'actual', estimated: false });
    expect(replaySmaller?.conflictCount).toBe(2);
    expect(replaySmaller?.conflicts).toHaveLength(2);
    const replayLarger = await ledger.settle('res-1', { chargedMicros: 1_750_000, costStatus: 'upper-bound', estimated: true });
    expect(replayLarger?.conflictCount).toBe(2);
    expect(replayLarger?.conflicts).toHaveLength(2);

    // Receipt for an unknown id is recorded under unmatched and counted against the allowance.
    await ledger.settle('res-unknown-999', { chargedMicros: 250_000, costStatus: 'actual', estimated: false }, 'asg-wonce');
    const snap = ledger.assignmentSnapshot('asg-wonce');
    expect(snap.unmatchedMicros).toBe(250_000);
    expect(snap.unmatched).toHaveLength(1);
    expect(snap.remainingMicros).toBe(2_000_000 - 1_750_000 - 250_000);
  });

  it('Ruling 6: lowering allowance takes effect immediately even below held, and malformed settle charges are refused', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-allow', 4_000_000);
    expect(await ledger.reserve({ reservationId: 'res-1', assignmentId: 'asg-allow', taskId: 't-1', reservedMicros: 1_500_000 })).toBe(true);

    // Lower allowance to $1.00 while $1.50 is held -> remaining immediately becomes 0, nothing new admitted.
    const lowered = await ledger.setAllowance('asg-allow', 1_000_000);
    expect(lowered).toMatchObject({ allowanceMicros: 1_000_000, heldMicros: 1_500_000, remainingMicros: 0 });
    expect(await ledger.reserve({ reservationId: 'res-2', assignmentId: 'asg-allow', taskId: 't-2', reservedMicros: 1_500_000 })).toBe(false);
    // Undispatched held call also fails dispatch-time admission after allowance was lowered below it!
    expect(await ledger.admitForDispatch('res-1')).toBe(false);
    expect(ledger.get('res-1')?.status).toBe('released');

    // Defensive check: negative, NaN, Infinity, non-integer, and over-cap charges never corrupt the ledger.
    expect(await ledger.setAllowance('asg-allow', 2_000_000)).toMatchObject({ allowanceMicros: 2_000_000 });
    expect(await ledger.reserve({ reservationId: 'res-3', assignmentId: 'asg-allow', taskId: 't-3', reservedMicros: 1_500_000 })).toBe(true);
    for (const bad of [-1_000_000, Number.NaN, Number.POSITIVE_INFINITY, 47_000.5, MAX_SANE_IMAGE_CHARGE_MICROS + 1]) {
      expect(await ledger.settle('res-3', { chargedMicros: bad, costStatus: 'actual', estimated: false })).toBeNull();
    }
    expect(ledger.assignmentSnapshot('asg-allow')).toMatchObject({ settledMicros: 0, heldMicros: 1_500_000, remainingMicros: 500_000 });
  });

  it('migrates v1 active holds on disk to unconfirmed on startup rather than silently releasing them', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-ledger-v1-'));
    const filePath = join(tempDir, 'image-reservations.json');
    await writeFile(filePath, JSON.stringify({
      version: 1,
      active: [{ reservationId: 'res-v1', taskId: 'task-crashed', reservedMicros: 1_500_000, heldAt: 1_700_000_000_000 }],
    }), 'utf8');

    const ledger = await openTracked(filePath);
    expect(ledger.allUnconfirmed()).toEqual([
      expect.objectContaining({ reservationId: 'res-v1', taskId: 'task-crashed', reservedMicros: 1_500_000, status: 'unconfirmed' }),
    ]);
    const persisted = JSON.parse(await readFile(filePath, 'utf8')) as { version: number; records: readonly { status: string }[] };
    expect(persisted.version).toBe(2);
    expect(persisted.records[0]?.status).toBe('unconfirmed');
  });

  it('records receipts larger than their hold in full with overageMicros', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('asg-over', 2_000_000);
    expect(await ledger.reserve({ reservationId: 'res-over', assignmentId: 'asg-over', taskId: 'task-1', reservedMicros: 1_500_000 })).toBe(true);
    const settled = await ledger.settle('res-over', { chargedMicros: 2_100_000, costStatus: 'actual', estimated: false });
    expect(settled).toMatchObject({ chargedMicros: 2_100_000, overageMicros: 600_000 });
    expect(ledger.assignmentSnapshot('asg-over')).toMatchObject({
      settledMicros: 2_100_000,
      remainingMicros: 0,
    });
  });
});

describe('shared image and model allowance', () => {
  it('reopens a shared disk allowance only when the last temporary block is proven unsent', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-shared-spend-'));
    const ledger = await openTracked(join(tempDir, 'ledger.json'));
    const assignmentId = 'batch';
    const { signal } = new AbortController();
    const reserve = (id: string) => ledger.reserveAssignmentCall('image', {
      assignmentId, reservationId: id, taskId: id, reservedMicros: 100_000,
    }, signal);
    await ledger.checkOrCreateAssignment(assignmentId, 300_000, { modelMicros: 0, totalMicros: 300_000 });
    expect(await reserve('a')).toBe(true);
    expect(await reserve('b')).toBe(true);
    await ledger.markUnconfirmed('a');
    await ledger.markUnconfirmed('b');
    expect(await ledger.release('a', 'notSent')).toBe(true);
    expect(await reserve('c')).toBe(false);
    expect(await ledger.release('b', 'notSent')).toBe(true);
    expect(await reserve('c')).toBe(true);
    expect(await reserve('d')).toBe(true);
    await ledger.markUnconfirmed('c');
    await ledger.markUnconfirmed('d');
    await ledger.settle('c', { chargedMicros: 1, costStatus: 'reported', estimated: false });
    expect(await ledger.release('d', 'notSent')).toBe(true);
    expect(await reserve('e')).toBe(false);
  });

  it('atomically charges both categories against one total and wakes an image only after settlement', async () => {
    const ledger = createInMemoryImageReservationLedger();
    const { signal } = new AbortController();
    const assignmentId = 'batch';
    const record = (reservationId: string, reservedMicros: number) => ({ reservationId, assignmentId, taskId: reservationId, reservedMicros });
    expect((await ledger.checkOrCreateAssignment(assignmentId, 400_000, { modelMicros: 400_000, totalMicros: 500_000 })).ok).toBe(true);
    expect(await ledger.reserveAssignmentCall('model', record('plan-a', 200_000), signal)).toBe(true);
    expect(await ledger.reserveAssignmentCall('model', record('plan-b', 200_000), signal)).toBe(true);
    expect(await ledger.admitForDispatch('plan-a')).toBe(true);
    const image = ledger.reserveAssignmentCall('image', record('image', 200_000), signal);
    const abort = new AbortController();
    const cancelled = ledger.reserveAssignmentCall('image', record('cancelled', 300_000), abort.signal);
    abort.abort();
    expect(await cancelled).toBe(false);
    expect(ledger.assignmentSnapshot(assignmentId)).toMatchObject({ heldMicros: 400_000, remainingMicros: 100_000 });
    await ledger.settle('plan-a', { chargedMicros: 100_000, costStatus: 'reported', estimated: false });
    expect(await image).toBe(true);
    expect(ledger.taskCostMicros('plan-b')).toBe(0);
    expect(ledger.taskCostMicros('image')).toBe(200_000);
    const dispatch = ledger.watchAssignmentDispatch(assignmentId, signal);
    expect(dispatch.signal.aborted).toBe(false);
    expect(await ledger.markUnconfirmed('plan-b')).toBe(true);
    expect(dispatch.signal.aborted).toBe(true);
    dispatch.release();
    await ledger.settle('plan-b', { chargedMicros: 0, costStatus: 'reported', estimated: false });
    expect(ledger.assignmentSnapshot(assignmentId).blocked).toBe(true);
    expect(await ledger.admitForDispatch('image')).toBe(false);
    expect(await ledger.setAllowance(assignmentId, 900_000)).toBeNull();
  });

  it('restores persisted model holds without reinterpreting them as image spend', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-shared-spend-'));
    const file = join(tempDir, 'ledger.json');
    const ledger = await openTracked(file);
    const limits = { modelMicros: 400_000, totalMicros: 500_000 };
    await ledger.checkOrCreateAssignment('batch', 200_000, limits);
    const { signal } = new AbortController();
    const record = { reservationId: 'plan', assignmentId: 'batch', taskId: 'photo', reservedMicros: 200_000 };
    expect(await ledger.reserveAssignmentCall('model', record, signal)).toBe(true);
    expect(await ledger.admitForDispatch('plan')).toBe(true);
    await ledger.close();
    const reopened = await openTracked(file);
    expect(reopened.health()).toBe('ready');
    expect(reopened.assignmentSnapshot('batch')).toMatchObject({
      blocked: true, allowanceMicros: 500_000, unconfirmedMicros: 200_000, remainingModelMicros: 200_000, remainingImageMicros: 200_000,
    });
    expect(reopened.taskCostMicros('photo')).toBe(0);
    expect(await reopened.reserveAssignmentCall('model', { ...record, reservationId: 'another' }, signal)).toBe(false);
  });
});
