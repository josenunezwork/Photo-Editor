import { constants } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PAID_CUTOUT } from '@/lib/run/quality/choice';
import { openCleanPlateLedger } from '../catalogue/generatedCleanPlateSpend';
import { openPaidOutlineLedger } from '../catalogue/paidOutlineSpend';
import type { SingleCallPayload } from '../engine-eval/imggenCoreFlowPilot';
import { recordSpend } from '../spendTotal/record';
import { folderPlace, readQualityStanding, saveQualityChoice } from './choiceStore';
import { openFilesUnder } from './openFiles.testFixture';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'quality-files-')); });
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });

/** Makes every write through a file handle fail, as a full disk does. */
async function fullDisk() {
  const probe = await open(join(root, 'probe'), constants.O_CREAT | constants.O_RDWR), handle = Object.getPrototypeOf(probe) as typeof probe;
  await probe.close();
  return vi.spyOn(handle, 'writeFile').mockRejectedValue(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
}
const payload = { provider: 'gemini', imageSize: '1K', model: 'm' } as unknown as SingleCallPayload;

it('sees a file that is open, and no longer once it is closed', async () => {
  const file = await open(join(root, 'a.jsonl'), 'a');
  expect(openFilesUnder(root)).toEqual(['a.jsonl']);
  await file.close();
  expect(openFilesUnder(root)).toEqual([]);
});

it('uses one open file for a run of any length and none after it, also when calls and writes fail', async () => {
  const outline = await openPaidOutlineLedger(join(root, 'outline.jsonl'), 1_000, null);
  for (let call = 0; call < 40; call += 1) { await outline.reserve(`photo-${call}`, 10); await outline.settle(`photo-${call}`, 1, 'actual'); }
  await expect(outline.settle('never-held', 1, 'actual')).rejects.toThrow('sequence');
  const plates = await openCleanPlateLedger(join(root, 'plates.jsonl'), 3_000_000, null);
  for (let call = 1; call <= 20; call += 1) await plates.generate(`v2-catalogue-mask-${String(call).padStart(4, '0')}`, 1_000, payload, async () => ({ ok: true, chargedMicros: 10, costStatus: 'actual' }));
  expect(openFilesUnder(root)).toEqual(['outline.jsonl', 'plates.jsonl']);
  const disk = await fullDisk();
  await expect(outline.reserve('last', 10)).rejects.toThrow('ENOSPC');
  await expect(plates.generate('v2-catalogue-mask-0099', 1_000, payload, async () => ({ ok: true, chargedMicros: 10, costStatus: 'actual' }))).rejects.toThrow('ENOSPC');
  expect(disk).toHaveBeenCalledTimes(2);
  await outline.close(); await plates.close();
  expect(openFilesUnder(root)).toEqual([]);
});

it('leaves no file open when a record cannot be read or written', async () => {
  for (const [index, openLedger] of [openPaidOutlineLedger, openCleanPlateLedger].entries()) {
    const path = join(root, `damaged-${index}.jsonl`);
    await writeFile(path, '{"event":');
    for (let again = 0; again < 5; again += 1) await expect(openLedger(path, 1_000, null)).rejects.toThrow();
  }
  const directory = join(root, 'choices'), folder = join(root, 'photos');
  await mkdir(folder);
  const place = await folderPlace(folder), answer = { quality: 'best', limitMicros: 1_000 } as const;
  await saveQualityChoice(directory, place, answer);
  for (const text of ['{"v":1,', 'x'.repeat(20_000)]) {
    await writeFile(join(directory, (await readdir(directory))[0]!), text);
    expect(await readQualityStanding(directory, place, PAID_CUTOUT)).toMatchObject({ standing: 'unreadable' });
  }
  await fullDisk();
  await expect(saveQualityChoice(directory, place, answer)).rejects.toThrow('ENOSPC');
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await recordSpend(join(root, 'shared', 'uncapped-spend.jsonl'), { event: 'reserved', tool: 'paid-outline', run: 'r', call: 'c', micros: 1, reservedMicros: 1 });
  expect(openFilesUnder(root)).toEqual([]);
});
