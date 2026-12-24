import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { access, chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { connect, createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SANE_IMAGE_CHARGE_MICROS,
  SPEND_LEDGER_LOCKED_MESSAGE,
  SPEND_LEDGER_UNREADABLE_MESSAGE,
  isSpendRecordBlockedMessage,
} from '@/lib/automation/generalImage/spendLedgerProtocol';
import {
  acquireLoopbackLock,
  createInMemoryImageReservationLedger,
  deriveSpendLedgerLockPort,
  openImageReservationLedger,
  readSpendLedgerFile,
  resolveSpendLedgerRealPath,
  type ImageReservationLedger,
} from './imageReservationLedger';
import { readSpendRecords, rollingDayMicros, wouldExceedCombinedDailyLimit } from '../spendTotal/read';
import {
  GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS,
  GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
  openAIImageUsage,
  openAIImageActualCost,
  geminiImageActualCost,
  geminiNoImageActualCost,
  geminiImageCostBound,
  geminiImagePublishedPrice,
  geminiTotalsOnlyCost,
  geminiRegional2KCostBound,
  geminiRegionalLowCostBound,
  openAIImageCostBound,
  openAIImageInputTokenBound,
  IMAGE_PRICES,
} from './imagePrices';
import {
  GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS,
  createGeminiFullFrameImageService,
  createGeminiImageService,
  GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS,
  GEMINI_IMAGE_LITE_REVISION_SUFFIX,
  GEMINI_IMAGE_MIN_RESERVATION_MICROS,
  GEMINI_ROUTED_REVISION_SUFFIX,
} from './geminiImageService';
import type { GeneralImageProvider } from '@/lib/automation/generalImage/imageProviderRefusal';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
  type GeneralImageImageReceipt,
  type GeneralImageAsset,
  type GeneralImageTaskView,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import {
  createImageProviderFallback,
  imageProviderDispatchRefusal,
  IMAGE_PROVIDER_COOLDOWN_MS,
} from './imageProviderFallback';
import { ImageServiceFailure, markImageQuotaRefusal, imageFailureForStatus } from './imageServiceFailure';
import * as imagePrices from './imagePrices';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  attachAdapterSettlementEvidence,
  createPaidImageCallRunner,
  resolvePaidImageSettlement,
  splitQuoteMicros,
} from './paidImageCall';
import { createGeneralImageProviderBackend } from './provider';
import {
  GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION,
  GeneralImageImageServiceError,
} from '@/lib/automation/generalImage/errors';
import { createGeneralImageSpendLedger } from '@/automationRuntime/generalImage/generalImageSpendLedger';
import {
  GEMINI_LITE_WHOLE_PHOTO_MIN_HOLD_MICROS,
  GEMINI_WHOLE_PHOTO_MIN_HOLD_MICROS,
  wholePhotoMinimumHoldMicros,
} from '@/automationRuntime/generalImage/imageRouteAvailability';
import jpeg from 'jpeg-js';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './launcherBackend';
import { archivePaidProviderResponse, paidCarrierDiagnostics, withPaidResponseArchive } from './paidResponseArchive';
import { createOpenAIImageService } from './openAIImageService';
import { withImageEscalationAudit } from './imageEscalationReceipt';
import { outgoingPhotoShare, sentPhotoShare } from '@/lib/automation/generalImage/sentPhotoShare';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';
import { GENERAL_IMAGE_SEND_CARD_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';

/** Counts every change to the disk; from number `crashAt` on they all fail, as if the engine had died there. */
const disk = vi.hoisted(() => ({ writes: 0, crashAt: Infinity, noMarkers: false, onLocked: null as null | (() => Promise<void>) }));
vi.mock('node:fs/promises', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const guarded = Object.fromEntries((['writeFile', 'rename', 'symlink', 'mkdir', 'unlink'] as const).map(name => [name, async (...args: never[]) => {
    // Leftover lock files are removed first thing once the lock is held.
    if (name === 'unlink' && String(args[0]).endsWith('.lock') && disk.onLocked) {
      const change = disk.onLocked;
      disk.onLocked = null;
      await change();
    }
    if (disk.noMarkers && name === 'writeFile' && String(args[0]).includes('.initialized.')) throw Object.assign(new Error('no marker'), { code: 'ENOSPC' });
    if (++disk.writes >= disk.crashAt) throw Object.assign(new Error('crashed'), { code: 'EIO' });
    return await (real[name] as (...given: never[]) => Promise<unknown>)(...args);
  }]));
  return { ...real, ...guarded, default: { ...real, ...guarded } };
});

const openLedgers: ImageReservationLedger[] = [];
const openServers: Server[] = [];
const openServices: GeneralImageWorkerService[] = [];
const engines: ChildProcess[] = [];
let tempDir: string | null = null;

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>(resolveClose => (server.listening ? server.close(() => resolveClose()) : resolveClose()));
}

async function startMinimalWorkerService(ledgerPath: string): Promise<{ service: GeneralImageWorkerService; port: number; origin: string; token: string }> {
  // Below the ports macOS and Linux hand out, so no other program is given it while the service waits for the lock.
  let probe: Server | null = null;
  while (!probe) probe = await listenOn(20_000 + Math.floor(Math.random() * 12_000)).catch(() => null);
  const port = (probe.address() as AddressInfo).port;
  await closeServer(probe);
  const origin = 'http://127.0.0.1:38482';
  const token = 'e'.repeat(64);
  const service = createGeneralImageWorkerService({
    backend: {
      status: async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-ledgerlock',
        runtime: 'ready',
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: {
          policyId: 'f'.repeat(64),
          plannerProvider: 'openai',
          plannerAdapterRevision: 'openai-responses-v1',
          routine: { model: 'routine', maxCostMicrosPerCall: 10 },
          repair: { model: 'repair', maxCostMicrosPerCall: 20 },
          critic: { model: 'critic', maxCostMicrosPerCall: 10 },
          'expert-critic': { model: 'expert-critic', maxCostMicrosPerCall: 20 },
          maxRepairCallsPerTask: 8,
          maxConcurrentModelCalls: 4,
          maxInputTokens: 64_000,
          maxOutputTokens: 8_192,
        },
        imageService: null,
      }),
      propose: vi.fn(),
      imageEdit: vi.fn(),
    },
    runner: { available: async () => true, experiment: vi.fn(), cancel: async () => {} },
    origin,
    token,
    port,
    reservationLedgerPath: ledgerPath,
  });
  openServices.push(service);
  await service.listen();
  return { service, port, origin, token };
}

/** Raises caps the way the app does: ask, then send the confirmation back with the same amounts. */
async function raiseSpendCaps(ledger: ImageReservationLedger, caps: Parameters<ImageReservationLedger['setSpendCaps']>[0]): Promise<void> {
  const asked = await ledger.setSpendCaps(caps);
  if (asked?.code !== 'confirmation-required') throw new Error('Expected the raise to need a confirmation.');
  expect(await ledger.setSpendCaps(caps, asked.confirmation)).toBeNull();
}

/** Whether no other program holds a lock port of these records. */
async function lockPortsFree(folder: string, files: readonly string[]): Promise<boolean> {
  const real = await resolveSpendLedgerRealPath(folder);
  const locks = await Promise.all(files.map(file => acquireLoopbackLock(join(real, file))));
  await Promise.all(locks.map(lock => lock && closeServer(lock)));
  return locks.every(lock => lock !== null);
}

/** A temporary folder for these records, skipping any whose lock port some other program holds. */
async function recordFolder(prefix: string, ...files: string[]): Promise<string> {
  for (;;) {
    const folder = await mkdtemp(join(tmpdir(), prefix));
    if (await lockPortsFree(folder, files)) return folder;
    await rm(folder, { recursive: true });
  }
}

async function openTracked(filePath: string): Promise<ImageReservationLedger> {
  const ledger = await openImageReservationLedger(filePath);
  openLedgers.push(ledger);
  return ledger;
}

async function listenOn(port: number): Promise<Server> {
  const server = createServer(socket => { socket.on('error', () => undefined); });
  openServers.push(server);
  server.listen({ host: '127.0.0.1', port, exclusive: true });
  await once(server, 'listening');
  return server;
}

/** Starts a separate process and resolves with its first line of output. */
async function startEngine(args: readonly string[]): Promise<{ child: ChildProcess; state: string }> {
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  engines.push(child);
  const [line] = await once(child.stdout!, 'data') as [Buffer];
  return { child, state: line.toString().trim() };
}

async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
}

/** This version's ledger as a separate process: opens the record, tries one hold, then stays open. */
async function engineScript(folder: string): Promise<string> {
  const outfile = join(folder, 'engine.mjs');
  await build({
    stdin: {
      contents: `import { openImageReservationLedger } from './imageReservationLedger';
        const ledger = await openImageReservationLedger(process.argv[2]);
        await ledger.ensureAssignment('asg', 2_000_000);
        const held = await ledger.reserve({ reservationId: 'r' + process.pid, assignmentId: 'asg', taskId: 't', reservedMicros: 1 });
        process.stdout.write(ledger.health() + ' ' + held + '\\n');
        setInterval(() => {}, 1_000);`,
      resolveDir: resolve('scripts/generalImageWorker'), loader: 'ts',
    },
    outfile, bundle: true, platform: 'node', format: 'esm', alias: { '@': resolve('src') }, logLevel: 'error',
  });
  return outfile;
}

/** The lock as engines before 2026-12-22 take it. Frozen: this must not follow later changes to the ledger. */
const OLDER_ENGINE = `
  const port = 49152 + require('node:crypto').createHash('sha256').update(process.argv[1]).digest().readUInt32BE(0) % 16384;
  const server = require('node:net').createServer(socket => socket.destroy());
  server.once('error', () => { process.stdout.write('locked'); });
  server.listen({ host: '127.0.0.1', port, exclusive: true }, () => { process.stdout.write('ready'); });
  setInterval(() => {}, 1000);`;

