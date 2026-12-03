import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi, afterEach } from 'vitest';
import type { SingleCallPayload, SingleCallReply } from '../engine-eval/imggenCoreFlowPilot';
import { openCleanPlateLedger } from './generatedCleanPlateSpend';

const id = 'v2-catalogue-mask-0534';
const quote = 136_779;
const payload: SingleCallPayload = { provider: 'gemini', model: 'offline', prompt: 'remove mark', sourcePngBase64: '',
  maskPngBase64: '', carrierWidth: 1024, carrierHeight: 1024, ratio: '1:1', imageSize: '1K', quality: 'low' };
const empty: SingleCallReply = { ok: false, errorClass: 'invalid-envelope', costStatus: 'actual', chargedMicros: 32_547 };
const success: SingleCallReply = { ok: true, costStatus: 'actual', chargedMicros: 51_357 };
const dirs: string[] = [];
afterEach(async () => { for (const path of dirs.splice(0)) await rm(path, { recursive: true, force: true }); });
async function path() {
  await mkdir('.tmp', { recursive: true });
  const dir = await mkdtemp(join(process.cwd(), '.tmp', 'empty-ledger-')); dirs.push(dir);
  return join(dir, 'spend.jsonl');
}

it.each([200_000, 169_326])('admits exactly one verified retry within cap %i and replays both receipts', async cap => {
  const file = await path(); const ledger = await openCleanPlateLedger(file, cap);
  const send = vi.fn().mockResolvedValueOnce(empty).mockResolvedValueOnce(success);
  try {
    await ledger.generate(id, quote, payload, send);
    expect(await ledger.generate(id, quote, payload, send, { attempt: 2 })).not.toBeNull();
    expect(await ledger.generate(id, quote, payload, send, { attempt: 2 })).toBeNull();
    expect(await ledger.generate(id, quote, payload, send)).toBeNull();
    expect(send).toHaveBeenCalledTimes(2);
    expect(ledger.snapshot()).toEqual({ capMicros: cap, settledMicros: 83_904, openReservedMicros: 0, attempted: 2, stopped: false });
  } finally { await ledger.close(); }
  const entries = (await readFile(file, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  expect(entries.map(e => [e.event, e.attempt])).toEqual([['reserved', undefined], ['settled', undefined], ['reserved', 2], ['settled', 2]]);
  const replay = await openCleanPlateLedger(file, cap);
  expect(replay.snapshot().settledMicros).toBe(83_904); await replay.close();
});

it.each([
  ['upper-bound', { ...empty, costStatus: 'upper-bound' }],
  ['no charge', { ...empty, costStatus: 'no-charge-reported', chargedMicros: 0 }],
  ['zero actual', { ...empty, chargedMicros: 0 }],
  ['non-empty actual', success], ['safety', { ...empty, finishReason: 'IMAGE_SAFETY' }],
  ['fatal', { ...empty, fatalBillingOrAuth: true }], ['overage', { ...empty, chargedMicros: quote + 1 }],
] satisfies [string, SingleCallReply][])('denies retry after %s', async (_name, reply) => {
  const ledger = await openCleanPlateLedger(await path(), 500_000); const send = vi.fn(async () => reply);
  try {
    await ledger.generate(id, quote, payload, send);
    expect(await ledger.generate(id, quote, payload, send, { attempt: 2 })).toBeNull();
    expect(send).toHaveBeenCalledOnce();
  } finally { await ledger.close(); }
});

it('denies a retry one micro below the full reservation boundary', async () => {
  const ledger = await openCleanPlateLedger(await path(), 169_325); const send = vi.fn(async () => empty);
  try {
    await ledger.generate(id, quote, payload, send);
    expect(await ledger.generate(id, quote, payload, send, { attempt: 2 })).toBeNull();
    expect(send).toHaveBeenCalledOnce();
  } finally { await ledger.close(); }
});

it.each(['double', 'upper-bound', 'zero', 'non-empty', 'absent', 'attempt-3', 'mismatch', 'cap'])('rejects forged replay sequence: %s', async kind => {
  const file = await path(); const cap = kind === 'cap' ? 169_325 : 500_000;
  const base = { id, spendCapMicros: cap, timestamp: 'offline' };
  const reserve = { ...base, event: 'reserved', micros: quote };
  const settle = { ...base, event: 'settled', micros: kind === 'zero' ? 0 : 32_547,
    status: kind === 'upper-bound' ? 'upper-bound' : 'actual',
    ...(kind === 'non-empty' ? {} : { verifiedEmptyReply: true }) };
  const retry = { ...reserve, attempt: kind === 'attempt-3' ? 3 : 2 };
  const entries: Record<string, unknown>[] = kind === 'absent' ? [retry] : [reserve, settle, retry];
  if (kind === 'double') entries.push({ ...settle, attempt: 2 }, retry);
  if (kind === 'mismatch') entries.push({ ...settle, attempt: 1 });
  await writeFile(file, entries.map(e => JSON.stringify(e)).join('\n') + '\n');
  await expect(openCleanPlateLedger(file, cap)).rejects.toThrow(/Invalid clean-plate/);
});

it('replays old ledgers without granting a new retry', async () => {
  const file = await path();
  const rows = [{ event: 'reserved', micros: quote }, { event: 'settled', micros: 32_547, status: 'actual' }];
  await writeFile(file, rows.map(e => JSON.stringify({ ...e, id, spendCapMicros: 500_000, timestamp: 'old' })).join('\n') + '\n');
  const ledger = await openCleanPlateLedger(file, 500_000);
  try {
    expect(ledger.snapshot()).toMatchObject({ attempted: 1, settledMicros: 32_547, stopped: false });
    expect(await ledger.generate(id, quote, payload, vi.fn(), { attempt: 2 })).toBeNull();
  } finally { await ledger.close(); }
});
