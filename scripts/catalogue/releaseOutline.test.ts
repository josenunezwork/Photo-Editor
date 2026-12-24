import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { hash } from './identity';
import { holdThenSend } from '../quality/paidDoor';
import { runPaidOutline } from './paidOutline';
import { NANO_BANANA_3_OUTLINE_PRICING } from './paidOutlineSpend';
import { runCatalogueRelease } from './release';
import { drawnProvider, drawnRelease, drawnSecondOutline } from './releaseOutline.testFixture';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const RESERVE = NANO_BANANA_3_OUTLINE_PRICING.reserve('gemini-nano-banana-3')!;

async function world(photos: readonly string[], provider = drawnProvider()) {
  const release = await drawnRelease(photos, provider); roots.push(release.root);
  const run = async (capMicros?: number, second = drawnSecondOutline([])) => {
    provider.sent.length = release.made.length = 0;
    const report = await runCatalogueRelease({ input: release.input, out: release.out, recursive: false, ...(capMicros === undefined ? {} : { paidOutlineCapMicros: capMicros }) },
      { ...release.ports, secondOutlines: async () => [second.model], outline: options => runPaidOutline({ ...options, pricing: NANO_BANANA_3_OUTLINE_PRICING, door: holdThenSend(provider.send), concurrency: 1 }) });
    return { report, draft: (source: string) => report.rows.find(row => row.source === source)?.draft?.outputs[0] };
  };
  return { ...release, run };
}

it('goes on after the limit is raised or a photo is added, sends only what is new, and leaves the kept pictures as they were', async () => {
  const { input, out, run, put, made, provider } = await world(['a.png', 'b.png']);
  const first = await run(RESERVE + 10);
  expect(provider.sent).toEqual(['a.png']);
  expect(first.report).toMatchObject({ complete: true, held: 2, paidOutline: { admitted: 1, notSent: 1 } });
  const kept = first.draft('a.png')!, bytes = await readFile(join(out, kept.path));

  const raised = await run(2_000_000);
  expect(raised.report.error).toBeUndefined();
  expect(provider.sent).toEqual(['b.png']);
  expect(raised.draft('b.png')).toBeDefined();

  await put('c.png');
  const added = await run(2_000_000);
  expect(added.report.error).toBeUndefined();
  expect(provider.sent).toEqual(['c.png']);
  expect(added.report.rows.map(row => row.draft?.stage)).toEqual(['outline', 'outline', 'outline']);
  expect(await readFile(join(out, kept.path))).toEqual(bytes);
  expect(added.draft('a.png')!.sha256).toBe(kept.sha256);

  // Another photo under an old name: its paid answer belongs to the old one and is not used.
  await rm(join(input, 'a.png')); await put('a.png');
  await run(2_000_000);
  expect(provider.sent).toEqual(['a.png']);
  expect(made).toContain('a.png');
});

it('keeps the paid pictures in the report of a run that sends nothing', async () => {
  const { out, run, made, provider } = await world(['a.png', 'b.png']);
  const { draft } = await run(RESERVE + 10);
  const { report, draft: later } = await run();
  expect(provider.sent).toEqual([]);
  expect(made).toEqual([]);
  expect(later('a.png')).toEqual(draft('a.png'));
  expect(report).toMatchObject({ complete: true, providerRequests: 0, providerSpend: 0, paidOutline: { sent: 0, cached: 1, spend: { capMicros: RESERVE + 10, thisRunMicros: 0 } } });
  // A photo nobody asked about is not reported as refused money.
  expect(report.rows[1]!.reasons.join()).not.toContain('paid-outline');
  // Then a run that may send still does: a finished local run does not stand in its way.
  await run(2_000_000);
  expect(provider.sent).toEqual(['b.png']);
  expect(hash(await readFile(join(out, draft('a.png')!.path)))).toBe(draft('a.png')!.sha256);
});

it('keeps a picture whose price cannot be read, and sends nothing after it', async () => {
  const { run, provider } = await world(['a.png', 'b.png'], drawnProvider({ total_input_tokens: 'many' }));
  const { report, draft } = await run(2_000_000);
  expect(provider.sent).toEqual(['a.png']);
  expect(draft('a.png')).toBeDefined();
  expect(report.paidOutline).toMatchObject({ sent: 1, admitted: 1, notSent: 1, spend: { ledgerMicros: RESERVE } });
  expect(report.paidOutline!.photos[1]).toEqual({ source: 'b.png', status: 'not-sent', reason: 'charge-unconfirmed' });
});

it('never gives a photo with a paid picture to the second model, also not while the paid answers cannot be read', async () => {
  const { out, run } = await world(['a.png', 'b.png']), second = drawnSecondOutline(['a.png', 'b.png']);
  const first = await run(RESERVE + 10, second);
  expect(first.report.rows.map(row => row.draft?.stage)).toEqual(['outline', 'second-outline']);
  const ledger = join(out, 'outline', 'spend-ledger.jsonl'), record = await readFile(ledger);
  await writeFile(ledger, 'damaged\n');
  const unread = await run(undefined, second);
  expect(unread.report).toMatchObject({ complete: true });
  expect(unread.draft('a.png')).toBeUndefined();
  expect(second.tried).toHaveLength(1);
  // That run does not count as finished, so both pictures are back once the record can be read.
  await writeFile(ledger, record);
  const { report, draft } = await run(undefined, second);
  expect(draft('a.png')).toEqual(first.draft('a.png'));
  expect(report.rows.map(row => row.draft?.stage)).toEqual(['outline', 'second-outline']);
});