afterEach(async () => {
  while (engines.length > 0) await kill(engines.pop()!);
  while (openServices.length > 0) {
    await openServices.pop()?.close();
  }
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
    tempDir = await recordFolder('gimpshop-worker-caps-', 'ledger.json');
    const path = join(tempDir, 'ledger.json');
    const ledger = await openTracked(path);
    await ledger.ensureAssignment('first', 3_000_000);
    const hold = { reservationId: 'a', assignmentId: 'first', taskId: 'first', reservedMicros: 3_000_000 };
    expect(await ledger.reserve(hold)).toBe(true);
    const caps = { sessionMicros: 4_000_000, dailyMicros: 2_000_000 };
    expect(await ledger.setSpendCaps(caps)).toBeNull();
    expect(await ledger.admitForDispatch('a')).toBe(false);
    expect(ledger.get('a')).toMatchObject({ status: 'released' });
    await ledger.close();

    const reopened = await openTracked(path);
    expect(reopened.spendCaps()).toEqual(caps);
    expect(await reopened.reserve({ ...hold, reservationId: 'b' })).toBe(false);
    await raiseSpendCaps(reopened, { ...caps, dailyMicros: 4_000_000 });
    expect(await reopened.reserve({ ...hold, reservationId: 'b' })).toBe(true);
  });

  describe('raising a spend cap', () => {
    const five = { sessionMicros: 5_000_000, dailyMicros: 5_000_000 };
    const twenty = { sessionMicros: 5_000_000, dailyMicros: 20_000_000 };
    const refused = { code: 'confirmation-refused' };
    async function ask(ledger: ImageReservationLedger, caps = twenty): Promise<string> {
      const answer = await ledger.setSpendCaps(caps);
      if (answer?.code !== 'confirmation-required') throw new Error('Expected the raise to need a confirmation.');
      expect(answer).toMatchObject({ from: ledger.spendCaps(), to: caps });
      return answer.confirmation;
    }

    it('changes nothing until confirmed, applies once, and records every step on disk', async () => {
      tempDir = await recordFolder('gimpshop-cap-raise-', 'ledger.json');
      const path = join(tempDir, 'ledger.json');
      const ledger = await openTracked(path);
      const confirmation = await ask(ledger);
      expect(ledger.spendCaps()).toEqual(five);
      expect(await ledger.setSpendCaps(twenty, 'f'.repeat(64))).toEqual(refused);
      expect(ledger.spendCaps()).toEqual(five);
      expect(await ledger.setSpendCaps(twenty, confirmation)).toBeNull();
      expect(ledger.spendCaps()).toEqual(twenty);
      expect(await ledger.setSpendCaps(five)).toBeNull();
      expect(await ledger.setSpendCaps(twenty, confirmation)).toEqual(refused);
      expect(ledger.spendCaps()).toEqual(five);
      const raises = [
        { event: 'requested', from: five, to: twenty }, { event: 'refused', from: five, to: twenty },
        { event: 'confirmed', from: five, to: twenty }, { event: 'refused', from: five, to: twenty },
      ];
      const written = await readFile(path, 'utf8');
      expect(JSON.parse(written).capRaises).toEqual(raises.map(raise => ({ ...raise, at: expect.any(Number) })));
      expect(written).not.toContain(confirmation);
      await ledger.close();
      const reopened = await openTracked(path);
      const next = await ask(reopened);
      expect(JSON.parse(await readFile(path, 'utf8')).capRaises).toHaveLength(5);
      await reopened.close();
      const restarted = await openTracked(path);
      expect(await restarted.setSpendCaps(twenty, next)).toEqual(refused);
      expect(restarted.spendCaps()).toEqual(five);
    });

    it('refuses a confirmation for another amount and spends it', async () => {
      const ledger = createInMemoryImageReservationLedger();
      const confirmation = await ask(ledger);
      expect(await ledger.setSpendCaps({ ...twenty, dailyMicros: 20_000_001 }, confirmation)).toEqual(refused);
      expect(await ledger.setSpendCaps(twenty, confirmation)).toEqual(refused);
      expect(ledger.spendCaps()).toEqual(five);
    });

    it('ends an open confirmation when the caps change or a newer raise is asked for', async () => {
      const ledger = createInMemoryImageReservationLedger();
      const three = { sessionMicros: 3_000_000, dailyMicros: 5_000_000 };
      const beforeLowering = await ask(ledger);
      expect(await ledger.setSpendCaps(three)).toBeNull();
      expect(await ledger.setSpendCaps(twenty, beforeLowering)).toEqual(refused);
      // Back to the first amounts: the old answer must still not count.
      await raiseSpendCaps(ledger, five);
      expect(await ledger.setSpendCaps(twenty, beforeLowering)).toEqual(refused);
      const older = await ask(ledger);
      const newer = await ask(ledger, { ...twenty, dailyMicros: 50_000_000 });
      expect(await ledger.setSpendCaps(twenty, older)).toEqual(refused);
      expect(await ledger.setSpendCaps({ ...twenty, dailyMicros: 50_000_000 }, newer)).toBeNull();
      expect(ledger.spendCaps().dailyMicros).toBe(50_000_000);
    });

    it.each([120_000, -1])('refuses a confirmation once the clock has moved %i ms', async moved => {
      tempDir = await recordFolder('gimpshop-cap-expiry-', 'ledger.json');
      const path = join(tempDir, 'ledger.json');
      const ledger = await openTracked(path);
      const issuedAt = 1_800_000_000_000;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(issuedAt);
      try {
        const confirmation = await ask(ledger);
        clock.mockReturnValue(issuedAt + moved);
        expect(await ledger.setSpendCaps(twenty, confirmation)).toEqual({ code: 'confirmation-expired' });
        clock.mockReturnValue(issuedAt + 1);
        expect(await ledger.setSpendCaps(twenty, confirmation)).toEqual(refused);
      } finally { clock.mockRestore(); }
      expect(ledger.spendCaps()).toEqual(five);
      const raises = JSON.parse(await readFile(path, 'utf8')).capRaises as { event: string }[];
      expect(raises.map(raise => raise.event)).toEqual(['requested', 'expired', 'refused']);
    });

    it('refuses a late confirmation when the wall clock was set back meanwhile', async () => {
      const ledger = createInMemoryImageReservationLedger();
      const wall = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
      const ticks = vi.spyOn(performance, 'now').mockReturnValue(1_000);
      try {
        const confirmation = await ask(ledger);
        wall.mockReturnValue(1_800_000_000_000 + 60_000);
        ticks.mockReturnValue(1_000 + 120_000);
        expect(await ledger.setSpendCaps(twenty, confirmation)).toEqual({ code: 'confirmation-expired' });
      } finally { wall.mockRestore(); ticks.mockRestore(); }
      expect(ledger.spendCaps()).toEqual(five);
    });

    it('never raises a lowered cap when an unreadable ledger is reset', async () => {
      tempDir = await recordFolder('gimpshop-cap-reset-', 'ledger.json');
      const path = join(tempDir, 'ledger.json');
      const lowered = { sessionMicros: 1_000_000, dailyMicros: 5_000_000 };
      const ledger = await openTracked(path);
      await raiseSpendCaps(ledger, twenty);
      expect(await ledger.setSpendCaps({ ...lowered, dailyMicros: 20_000_000 })).toBeNull();
      const raw = await readFile(path, 'utf8');
      await ledger.close();
      // Damaged on disk before a restart: only the text of the file still knows the caps.
      await writeFile(path, raw.slice(0, -1));
      const damaged = await openTracked(path);
      expect(damaged.health()).toBe('unreadable');
      expect((await damaged.resetUnreadable()).ok).toBe(true);
      expect(damaged.spendCaps()).toEqual(lowered);
      // Deleted while the engine runs: only the running engine still knows them.
      await unlink(path);
      expect(await damaged.setSpendCaps(five)).toEqual({ code: 'spend-caps-unavailable' });
      expect((await damaged.resetUnreadable()).ok).toBe(true);
      await damaged.close();
      expect((await openTracked(path)).spendCaps()).toEqual(lowered);
    });

    it('keeps confirmed raises when a looping caller fills the record', async () => {
      tempDir = await recordFolder('gimpshop-cap-bound-', 'ledger.json');
      const path = join(tempDir, 'ledger.json');
      const filler = Array.from({ length: 511 }, (_, at) => ({ at, event: 'requested', from: five, to: twenty }));
      await writeFile(path, JSON.stringify({
        version: 2, assignments: [], records: [], capRaises: [{ at: 0, event: 'confirmed', from: five, to: five }, ...filler],
      }));
      const ledger = await openTracked(path);
      await ask(ledger);
      const raises = JSON.parse(await readFile(path, 'utf8')).capRaises as { at: number; event: string }[];
      expect(raises).toHaveLength(512);
      expect(raises[0]!.event).toBe('confirmed');
      expect(raises[1]!.at).toBe(1);
    });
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
    tempDir = await recordFolder('gimpshop-ledger-restart-', 'image-reservations.json');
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
    tempDir = await recordFolder('gimpshop-ledger-corrupt-', 'image-reservations.json');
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
    tempDir = await recordFolder('gimpshop-ledger-lock-', 'image-reservations.json');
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
    expect(writer2.healthMessage()).toBe('The spending record is in use or its lock port is taken by another program.');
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
    tempDir = await recordFolder('gimpshop-ledger-foreign-port-', 'image-reservations.json');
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
    expect(locked.healthMessage()).toBe('The spending record is in use or its lock port is taken by another program.');
    expect(await locked.checkOrCreateAssignment('asg-foreign', 2_000_000)).toMatchObject({ ok: false, reason: 'ledger-locked' });
    expect(await locked.reserve({ reservationId: 'res-f1', assignmentId: 'asg-foreign', taskId: 't-1', reservedMicros: 1_500_000 })).toBe(false);
    // Must not have created the ledger file or initialization marker while locked.
    expect(await readdir(tempDir)).toEqual([]);
  });

  it('opens once another program that briefly held the lock port has let go of it', async () => {
    tempDir = await recordFolder('gimpshop-ledger-brief-port-', 'image-reservations.json');
    const filePath = join(tempDir, 'image-reservations.json');
    const port = deriveSpendLedgerLockPort(await resolveSpendLedgerRealPath(filePath));

    let foreign = await listenOn(port);
    setTimeout(() => foreign.close(), 200);
    const ledger = await openTracked(filePath);
    expect(ledger.health()).toBe('ready');
    await ledger.close();

    // The same for a turn that finds the record locked, and turns arriving together share the wait.
    foreign = await listenOn(port);
    const waiting = await openTracked(filePath);
    expect(waiting.health()).toBe('locked');
    setTimeout(() => foreign.close(), 200);
    expect(await Promise.all([waiting.retryLock(), waiting.retryLock()])).toEqual(['ready', 'ready']);
  });

  it.runIf(process.platform === 'darwin')('opens while an ordinary outgoing connection uses the lock port', async () => {
    tempDir = await recordFolder('gimpshop-ledger-connection-', 'image-reservations.json');
    const filePath = join(tempDir, 'image-reservations.json');
    const port = deriveSpendLedgerLockPort(await resolveSpendLedgerRealPath(filePath));
    const remote = await listenOn(0);
    const outgoing = connect({ host: '127.0.0.1', port: (remote.address() as AddressInfo).port, localAddress: '127.0.0.1', localPort: port });
    try {
      await once(outgoing, 'connect');
      expect(outgoing.localPort).toBe(port);
      expect((await openTracked(filePath)).health()).toBe('ready');
    } finally {
      outgoing.destroy();
    }
  });

  it('lets exactly one of several engines have the record, and the next one after it is killed', async () => {
    tempDir = await recordFolder('gimpshop-ledger-engines-', 'record/image-reservations.json');
    const script = await engineScript(tempDir);
    const folder = join(tempDir, 'record');
    const alias = join(tempDir, 'alias');
    await mkdir(folder);
    await symlink(folder, alias, 'junction');
    const paths = [folder, alias, folder, alias].map(path => join(path, 'image-reservations.json'));

    const started = await Promise.all(paths.map(path => startEngine([script, path])));
    expect(started.map(engine => engine.state).sort()).toEqual(['locked false', 'locked false', 'locked false', 'ready true']);
    const winner = started.find(engine => engine.state === 'ready true')!;
    const record = JSON.parse(await readFile(paths[0]!, 'utf8')) as { records: { reservationId: string }[] };
    expect(record.records.map(entry => entry.reservationId)).toEqual([`r${String(winner.child.pid)}`]);

    await kill(winner.child);
    expect((await startEngine([script, paths[1]!])).state).toBe('ready true');
    expect((await readdir(folder)).sort()).toEqual(['image-reservations.json', 'image-reservations.json.initialized']);
  }, 20_000);

  it('excludes an older engine whichever starts first', async () => {
    tempDir = await recordFolder('gimpshop-ledger-older-', 'image-reservations.json');
    const script = await engineScript(tempDir);
    const filePath = join(await realpath(tempDir), 'image-reservations.json');

    const older = await startEngine(['-e', OLDER_ENGINE, filePath]);
    expect(older.state).toBe('ready');
    expect((await startEngine([script, filePath])).state).toBe('locked false');
    await kill(older.child);

    expect((await startEngine([script, filePath])).state).toBe('ready true');
    expect((await startEngine(['-e', OLDER_ENGINE, filePath])).state).toBe('locked');
  }, 20_000);

  it('keeps one lock for a record that is itself a symlink', async () => {
    tempDir = await recordFolder('gimpshop-ledger-link-', 'target.json');
    const target = join(tempDir, 'target.json');
    const link = join(tempDir, 'link.json');
    await writeFile(target, JSON.stringify({ version: 2, assignments: [], records: [], unmatched: [] }), 'utf8');
    await symlink(target, link);

    const first = await openTracked(link);
    expect(await first.ensureAssignment('asg', 2_000_000)).toBe(true);
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect((await openTracked(link)).health()).toBe('locked');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('gives the lock back when the record cannot be written', async () => {
    tempDir = await recordFolder('gimpshop-ledger-readonly-', 'image-reservations.json');
    const filePath = join(tempDir, 'image-reservations.json');
    await chmod(tempDir, 0o500);
    await expect(openTracked(filePath)).rejects.toThrow();
    await chmod(tempDir, 0o700);
    expect((await openTracked(filePath)).health()).toBe('ready');
  });

  /**
   * What each state must do. `reads`: what every reader and a new engine say. `lost`: what they say once whatever stood at
   * the path is gone. `reset`: what asking for a new record does; it changes nothing but the entry at the record's own path.
   *
   * record                                   | marker  | reads      | lost       | reset
   * absent                                   | absent  | first run  | first run  | not offered
   * absent                                   | present | unreadable | unreadable | new record, history unknown
   * good, version 1, link to a good one      | any     | its spend  | unreadable | not offered
   * damaged, link to a damaged one, to       | any     | unreadable | unreadable | new record, history unknown
   *   nothing, to a folder, in a circle      |         |            |            |
   * folder, no permission                    | any     | unreadable | unreadable | refused: says what to move
   * inside a lost folder link                | none    | unreadable | (the marker is gone with the folder) | refused: says what to bring back
   * Present is good or damaged alike: only that it exists counts. A crash at any write leaves one of these states.
   */
  describe('every state of the record on disk', () => {
    const lowered = { sessionMicros: 1_000_000, dailyMicros: 2_000_000 };
    const spent = JSON.stringify({
      version: 4, spendCaps: lowered, assignments: [{ assignmentId: 'a', allowanceMicros: 5_000_000 }],
      records: [{ reservationId: 'r', assignmentId: 'a', taskId: 't', reservedMicros: 5_000_000, heldAt: Date.now(), status: 'settled',
        chargedMicros: 5_000_000, costStatus: 'actual', estimated: false, settledAt: Date.now() }],
    });
    const version1 = JSON.stringify({ version: 1, active: [{ reservationId: 'r', taskId: 'a', reservedMicros: 5_000_000, heldAt: 1 }] });
    const posix = process.platform !== 'win32' && process.getuid?.() !== 0;
    type Row = Readonly<{ reads: 'missing' | 'ready' | 'unreadable'; make: (path: string, base: string) => Promise<unknown>; folderLost?: true; blocked?: true }>;
    const rows: Readonly<Record<string, Row>> = {
      absent: { reads: 'missing', make: async () => undefined },
      good: { reads: 'ready', make: path => writeFile(path, spent) },
      'version 1': { reads: 'ready', make: path => writeFile(path, version1) },
      'link to a good one': { reads: 'ready', make: async (path, base) => { await writeFile(join(base, 'kept.json'), spent); await symlink(join(base, 'kept.json'), path); } },
      damaged: { reads: 'unreadable', make: path => writeFile(path, spent.slice(0, -1)) },
      'link to a damaged one': { reads: 'unreadable', make: async (path, base) => { await writeFile(join(base, 'kept.json'), spent.slice(0, -1)); await symlink(join(base, 'kept.json'), path); } },
      folder: { reads: 'unreadable', blocked: true, make: async path => { await mkdir(path); await writeFile(join(path, 'inside.txt'), 'inside'); } },
      'link to a folder': { reads: 'unreadable', make: async (path, base) => { await mkdir(join(base, 'photos')); await writeFile(join(base, 'photos', 'one.txt'), 'one'); await symlink(join(base, 'photos'), path); } },
      'link to its own folder': { reads: 'unreadable', make: path => symlink('.', path) },
      ...(posix ? { 'no permission': { reads: 'unreadable', blocked: true, make: async (path: string) => { await writeFile(path, spent); await chmod(path, 0); } } as const } : {}),
      'lost link': { reads: 'unreadable', make: (path, base) => symlink(join(base, 'gone', 'kept.json'), path) },
      'link in a circle': { reads: 'unreadable', make: path => symlink(path, path) },
      'inside a lost folder link': { reads: 'unreadable', folderLost: true, blocked: true, make: async (path, base) => { await rm(join(path, '..'), { recursive: true }); await symlink(join(base, 'gone'), join(path, '..')); } },
    };
    const markers = { absent: null, good: '{"version":1,"createdAt":1}', damaged: '{"ver' };
    let made = 0;
    const setUp = async (row: Row, marker: string | null) => {
      tempDir ??= await mkdtemp(join(tmpdir(), 'gimpshop-ledger-states-'));
      // Hundreds of records mean hundreds of lock ports: skip a folder whose port some other program holds.
      let base: string;
      do base = join(tempDir, String(made++));
      while (!await lockPortsFree(base, ['state/image-reservations.json', 'kept.json']));
      const state = join(base, 'state');
      await mkdir(state, { recursive: true });
      await writeFile(join(state, 'neighbour.txt'), 'neighbour');
      const path = join(state, 'image-reservations.json');
      await row.make(path, base);
      if (marker !== null) await writeFile(`${path}.initialized`, marker);
      return { state, path };
    };
    /** Everything under a folder by name: a link's target, a file's text. */
    const everything = async (folder: string): Promise<Record<string, string>> => Object.fromEntries((await Promise.all((await readdir(folder)).map(async name => {
      const at = join(folder, name);
      const info = await lstat(at);
      if (info.isSymbolicLink()) return [[at, `-> ${await readlink(at)}`]];
      return info.isDirectory() ? [[at, 'folder'], ...Object.entries(await everything(at))] : [[at, await readFile(at, 'utf8').catch(() => 'closed')]];
    }))).flat() as [string, string][]);
    /** One answer from all three readers, which must agree. */
    const readAll = async (state: string, path: string) => {
      const file = await readSpendLedgerFile(path);
      const records = await readSpendRecords(state, { receipts: false });
      const over = await wouldExceedCombinedDailyLimit(1, state);
      expect(records.unreadable).toBe(file.state === 'unreadable');
      expect(over === null).toBe(file.state === 'unreadable');
      if (file.state !== 'ready') return { state: file.state };
      if (file.priorSpendUnknown) expect(records.problems).toHaveLength(1);
      return { state: file.state, spent: rollingDayMicros(records.calls), unknown: file.priorSpendUnknown };
    };
    const startsNewRecord = async (state: string, path: string, row?: Row, caps?: typeof lowered) => {
      const ledger = await openTracked(path);
      if (ledger.health() === 'unreadable') {
        expect(await ledger.reserve({ reservationId: 'x', assignmentId: 'a', taskId: 't', reservedMicros: 1 })).toBe(false);
        const before = await everything(join(state, '..'));
        const reset = await ledger.resetUnreadable();
        if (row?.blocked) {
          expect(reset.ok).toBe(false);
          expect(isSpendRecordBlockedMessage(reset.blocked!)).toBe(true);
          expect(ledger.healthMessage()).toBe(SPEND_LEDGER_UNREADABLE_MESSAGE);
          expect(reset.blocked).toContain(await realpath(join(state, '..')).then(base => row.folderLost ? `Bring back "${state}"` : `Move "${join(base, 'state', 'image-reservations.json')}"`));
          expect(await everything(join(state, '..'))).toEqual(before);
          await (row.folderLost ? mkdir(join(state, '..', 'gone')) : rename(path, `${path}.moved`));
          expect((await ledger.resetUnreadable()).ok).toBe(true);
          expect(ledger.healthMessage()).toBeNull();
        } else {
          expect(reset).toMatchObject({ ok: true, priorSpendUnknown: true });
          const { [path]: old, ...others } = before;
          const after = await everything(join(state, '..'));
          expect(after).toMatchObject(others);
          expect(reset.archivedPath && after[join(state, reset.archivedPath.split('/').at(-1)!)]).toBe(old);
        }
        expect((await lstat(path)).isFile()).toBe(true);
        expect(await readAll(state, path)).toEqual({ state: 'ready', spent: 0, unknown: true });
        if (caps) expect(ledger.spendCaps()).toEqual(caps);
      }
      expect(ledger.health()).toBe('ready');
      expect(await acquireLoopbackLock(await realpath(path))).toBeNull();
      expect(await ledger.ensureAssignment('after', 100)).toBe(true);
      await ledger.close();
      return ledger;
    };
    afterEach(() => { disk.crashAt = Infinity; disk.noMarkers = false; disk.onLocked = null; });

    it.each(Object.entries(rows).flatMap(([name, row]) => Object.entries(markers)
      .filter(([marker]) => !row.folderLost || marker === 'absent')
      .map(([marker, text]) => [name, marker, row, text] as const)))('record %s, marker %s', async (_name, _marker, row, text) => {
      const reads = row.reads === 'missing' && text !== null ? 'unreadable' : row.reads;
      const lost = reads === 'missing' ? 'missing' : 'unreadable';
      const expected = reads === 'ready' ? { state: 'ready', spent: 5_000_000, unknown: false } : { state: reads };

      // Seen by a reader only, then lost.
      const read = await setUp(row, text);
      expect(await readAll(read.state, read.path)).toEqual(expected);
      if (!row.folderLost) {
        await rm(read.path, { recursive: true, force: true });
        expect(await readAll(read.state, read.path)).toEqual({ state: lost });
      }

      // Seen by an engine only, then lost, then started again.
      const opened = await setUp(row, text);
      const engine = await openTracked(opened.path);
      expect(engine.health()).toBe(reads === 'unreadable' ? 'unreadable' : 'ready');
      expect(engine.priorSpendUnknown()).toBe(false);
      if (reads !== 'unreadable') expect((await engine.resetUnreadable()).ok).toBe(false);
      await engine.close();
      if (!row.folderLost) {
        await rm(opened.path, { recursive: true, force: true });
        expect(await readAll(opened.state, opened.path)).toEqual({ state: 'unreadable' });
        await startsNewRecord(opened.state, opened.path);
      }

      // Started again as it is; the new record is guarded like any other.
      const reset = await setUp(row, text);
      const kept = join(reset.state, '..', 'kept.json');
      if (reads === 'ready' && await lstat(kept).catch(() => null)) {
        // A link's target lost after an engine opened it: unreadable by the link and by its own path.
        const linked = await setUp(row, text);
        await (await openTracked(linked.path)).close();
        await unlink(join(linked.state, '..', 'kept.json'));
        expect(await readAll(linked.state, linked.path)).toEqual({ state: 'unreadable' });
        expect((await readSpendLedgerFile(join(linked.state, '..', 'kept.json'))).state).toBe('unreadable');
        await startsNewRecord(linked.state, linked.path);
      }
      await startsNewRecord(reset.state, reset.path, row);
      expect(await readAll(reset.state, reset.path)).toEqual(reads === 'unreadable' ? { state: 'ready', spent: 0, unknown: true }
        : { state: 'ready', spent: reads === 'ready' ? 5_000_000 : 0, unknown: false });
      await rm(reset.path);
      expect(await readAll(reset.state, reset.path)).toEqual({ state: 'unreadable' });
    });

    it.each(Object.entries(rows).filter(([, row]) => !row.blocked))(
      'a crash at any write while opening or starting again: record %s', async (name, row) => {
        let crashes = 0;
        for (let step = 1; ; step++) {
          const { state, path } = await setUp(row, null);
          disk.writes = 0;
          disk.crashAt = step;
          const engine = await openTracked(path).catch(() => null);
          if (engine?.health() === 'unreadable') await engine.resetUnreadable().catch(() => undefined);
          await engine?.close();
          const crashed = disk.writes >= step;
          disk.crashAt = Infinity;
          const after = await readAll(state, path);
          if (row.reads === 'missing') expect([{ state: 'missing' }, { state: 'ready', spent: 0, unknown: false }]).toContainEqual(after);
          else if (row.reads === 'ready') expect(after).toEqual({ state: 'ready', spent: 5_000_000, unknown: false });
          else expect([{ state: 'unreadable' }, { state: 'ready', spent: 0, unknown: true }]).toContainEqual(after);
          const next = await startsNewRecord(state, path, row, name.includes('damaged') ? lowered : undefined);
          expect(next.priorSpendUnknown()).toBe(row.reads === 'unreadable');
          if (!crashed) break;
          crashes++;
        }
        expect(crashes).toBeGreaterThan(2);
      });

    it('lets one of two engines start again, also when the other opened the record before its link was lost', async () => {
      await Promise.all(['damaged', 'link to a damaged one', 'lost link', 'link to a folder', 'opened before'].map(async name => {
        const { state, path } = await setUp(name === 'opened before' ? rows['link to a good one']! : rows[name]!, null);
        const first = await openTracked(path);
        if (name === 'opened before') {
          await unlink(await realpath(path));
          expect(await first.ensureAssignment('b', 1)).toBe(false);
        } else await first.close();
        const engines = name === 'opened before' ? [first, await openTracked(path)] : [await openTracked(path), await openTracked(path)];
        // Holding the lock as unreadable already keeps the second engine out of a damaged record.
        const started = await Promise.all(engines.map(engine => engine.resetUnreadable()));
        expect(started.filter(result => result.ok)).toHaveLength(1);
        const winner = engines[started.findIndex(result => result.ok)]!;
        const loser = engines.find(engine => engine !== winner)!;
        expect(loser.health()).toBe('locked');
        expect(await winner.ensureAssignment('b', 100)).toBe(true);
        await winner.close();
        expect(await loser.retryLock()).toBe('ready');
        expect(loser.hasAssignment('b')).toBe(true);
        expect((await readAll(state, path)).unknown).toBe(true);
      }));
    });

    /** What changes under an engine that is already open or opening. */
    const raised = spent.replace(JSON.stringify(lowered), JSON.stringify({ sessionMicros: 5_000_000, dailyMicros: 9_000_000 }));
    const moments: Record<string, (path: string, kept: string) => Promise<unknown>> = {
      'the record and its marker go, then a crash': async path => {
        const engine = await openTracked(path);
        await Promise.all([rm(path), rm(`${path}.initialized`)]);
        disk.writes = 0;
        disk.crashAt = 5;
        await expect(engine.resetUnreadable()).rejects.toThrow('crashed');
        disk.crashAt = Infinity;
        expect((await readSpendLedgerFile(path)).state).toBe('unreadable');
      },
      'a readable record appears: its spending stays and no limit rises': async path => {
        await writeFile(path, spent);
        const engine = await openTracked(path);
        await writeFile(path, '{');
        expect(await engine.ensureAssignment('b', 1)).toBe(false);
        await writeFile(path, raised);
        expect((await engine.resetUnreadable()).ok).toBe(true);
        expect(engine.spendCaps()).toEqual(lowered);
        expect(engine.taskCostMicros('t')).toBe(5_000_000);
        expect(engine.priorSpendUnknown()).toBe(true);
      },
      'the engine closes while a reset waits': async path => {
        const engine = await openTracked(path);
        const [reset] = await Promise.all([engine.resetUnreadable(), engine.close()]);
        expect(reset.ok).toBe(false);
        expect(await readFile(path, 'utf8')).toBe(spent.slice(0, -1));
      },
      'the engine closes while a reset writes': async path => {
        const engine = await openTracked(path);
        disk.writes = 0;
        const reset = engine.resetUnreadable();
        await vi.waitFor(() => { expect(disk.writes).toBeGreaterThan(0); }, { interval: 0 });
        await engine.close();
        const atClose = disk.writes;
        expect((await reset).ok).toBe(true);
        expect(disk.writes).toBe(atClose);
        expect(await readSpendLedgerFile(path)).toMatchObject({ state: 'ready', priorSpendUnknown: true });
      },
      'a link loses its target while an engine waits for the lock': async (path, kept) => {
        await rm(path);
        await writeFile(kept, spent);
        await symlink(kept, path);
        const holder = (await acquireLoopbackLock(await realpath(kept)))!;
        const opening = openTracked(path);
        await new Promise(resume => { setTimeout(resume, 60); });
        await unlink(kept);
        await closeServer(holder);
        expect((await opening).health()).toBe('unreadable');
        await unlink(path);
        expect((await readSpendLedgerFile(path)).state).toBe('unreadable');
      },
      'the marker cannot be written: nothing opens for spending and the old record stays': async path => {
        const engine = await openTracked(path);
        await rm(`${path}.initialized`);
        disk.noMarkers = true;
        await expect(engine.resetUnreadable()).rejects.toThrow('no marker');
        expect(engine.health()).toBe('unreadable');
        expect(await readdir(join(path, '..'))).toEqual(['image-reservations.json', 'neighbour.txt']);
        await engine.close();
        for (const old of [spent.slice(0, -1), spent, version1, null]) {
          await (old === null ? rm(path) : writeFile(path, old));
          // A damaged record is only refused, so the engine may start without the marker.
          if (old === spent.slice(0, -1)) expect((await openTracked(path)).health()).toBe('unreadable');
          else await expect(openTracked(path)).rejects.toThrow('no marker');
          if (old === null) expect(await readSpendLedgerFile(path)).toMatchObject({ state: 'ready', calls: [] });
          else expect(await readFile(path, 'utf8')).toBe(old);
          await Promise.all(openLedgers.map(ledger => ledger.close()));
        }
        disk.noMarkers = false;
        const next = await openTracked(path);
        await access(`${path}.initialized`);
        disk.noMarkers = true;
        await rm(`${path}.initialized`);
        expect(await next.ensureAssignment('b', 1)).toBe(false);
      },
      'a link loses its target as the wait for the lock ends': async (path, kept) => {
        const clock = performance.now.bind(performance);
        for (const released of [true, false]) {
          await Promise.all([rm(path, { force: true }), rm(`${path}.initialized`, { force: true })]);
          await writeFile(kept, spent);
          await symlink(kept, path);
          const holder = (await acquireLoopbackLock(await realpath(kept)))!;
          let late = 0;
          const time = vi.spyOn(performance, 'now').mockImplementation(() => clock() + late);
          try {
            const opening = openTracked(path);
            await new Promise(resume => { setTimeout(resume, 60); });
            await unlink(kept);
            if (released) await closeServer(holder);
            late = 2_000;
            expect((await opening).health()).toBe('unreadable');
          } finally { time.mockRestore(); await closeServer(holder); }
          await unlink(path);
          expect((await readSpendLedgerFile(path)).state).toBe('unreadable');
        }
      },
      'the path leads elsewhere once the lock is held: the locked record is not written over': async (path, kept) => {
        const other = `${kept}.other`;
        const empty = JSON.stringify({ version: 1, active: [] });
        await writeFile(other, empty);
        for (const to of [null, other]) {
          await Promise.all([rm(path, { force: true }), rm(`${path}.initialized`, { force: true })]);
          await writeFile(kept, spent);
          await symlink(kept, path);
          disk.onLocked = async () => { await unlink(path); if (to) await symlink(to, path); };
          const engine = await openTracked(path);
          expect(disk.onLocked).toBeNull();
          expect(engine.health()).toBe('unreadable');
          expect(await readFile(other, 'utf8')).toBe(empty);
          expect(await readFile(kept, 'utf8')).toBe(spent);
          await engine.close();
        }
      },
      'the record goes while an engine waits for the lock': async (path, kept) => {
        const clock = performance.now.bind(performance);
        for (const linked of [false, true]) {
          await Promise.all([rm(path, { force: true }), rm(`${path}.initialized`, { force: true })]);
          await writeFile(linked ? kept : path, version1);
          if (linked) await symlink(kept, path);
          const holder = (await acquireLoopbackLock(await realpath(path)))!;
          let late = 0;
          const time = vi.spyOn(performance, 'now').mockImplementation(() => clock() + late);
          let engine: ImageReservationLedger;
          try {
            const opening = openTracked(path);
            await new Promise(resume => { setTimeout(resume, 60); });
            await unlink(path);
            late = 2_000;
            engine = await opening;
          } finally { time.mockRestore(); await closeServer(holder); }
          expect(engine.health()).toBe('locked');
          expect(await engine.retryLock()).toBe('unreadable');
          await engine.close();
        }
      },
      'a lost target comes back after another engine started again': async (path, kept) => {
        await rm(path);
        await writeFile(kept, JSON.stringify({ version: 2, assignments: [], records: [] }));
        await symlink(kept, path);
        const first = await openTracked(path);
        await rename(kept, `${kept}.away`);
        const second = await openTracked(path);
        expect((await second.resetUnreadable()).ok).toBe(true);
        await rename(`${kept}.away`, kept);
        expect(await first.ensureAssignment('b', 1)).toBe(false);
        expect(await second.ensureAssignment('b', 1)).toBe(true);
      },
    };
    it.each(Object.entries(moments))('%s', async (_name, run) => {
      const { state, path } = await setUp(rows.damaged!, null);
      await run(path, join(state, '..', 'kept.json'));
    });
  });

  it('does not let a dangling symlink and its target both open ready concurrently', async () => {
    tempDir = await recordFolder('gimpshop-ledger-dangling-race-', 'target.json');
    const target = join(tempDir, 'target.json');
    const link = join(tempDir, 'link.json');
    await symlink(target, link);

    const [a, b] = await Promise.all([openTracked(target), openTracked(link)]);
    expect([a, b].filter(ledger => ledger.health() === 'ready').length).toBe(1);
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
  });

  it('re-checks the real path after acquiring the lock so a record symlinked during the wait is not opened', async () => {
    tempDir = await recordFolder('gimpshop-ledger-toctou-', 'target.json', 'entry.json');
    const target = join(tempDir, 'target.json');
    const entry = join(tempDir, 'entry.json');

    const engineA = await openTracked(target);
    expect(engineA.health()).toBe('ready');
    await engineA.checkOrCreateAssignment('asg-live', 2_000_000);
    expect(await engineA.reserve({ reservationId: 'res-a', assignmentId: 'asg-live', taskId: 't-a', reservedMicros: 1_500_000 })).toBe(true);

    const entryPort = deriveSpendLedgerLockPort(await resolveSpendLedgerRealPath(entry));
    const foreign = await listenOn(entryPort);

    const openingB = openTracked(entry);
    await new Promise(resolveDelay => setTimeout(resolveDelay, 60));
    await symlink(target, entry);
    await closeServer(foreign);

    const engineB = await openingB;
    expect(engineB.health()).toBe('unreadable');
    expect((await lstat(entry)).isSymbolicLink()).toBe(true);
    expect(engineA.get('res-a')?.status).toBe('held');
  });

  it('stops waiting promptly on service close when a request is waiting in retryLock', async () => {
    tempDir = await recordFolder('gimpshop-ledger-close-service-', 'close-reservations.json');
    const ledgerPath = join(tempDir, 'close-reservations.json');
    await listenOn(deriveSpendLedgerLockPort(await resolveSpendLedgerRealPath(ledgerPath)));
    const { service, port, origin, token } = await startMinimalWorkerService(ledgerPath);
    const req = fetch(`http://127.0.0.1:${String(port)}/v1/spend/allowance`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, assignmentId: 'asg-close', allowanceMicros: 2_000_000 }),
    }).catch(() => null);
    await new Promise(resolveDelay => setTimeout(resolveDelay, 80));
    const closeStart = performance.now();
    openServices.splice(openServices.indexOf(service), 1);
    await service.close();
    const closeElapsedMs = performance.now() - closeStart;
    await req;
    expect(closeElapsedMs).toBeLessThan(400);
  });

  it('does not mutate the ledger after an aborted request and isolates cancellation among shared retryLock callers', async () => {
    tempDir = await recordFolder('gimpshop-ledger-abort-service-', 'abort-reservations.json', 'shared-reservations.json');
    const ledgerPath = join(tempDir, 'abort-reservations.json');
    const foreign = await listenOn(deriveSpendLedgerLockPort(await resolveSpendLedgerRealPath(ledgerPath)));
    const { service, port, origin, token } = await startMinimalWorkerService(ledgerPath);
    const abort = new AbortController();
    const req = fetch(`http://127.0.0.1:${String(port)}/v1/spend/allowance`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: GENERAL_IMAGE_PROTOCOL, assignmentId: 'asg-aborted', allowanceMicros: 2_000_000, createOnly: true }),
      signal: abort.signal,
    }).catch(() => null);
    await new Promise(resolveDelay => setTimeout(resolveDelay, 80));
    abort.abort();
    await req;
    await new Promise(resolveDelay => setTimeout(resolveDelay, 120));
    await closeServer(foreign);
    await new Promise(resolveDelay => setTimeout(resolveDelay, 200));
    expect(service.spendLedgerSnapshot?.('asg-aborted').allowanceMicros).toBe(0);
    expect(await readdir(tempDir)).toEqual([]);

    // Two callers share one wait: cancelling one stops it immediately without cancelling the other.
    const sharedPath = join(tempDir, 'shared-reservations.json');
    const sharedPort = deriveSpendLedgerLockPort(await resolveSpendLedgerRealPath(sharedPath));
    const sharedHolder = await listenOn(sharedPort);
    const waiting = await openTracked(sharedPath);
    expect(waiting.health()).toBe('locked');

    const abortFirst = new AbortController();
    const abortSecond = new AbortController();
    const firstStart = performance.now();
    const firstRetry = waiting.retryLock(abortFirst.signal);
    const secondRetry = waiting.retryLock(abortSecond.signal);
    await new Promise(resolveDelay => setTimeout(resolveDelay, 60));
    abortFirst.abort();
    expect(await firstRetry).toBe('locked');
    expect(performance.now() - firstStart).toBeLessThan(300);

    await closeServer(sharedHolder);
    expect(await secondRetry).toBe('ready');
    expect(waiting.health()).toBe('ready');
  });

  it('does not acquire the lock or write files when close() is called during retryLock', async () => {
    tempDir = await recordFolder('gimpshop-ledger-close-retry-', 'image-reservations.json');
    const filePath = join(tempDir, 'image-reservations.json');
    const foreign = await listenOn(deriveSpendLedgerLockPort(await resolveSpendLedgerRealPath(filePath)));

    const ledger = await openTracked(filePath);
    expect(ledger.health()).toBe('locked');

    const retrying = ledger.retryLock();
    await new Promise(resolveDelay => setTimeout(resolveDelay, 10));
    const closeStart = performance.now();
    const closing = ledger.close();
    await closeServer(foreign);

    const [retryResult] = await Promise.all([retrying, closing]);
    expect(performance.now() - closeStart).toBeLessThan(400);
    expect(retryResult).toBe('locked');
    expect(await readdir(tempDir)).toEqual([]);
  });

  it('Ruling 3: checks admission at dispatch time against assignment totals including overages and releases queued options that no longer fit', async () => {
    const ledger = createInMemoryImageReservationLedger();
    await raiseSpendCaps(ledger, { sessionMicros: 7_000_000, dailyMicros: 7_000_000 });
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
    tempDir = await recordFolder('gimpshop-ledger-v1-', 'image-reservations.json');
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
    tempDir = await recordFolder('gimpshop-shared-spend-', 'ledger.json');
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
    tempDir = await recordFolder('gimpshop-shared-spend-', 'ledger.json');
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

describe('imagePrices', () => {
  const square = { model: 'gpt-image-2.5-sunburst', width: 1024, height: 1024, quality: 'auto' as const, count: 1, inputTokens: 1000, partialImages: 0 };
  it('uses a documented 100 percent margin for the image-input pre-check, never as an exact formula', () => {
    expect(IMAGE_PRICES['gpt-image-2.5-sunburst'].inputTokenFormula).toBeNull();
    expect(openAIImageInputTokenBound({ model: square.model, images: [{width: 1024, height: 1024}], prompt: '' })).toBe(1162);
    expect(openAIImageInputTokenBound({ model: square.model, images: [{width: 1024, height: 1024}, {width: 1024, height: 1024}], prompt: '' })).toBe(2324);
    expect(openAIImageInputTokenBound({ model: 'unreviewed', images: [], prompt: '' })).toBeNull();
  });
  it('bounds auto quality at max, counts every image, input and partial output token', () => {
    expect(openAIImageCostBound(square)).toBe(218720);
    expect(openAIImageCostBound({ ...square, quality: 'low' })).toBe(13880);
    expect(openAIImageCostBound({ ...square, partialImages: 2 })).toBe(224720);
    expect(openAIImageCostBound({ ...square, count: 3 })).toBe(656160);
    expect(openAIImageCostBound({ ...square, width: 3840, height: 2160 })!).toBeGreaterThan(openAIImageCostBound(square)!);
  });
  it('refuses unreviewed image model identities and malformed counts', () => {
    expect(openAIImageCostBound({ ...square, model: 'unreviewed' })).toBeNull();
    expect(openAIImageCostBound({ ...square, inputTokens: -1 })).toBeNull();
    expect(geminiImageCostBound('unreviewed', '1K')).toBeNull();
  });
  it('reserves computed Gemini input, output, thinking and per-image bounds', () => {
    // The live v1 catalog (2026-12-06) lists inputTokenLimit 65,536 for Nano Banana 2.1, not 131,072.
    expect(geminiImageCostBound('gemini-nano-banana-2.1', '1K')).toBe(598848);
    expect(geminiImageCostBound('gemini-nano-banana-2.1', '2K')).toBe(615648);
    expect(geminiImageCostBound('gemini-3.1-flash-lite-image', '1K')).toBe(287552);
    expect(geminiImageCostBound('gemini-3.1-flash-lite-image', '2K')).toBeNull();
  });

  const geminiModel = 'gemini-nano-banana-2.1';

  it('prices Nano Banana 3 from its reviewed row and settles usage up to its own model limits', () => {
    // https://aistudio.google.com/docs/pricing#gemini-nano-banana-3 and GET v1beta/models/gemini-nano-banana-3, read 2026-12-08.
    expect(IMAGE_PRICES['gemini-nano-banana-3']).toMatchObject({ input: 1.5, textOutput: 7.5, imageOutput: 30, maxInput: 131_072, image1K: 33_600, image2K: 50_400,
      source: 'https://aistudio.google.com/docs/pricing#gemini-nano-banana-3', reviewedAt: '2026-12-08' });
    expect(geminiImagePublishedPrice('gemini-nano-banana-3', '1K')).toBe(33_600);
    expect(geminiImagePublishedPrice('gemini-nano-banana-3', '2K')).toBe(50_400);
    // Twice its 131,072 input limit at $1.50, the 4,096 output allowance at $30, 32,768 thought tokens at $7.50, one image.
    expect(geminiImageCostBound('gemini-nano-banana-3', '1K')).toBe(795_456);
    expect(geminiImageCostBound('gemini-nano-banana-3', '2K')).toBe(812_256);
    // Regional quotes use the row's measured allowances (thought 4,096 minimal / 6,144 medium, 1,536 output beyond the image):
    // 1K $0.1193 / $0.1347 (holds $0.15), 2K $0.1485 / $0.1639 (hold $0.20). 2.1 keeps its capped 3,072 output allowance.
    expect(geminiRegionalLowCostBound('gemini-nano-banana-3', 1120, 895, 400, 'minimal')).toBe(119_328);
    expect(geminiRegionalLowCostBound('gemini-nano-banana-3', 1120, 895, 400, 'medium')).toBe(134_688);
    expect(geminiRegional2KCostBound('gemini-nano-banana-3', 2496, 1664, 400, 'minimal')).toBe(148_512);
    expect(geminiRegional2KCostBound('gemini-nano-banana-3', 2496, 1664, 400, 'medium')).toBe(163_872);
    // Every measured live call fits inside its quote: the largest medium crop call settled at $0.0495.
    expect(IMAGE_PRICES['gemini-nano-banana-3'].regionalThought).toEqual({ minimal: 4096, medium: 6144 });
    expect(geminiImageCostBound('gemini-nano-banana-4', '1K')).toBeNull();
    const usage = (input: number, image: number, thought: number) => ({ total_input_tokens: input, initial_input_tokens: input, total_cached_tokens: 0,
      input_tokens_by_modality: [{ modality: 'text', tokens: 100 }, { modality: 'image', tokens: input - 100 }],
      total_output_tokens: image, output_tokens_by_modality: [{ modality: 'image', tokens: image }], total_tool_use_tokens: 0, total_thought_tokens: thought, total_tokens: input + image + thought });
    // The live 2026-12-08 probe shape: 1,120 image tokens and 217 thought tokens.
    expect(geminiImageActualCost('gemini-nano-banana-3', usage(1524, 1120, 217), '1K')?.chargedMicros).toBe(Math.ceil(1524 * 1.5 + 1120 * 30 + 217 * 7.5));
    // Nano Banana 3 takes no output cap, so a reply beyond 2.1's request cap settles at its real cost instead of failing closed.
    expect(geminiImageActualCost('gemini-nano-banana-3', usage(100_000, 5000, 40_000), '2K')?.chargedMicros).toBe(Math.ceil(100_000 * 1.5 + 5000 * 30 + 40_000 * 7.5));
    expect(geminiImageActualCost(geminiModel, usage(100_000, 5000, 40_000), '2K')).toBeNull();
    expect(geminiImageActualCost(geminiModel, usage(1524, 5000, 217), '2K')).toBeNull();
    expect(geminiImageActualCost('gemini-nano-banana-3', usage(140_000, 1680, 0), '2K')).toBeNull();
    expect(geminiImageActualCost('gemini-nano-banana-3', usage(1524, 70_000, 0), '2K')).toBeNull();
    // Totals that parse without a breakdown are priced conservatively; nothing parseable returns null.
    expect(geminiTotalsOnlyCost('gemini-nano-banana-3', { total_input_tokens: 2000, total_output_tokens: 3000, total_thought_tokens: 500 })?.chargedMicros).toBe(2000 * 1.5 + 3000 * 30 + 500 * 7.5);
    expect(geminiTotalsOnlyCost('gemini-nano-banana-3', { total_input_tokens: -1, total_output_tokens: 3000 })).toBeNull();
    expect(geminiTotalsOnlyCost('gemini-nano-banana-3', undefined)).toBeNull();
    expect(geminiTotalsOnlyCost('unreviewed', { total_input_tokens: 1, total_output_tokens: 1 })).toBeNull();
    expect(geminiNoImageActualCost('gemini-nano-banana-3', { total_input_tokens: 1000, total_output_tokens: 0, total_thought_tokens: 300 })?.chargedMicros).toBe(Math.ceil(1000 * 1.5 + 300 * 7.5));
  });

  it('prices both crop tiers at the bounded output limit, including carrier size and medium-thinking thought allowance', () => {
    expect(GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS).toBe(3072);
    expect(GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE).toBe(1536);
    // Two admitted carriers at 400 prompt bytes, for both minimal and medium thinking (default is conservative medium).
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'minimal')).toBe(134_688);
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium')).toBe(146_208);
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400)).toBe(146_208);
    expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400, 'minimal')).toBe(163_872);
    expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400, 'medium')).toBe(175_392);
    expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400)).toBe(175_392);
    expect(geminiRegionalLowCostBound('gemini-3.1-flash-lite-image', 1152, 928, 400, 'minimal')).toBe(127_248);
    expect(geminiRegionalLowCostBound('gemini-3.1-flash-lite-image', 1152, 928, 400, 'medium')).toBe(129_552);
    expect(geminiRegional2KCostBound('gemini-3.1-flash-lite-image', 2528, 1696, 400)).toBeNull();
    expect(geminiRegional2KCostBound('unreviewed', 2528, 1696, 400)).toBeNull();
    expect(geminiRegionalLowCostBound(geminiModel, 0, 928, 400)).toBeNull();
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'high' as 'medium')).toBeNull();
  });

  it('adds one same-photo reference tile to the bound at either thinking level and rejects invalid counts', () => {
    const referenceInputMicros = 2 * 258 * 1.5;
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'minimal', 1)).toBe(134_688 + referenceInputMicros);
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium', 1)).toBe(146_208 + referenceInputMicros);
    expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400, 'minimal', 1)).toBe(163_872 + referenceInputMicros);
    expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, 400, 'medium', 1)).toBe(175_392 + referenceInputMicros);
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium', 2)).toBeNull();
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium', -1)).toBeNull();
  });

  it('enforces regional price-bound monotonicity, ceiling fit, and zero under-reservation against worst-case actual cost', () => {
    const focus1KCarriers = [
      [1024, 1024], [848, 1264], [1264, 848], [896, 1200], [1200, 896],
      [928, 1152], [1152, 928], [768, 1376], [1376, 768],
    ] as const;
    const maxRegionalPromptBytes = 650;
    const price = IMAGE_PRICES[geminiModel];

    // Monotonicity across carrier tiles, prompt length, output tier, and thinking level.
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'minimal')!)
      .toBeGreaterThan(geminiRegionalLowCostBound(geminiModel, 1376, 768, 400, 'minimal')!);
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, maxRegionalPromptBytes, 'medium')!)
      .toBeGreaterThan(geminiRegionalLowCostBound(geminiModel, 1152, 928, 400, 'medium')!);
    expect(geminiRegional2KCostBound(geminiModel, 2528, 1696, maxRegionalPromptBytes, 'medium')!)
      .toBeGreaterThan(geminiRegionalLowCostBound(geminiModel, 1152, 928, maxRegionalPromptBytes, 'medium')!);

    // Every admitted 1K focus carrier stays inside the $0.15 regional service ceiling even at medium thinking.
    for (const [w, h] of focus1KCarriers) {
      const minimal = geminiRegionalLowCostBound(geminiModel, w, h, maxRegionalPromptBytes, 'minimal')!;
      const medium = geminiRegionalLowCostBound(geminiModel, w, h, maxRegionalPromptBytes, 'medium')!;
      expect(medium - minimal).toBe(Math.ceil(GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE * price.textOutput));
      expect(medium).toBeLessThanOrEqual(GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS);

      // Worst-case actual settled cost at max output tokens + medium thought allowance never exceeds the bound.
      const imageTokens = 2 * Math.ceil(w / 768) * Math.ceil(h / 768) * 258;
      const inputTokens = 2 * (imageTokens + maxRegionalPromptBytes + 512);
      const worstActual = geminiImageActualCost(geminiModel, {
        total_input_tokens: inputTokens,
        initial_input_tokens: inputTokens,
        total_output_tokens: GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS,
        total_thought_tokens: GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
        total_tokens: inputTokens + GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS + GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
        total_cached_tokens: 0,
        total_tool_use_tokens: 0,
        input_tokens_by_modality: [{ modality: 'image', tokens: imageTokens }, { modality: 'text', tokens: inputTokens - imageTokens }],
        output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }],
      }, '1K')!;
      expect(medium).toBeGreaterThanOrEqual(worstActual.chargedMicros);
      // Guard against dropping the explicit thought-token allowance or output headroom from the regional bound.
      expect(medium).toBeGreaterThanOrEqual(Math.ceil(
        inputTokens * price.input
        + GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS * price.imageOutput
        + GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE * price.textOutput
        + price.image1K,
      ));
    }

    // Heavy realistic medium thinking (4,096 thought tokens + 1K image + 512 text) also stays well under the 1K bound.
    const heavyThought = geminiImageActualCost(geminiModel, {
      total_input_tokens: 2715,
      initial_input_tokens: 2715,
      total_output_tokens: 1632,
      total_thought_tokens: 4096,
      total_tokens: 2715 + 1632 + 4096,
      total_cached_tokens: 0,
      total_tool_use_tokens: 0,
      input_tokens_by_modality: [{ modality: 'image', tokens: 2300 }, { modality: 'text', tokens: 415 }],
      output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 512 }],
    }, '1K')!;
    expect(geminiRegionalLowCostBound(geminiModel, 1152, 928, maxRegionalPromptBytes, 'medium')!)
      .toBeGreaterThanOrEqual(heavyThought.chargedMicros);

    // 2K regional medium bound covers worst-case 2K actual cost and stays well under the $0.20 2K regional budget.
    const bound2K = geminiRegional2KCostBound(geminiModel, 2528, 1696, maxRegionalPromptBytes, 'medium')!;
    expect(bound2K).toBeLessThanOrEqual(200_000);
    const input2K = 2 * (2 * Math.ceil(2528 / 768) * Math.ceil(1696 / 768) * 258 + maxRegionalPromptBytes + 512);
    const worst2KActual = geminiImageActualCost(geminiModel, {
      total_input_tokens: input2K,
      initial_input_tokens: input2K,
      total_output_tokens: GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS,
      total_thought_tokens: GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
      total_tokens: input2K + GEMINI_REGIONAL_LOW_MAX_OUTPUT_TOKENS + GEMINI_REGIONAL_MEDIUM_THOUGHT_TOKEN_ALLOWANCE,
      total_cached_tokens: 0,
      total_tool_use_tokens: 0,
      input_tokens_by_modality: [{ modality: 'image', tokens: 6192 }, { modality: 'text', tokens: input2K - 6192 }],
      output_tokens_by_modality: [{ modality: 'image', tokens: 1680 }],
    }, '2K')!;
    expect(bound2K).toBeGreaterThanOrEqual(worst2KActual.chargedMicros);
  });
  const interactionsUsage = {
    total_input_tokens: 2577, initial_input_tokens: 2715, total_output_tokens: 1393, total_thought_tokens: 10,
    total_tokens: 3980, total_cached_tokens: 200,
    input_tokens_by_modality: [{ modality: 'image', tokens: 2300 }, { modality: 'text', tokens: 277 }],
    output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 3 }],
  };
  it.each([
    [geminiModel, 45_870],
    ['gemini-3.1-flash-lite-image', 42_399],
  ])('prices unclassified output at the image rate and text output and thought at the text rate for %s', (model, chargedMicros) => {
    expect(geminiImageActualCost(model, interactionsUsage, '1K')).toEqual({ chargedMicros, usage: {
      textInputTokens: 277, imageInputTokens: 2300, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120,
    } });
  });
  it.each([
    [undefined, 37_563], [2500, 37_563], [2715, 37_770],
  ])('bills the larger input count once with initial_input_tokens=%s', (initial_input_tokens, chargedMicros) => {
    const usage = { ...interactionsUsage, initial_input_tokens, total_output_tokens: 1123, total_tokens: 3710 };
    expect(geminiImageActualCost(geminiModel, usage, '1K')?.chargedMicros).toBe(chargedMicros);
  });
  it.each([
    ['1K', 1119, false], ['1K', 1120, true], ['2K', 1679, false], ['2K', 1680, true],
  ] as const)('requires a complete %s image even when the output total covers it (%i image tokens)', (size, tokens, accepted) => {
    const usage = { ...interactionsUsage, total_output_tokens: 1800, total_tokens: 4387, output_tokens_by_modality: [{ modality: 'image', tokens }] };
    expect(geminiImageActualCost(geminiModel, usage, size) !== null).toBe(accepted);
  });
  it.each([
    { total_input_tokens: '2577' }, { initial_input_tokens: -1 }, { total_output_tokens: 1393.5 },
    { total_thought_tokens: null }, { total_tokens: 3981 }, { total_cached_tokens: 2578 }, { total_tool_use_tokens: 1 },
    { input_tokens_by_modality: [{ modality: 'text', tokens: 2577 }] }, { output_tokens_by_modality: undefined },
    { output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'image', tokens: 1 }] },
    { output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 274 }] },
    { output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'audio', tokens: 1 }] },
  ])('refuses incomplete or contradictory Interactions usage (%j)', overrides => {
    expect(geminiImageActualCost(geminiModel, { ...interactionsUsage, ...overrides }, '1K')).toBeNull();
  });
  it.each([
    { total_input_tokens: 65_537 }, { initial_input_tokens: 65_537 },
    { total_output_tokens: 4097 }, { total_thought_tokens: 32_769 },
  ])('keeps the bound for a reported Gemini overage (%j)', overrides => {
    expect(geminiImageActualCost(geminiModel, { ...interactionsUsage, total_tokens: undefined, ...overrides }, '1K')).toBeNull();
  });
  it('keeps the Lite bound above its input limit or the Gemini settlement thought limit', () => {
    const lite = 'gemini-3.1-flash-lite-image';
    expect(geminiImageActualCost(lite, { ...interactionsUsage, initial_input_tokens: 65_537 }, '1K')).toBeNull();
    expect(geminiImageActualCost(lite, { ...interactionsUsage, total_thought_tokens: 32_769, total_tokens: undefined }, '1K')).toBeNull();
  });
  it('accepts usage at the admitted maxima and rejects unknown models and unsupported sizes', () => {
    const usage = { ...interactionsUsage, total_input_tokens: 65_536, initial_input_tokens: 65_536, total_output_tokens: 4096,
      total_thought_tokens: 32_768, total_tokens: 102_400 };
    expect(geminiImageActualCost(geminiModel, usage, '1K')?.chargedMicros).toBe(466_877);
    expect(geminiImageActualCost('unreviewed', interactionsUsage, '1K')).toBeNull();
    expect(geminiImageActualCost('gemini-3.1-flash-lite-image', interactionsUsage, '2K')).toBeNull();
  });

  it('prices Gemini no-image usage with text breakdown at text rate, unclassified output at image rate, and fails closed on malformed usage', () => {
    const withTextBreakdown = {
      total_tokens: 4465,
      total_input_tokens: 3558,
      initial_input_tokens: 3558,
      total_output_tokens: 907,
      total_thought_tokens: 0,
      total_cached_tokens: 0,
      total_tool_use_tokens: 0,
      input_tokens_by_modality: [{ modality: 'image', tokens: 3360 }, { modality: 'text', tokens: 198 }],
      output_tokens_by_modality: [{ modality: 'text', tokens: 907 }],
    };
    const withoutBreakdown = {
      total_tokens: 4465,
      total_input_tokens: 3558,
      initial_input_tokens: 3558,
      total_output_tokens: 907,
      total_thought_tokens: 0,
      total_cached_tokens: 0,
      total_tool_use_tokens: 0,
    };
    expect(geminiNoImageActualCost(geminiModel, withTextBreakdown)).toEqual({
      chargedMicros: 12_140,
      usage: {
        textInputTokens: 198,
        imageInputTokens: 3360,
        cachedTextInputTokens: 0,
        cachedImageInputTokens: 0,
        imageOutputTokens: 0,
      },
    });
    expect(geminiNoImageActualCost(geminiModel, withoutBreakdown)).toEqual({
      chargedMicros: 32_547,
      usage: {
        textInputTokens: 3558,
        imageInputTokens: 0,
        cachedTextInputTokens: 0,
        cachedImageInputTokens: 0,
        imageOutputTokens: 0,
      },
    });
    // Partial text breakdown prices only classified text at text rate and remaining unclassified output at image rate.
    expect(geminiNoImageActualCost(geminiModel, {
      total_input_tokens: 3558,
      total_output_tokens: 907,
      total_thought_tokens: 100,
      output_tokens_by_modality: [{ modality: 'text', tokens: 400 }],
    })?.chargedMicros).toBe(Math.ceil(3558 * 1.5 + 507 * 30 + (400 + 100) * 7.5));
    // Bills max(total_input_tokens, initial_input_tokens) and supports Lite rates.
    expect(geminiNoImageActualCost(geminiModel, {
      total_input_tokens: 3558,
      initial_input_tokens: 3600,
      total_output_tokens: 0,
    })?.chargedMicros).toBe(Math.ceil(3600 * 1.5));
    expect(geminiNoImageActualCost('gemini-3.1-flash-lite-image', withTextBreakdown)?.chargedMicros)
      .toBe(Math.ceil(3558 * 0.25 + 907 * 1.5));

    // Image-reply pricing remains unchanged: no-image usage still fails geminiImageActualCost, and image usage keeps exact micros.
    expect(geminiImageActualCost(geminiModel, withTextBreakdown, '1K')).toBeNull();
    expect(geminiImageActualCost(geminiModel, withoutBreakdown, '1K')).toBeNull();
    expect(geminiImageActualCost(geminiModel, interactionsUsage, '1K')?.chargedMicros).toBe(45_870);

    // Malformed or incomplete usage fails closed (returns null so caller keeps the upper-bound quote).
    const malformedCases: readonly unknown[] = [
      null,
      undefined,
      'usage',
      {},
      { total_output_tokens: 907 },
      { total_input_tokens: 3558 },
      { total_input_tokens: 0, total_output_tokens: 0 },
      { ...withoutBreakdown, total_input_tokens: -1 },
      { ...withoutBreakdown, total_input_tokens: '3558' },
      { ...withoutBreakdown, initial_input_tokens: -1 },
      { ...withoutBreakdown, total_output_tokens: 907.5 },
      { ...withoutBreakdown, total_thought_tokens: null },
      { ...withoutBreakdown, total_thought_tokens: 32_769, total_tokens: undefined },
      { ...withoutBreakdown, total_tool_use_tokens: 1 },
      { ...withoutBreakdown, total_cached_tokens: 3559 },
      { ...withoutBreakdown, total_tokens: 4466 },
      { ...withoutBreakdown, total_input_tokens: 131_073, total_tokens: undefined },
      { ...withoutBreakdown, total_output_tokens: 4097, total_tokens: undefined },
      { ...withoutBreakdown, input_tokens_by_modality: 'bad' },
      { ...withoutBreakdown, input_tokens_by_modality: [{ modality: 'audio', tokens: 1 }] },
      { ...withoutBreakdown, input_tokens_by_modality: [{ modality: 'text', tokens: 3559 }] },
      { ...withoutBreakdown, output_tokens_by_modality: [{ modality: 'text', tokens: 908 }] },
      { ...withoutBreakdown, output_tokens_by_modality: [{ modality: 'text', tokens: 10 }, { modality: 'text', tokens: 20 }] },
      { ...withoutBreakdown, output_tokens_by_modality: [{ modality: 'audio', tokens: 1 }] },
    ];
    for (const malformed of malformedCases) {
      expect(geminiNoImageActualCost(geminiModel, malformed)).toBeNull();
    }
    expect(geminiNoImageActualCost('unreviewed', withoutBreakdown)).toBeNull();
    expect(geminiNoImageActualCost('gemini-3.1-flash-lite-image', { ...withoutBreakdown, total_input_tokens: 65_537, total_tokens: undefined })).toBeNull();

    // Spending guard proof on a scratch copy (never modifying the production guard):
    // removing the malformed-usage validation would let tool_use/negative/missing input leak through instead of returning null.
    const brokenScratchNoImageCost = (raw: Record<string, unknown>): number =>
      Math.ceil(Number(raw.total_input_tokens ?? 0) * 1.5 + Number(raw.total_output_tokens ?? 0) * 30);
    expect(brokenScratchNoImageCost({ total_output_tokens: 907 })).toBeGreaterThan(0);
    expect(geminiNoImageActualCost(geminiModel, { total_output_tokens: 907 })).toBeNull();
    expect(brokenScratchNoImageCost({ total_input_tokens: 3558, total_output_tokens: 907, total_tool_use_tokens: 1 })).toBe(32_547);
    expect(geminiNoImageActualCost(geminiModel, { total_input_tokens: 3558, total_output_tokens: 907, total_tool_use_tokens: 1 })).toBeNull();
  });

  it.each([
   [{textInputTokens:1,imageInputTokens:0,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:0},5],
   [{textInputTokens:0,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:0},8],
   [{textInputTokens:4,imageInputTokens:0,cachedTextInputTokens:4,cachedImageInputTokens:0,imageOutputTokens:0},20],
   [{textInputTokens:0,imageInputTokens:1,cachedTextInputTokens:0,cachedImageInputTokens:1,imageOutputTokens:0},8],
   [{textInputTokens:0,imageInputTokens:0,cachedTextInputTokens:0,cachedImageInputTokens:0,imageOutputTokens:1},30],
  ])('prices token classes independently at published standard rates', (usage,expected)=>{
   expect(openAIImageActualCost(square.model,usage)).toBe(expected);
  });

  const reported = { input_tokens: 1500, output_tokens: 1000, input_tokens_details: { text_tokens: 500, image_tokens: 1000, cached_tokens: 300 } };
  const context = { width: 1024, height: 1024, count: 1, partialImages: 0 };
  it('accepts an unsplit cache count at full input rates and rejects contradictory cache counts', () => {
   const usage = openAIImageUsage(reported, context)!;
   expect(usage).toMatchObject({cachedTextInputTokens:0,cachedImageInputTokens:0});
   expect(openAIImageActualCost(square.model, usage)).toBe(40500);
   expect(openAIImageUsage({...reported,input_tokens_details:{...reported.input_tokens_details,cached_tokens:1501}},context)).toBeNull();
   expect(IMAGE_PRICES[square.model as keyof typeof IMAGE_PRICES]).toBeDefined();
   expect(IMAGE_PRICES['gpt-image-2.5-sunburst'].cachedSource).toContain('#cached-input-pricing');
  });
  it.each([0, 1, 195])('retains the reservation below the low-quality output floor (%i tokens)', output_tokens => {
   expect(openAIImageUsage({...reported,output_tokens},context)).toBeNull();
  });
  it('requires image input usage and applies the output floor to every native image', () => {
   expect(openAIImageUsage({...reported,input_tokens:500,input_tokens_details:{text_tokens:500,image_tokens:0}},context)).toBeNull();
   expect(openAIImageUsage({...reported,output_tokens:500},{...context,count:3})).toBeNull();
  });
  it('adds the published partial token fee unless a consistent breakdown proves inclusion', () => {
   expect(openAIImageUsage(reported,{...context,partialImages:2})?.imageOutputTokens).toBe(1200);
   expect(openAIImageUsage({...reported,output_tokens:1200,output_tokens_details:{image_tokens:1000,partial_image_tokens:200}},{...context,partialImages:2})?.imageOutputTokens).toBe(1200);
   expect(openAIImageUsage({...reported,output_tokens_details:{image_tokens:999,partial_image_tokens:200}},{...context,partialImages:2})?.imageOutputTokens).toBe(1200);
  });
  it('prices GPT Image 2.6 at 2.5 rates with the calculator scale at low and medium quality', () => {
    const next = { ...square, model: 'gpt-image-2.6-sunburst' };
    // Auto still reserves max quality, which 2.6 does not scale.
    expect(openAIImageCostBound(next)).toBe(openAIImageCostBound(square));
    const low = (model: string) => openAIImageCostBound({ ...square, model, quality: 'low', inputTokens: 0 });
    const medium = (model: string) => openAIImageCostBound({ ...square, model, quality: 'medium', inputTokens: 0 });
    // 1024x1024: 196 low and 439 medium output tokens on 2.5; the calculator gives 823 and 1449 on 2.6.
    expect(low('gpt-image-2.5-sunburst')).toBe(196 * 30);
    expect(low('gpt-image-2.6-sunburst')).toBe(824 * 30);
    expect(medium('gpt-image-2.6-sunburst')).toBe(1449 * 30);
    expect(openAIImageInputTokenBound({ model: next.model, images: [{ width: 1024, height: 1024 }], prompt: '' })).toBe(1162);
    const usage = { textInputTokens: 10, imageInputTokens: 100, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1000 };
    expect(openAIImageActualCost('gpt-image-2.6-sunburst', usage)).toBe(openAIImageActualCost('gpt-image-2.5-sunburst', usage));
    // The 2.6 floor is the scaled low output, so usage below it is not trusted.
    const reported = (output: number) => ({ input_tokens: 110, output_tokens: output, input_tokens_details: { text_tokens: 10, image_tokens: 100 } });
    expect(openAIImageUsage(reported(500), { width: 1024, height: 1024, count: 1, partialImages: 0, model: 'gpt-image-2.5-sunburst' })).not.toBeNull();
    const usageContext = { width: 1024, height: 1024, count: 1, partialImages: 0, model: next.model };
    expect(openAIImageUsage(reported(500), usageContext)).toBeNull();
    expect(openAIImageUsage(reported(823), usageContext)?.imageOutputTokens).toBe(823);
  });
});

