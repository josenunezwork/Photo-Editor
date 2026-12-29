import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { planGeminiOutlineCanvas, renderGeminiOutlineCarrier, type GeminiOutlineBody } from '../generalImageWorker/geminiOutlineRequest';
import { hash } from './identity';
import type { MethodRunRow } from './methodRun';
import { holdThenSend, type PaidReply, type PaidSender } from '../quality/paidDoor';
import { keyWrapperNeverStarted, nothingLeft } from '../quality/neverSent';
import { openFilesUnder } from '../quality/openFiles.testFixture';
import { paidOutlineCandidates, runPaidOutline as run } from './paidOutline';
import { NANO_BANANA_3_OUTLINE_PRICING, openPaidOutlineLedger, paidOutlineSpendCap, type PaidOutlinePricing } from './paidOutlineSpend';
import { combineReleaseReport, parseReleaseArgs, planCatalogueRelease, releaseSummaryText, runCatalogueRelease } from './release';

// Synthetic only: a striped ellipse on a light sweep, and a "provider reply" that is the sent canvas with the ellipse cut out.
const W = 1024, H = 1024;
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

function photo(seed: number) {
  const png = new PNG({ width: W, height: H });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4, inside = ((x - 512) / 260) ** 2 + ((y - 520) / 200) ** 2 <= 1;
    const stripe = Math.sin(x * 0.2 + y * 0.11 + seed) * 40, bg = 190 + 16 * (y / H);
    png.data[o] = inside ? 150 + stripe : bg; png.data[o + 1] = inside ? 70 + stripe * 0.6 : bg; png.data[o + 2] = inside ? 40 + stripe * 0.3 : bg;
    png.data[o + 3] = 255;
  }
  return PNG.sync.write(png);
}

/** Replies with the exact canvas the request planned, cut to the ellipse; counts calls. */
function provider(usage: unknown = { total_input_tokens: 1100, total_output_tokens: 1120, total_thought_tokens: 900 }) {
  const send = vi.fn(async (body: GeminiOutlineBody): Promise<PaidReply> => {
    void body;
    const source = PNG.sync.read(photo(1));
    const plan = planGeminiOutlineCanvas(W, H);
    const carrier = renderGeminiOutlineCarrier({ width: W, height: H, rgba: new Uint8Array(source.data) }, plan);
    const reply = new PNG({ width: carrier.width, height: carrier.height });
    reply.data.set(carrier.rgba);
    for (let y = 0; y < carrier.height; y++) for (let x = 0; x < carrier.width; x++) {
      const sx = x * W / carrier.width, sy = y * H / carrier.height;
      reply.data[(y * carrier.width + x) * 4 + 3] = ((sx - 512) / 260) ** 2 + ((sy - 520) / 200) ** 2 <= 1 ? 255 : 0;
    }
    return { httpStatus: 200, body: { steps: [{ content: [{ type: 'image', mime_type: 'image/png', data: PNG.sync.write(reply).toString('base64') }] }], usage } };
  });
  return send;
}

const held = (source: string, sha: string | null, failures = ['not-separated'], route = 'smooth-backdrop'): MethodRunRow => ({
  source, sourceSha256: sha, originalUnchanged: true, status: 'needs-check', failures, outputs: [], execution: { subject: { route } } });

async function folder(names: readonly string[]) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/paid-outline-test-')); roots.push(root);
  const input = join(root, 'input'), out = join(root, 'out');
  await mkdir(input); await mkdir(out);
  const rows: MethodRunRow[] = [];
  for (const [index, name] of names.entries()) {
    // Each file is a different picture (the stripes move), so each has its own hash; only the first matches the reply.
    const bytes = photo(index + 1);
    await writeFile(join(input, name), bytes);
    rows.push(held(name, hash(bytes)));
  }
  return { root, input, out, rows };
}

const runPaidOutline = ({ send, ...input }: Omit<Parameters<typeof run>[0], 'door'> & { send: PaidSender }) => run({ ...input, door: holdThenSend(send) });
const pricing: PaidOutlinePricing = NANO_BANANA_3_OUTLINE_PRICING;
const RESERVE = pricing.reserve('gemini-nano-banana-3')!;

