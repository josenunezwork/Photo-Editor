import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createInMemoryImageReservationLedger, openImageReservationLedger } from './imageReservationLedger';

let tempDir: string | null = null;

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe('ImageReservationLedger (Rulings 1, 2, 3)', () => {
  it('enforces allowance - settled - held - unconfirmed per assignment and never inflates allowance on continuation', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.ensureAssignment('asg-1', 2_000_000);
    // Attempting to raise allowance on continuation must be ignored.
    await ledger.ensureAssignment('asg-1', 10_000_000);
    expect(ledger.assignmentSnapshot('asg-1').allowanceMicros).toBe(2_000_000);

    // Hold $1.50 for task 1
    expect(await ledger.reserve({ reservationId: 'res-1', assignmentId: 'asg-1', taskId: 'task-1', reservedMicros: 1_500_000 })).toBe(true);
    expect(ledger.assignmentSnapshot('asg-1')).toMatchObject({
      allowanceMicros: 2_000_000,
      settledMicros: 0,
      heldMicros: 1_500_000,
      unconfirmedMicros: 0,
      remainingMicros: 500_000,
    });

    // While res-1 is open, a second $1.50 hold on task-2 under the SAME assignment MUST be refused!
    expect(await ledger.reserve({ reservationId: 'res-2', assignmentId: 'asg-1', taskId: 'task-2', reservedMicros: 1_500_000 })).toBe(false);

    // Even if res-1 becomes unconfirmed, the $1.50 stays counted and blocks task-2!
    expect(await ledger.markUnconfirmed('res-1')).toBe(true);
    expect(ledger.assignmentSnapshot('asg-1')).toMatchObject({
      settledMicros: 0,
      heldMicros: 0,
      unconfirmedMicros: 1_500_000,
      remainingMicros: 500_000,
    });
    expect(await ledger.reserve({ reservationId: 'res-2', assignmentId: 'asg-1', taskId: 'task-2', reservedMicros: 1_500_000 })).toBe(false);

    // A late receipt settles an unconfirmed hold at actual usage ($0.047) and frees the remainder!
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

  it('keeps unconfirmed holds counted across worker restart and only clears them on explicit person click', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-ledger-restart-'));
    const filePath = join(tempDir, 'image-reservations.json');

    // First worker process holds $1.50 and crashes / shuts down without settling.
    const first = await openImageReservationLedger(filePath);
    await first.ensureAssignment('asg-restart', 2_000_000);
    expect(await first.reserve({ reservationId: 'res-open', assignmentId: 'asg-restart', taskId: 'task-1', reservedMicros: 1_500_000 })).toBe(true);
    await first.markAllHeldUnconfirmed();

    // Second worker process restarts from the same ledger file: hold MUST stay counted as unconfirmed!
    const second = await openImageReservationLedger(filePath);
    expect(second.allUnconfirmed()).toEqual([
      expect.objectContaining({ reservationId: 'res-open', assignmentId: 'asg-restart', reservedMicros: 1_500_000, status: 'unconfirmed' }),
    ]);
    expect(second.assignmentSnapshot('asg-restart')).toMatchObject({
      allowanceMicros: 2_000_000,
      settledMicros: 0,
      heldMicros: 0,
      unconfirmedMicros: 1_500_000,
      remainingMicros: 500_000,
    });
    expect(await second.reserve({ reservationId: 'res-next', assignmentId: 'asg-restart', taskId: 'task-2', reservedMicros: 1_500_000 })).toBe(false);

    // Explicit person click clears ONLY the unconfirmed hold.
    expect(await second.clearUnconfirmed('res-open')).toBe(true);
    expect(second.allUnconfirmed()).toEqual([]);
    expect(second.assignmentSnapshot('asg-restart').remainingMicros).toBe(2_000_000);
    expect(await second.reserve({ reservationId: 'res-next', assignmentId: 'asg-restart', taskId: 'task-2', reservedMicros: 1_500_000 })).toBe(true);
  });

  it('migrates v1 active holds on disk to unconfirmed on startup rather than silently releasing them', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'gimpshop-ledger-v1-'));
    const filePath = join(tempDir, 'image-reservations.json');
    await writeFile(filePath, JSON.stringify({
      version: 1,
      active: [{ reservationId: 'res-v1', taskId: 'task-crashed', reservedMicros: 1_500_000, heldAt: 1_700_000_000_000 }],
    }), 'utf8');

    const ledger = await openImageReservationLedger(filePath);
    expect(ledger.allUnconfirmed()).toEqual([
      expect.objectContaining({ reservationId: 'res-v1', taskId: 'task-crashed', reservedMicros: 1_500_000, status: 'unconfirmed' }),
    ]);
    const persisted = JSON.parse(await readFile(filePath, 'utf8')) as { version: number; records: readonly { status: string }[] };
    expect(persisted.version).toBe(2);
    expect(persisted.records[0]?.status).toBe('unconfirmed');
  });

  it('records receipts larger than their hold in full with overageMicros', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await ledger.ensureAssignment('asg-over', 2_000_000);
    expect(await ledger.reserve({ reservationId: 'res-over', assignmentId: 'asg-over', taskId: 'task-1', reservedMicros: 1_500_000 })).toBe(true);
    const settled = await ledger.settle('res-over', { chargedMicros: 2_100_000, costStatus: 'actual', estimated: false });
    expect(settled).toMatchObject({ chargedMicros: 2_100_000, overageMicros: 600_000 });
    expect(ledger.assignmentSnapshot('asg-over')).toMatchObject({
      settledMicros: 2_100_000,
      remainingMicros: 0,
    });
  });
});