describe('imageProviderFallback', () => {
  const signal = new AbortController().signal;
  const descriptor = (provider: GeneralImageProvider, maxCostMicrosPerCall = 100) => ({
    provider, model: provider + '-image', maxCostMicrosPerCall, executionRevision: provider + '-v1',
  });
  const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AAAA/w==' };
  const request: GeneralImageServiceRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'image-1', intentEpoch: 0, source, mask: null, prompt: 'Adjust color', maxCostMicros: 100,
    imageService: descriptor('gemini'),
  };
  const result: GeneralImageServiceResult = { pixels: source, summary: 'Done', measurements: {}, chargedMicros: 100, costStatus: 'upper-bound' };

  function setup(ceiling = 100) {
    let time = 0;
    const adapters = {
      gemini: { status: vi.fn(async () => descriptor('gemini', ceiling)), imageEdit: vi.fn(async () => result) },
      openai: { status: vi.fn(async () => descriptor('openai', ceiling)), imageEdit: vi.fn(async () => result) },
    };
    const fallback = createImageProviderFallback(['gemini', 'openai'], provider => adapters[provider as 'gemini' | 'openai'], () => time);
    return { ...fallback, ...adapters, advance: (ms: number) => { time += ms; } };
  }

  describe('ordered image provider dispatch', () => {
    it('admits lower crop holds only for the exact approved recipient, including after fallback', async () => {
      const { service, gemini, openai } = setup(1_500_000);
      const original = await service.status(signal);
      const crop = { ...request, cropOnly: true as const, mask: { ...source, role: 'mask' as const },
        maxCostMicros: 150_000, imageService: original };
      const declined = new ImageServiceFailure('billing', 'sent');
      gemini.imageEdit.mockRejectedValueOnce(declined);
      await expect(service.imageEdit(crop, signal)).rejects.toBe(declined);
      const alternate = await service.status(signal);
      expect(alternate.provider).toBe('openai');
      const approvedCrop = { ...crop, imageService: alternate };
      const { cropOnly: _cropOnly, ...fullFrame } = approvedCrop;
      const refusals = [
        crop,
        { ...approvedCrop, imageService: undefined },
        { ...approvedCrop, imageService: { ...alternate, executionRevision: 'different' } },
        { ...approvedCrop, imageService: { ...alternate, maxCostMicrosPerCall: 200_000 } },
        { ...approvedCrop, maxCostMicros: 0 },
        { ...approvedCrop, maxCostMicros: 1_500_001 },
        { ...fullFrame, maxCostMicros: 1_499_999 },
      ];
      for (const refused of refusals) {
        await expect(service.imageEdit(refused, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
      }
      expect(openai.imageEdit).not.toHaveBeenCalled();
      await expect(service.imageEdit(approvedCrop, signal)).resolves.toBe(result);
      await expect(service.imageEdit({ ...fullFrame, maxCostMicros: 1_500_000 }, signal)).resolves.toBe(result);
      expect(gemini.imageEdit).toHaveBeenCalledExactlyOnceWith(crop, signal, undefined);
      expect(openai.imageEdit).toHaveBeenCalledTimes(2);
      console.info('provider fallback reached=10 triggered=3 adversarialRejected=7');
    });

    it('requires consent for the new recipient and ceiling before dispatch', async () => {
      const { service, refusal, gemini, openai, advance } = setup();
      const declined = new ImageServiceFailure('billing', 'sent');
      gemini.imageEdit.mockRejectedValueOnce(declined);
      expect(await service.status(signal)).toEqual(descriptor('gemini'));
      await expect(service.imageEdit(request, signal)).rejects.toBe(declined);
      expect(imageProviderDispatchRefusal(declined)).toEqual({ provider: 'gemini', reason: 'billing' });
      expect(openai.imageEdit).not.toHaveBeenCalled();
      const next = await service.status(signal);
      expect(next).toEqual(descriptor('openai'));
      expect(refusal(next.provider)).toEqual({ provider: 'gemini', reason: 'billing' });
      await expect(service.imageEdit(request, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
      await expect(service.imageEdit({ ...request, imageService: undefined }, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
      await expect(service.imageEdit({ ...request, imageService: next, maxCostMicros: 99 }, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
      expect(gemini.imageEdit).toHaveBeenCalledTimes(1);
      expect(openai.imageEdit).not.toHaveBeenCalled();

      const newRequest = { ...request, taskId: 'image-2', imageService: next };
      await expect(service.imageEdit(newRequest, signal)).resolves.toBe(result);
      expect(openai.imageEdit).toHaveBeenCalledExactlyOnceWith(newRequest, signal, undefined);
      advance(IMAGE_PROVIDER_COOLDOWN_MS);
      expect(await service.status(signal)).toEqual(descriptor('gemini'));
      expect(refusal('gemini')).toBeUndefined();
      // The recovered provider needs consent too.
      await expect(service.imageEdit(newRequest, signal)).rejects.toMatchObject({ dispatch: 'notSent' });
      expect(gemini.imageEdit).toHaveBeenCalledTimes(1);
      expect(openai.imageEdit).toHaveBeenCalledTimes(1);
    });

    it('cools a confirmed quota refusal and a documented unbilled refusal, then offers no image service', async () => {
      const { service, refusal, gemini, openai } = setup();
      const quota = new ImageServiceFailure('rate', 'sent');
      markImageQuotaRefusal(quota);
      gemini.imageEdit.mockRejectedValueOnce(quota);
      await expect(service.imageEdit(request, signal)).rejects.toBe(quota);
      expect(refusal('openai')).toEqual({ provider: 'gemini', reason: 'quota' });
      const unbilled = new ImageServiceFailure('unknown', 'sent', undefined, undefined, undefined, {
        chargedMicros: 0, costStatus: 'reported', usageStatus: 'not-billed-provider-docs',
      });
      openai.imageEdit.mockRejectedValueOnce(unbilled);
      await expect(service.imageEdit({ ...request, imageService: descriptor('openai') }, signal)).rejects.toBe(unbilled);
      expect(imageProviderDispatchRefusal(unbilled)).toEqual({ provider: 'openai', reason: 'not-billed' });
      await expect(service.status(signal)).rejects.toMatchObject({ kind: 'model-unavailable' });
    });

    it.each([
      new ImageServiceFailure('rate', 'sent'),
      new ImageServiceFailure('billing', 'notSent'),
      new ImageServiceFailure('unknown', 'unknown'),
      new ImageServiceFailure('input', 'sent', undefined, undefined, undefined, {
        chargedMicros: 0, costStatus: 'reported', usageStatus: 'not-billed-provider-docs', upstreamFailure: { blockReason: 'SAFETY' },
      }),
    ])('keeps the route after an ordinary throttle, a local budget refusal, an uncertain send, or a safety block', async failure => {
      const { service, refusal, gemini, openai } = setup();
      gemini.imageEdit.mockRejectedValueOnce(failure);
      await expect(service.imageEdit(request, signal)).rejects.toBe(failure);
      expect(await service.status(signal)).toEqual(descriptor('gemini'));
      expect(refusal('gemini')).toBeUndefined();
      expect(openai.status).not.toHaveBeenCalled();
      expect(openai.imageEdit).not.toHaveBeenCalled();
    });
  });
});

describe('paidImageCall', () => {
  const VALID_RESULT: GeneralImageServiceResult = {
    pixels: { width: 1, height: 1, rgbaBase64: 'AQID/w==' },
    summary: 'ok',
    measurements: {},
    chargedMicros: 47_000,
    reservedMicros: 1_500_000,
    costStatus: 'actual',
    usage: {
      textInputTokens: 100,
      imageInputTokens: 200,
      cachedTextInputTokens: 0,
      cachedImageInputTokens: 0,
      imageOutputTokens: 1_120,
    },
  };

  describe('PaidImageCallRunner (Rulings 3, 6, 7)', () => {
    it('Ruling 3: refuses dispatch and releases a queued hold as notSent when a prior overage put the assignment over budget', async () => {
      const ledger = createInMemoryImageReservationLedger();
      await raiseSpendCaps(ledger, { sessionMicros: 7_000_000, dailyMicros: 7_000_000 });
      await ledger.checkOrCreateAssignment('asg-1', 6_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);

      const runId = await runner.reserveSingle({ assignmentId: 'asg-1', taskId: 't-1', reservedMicros: 1_500_000 });
      const opts = await runner.reserveMany({ assignmentId: 'asg-1', taskId: 't-2', count: 3, reservedMicrosPerCall: 1_500_000 });
      expect(runId).toBeTruthy();
      expect(opts).toHaveLength(3);

      // Running call settles at $2.100001 (overage!).
      const runOutcome = await runner.dispatchReserved({
        reservationId: runId!,
        reservedMicros: 1_500_000,
        signal: new AbortController().signal,
        dispatch: async () => ({ ...VALID_RESULT, chargedMicros: 2_100_001 }),
      });
      expect(runOutcome.kind).toBe('ok');

      // Option 1 must NOT invoke dispatch because $2.100001 + $4.50 > $6.00.
      const spyOpt1 = vi.fn(async () => VALID_RESULT);
      const opt1Outcome = await runner.dispatchReserved({
        reservationId: opts![0]!,
        reservedMicros: 1_500_000,
        signal: new AbortController().signal,
        dispatch: spyOpt1,
      });
      expect(spyOpt1).not.toHaveBeenCalled();
      expect(opt1Outcome.kind).toBe('notSent');
      expect(ledger.get(opts![0]!)?.status).toBe('released');

      // Options 2 and 3 now fit ($2.100001 + $3.00 <= $6.00).
      const opt2Outcome = await runner.dispatchReserved({
        reservationId: opts![1]!,
        reservedMicros: 1_500_000,
        signal: new AbortController().signal,
        dispatch: async () => VALID_RESULT,
      });
      expect(opt2Outcome.kind).toBe('ok');
    });

    it.each([
      ['negative', -1_000_000],
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['non-integer', 47_000.5],
      ['over-sane-cap', MAX_SANE_IMAGE_CHARGE_MICROS + 1],
    ])('Ruling 6: treats malformed failure receipt (%s) as no usable usage, settles at pricing figure estimated, and flags invalidUsageFlag', async (_label, badMicros) => {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment('asg-bad', 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);

      const resId = await runner.reserveSingle({ assignmentId: 'asg-bad', taskId: 't-1', reservedMicros: 1_500_000 });
      expect(resId).toBeTruthy();

      const badReceipt = {
        chargedMicros: badMicros,
        costStatus: 'actual' as const,
        reservedMicros: 1_500_000,
        usage: VALID_RESULT.usage,
      } as GeneralImageImageReceipt;

      const outcome = await runner.dispatchReserved({
        reservationId: resId!,
        reservedMicros: 1_500_000,
        pricingMicros: 795_456,
        signal: new AbortController().signal,
        dispatch: async () => {
          throw new ImageServiceFailure('unknown', 'sent', 'Upstream error with corrupt usage', undefined, undefined, badReceipt);
        },
      });

      expect(outcome.kind).toBe('failed-settled');
      if (outcome.kind === 'failed-settled') {
        expect(outcome.estimated).toBe(true);
        expect(outcome.receipt.chargedMicros).toBe(795_456);
        expect(outcome.receipt.costStatus).toBe('upper-bound');
        expect(outcome.record?.invalidUsageFlag).toBe(true);
      }
      const snap = ledger.assignmentSnapshot('asg-bad');
      expect(Number.isFinite(snap.remainingMicros)).toBe(true);
      expect(snap.settledMicros).toBe(795_456);
      expect(snap.remainingMicros).toBe(2_000_000 - 795_456);
      // Balance cannot rise or admit another $1.50 hold under $2.00!
      expect(await runner.reserveSingle({ assignmentId: 'asg-bad', taskId: 't-2', reservedMicros: 1_500_000 })).toBeNull();
    });

    it('Ruling 7: settles sent failures without usage at the request pricing figure (not the hold), labelled estimated', async () => {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment('asg-pricing', 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);

      const resId = await runner.reserveSingle({ assignmentId: 'asg-pricing', taskId: 't-1', reservedMicros: 1_500_000 });
      const outcome = await runner.dispatchReserved({
        reservationId: resId!,
        reservedMicros: 1_500_000,
        pricingMicros: 795_456,
        signal: new AbortController().signal,
        dispatch: async () => {
          throw new ImageServiceFailure('unknown', 'sent', 'HTTP 500 without usage');
        },
      });
      expect(outcome.kind).toBe('failed-settled');
      if (outcome.kind === 'failed-settled') {
        expect(outcome.estimated).toBe(true);
        expect(outcome.receipt.chargedMicros).toBe(795_456);
        expect(outcome.receipt.costStatus).toBe('upper-bound');
      }
      expect(ledger.assignmentSnapshot('asg-pricing').settledMicros).toBe(795_456);
    });

    it('OpenAI settles only a delivered image when failed or invalid replies lack valid usage', async () => {
      const inputSpy = vi.spyOn(imagePrices, 'openAIImageInputTokenBound').mockReturnValue(1000);
      try {
      expect(splitQuoteMicros(100, 3)).toEqual([34, 33, 33]);
      expect(splitQuoteMicros(664_305, 3)).toEqual([221_435, 221_435, 221_435]);

      const src = { ...encodeGeneralImagePixels(1, 1, new Uint8Array([20, 30, 40, 255]))!, id: 'source', name: 'Photo', role: 'source' as const };
      const req: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-oai', intentEpoch: 0, prompt: 'Warm the photo', source: src, mask: null, maxCostMicros: 250_000 };
      const makePngB64 = () => {
        const data = new Uint8Array(1024 * 1024 * 4);
        for (let i = 3; i < data.length; i += 4) data[i] = 255;
        return Buffer.from(encodeRgba8Png({ width: 1024, height: 1024, data })).toString('base64');
      };
      const badUsage = { input_tokens: 1500, output_tokens: -1, total_tokens: 1499, input_tokens_details: { text_tokens: 500, image_tokens: 1000 } };

      // A provider error with no image or usage supplies no charge evidence.
      {
        const ledger = createInMemoryImageReservationLedger();
        await ledger.checkOrCreateAssignment('asg-oai-500', 2_000_000);
        const runner = createPaidImageCallRunner(() => ledger, 5_000);
        const backend = createGeneralImageProviderBackend({
          workerId: 'w',
          environment: { OPENAI_API_KEY: 'fixture' },
          fetcher: vi.fn<typeof fetch>(async () => new Response('server error', { status: 500 })),
          imageService: { maxCostMicrosPerCall: 250_000 },
        });
        const resId = (await runner.reserveSingle({ assignmentId: 'asg-oai-500', taskId: 't-1', reservedMicros: 250_000 }))!;
        const outcome = await runner.dispatchReserved({
          reservationId: resId,
          assignmentId: 'asg-oai-500',
          reservedMicros: 250_000,
          signal: new AbortController().signal,
          dispatch: sig => backend.imageEdit(req, sig),
        });
        expect(outcome.kind).toBe('failed-settled');
        expect(ledger.assignmentSnapshot('asg-oai-500')).toMatchObject({ settledMicros: 0, heldMicros: 0 });
        expect(ledger.get(resId)).toMatchObject({ estimated: false, usageStatus: 'no-charge-reported' });
      }

      // Invalid usage remains visible even when the malformed reply produces no charge.
      {
        const ledger = createInMemoryImageReservationLedger();
        await ledger.checkOrCreateAssignment('asg-oai-neg', 2_000_000);
        const runner = createPaidImageCallRunner(() => ledger, 5_000);
        const backend = createGeneralImageProviderBackend({
          workerId: 'w',
          environment: { OPENAI_API_KEY: 'fixture' },
          fetcher: vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [{ b64_json: 'not-a-png' }], usage: badUsage }), { status: 200 })),
          imageService: { maxCostMicrosPerCall: 250_000 },
        });
        const resId = (await runner.reserveSingle({ assignmentId: 'asg-oai-neg', taskId: 't-1', reservedMicros: 250_000 }))!;
        const outcome = await runner.dispatchReserved({
          reservationId: resId,
          assignmentId: 'asg-oai-neg',
          reservedMicros: 250_000,
          signal: new AbortController().signal,
          dispatch: sig => backend.imageEdit(req, sig),
        });
        expect(outcome.kind).toBe('failed-settled');
        expect(ledger.assignmentSnapshot('asg-oai-neg')).toMatchObject({ settledMicros: 0, heldMicros: 0 });
        expect(ledger.get(resId)).toMatchObject({ invalidUsageFlag: true, estimated: false, usageStatus: 'no-charge-reported' });
      }

      // 3. OpenAI native 3-image HTTP 200 with negative usage -> settles at total quote ($0.664305) across 3 calls AND flags invalidUsageFlag.
      {
        const ledger = createInMemoryImageReservationLedger();
        await ledger.checkOrCreateAssignment('asg-oai-3', 2_000_000);
        const runner = createPaidImageCallRunner(() => ledger, 5_000);
        const pngB64 = makePngB64();
        const backend = createGeneralImageProviderBackend({
          workerId: 'w',
          environment: { OPENAI_API_KEY: 'fixture' },
          fetcher: vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
            data: [{ b64_json: pngB64 }, { b64_json: pngB64 }, { b64_json: pngB64 }],
            usage: badUsage,
          }), { status: 200 })),
          imageService: { maxCostMicrosPerCall: 250_000 },
        });
        const resIds = (await runner.reserveMany({ assignmentId: 'asg-oai-3', taskId: 't-1', count: 3, reservedMicrosPerCall: 250_000 }))!;
        const outcomes = await runner.dispatchReservedBatch({
          reservationIds: resIds,
          assignmentId: 'asg-oai-3',
          reservedMicrosPerCall: 250_000,
          signal: new AbortController().signal,
          dispatch: sig => backend.imageEditMany!(req, 3, sig),
        });
        expect(outcomes.every(o => o.kind === 'ok')).toBe(true);
        expect(ledger.assignmentSnapshot('asg-oai-3').settledMicros).toBe(664_305);
        expect(resIds.every(id => ledger.get(id)?.invalidUsageFlag === true && ledger.get(id)?.estimated === true)).toBe(true);
      }

      // A failed native batch with no usage or image settles each reservation at zero.
      {
        const ledger = createInMemoryImageReservationLedger();
        await ledger.checkOrCreateAssignment('asg-oai-3-500', 2_000_000);
        const runner = createPaidImageCallRunner(() => ledger, 5_000);
        const backend = createGeneralImageProviderBackend({
          workerId: 'w',
          environment: { OPENAI_API_KEY: 'fixture' },
          fetcher: vi.fn<typeof fetch>(async () => new Response('boom', { status: 500 })),
          imageService: { maxCostMicrosPerCall: 250_000 },
        });
        const resIds = (await runner.reserveMany({ assignmentId: 'asg-oai-3-500', taskId: 't-1', count: 3, reservedMicrosPerCall: 250_000 }))!;
        const outcomes = await runner.dispatchReservedBatch({
          reservationIds: resIds,
          assignmentId: 'asg-oai-3-500',
          reservedMicrosPerCall: 250_000,
          signal: new AbortController().signal,
          dispatch: sig => backend.imageEditMany!(req, 3, sig),
        });
        expect(outcomes.every(o => o.kind === 'failed-settled')).toBe(true);
        expect(ledger.assignmentSnapshot('asg-oai-3-500')).toMatchObject({ settledMicros: 0, heldMicros: 0 });
        expect(resIds.every(id => ledger.get(id)?.usageStatus === 'no-charge-reported')).toBe(true);
      }

      // 5. Gemini HTTP 500 with negative usage -> settles at Gemini quote ($0.598848) and flags invalidUsageFlag.
      {
        const ledger = createInMemoryImageReservationLedger();
        await ledger.checkOrCreateAssignment('asg-gem-neg', 2_000_000);
        const runner = createPaidImageCallRunner(() => ledger, 5_000);
        const gemini = createGeminiImageService({
          model: 'gemini-nano-banana-2.1',
          apiKey: 'fixture-key',
          maxCostMicrosPerCall: 1_500_000,
          fetcher: vi.fn<typeof fetch>(async url => {
            if (String(url).includes('/v1/models')) {
              return new Response(JSON.stringify({ models: [{ name: 'models/gemini-nano-banana-2.1' }] }), { status: 200 });
            }
            return new Response(JSON.stringify({
              model: 'gemini-nano-banana-2.1',
              usage: { total_input_tokens: -5, total_output_tokens: 100 },
            }), { status: 500 });
          }),
        });
        const resId = (await runner.reserveSingle({ assignmentId: 'asg-gem-neg', taskId: 't-1', reservedMicros: 1_500_000 }))!;
        const outcome = await runner.dispatchReserved({
          reservationId: resId,
          assignmentId: 'asg-gem-neg',
          reservedMicros: 1_500_000,
          signal: new AbortController().signal,
          dispatch: sig => gemini.imageEdit({ ...req, maxCostMicros: 1_500_000 }, sig),
        });
        expect(outcome.kind).toBe('failed-settled');
        expect(ledger.assignmentSnapshot('asg-gem-neg').settledMicros).toBe(598_848);
        expect(ledger.get(resId)?.invalidUsageFlag).toBe(true);
        expect(ledger.get(resId)?.estimated).toBe(true);
      }
      } finally {
        inputSpy.mockRestore();
      }
    });

    it('releases a timed-out hold when the adapter later proves it never dispatched', async () => {
      const ledger = createInMemoryImageReservationLedger();
      const assignmentId = 'asg-late-unsent';
      await ledger.checkOrCreateAssignment(assignmentId, 1_500_000, { modelMicros: 0, totalMicros: 1_500_000 });
      const runner = createPaidImageCallRunner(() => ledger, 30);
      const reservationId = (await runner.reserveSingle({ assignmentId, taskId: 't-1', reservedMicros: 1_500_000 }))!;
      let finishPreparation!: () => void;
      const preparation = new Promise<void>(resolve => { finishPreparation = resolve; });
      const outcome = await runner.dispatchReserved({
        assignmentId, reservationId, reservedMicros: 1_500_000, signal: new AbortController().signal,
        dispatch: async signal => {
          await preparation;
          expect(signal.aborted).toBe(true);
          throw new ImageServiceFailure('unknown', 'notSent');
        },
      });
      expect(outcome.kind).toBe('unconfirmed');
      expect(ledger.get(reservationId)?.status).toBe('unconfirmed');
      expect(ledger.assignmentSnapshot(assignmentId).blocked).toBe(true);
      await expect(ledger.release(reservationId)).resolves.toBe(false);

      finishPreparation();
      await vi.waitFor(() => expect(ledger.get(reservationId)?.status).toBe('released'));
      const settled = ledger.assignmentSnapshot(assignmentId);
      expect(settled.blocked).not.toBe(true);
      expect(settled).toMatchObject({ unconfirmedMicros: 0, settledMicros: 0 });
      await expect(runner.reserveSingle({ assignmentId, taskId: 't-2', reservedMicros: 1_500_000 })).resolves.toEqual(expect.any(String));
    });

    it('settles a late definite sent failure without a receipt that arrives after provider timeout (never left unconfirmed)', async () => {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment('asg-late-fail', 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 30);

      const resId = (await runner.reserveSingle({ assignmentId: 'asg-late-fail', taskId: 't-1', reservedMicros: 1_500_000 }))!;
      let rejectLate!: (err: unknown) => void;
      const outcome = await runner.dispatchReserved({
        reservationId: resId,
        assignmentId: 'asg-late-fail',
        reservedMicros: 1_500_000,
        pricingMicros: 795_456,
        signal: new AbortController().signal,
        dispatch: () => new Promise((_resolve, reject) => { rejectLate = reject; }),
      });
      expect(outcome.kind).toBe('unconfirmed');
      expect(ledger.assignmentSnapshot('asg-late-fail').unconfirmedMicros).toBe(1_500_000);

      // Late definite sent failure WITHOUT an attached receipt arrives after timeout -> settles at the quote ($0.795456)!
      rejectLate(new ImageServiceFailure('unknown', 'sent', 'Late HTTP 500 without receipt'));
      await vi.waitFor(() => {
        const snap = ledger.assignmentSnapshot('asg-late-fail');
        expect(snap.unconfirmedMicros).toBe(0);
        expect(snap.settledMicros).toBe(795_456);
      });
      expect(ledger.get(resId)?.status).toBe('settled');
      expect(ledger.get(resId)?.estimated).toBe(true);
    });

    it('settles failed no-image calls honestly ($0 when documented unbilled, published single-image price otherwise) and never under-counts calls that returned an image', async () => {
      // 1. Documented unbilled provider error (no image, no usage) -> $0, not billed (provider documentation).
      const unbilled = resolvePaidImageSettlement({
        reported: { kind: 'none', failedWithoutImage: true, failedNoImageEstimateMicros: 33_600, notBilledPerProviderDocs: true },
        quoteMicros: 795_456,
        reservedMicros: 1_500_000,
      });
      expect(unbilled).toEqual({
        chargedMicros: 0,
        costStatus: 'reported',
        estimated: false,
        invalidUsageFlag: false,
        usageStatus: 'not-billed-provider-docs',
      });

      // 2. Failed call without image and without documented non-billing -> published single-image price, estimated.
      const estimated1K = resolvePaidImageSettlement({
        reported: { kind: 'none', failedWithoutImage: true, failedNoImageEstimateMicros: 33_600 },
        quoteMicros: 795_456,
        reservedMicros: 1_500_000,
      });
      expect(estimated1K).toEqual({
        chargedMicros: 33_600,
        costStatus: 'upper-bound',
        estimated: true,
        invalidUsageFlag: false,
        usageStatus: 'estimated-failed-no-image',
      });

      // 3. Call that returned an image with NO usage keeps the full upper-bound quote even if evidence tries to pass failedWithoutImage on a success path.
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment('asg-image-no-usage', 2_000_000);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);
      const resId = (await runner.reserveSingle({ assignmentId: 'asg-image-no-usage', taskId: 't-img', reservedMicros: 1_500_000 }))!;
      const imageWithoutUsage: GeneralImageServiceResult = attachAdapterSettlementEvidence(
        { pixels: VALID_RESULT.pixels, summary: 'ok', measurements: {}, chargedMicros: 795_456, reservedMicros: 1_500_000, costStatus: 'upper-bound' },
        { quoteMicros: 795_456, failedWithoutImage: true, failedNoImageEstimateMicros: 33_600, notBilledPerProviderDocs: true },
      );
      const imgOutcome = await runner.dispatchReserved({
        reservationId: resId,
        assignmentId: 'asg-image-no-usage',
        reservedMicros: 1_500_000,
        signal: new AbortController().signal,
        dispatch: async () => imageWithoutUsage,
      });
      expect(imgOutcome.kind).toBe('ok');
      if (imgOutcome.kind === 'ok') {
        expect(imgOutcome.receipt.chargedMicros).toBe(795_456);
        expect(imgOutcome.receipt.costStatus).toBe('upper-bound');
        expect(imgOutcome.estimated).toBe(true);
      }
      expect(ledger.assignmentSnapshot('asg-image-no-usage').settledMicros).toBe(795_456);

      // 4. Corrupt/invalid usage on a failed no-image call still fails closed at the full upper-bound quote with invalidUsageFlag.
      const invalidUsageFailure = resolvePaidImageSettlement({
        reported: { kind: 'none', failedWithoutImage: true, failedNoImageEstimateMicros: 33_600, notBilledPerProviderDocs: true, invalidUsageFlag: true },
        quoteMicros: 795_456,
        reservedMicros: 1_500_000,
      });
      expect(invalidUsageFailure).toMatchObject({
        chargedMicros: 795_456,
        costStatus: 'upper-bound',
        estimated: true,
        invalidUsageFlag: true,
      });
    });
  });

  it.each([false, true])('retains adapter disclosure after worker settlement (failure=%s)', async failure => {
    const ledger = createInMemoryImageReservationLedger();
    const runner = createPaidImageCallRunner(() => ledger);
    const reservedMicros = 250_000;
    const assignmentId = 'disclosure';
    await ledger.checkOrCreateAssignment(assignmentId, reservedMicros);
    const reservationId = await runner.reserveSingle({ assignmentId, taskId: 'disclosure', reservedMicros });
    const disclosure = { scope: 'crop' as const, cropRect: { x: 5, y: 7, width: 50, height: 60 }, referenceCount: 0, outboundBytes: 12_345 };
    const result = await runner.dispatchReserved({
      assignmentId, reservationId: reservationId!, reservedMicros, signal: new AbortController().signal,
      dispatch: async () => {
        const sent = { ...VALID_RESULT, reservedMicros, disclosure };
        if (failure) throw new ImageServiceFailure('invalid', 'sent', undefined, undefined, undefined, sent);
        return sent;
      },
    });
    expect(result).toMatchObject({ kind: failure ? 'failed-settled' : 'ok', receipt: { disclosure } });
    expect(ledger.assignmentSnapshot(assignmentId).calls).toMatchObject([{ status: 'settled', disclosure }]);
  });
});

