import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { armTexts, COMPARE_CAP_USD, runCompare, type CompareCall } from './nameObjectCompare';

let out = '';
beforeEach(() => { out = mkdtempSync(join(tmpdir(), 'compare-')); vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { rmSync(out, { recursive: true, force: true }); vi.restoreAllMocks(); });

const calls = (count: number, holdUsd: number): CompareCall[] => Array.from({ length: count }, (_, index) => ({
  id: `0-new-${index}`, code: `c${index}`, caseId: 'case', group: 'failing', arm: 'new', repeat: index, goal: 'Remove the cup', text: 't', body: '{}', holdUsd }));
const reply = (imageTokens: number) => new Response(JSON.stringify({ outputs: [{ type: 'image', data: 'AAAA' }],
  usage: { total_input_tokens: 0, total_output_tokens: imageTokens } }), { status: 200 });

it('never lets settled cost and open holds pass the stop, even when calls cost their whole hold in parallel', async () => {
  const fetcher = vi.fn(async () => reply(20_000)); // $0.60, the whole hold
  const result = await runCompare(calls(12, 0.6), { out, key: 'test', fetcher, concurrency: 4 });
  expect(fetcher).toHaveBeenCalledTimes(5);
  expect(result).toMatchObject({ sent: 5, refused: 7 });
  expect(result.spentUsd).toBeLessThanOrEqual(COMPARE_CAP_USD + 1e-9);
});

it('keeps the whole hold when a reply is lost, never sends it twice, and carries the spend into a rerun', async () => {
  const lost = vi.fn(async () => { throw new Error('gone'); });
  expect(await runCompare(calls(2, 1.2), { out, key: 'test', fetcher: lost })).toMatchObject({ sent: 2, spentUsd: 2.4 });
  const again = vi.fn(async () => reply(1_000));
  expect(await runCompare(calls(3, 1.2), { out, key: 'test', fetcher: again })).toMatchObject({ sent: 0, refused: 1 });
  expect(again).not.toHaveBeenCalled();
  expect(readFileSync(join(out, 'ledger.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2);
});

it('changes only the words between the two arms', () => {
  const sent = 'Edit Image 1 in place to return the 532x641 px photograph. Inside the white mask of Image 2, remove what is marked and continue the surrounding surface, with the surface continuing unbroken where the marked object was. Match the unmasked surround’s brightness, contrast, and white balance. Keep framing, scale, perspective, and everything else identical.';
  const program = { queries: [{ id: 'q', query: { kind: 'find', noun: 'white cup holding two brushes on the left of the counter, next to the tap' } }],
    pre: [{ id: 'l', kind: 'patch', where: { part: 'q' }, source: { generative: { kind: 'remove', prompt: 'the surface continuing unbroken where the marked object was', refs: [] } } }], post: [] };
  const texts = armTexts({ id: 'x', goal: 'Remove the cup', sent, width: 532, height: 641, maskFree: true, box: null, program: program as never },
    { width: 864, height: 1152 }, { x: 0, y: 300, width: 200, height: 200 }, { width: 800, height: 1000 }, ['left']);
  expect(texts.old).toMatch(/^Edit Image 1 in place to return the 864x1152 px .*On the single defect in the left part .*where the marked object was\..* Leave anything cut off by the left edge as it is\.$/u);
  expect(texts.new).toMatch(/^Edit Image 1 in place to return the 864x1152 px .*In the left part of Image 1, remove the white cup holding two brushes, .* Leave anything cut off by the left edge as it is\.$/u);
});