describe('paid outline: what may be sent', () => {
  it('offers only quiet outline holds, never a scene, a person, an enlargement hold or a lifestyle hold', () => {
    const rows = [held('a.jpg', 'a'.repeat(64)), held('b.jpg', 'b'.repeat(64), ['not-separated'], 'busy-scene'),
      held('c.jpg', 'c'.repeat(64), ['not-separated; person-or-animal']), held('d.jpg', 'd'.repeat(64), ['source-enlargement-required']),
      { ...held('e.jpg', 'e'.repeat(64)), holdReason: 'lifestyle-source' as MethodRunRow['holdReason'] },
      { ...held('g.jpg', '9'.repeat(64)), holdReason: 'room-scene:ground-not-plain' as const }, held('f.jpg', null),
      { ...held('g.jpg', 'g'.repeat(64)), status: 'written' as const }];
    expect(paidOutlineCandidates(rows).map(row => row.source)).toEqual(['a.jpg']);
  });
});

describe('paid outline: the flag', () => {
  it('is off unless asked for, needs a cap, and refuses a cap on its own', () => {
    expect(parseReleaseArgs(['--in', 'p', '--out', 'r'])).not.toHaveProperty('paidOutlineCapMicros');
    expect(parseReleaseArgs(['--in', 'p', '--out', 'r', '--paid-outline', '--spend-cap', '2.5']).paidOutlineCapMicros).toBe(2_500_000);
    for (const extra of [['--paid-outline'], ['--spend-cap', '2'], ['--paid-outline', '--spend-cap', '0'], ['--paid-outline', '--spend-cap', '-1'],
      ['--paid-outline', '--spend-cap', 'lots'], ['--paid-outline', '--paid-outline', '--spend-cap', '1']]) {
      expect(() => parseReleaseArgs(['--in', 'p', '--out', 'r', ...extra]), extra.join(' ')).toThrow();
    }
    expect(() => paidOutlineSpendCap(undefined)).toThrow('--spend-cap');
  });

  const prepared = (source: string) => ({ sourceImage: source, listingId: source, imageId: source, status: 'held' as const, complete: true,
    approvedForRelease: false, sourceSha256: 'a'.repeat(64), outputs: [], exceptions: [{ reason: 'x', blocking: true }] });

  it('sends nothing and reports a local run when the flag is absent', async () => {
    const { input, root } = await folder(['a.png']);
    const outline = vi.fn();
    const report = await runCatalogueRelease({ input, out: join(root, 'release') },
      { prepare: async () => [prepared('a.png')], method: async () => [held('a.png', 'a'.repeat(64))], outline });
    expect(outline).not.toHaveBeenCalled();
    expect(report).toMatchObject({ localOnly: true, providerRequests: 0, providerSpend: 0, held: 1 });
    expect(report).not.toHaveProperty('paidOutline');
    expect(await planCatalogueRelease({ input, out: join(root, 'plan') })).toMatchObject({ localOnly: true, stages: ['prepare', 'method'] });
  });

  it('with the flag, runs Method again in its own folder on admitted photos only and reports the spend', async () => {
    const { input, root } = await folder(['a.png', 'b.png']);
    const out = join(root, 'release');
    const method = vi.fn(async (options: { sources?: readonly string[]; mattes?: string }) => options.mattes
      ? [{ ...held('a.png', 'a'.repeat(64)), status: 'written' as const, failures: [], outputs: [{ path: 'a.jpg', sha256: 'f'.repeat(64), verified: true as const }] }]
      : [held('a.png', 'a'.repeat(64)), held('b.png', 'b'.repeat(64))]);
    const summary = { model: 'm', revision: 'r', eligible: 2, sent: 2, admitted: 1, refused: 1, failed: 0, cached: 0, notSent: 0,
      spend: { capMicros: 1_000_000, reservePerPhotoMicros: RESERVE, thisRunMicros: 90_000, ledgerMicros: 90_000 },
      photos: [{ source: 'a.png', status: 'admitted' as const }, { source: 'b.png', status: 'refused' as const, reason: 'split-subject' }] };
    const outline = vi.fn(async () => ({ summary, mattes: join(out, 'outline', 'mattes'), admittedSources: ['a.png'] }));
    const report = await runCatalogueRelease({ input, out, paidOutlineCapMicros: 1_000_000 },
      { prepare: async () => [prepared('a.png'), prepared('b.png')], method, outline });
    expect(outline).toHaveBeenCalledWith(expect.objectContaining({ capMicros: 1_000_000 }));
    expect(method).toHaveBeenLastCalledWith(expect.objectContaining({ sources: ['a.png'], out: join(out, 'outline', 'method'), mattes: join(out, 'outline', 'mattes') }));
    expect(report).toMatchObject({ localOnly: false, providerRequests: 2, providerSpend: 0.09, released: 0, held: 2, exitCode: 2, paidOutline: summary });
    expect(report.rows[0]).toMatchObject({ status: 'held', route: null, paidOutline: true, outputs: [], draft: { stage: 'outline', outputs: [{ path: 'outline/method/a.jpg' }] } });
    expect(report.rows[0]!.reasons.length).toBeGreaterThan(0);
    expect(report.rows[1]?.reasons).toContain('paid-outline-refused: split-subject');
  });

  it('counts a kept logo and a cut-off product on released photos only, not on a held draft that has them too', () => {
    const cut = (source: string) => ({ ...prepared(source), exceptions: [{ reason: 'mark', blocking: true }, { reason: 'render:product-touches-photo-edge(bottom=0.402,limit=0.025)', blocking: false }] });
    const written = (source: string): MethodRunRow => ({ ...held(source, 'a'.repeat(64), []), status: 'written', outputs: [{ path: source + '.png', sha256: 'f'.repeat(64), verified: true }],
      execution: { catalogueLogo: { status: 'kept-unsafe' } } });
    const summary = { model: 'm', revision: 'r', eligible: 1, sent: 1, admitted: 1, refused: 0, failed: 0, cached: 0, notSent: 0,
      spend: { capMicros: 1_000_000, reservePerPhotoMicros: RESERVE, thisRunMicros: 0, ledgerMicros: 0 }, photos: [{ source: 'b.png', status: 'admitted' as const }] };
    const report = combineReleaseReport([cut('a.png'), cut('b.png')], [written('a.png'), held('b.png', 'a'.repeat(64))], undefined, [], { summary, rows: [written('b.png')] });
    expect(report.rows.map(row => [row.status, row.draft?.stage])).toEqual([['released', undefined], ['held', 'outline']]);
    // The draft still says both to the person who looks at it.
    for (const row of report.rows) expect(row.advisory).toMatch(/logo kept: removal unsafe; the photo cuts the product off at the bottom$/u);
    expect(report).toMatchObject({ released: 1, held: 1, logoKeptUnsafe: 1, productCutOff: 1 });
    expect(releaseSummaryText(report, 'report.json')).toContain('1 of 2 photos released, 1 held, 1 with a logo kept, 1 to check because the photo cuts the product off.');
  });

  it('leaves the report byte for byte as it was when no outline stage ran', () => {
    const rows = [prepared('a.png')], method = [held('a.png', 'a'.repeat(64))];
    expect(JSON.stringify(combineReleaseReport(rows, method, undefined, [], undefined))).toBe(JSON.stringify(combineReleaseReport(rows, method)));
  });
});