describe('imageServiceFailure', () => {
  describe('image service failures', () => {
    it.each([[402, 'billing'], [401, 'auth'], [403, 'auth'], [404, 'model-unavailable'], [429, 'rate'], [400, 'input'], [413, 'input'], [500, 'unknown']] as const)('classifies HTTP %i without provider text', (status, kind) => {
      const failure = imageFailureForStatus(status);
      expect(failure.kind).toBe(kind);
      expect(failure.dispatch).toBe('sent');
      expect(failure.message).toBe('The image service request failed.');
    });
  });

  it('keeps a closed diagnostic separate from the fixed message and accounting fields', () => {
    const diagnostic = { revision: GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION, reason: 'jpeg-profile' as const };
    const failure = new ImageServiceFailure('invalid', 'sent', 'Fixed adapter refusal.', diagnostic);
    expect(failure).toMatchObject({ kind: 'invalid', dispatch: 'sent', message: 'Fixed adapter refusal.', diagnostic });
    expect(new ImageServiceFailure('unknown', 'unknown').diagnostic).toBeUndefined();
  });
});

describe('sharedAllowancePaidTurn.policy', () => {
/**
 * Pins what happens when a sibling task spends a shared allowance between this task's planning and its extra paid
 * call: the worker's reservation ledger checks the shared remainder again when it reserves, so the call is refused
 * unsent. Two real task ledgers reserve through one real worker ledger; only the provider is a double.
 */

const HOLD = 200_000;
const SHARED = 'shared-photos';
const source: GeneralImageAsset = { id: 'source', name: 'photo.webp', role: 'source', ...encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(120))! };
const disposers: (() => void)[] = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

/** One task's ledger. Its calls reserve in `workerLedger` before the provider double is reached, as the worker does. */
function task(workerLedger: ImageReservationLedger, taskId: string, sent: string[], chargedMicros: number) {
  let calls = 0;
  const imageEdit: GeneralImageWorkerPort['imageEdit'] = async request => {
    const reservationId = `${taskId}-${String(++calls)}`;
    const reserved = await workerLedger.reserveAssignmentCall('image',
      { reservationId, assignmentId: SHARED, taskId, reservedMicros: request.maxCostMicros }, new AbortController().signal);
    if (!reserved) throw new GeneralImageImageServiceError('unknown', 'notSent');
    sent.push(reservationId);
    await workerLedger.settle(reservationId, { chargedMicros, costStatus: 'reported', estimated: false });
    return { pixels: encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(140))!, summary: 'Edited.', measurements: {}, chargedMicros, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros };
  };
  let view = { assignmentId: SHARED, taskId, imageReceipts: [] } as unknown as GeneralImageTaskView;
  const spend = createGeneralImageSpendLedger({ imageEdit } as unknown as GeneralImageWorkerPort, {
    view: () => view,
    set: partial => { view = { ...view, ...partial, assignmentId: SHARED, taskId }; },
    disposed: () => false, hasSharedAllowance: () => true, now: Date.now, journal: vi.fn(),
  });
  disposers.push(() => spend.dispose());
  const dispatch = () => spend.dispatchImageEdit({
    version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, prompt: 'Edit.', source, mask: null, maxCostMicros: HOLD,
  }, { signal: new AbortController().signal, live: () => true, begin: vi.fn(), end: vi.fn(), onDelivered: result => result.pixels });
  return { spend, dispatch };
}

it('the browser reads the same whole-photo minimums the Gemini service enforces', () => {
  const service = (executionRevision: string) => ({ provider: 'gemini', model: 'm', maxCostMicrosPerCall: 1, executionRevision });
  expect(GEMINI_WHOLE_PHOTO_MIN_HOLD_MICROS).toBe(GEMINI_IMAGE_MIN_RESERVATION_MICROS);
  expect(GEMINI_LITE_WHOLE_PHOTO_MIN_HOLD_MICROS).toBe(GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS);
  expect(wholePhotoMinimumHoldMicros(service(`gemini-image-jpeg-v4${GEMINI_IMAGE_LITE_REVISION_SUFFIX}`))).toBe(GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS);
  expect(wholePhotoMinimumHoldMicros(service(`gemini-image-jpeg-v4${GEMINI_ROUTED_REVISION_SUFFIX}`))).toBeNull();
});

describe('an extra paid call on an allowance shared with a sibling task', () => {
  it.each([
    ['a sibling\'s image call lands in between: the extra call is refused unsent', 'image', ['b-1', 'a-1']],
    ['a sibling\'s model spend lands in between: the extra call is refused unsent', 'model', ['a-1']],
    ['nobody else spends: the extra call is sent', null, ['a-1', 'a-2']],
  ] as const)('%s', async (_name, siblingSpends, expectedSent) => {
    const workerLedger = createInMemoryImageReservationLedger();
    // The shared total covers exactly two holds, whoever takes them and for images or the model.
    expect((await workerLedger.checkOrCreateAssignment(SHARED, 2 * HOLD, { modelMicros: HOLD, totalMicros: 2 * HOLD })).ok).toBe(true);
    const sent: string[] = [];
    const a = task(workerLedger, 'a', sent, 47_000);
    const b = task(workerLedger, 'b', sent, HOLD);

    // Task A reads the shared remainder ($0.40) and plans its first call and one retry beside it.
    a.spend.startAssignment(10 * HOLD, false, ['regional']);
    a.spend.planTurn(HOLD, workerLedger.assignmentSnapshot(SHARED).remainingMicros);
    expect(a.spend.pendingPaidTurn()).toEqual({ remainingImages: 2, pausedProposalImages: null, remainingExtraHolds: [HOLD] });

    if (siblingSpends === 'image') {
      b.spend.startAssignment(10 * HOLD, false);
      await b.dispatch();
    } else if (siblingSpends === 'model') {
      // Model spend leaves the image category untouched: only the shared total can refuse the extra call.
      const hold = { reservationId: 'b-model', assignmentId: SHARED, taskId: 'b', reservedMicros: HOLD };
      expect(await workerLedger.reserveAssignmentCall('model', hold, new AbortController().signal)).toBe(true);
      await workerLedger.settle('b-model', { chargedMicros: HOLD, costStatus: 'reported', estimated: false });
    }
    await a.dispatch();
    const beforeExtra = workerLedger.assignmentSnapshot(SHARED);
    if (siblingSpends) {
      // A's own slot is still free, so A's ledger lets the call through; the worker's ledger refuses the reservation.
      expect(a.spend.turnSlots().freeExtraHolds).toEqual([HOLD]);
      expect(beforeExtra.remainingMicros).toBeLessThan(HOLD);
      await expect(a.dispatch()).rejects.toBeInstanceOf(GeneralImageImageServiceError);
      expect(workerLedger.assignmentSnapshot(SHARED)).toMatchObject({ heldMicros: 0, remainingMicros: beforeExtra.remainingMicros });
      expect(a.spend.state.imageHeldMicros).toBe(0);
    } else {
      await a.dispatch();
    }
    expect(sent).toEqual(expectedSent);
    // Whatever the order, the shared total is never exceeded and nothing stays held.
    const end = workerLedger.assignmentSnapshot(SHARED);
    expect(end.settledMicros + end.heldMicros + end.unconfirmedMicros).toBeLessThanOrEqual(2 * HOLD);
    expect(end.calls.filter(call => call.status !== 'settled')).toEqual([]);
  });
});
});