describe('paid outline: spend', () => {
  it('reserves before a call, settles what the reply reports, and keeps only the matte', async () => {
    const { input, out, rows } = await folder(['a.png']);
    const send = provider();
    const first = await runPaidOutline({ input, out, rows, capMicros: 1_000_000, pricing, send });
    expect(first.summary).toMatchObject({ eligible: 1, sent: 1, admitted: 1, refused: 0, cached: 0, notSent: 0 });
    const expected = Math.ceil(1100 * 1.5 + 1120 * 30 + 900 * 7.5);
    expect(first.summary.spend).toEqual({ capMicros: 1_000_000, reservePerPhotoMicros: RESERVE, thisRunMicros: expected, ledgerMicros: expected });
    expect(expected).toBeLessThan(RESERVE);
    const ledger = (await readFile(join(out, 'outline', 'spend-ledger.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { event: string; micros: number });
    expect(ledger.map(entry => [entry.event, entry.micros])).toEqual([['reserved', RESERVE], ['settled', expected]]);
    const matte = PNG.sync.read(await readFile(join(out, 'outline', 'mattes', rows[0]!.sourceSha256 + '.png')));
    expect([matte.width, matte.height, matte.data[(520 * W + 512) * 4], matte.data[0]]).toEqual([W, H, 255, 0]);
    // The saved answer is final: a rerun sends nothing and spends nothing.
    const second = await runPaidOutline({ input, out, rows, capMicros: 1_000_000, pricing, send });
    expect(send).toHaveBeenCalledTimes(1);
    expect(second.summary).toMatchObject({ sent: 0, admitted: 1, cached: 1 });
    expect(second.summary.spend).toMatchObject({ thisRunMicros: 0, ledgerMicros: expected });
    expect(second.admittedSources).toEqual(['a.png']);
  });

  it('never starts a call that could pass the cap, across runs', async () => {
    const { input, out, rows } = await folder(['a.png', 'b.png', 'c.png']);
    expect(new Set(rows.map(row => row.sourceSha256)).size).toBe(3);
    const send = provider();
    const cap = RESERVE + 10;
    const first = await runPaidOutline({ input, out, rows, capMicros: cap, pricing, send, concurrency: 3 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(first.summary).toMatchObject({ sent: 1, notSent: 2 });
    expect(first.summary.spend.ledgerMicros).toBeLessThanOrEqual(cap);
    const again = await runPaidOutline({ input, out, rows, capMicros: 10, pricing, send });
    expect(send).toHaveBeenCalledTimes(1);
    expect(again.summary.sent).toBe(0);
  });

  it('never sends more photos than the count limit, even when the cap has room', async () => {
    const { input, out, rows } = await folder(['a.png', 'b.png', 'c.png']);
    const send = provider();
    const result = await runPaidOutline({ input, out, rows, capMicros: 5_000_000, pricing, send, concurrency: 3, maxPhotos: 2 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(result.summary).toMatchObject({ sent: 2, notSent: 1 });
    expect(result.summary.photos.filter(photo => photo.reason === 'photo-limit')).toHaveLength(1);
  });

  it('charges the whole reservation and stops when a reply is lost or cannot be priced', async () => {
    const { input, out, rows } = await folder(['a.png']);
    const lost = await runPaidOutline({ input, out, rows, capMicros: 1_000_000, pricing, send: async () => { throw new Error('socket'); } });
    expect(lost.summary).toMatchObject({ sent: 1, failed: 1, admitted: 0 });
    expect(lost.summary.spend.thisRunMicros).toBe(RESERVE);
    const other = await folder(['a.png']);
    const unpriced = await runPaidOutline({ ...other, capMicros: 1_000_000, pricing, send: provider({ total_input_tokens: 'many' }) });
    expect(unpriced.summary.spend.thisRunMicros).toBe(RESERVE);
    expect(unpriced.summary.admitted).toBe(1);
  });

  it.each([
    ['a lost reply', async (): Promise<PaidReply> => { throw new Error('socket'); }],
    ['a server error', async (): Promise<PaidReply> => ({ httpStatus: 503, body: null })],
  ] as const)('sends a photo once across four runs after %s, and again only when told to', async (_, lose) => {
    const { input, out, rows } = await folder(['a.png']);
    const send = vi.fn(lose), run = { input, out, rows, capMicros: 5_000_000, pricing, send };
    expect((await runPaidOutline(run)).summary.photos).toMatchObject([{ source: 'a.png', status: 'outcome-unknown' }]);
    for (let i = 0; i < 3; i++) {
      const { summary } = await runPaidOutline(run);
      expect(summary).toMatchObject({ sent: 0, notSent: 1, unknown: 1, photos: [{ source: 'a.png', status: 'outcome-unknown', earlier: true }],
        spend: { thisRunMicros: 0, ledgerMicros: RESERVE } });
    }
    expect(send).toHaveBeenCalledTimes(1);
    // The person's explicit repeat: a second charge beside the first, and a clear answer then ends the doubt.
    const answered = provider();
    const { summary } = await runPaidOutline({ ...run, send: answered, retryUnknown: true });
    expect(summary).toMatchObject({ sent: 1, admitted: 1 });
    expect(summary.spend.ledgerMicros).toBe(RESERVE + summary.spend.thisRunMicros);
    expect((await runPaidOutline({ ...run, send: answered, retryUnknown: true })).summary).toMatchObject({ sent: 0, cached: 1 });
    expect(answered).toHaveBeenCalledTimes(1);
  });

  it('does not send a photo again when the earlier run was killed during its call, or lost its reply before receipts existed', async () => {
    const { input, out, rows } = await folder(['killed.png', 'charged.png', 'refused.png']);
    await mkdir(join(out, 'outline'));
    const [killed, charged, refused] = rows.map(row => row.sourceSha256!) as [string, string, string];
    const line = (event: string, id: string, micros: number, status?: string) => JSON.stringify({ event, id, micros, capMicros: 5_000_000, at: '2026-12-22T00:00:00.000Z', status }) + '\n';
    await writeFile(join(out, 'outline', 'spend-ledger.jsonl'), line('reserved', killed, RESERVE) + line('reserved', charged, RESERVE)
      + line('settled', charged, RESERVE, 'upper-bound') + line('reserved', refused, RESERVE) + line('settled', refused, 0, 'no-charge'));
    const send = provider(), run = { input, out, rows, capMicros: 5_000_000, pricing, send };
    const first = await runPaidOutline(run);
    // The refused request cost nothing and was answered, so that photo is asked again as before.
    expect(first.summary.photos.filter(photo => photo.status === 'outcome-unknown').map(photo => photo.source)).toEqual(['charged.png', 'killed.png']);
    expect(send).toHaveBeenCalledTimes(1);
    const again = await runPaidOutline({ ...run, retryUnknown: true });
    expect(send).toHaveBeenCalledTimes(3);
    expect(again.summary).toMatchObject({ sent: 2 });
    // The killed run's open reservation is charged in full beside the repeat.
    expect(again.summary.spend.ledgerMicros).toBe(2 * RESERVE + 3 * Math.ceil(1100 * 1.5 + 1120 * 30 + 900 * 7.5));
  });

  it('charges nothing for a refused request and stops on an account refusal', async () => {
    const { input, out, rows } = await folder(['a.png']);
    const send = vi.fn(async (): Promise<PaidReply> => ({ httpStatus: 403, body: null }));
    const result = await runPaidOutline({ input, out, rows, capMicros: 1_000_000, pricing, send });
    expect(result.summary).toMatchObject({ sent: 1, failed: 1 });
    expect(result.summary.spend.thisRunMicros).toBe(0);
    expect(result.summary.photos[0]).toMatchObject({ status: 'failed', reason: 'provider-http-403' });
  });

  it('does not count a photo as sent when no key was found', async () => {
    const { input, out, rows } = await folder(['a.png', 'b.png']);
    const { summary } = await runPaidOutline({ input, out, rows, capMicros: 1_000_000, pricing, send: async () => ({ httpStatus: 0, body: null }), concurrency: 1 });
    expect(summary).toMatchObject({ sent: 0, spend: { thisRunMicros: 0 }, photos: [{ status: 'failed', reason: 'missing-key' }, { status: 'not-sent' }] });
    expect(summary.photos.some(photo => photo.left)).toBe(false);
  });

  it('calls a request unsent only when the key wrapper never became a process', async () => {
    const end = (path: string, args: string[]) => promisify(execFile)(path, args).then(() => null, (error: unknown) => error);
    expect(keyWrapperNeverStarted(await end(resolve('.tmp/no-such-wrapper'), []))).toBe(true);
    expect(keyWrapperNeverStarted(await end(process.execPath, ['-e', 'process.exit(2)']))).toBe(false);
    // A wrapper without a key ends by itself and never lets the sender say that the request leaves.
    expect(nothingLeft(await end(process.execPath, ['-e', 'process.exit(1)']))).toBe(true);
    expect(nothingLeft(await end(process.execPath, ['-e', 'process.stderr.write("gimpshop: the request leaves now\\n", () => process.exit(1))']))).toBe(false);
    const stopped = promisify(execFile)(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 50 }).then(() => null, (error: unknown) => error);
    expect(nothingLeft(await stopped)).toBe(false);
  });

  it('sends nothing when the model has no price', async () => {
    const { input, out, rows } = await folder(['a.png']);
    const send = provider();
    await expect(runPaidOutline({ input, out, rows, capMicros: 1_000_000, pricing, send, model: 'some-other-model' })).rejects.toThrow('no price');
    expect(send).not.toHaveBeenCalled();
  });

  it('closes its spending record also when the run fails before or during the first photo', async () => {
    const { input, out, rows } = await folder(['a.png']);
    const lost = () => { throw new Error('lost'); };
    for (const failing of [{ log: lost }, { photos: { bring: lost } as never }, { done: lost }]) {
      await expect(runPaidOutline({ input, out, rows, capMicros: 1_000_000, pricing, send: provider(), ...failing })).rejects.toThrow('lost');
      expect(openFilesUnder(out)).toEqual([]);
    }
  });

  it('counts a reservation an interrupted run left open, in full', async () => {
    const { out } = await folder([]);
    const path = join(out, 'ledger.jsonl');
    const first = await openPaidOutlineLedger(path, 100);
    expect(await first.reserve('a', 60)).toBe(true);
    await first.close();
    const second = await openPaidOutlineLedger(path, 100);
    expect(second.committedMicros()).toBe(60);
    expect(await second.reserve('b', 41)).toBe(false);
    expect(await second.reserve('b', 40)).toBe(true);
    await second.settle('b', 12, 'actual');
    expect(second.committedMicros()).toBe(72);
    await second.close();
  });
});