/** One whole-photo Gemini call through the paid runner: what the card shows, what is held, what the call is quoted at and what it costs. */
describe('a whole photo in its own shape at 2K: shown, held, quoted and charged', () => {
  const model = 'gemini-nano-banana-3';
  async function send(width: number, height: number, reportsUsage: boolean) {
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rgba.set([60 + Math.round(x * 120 / width), 80 + Math.round(y * 100 / height), (x >> 6 ^ y >> 6) & 1 ? 150 : 90, 255], (y * width + x) * 4);
    const sent: { response_format: { aspect_ratio: string; image_size: '1K' | '2K' } }[] = [];
    const adapter = createGeminiFullFrameImageService({
      apiKey: 'local-test-key', maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS, imageSize: 'auto', focusWindow: 'auto', allowApprovedReference: true,
      fetcher: async (_url, init) => {
        if (init?.method !== 'POST') return Response.json({ models: [{ name: `models/${model}` }] });
        const body = JSON.parse(String(init.body));
        sent.push(body);
        // The stand-in returns the picture it was sent, as a JPEG of the same size.
        const picture = await decodePngPixels(Buffer.from(body.input.find((part: { type: string }) => part.type === 'image').data, 'base64'));
        const data = jpeg.encode({ width: picture.width, height: picture.height, data: Buffer.from(picture.data) }, 90).data.toString('base64');
        const image = body.response_format.image_size === '2K' ? 1680 : 1120;
        const usage = { total_input_tokens: 1300, initial_input_tokens: 1300, total_cached_tokens: 0,
          input_tokens_by_modality: [{ modality: 'text', tokens: 180 }, { modality: 'image', tokens: 1120 }],
          total_output_tokens: image, output_tokens_by_modality: [{ modality: 'image', tokens: image }], total_tool_use_tokens: 0, total_thought_tokens: 200, total_tokens: 1500 + image };
        return Response.json({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data }] }], ...(reportsUsage ? { usage } : {}) });
      },
    });
    const signal = new AbortController().signal, imageService = (await adapter.status(signal))!;
    const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, height, rgba)! };
    const request: GeneralImageServiceRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'shape', intentEpoch: 0, prompt: 'Replace the backdrop with pale oak.', source, mask: null, imageService,
      maxCostMicros: imageService.maxCostMicrosPerCall, markedPhoto: { share: 1, photo: source, transform: null },
    };
    const ledger = createInMemoryImageReservationLedger();
    await ledger.checkOrCreateAssignment('shape', 5_000_000);
    const runner = createPaidImageCallRunner(() => ledger, 60_000);
    const reservedMicros = imageService.maxCostMicrosPerCall;
    const reservationId = (await runner.reserveSingle({ assignmentId: 'shape', taskId: 'shape', reservedMicros }))!;
    let quoted = 0, held = 0;
    const outcome = await runner.dispatchReserved({
      reservationId, reservedMicros, signal,
      dispatch: adapterSignal => withImageEscalationAudit(imageService, async body => {
        quoted = body.quotedMicros;
        held = ledger.assignmentSnapshot('shape').heldMicros;
        return true;
      }, () => adapter.imageEdit(request, adapterSignal)),
    });
    expect(outcome.kind).toBe('ok');
    const { settledMicros, heldMicros } = ledger.assignmentSnapshot('shape');
    expect(heldMicros).toBe(0);
    expect(sent).toHaveLength(1);
    return {
      canvas: sent[0]!.response_format, quoted, held, charged: settledMicros,
      shares: [sentPhotoShare(request, 1), outgoingPhotoShare(request)],
      shown: GENERAL_IMAGE_SEND_CARD_COPY.sharedImageServiceDetail(model, generalImageMoney(imageService.maxCostMicrosPerCall)),
    };
  }
  const usageCost = (image: number) => Math.ceil(1300 * 1.5 + image * 30 + 200 * 7.5);

  it.each([[1600, 1600, '1:1'], [1200, 1600, '3:4'], [1600, 1200, '4:3']] as const)('%i x %i goes on the %s canvas at the 2K price', async (width, height, ratio) => {
    const call = await send(width, height, true);
    expect(call.canvas).toMatchObject({ aspect_ratio: ratio, image_size: '2K' });
    expect(call.quoted).toBe(geminiImageCostBound(model, '2K'));
    expect(call.charged).toBe(usageCost(1680));
    // The card names the most a call may hold; the hold is that amount and covers the 2K quote.
    expect(call.shown).toContain('up to $1.50 reserved per image');
    expect(call.held).toBe(1_500_000);
    expect(call.quoted).toBeLessThan(call.held);
    expect(call.shares).toEqual([1, 1]);
  }, 60_000);

  it('a reply without usage settles a square photo at the 2K quote, and a 1000 px square stays at the 1K price', async () => {
    expect(await send(1600, 1600, false)).toMatchObject({ held: 1_500_000, quoted: 812_256, charged: 812_256 });
    expect(await send(1000, 1000, true)).toMatchObject({ canvas: { image_size: '1K' }, held: 1_500_000, quoted: 795_456, charged: usageCost(1120) });
  }, 60_000);
});

describe('paidResponseArchive', () => {
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const request: GeneralImageServiceRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'fixture-task', intentEpoch: 0,
  source: { id: 'source', role: 'source', name: 'Photo', ...encodeGeneralImagePixels(2, 1, Uint8Array.of(12, 21, 43, 255, 48, 49, 50, 255))! },
  mask: null, prompt: 'fixture request prompt', maxCostMicros: 500_000,
};

it('archives an exact paid image before the adapter rejects its dimensions, without response text or credentials', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const raw = Buffer.from(encodeRgba8Png({ width: 3, height: 2, data: new Uint8Array(24).fill(255) }));
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({
    data: [{ b64_json: raw.toString('base64'), revised_prompt: 'SECRET PROVIDER TEXT' }],
    usage: { input_tokens: 1500, output_tokens: 1000, input_tokens_details: { text_tokens: 500, image_tokens: 1000 } },
  }));
  const backend = createGeneralImageLauncherBackend(
    generalImageLauncherBackendConfiguration(['--planner-provider', 'openai', '--image-cost-micros', '500000']),
    { OPENAI_API_KEY: 'SECRET KEY', GENERAL_IMAGE_EVAL_PAID_ARCHIVE: root }, 'worker', fetcher,
  );
  await expect(backend.imageEdit(request, new AbortController().signal)).rejects.toMatchObject({ dispatch: 'sent', receipt: { costStatus: 'actual' } });
  expect(fetcher).toHaveBeenCalledOnce();
  const calls = await readdir(root);
  expect(calls).toHaveLength(1);
  const dir = join(root, calls[0]!);
  const receiptText = await readFile(join(dir, 'receipt.json'), 'utf8');
  const receipt = JSON.parse(receiptText);
  expect(receipt).toMatchObject({ provider: 'openai', outcome: 'failure', responses: 1,
    images: [{ file: 'response-0-0.png', format: 'png', width: 3, height: 2, bytes: raw.length, nonOpaquePixels: 0, minAlpha: 255 }] });
  expect(await readFile(join(dir, 'response-0-0.png'))).toEqual(raw);
  expect(receiptText).not.toContain('SECRET');
  expect(receiptText).not.toContain(request.prompt);
  const files = await readdir(dir);
  const contents = await Promise.all(files.map(file => readFile(join(dir, file))));
  expect(contents.some(bytes => bytes.includes(Buffer.from('SECRET')))).toBe(false);
  // The engine's own prompt is filed only in the replay request (a $0 replay needs it), never in the receipt.
  expect(files.filter((_, index) => contents[index]!.includes(Buffer.from(request.prompt)))).toEqual(['replay-request.json']);
  expect((await readdir(dir)).sort()).toEqual(['input-0.png', 'receipt.json', 'replay-request.json', 'replay-source.png', 'response-0-0.png']);
});

it.each([false, true])('preserves accepted adapter output and outbound bytes with streaming=%s', async streaming => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const sent: Uint8Array[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    const file = (init!.body as FormData).get('image[]') as File;
    const raw = new Uint8Array(await file.arrayBuffer()); sent.push(raw);
    const b64 = Buffer.from(raw).toString('base64');
    if (!streaming) return Response.json({ data: [{ b64_json: b64 }] });
    const frames = [
      { type: 'image_edit.partial_image', partial_image_index: 0, b64_json: b64 },
      { type: 'image_edit.completed', b64_json: b64 },
    ];
    return new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\r\n\r\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
  });
  const base = createOpenAIImageService({ apiKey: 'fixture', maxCostMicrosPerCall: 500_000, fetcher });
  expect(withPaidResponseArchive(base, undefined, 'openai')).toBe(base);
  const signal = new AbortController().signal;
  const partial = streaming ? vi.fn() : undefined;
  const original = await base.imageEdit(request, signal, partial);
  const archived = await withPaidResponseArchive(base, root, 'openai').imageEdit(request, signal, partial);
  expect(archived).toEqual(original);
  expect(sent[1]).toEqual(sent[0]);
  const [call] = await readdir(root);
  const receipt = JSON.parse(await readFile(join(root, call!, 'receipt.json'), 'utf8'));
  expect(receipt.outcome).toBe('success');
  expect(receipt.responses).toBe(streaming ? 2 : 1);
  expect(receipt.images).toHaveLength(streaming ? 2 : 1);
  expect(receipt.inputs).toHaveLength(1);
  expect(await readFile(join(root, call!, 'input-0.png'))).toEqual(Buffer.from(sent[0]!));
  for (const image of receipt.images) {
    const raw = await readFile(join(root, call!, image.file));
    expect(raw).toEqual(Buffer.from(sent[0]!));
    expect(await decodePngPixels(raw)).toMatchObject({ width: image.width, height: image.height });
  }
});

it('archives Gemini JPEG parts, extra images and malformed metadata before an envelope refusal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const raw = jpeg.encode({ width: 3, height: 2, data: Buffer.alloc(24, 255) }).data;
  const failure = new Error('fixture refusal');
  const base = {
    status: vi.fn(), imageEdit: vi.fn(async () => {
      await archivePaidProviderResponse({ model: 'SECRET', steps: [{ type: 'model_output', content: [
        { type: 'text', text: 'SECRET' }, { type: 'image', data: raw.toString('base64'), mime_type: 'wrong/type' },
        { type: 'image', data: 'not base64 SECRET' },
      ] }], outputs: [{ type: 'image', data: raw.toString('base64') }] });
      throw failure;
    }),
  };
  await expect(withPaidResponseArchive(base, root, 'gemini').imageEdit(request, new AbortController().signal)).rejects.toBe(failure);
  const [call] = await readdir(root);
  const text = await readFile(join(root, call!, 'receipt.json'), 'utf8');
  const receipt = JSON.parse(text);
  expect(receipt).toMatchObject({ outcome: 'failure', responses: 1, invalidImages: 1 });
  expect(receipt.images).toHaveLength(2);
  for (const image of receipt.images) {
    expect(image).toMatchObject({ format: 'jpeg', width: 3, height: 2 });
    expect(await readFile(join(root, call!, image.file))).toEqual(raw);
  }
  expect(text).not.toContain('SECRET');
});

it('captures a real Gemini adapter refusal after the paid response and input are received', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const raw = jpeg.encode({ width: 3, height: 2, data: Buffer.alloc(24, 255) }).data;
  const model = 'gemini-nano-banana-2.1';
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method !== 'POST'
    ? Response.json({ models: [{ name: `models/${model}` }] })
    : Response.json({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: raw.toString('base64') }] }] }));
  const base = createGeminiImageService({ model, apiKey: 'fixture', maxCostMicrosPerCall: 1_500_000, fetcher });
  const imageService = await base.status(new AbortController().signal);
  await expect(withPaidResponseArchive(base, root, 'gemini').imageEdit({ ...request, imageService, maxCostMicros: 1_500_000 }, new AbortController().signal)).rejects.toMatchObject({ dispatch: 'sent' });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const [call] = await readdir(root);
  const receipt = JSON.parse(await readFile(join(root, call!, 'receipt.json'), 'utf8'));
  expect(receipt.responses).toBe(1);
  expect(receipt.images).toHaveLength(1);
  expect(receipt.inputs).toHaveLength(1);
  expect(await readFile(join(root, call!, 'response-0-0.jpeg'))).toEqual(raw);
});

it('rejects held-out paths before dispatch and isolates concurrent paid calls', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const base = { status: vi.fn(), imageEdit: vi.fn(async () => {
    await archivePaidProviderResponse({ data: [] });
    throw new Error('fixture refusal');
  }) };
  expect(() => withPaidResponseArchive(base, join(root, 'heldout'), 'openai')).toThrow('development archive');
  expect(base.imageEdit).not.toHaveBeenCalled();
  const wrapped = withPaidResponseArchive(base, root, 'openai');
  await Promise.allSettled([wrapped.imageEdit(request, new AbortController().signal), wrapped.imageEdit({ ...request, taskId: 'second' }, new AbortController().signal)]);
  const calls = await readdir(root);
  expect(calls).toHaveLength(2);
  const receipts = await Promise.all(calls.map(async call => JSON.parse(await readFile(join(root, call, 'receipt.json'), 'utf8'))));
  expect(new Set(receipts.map(row => row.taskSha256)).size).toBe(2);
  expect(receipts.every(row => row.responses === 1 && row.outcome === 'failure')).toBe(true);
});

it('records alpha on exact archived PNG bytes, including masks, without losing malformed returns', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paid-alpha-archive-')); roots.push(root);
  const raw = Buffer.from(encodeRgba8Png({ width: 3, height: 1, data: Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 0, 7, 8, 9, 128) }));
  const base = { status: vi.fn(), imageEdit: vi.fn(async () => {
    await archivePaidProviderResponse({ data: [{ b64_json: raw.toString('base64') }, { b64_json: Buffer.from('bad image').toString('base64') }] });
    throw new Error('fixture refusal');
  }) };
  await expect(withPaidResponseArchive(base, root, 'openai').imageEdit(request, new AbortController().signal)).rejects.toThrow('fixture refusal');
  const [call] = await readdir(root);
  const receipt = JSON.parse(await readFile(join(root, call!, 'receipt.json'), 'utf8'));
  expect(receipt.images).toMatchObject([{ nonOpaquePixels: 2, minAlpha: 0 }, { nonOpaquePixels: null, minAlpha: null }]);
  expect(await readFile(join(root, call!, 'response-0-0.png'))).toEqual(raw);
});

it('files carrier planes and check measurements beside the paid response, and does nothing outside an archive', async () => {
  expect(paidCarrierDiagnostics()).toBeNull();
  const root = await mkdtemp(join(tmpdir(), 'paid-archive-')); roots.push(root);
  const plane = Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 255);
  const service = withPaidResponseArchive({ status: async () => ({ available: true }), imageEdit: async () => {
    const diagnostics = paidCarrierDiagnostics()!;
    diagnostics.plane('frame', 2, 1, plane);
    plane.fill(0); // the composition zeroes its frame after the copy is taken
    diagnostics.checks({ outcome: 'refused', checks: { exteriorResidual: 12.8, rejectedCheck: 'exterior-residual' } });
    await diagnostics.flush();
    throw new Error('refused');
  } } as never, root, 'gemini');
  await expect(service.imageEdit(request, new AbortController().signal)).rejects.toThrow('refused');
  const [call] = await readdir(root);
  const dir = join(root, call!);
  expect((await readdir(dir)).sort()).toEqual(['checks-0.json', 'plane-frame.png', 'receipt.json', 'replay-request.json', 'replay-source.png']);
  expect(JSON.parse(await readFile(join(dir, 'checks-0.json'), 'utf8'))).toEqual({ outcome: 'refused', checks: { exteriorResidual: 12.8, rejectedCheck: 'exterior-residual' } });
  expect(Array.from((await decodePngPixels(await readFile(join(dir, 'plane-frame.png')))).data)).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
});
});
