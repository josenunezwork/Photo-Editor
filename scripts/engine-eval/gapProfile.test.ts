import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertNotHeldOut, attributeGaps, declarationLine, FAKE_AGY_VERSION, fakeAgyScript, rankFunctions, recordedTurns,
  splitReplayArgs, summarizeTask, type CpuProfile, type CpuProfileNode,
} from './gapProfile';

const ROOT = '/repo';
const frame = (id: number, functionName: string, url: string, children: number[] = []): CpuProfileNode =>
  ({ id, callFrame: { functionName, url, lineNumber: 9, columnNumber: 0 }, children });

// root(1) -> (idle)(2), (garbage collector)(3), main(4) -> busyA(5) -> anonymous project frame(6) -> zlib(7)
//                                                       main(4) -> busyB(8)
const NODES: CpuProfileNode[] = [
  frame(1, '(root)', '', [2, 3, 4]),
  frame(2, '(idle)', ''),
  frame(3, '(garbage collector)', ''),
  frame(4, 'main', `file://${ROOT}/scripts/main.ts`, [5, 8]),
  frame(5, 'busyA', `file://${ROOT}/src/a.ts`, [6]),
  frame(6, '', `file://${ROOT}/src/a.ts`, [7]),
  frame(7, 'deflate', 'node:zlib'),
  frame(8, 'busyB', `${ROOT}/src/b.ts`),
];

/** 1 ms samples from profile time H: [0,1000) idle, [1000,1400) busyA via zlib, [1400,1500) GC, [1500,2000) busyB. */
function profile(H: number): CpuProfile {
  const samples: number[] = [];
  for (let ms = 0; ms < 2000; ms++) samples.push(ms < 1000 ? 2 : ms < 1400 ? 7 : ms < 1500 ? 3 : 8);
  return { nodes: NODES, startTime: H - 1000, endTime: H + 1999 * 1000 + 1000, samples, timeDeltas: samples.map((_, i) => (i === 0 ? 1000 : 1000)) };
}

describe('attributeGaps', () => {
  const H = 5_000_000, D = 1_700_000_000_000;
  // The task started 300 ms after the anchor, so timeline ms t is profile ms t + 300.
  const base = { profile: profile(H), anchor: { dateMs: D, hrUs: H }, timelineStartDateMs: D + 300, thresholdMs: 250, repoRoot: ROOT };

  it('lines the profile up with the timeline through the anchor and names the innermost named project function', () => {
    // Timeline gap [700, 1100) = profile ms [1000, 1400): all busyA (through an anonymous frame and node:zlib).
    const out = attributeGaps({ ...base, gaps: [{ startMs: 700, ms: 400 }] });
    expect(out.gaps).toHaveLength(1);
    const gap = out.gaps[0]!;
    expect(Object.keys(gap.byOwner)).toEqual(['busyA @ src/a.ts']);
    expect(gap.projectMs).toBeCloseTo(400, 3);
    expect(out.owners['busyA @ src/a.ts']).toMatchObject({ kind: 'project', file: 'src/a.ts', functionName: 'busyA' });
    expect(gap.byCaller['busyA @ src/a.ts']).toEqual({ 'main @ scripts/main.ts': expect.closeTo(400, 3) as unknown });
    const summary = summarizeTask('t', 5000, 250, out);
    expect(summary.coverage).toBeCloseTo(1, 6);
  });

  it('keeps idle and GC out of coverage and skips gaps under the threshold', () => {
    // [1000, 1400) timeline = profile [1300, 1700): 100 busyA, 100 GC, 200 busyB. [100, 300) timeline is 200 ms: skipped.
    const out = attributeGaps({ ...base, gaps: [{ startMs: 1000, ms: 400 }, { startMs: 100, ms: 200 }, { startMs: -300, ms: 600 }] });
    expect(out.gaps.map(gap => gap.startMs)).toEqual([-300, 1000]);
    const idleGap = out.gaps[0]!;
    expect(idleGap.idleMs).toBeCloseTo(600, 3);
    expect(idleGap.projectMs).toBe(0);
    const mixed = out.gaps[1]!;
    expect(mixed.byOwner['busyA @ src/a.ts']).toBeCloseTo(100, 3);
    expect(mixed.gcMs).toBeCloseTo(100, 3);
    expect(mixed.byOwner['busyB @ src/b.ts']).toBeCloseTo(200, 3);
    const summary = summarizeTask('t', 5000, 250, out);
    expect(summary.gapMs).toBe(1000);
    expect(summary.projectMs).toBeCloseTo(300, 3);
    expect(summary.coverage).toBeCloseTo(0.3, 6);
  });

  it('names an external leaf when no project frame is on the stack', () => {
    const nodes = [frame(1, '(root)', '', [2]), frame(2, 'parse', `file://${ROOT}/node_modules/x/index.js`)];
    const out = attributeGaps({ ...base, profile: { nodes, startTime: H, endTime: H + 1_000_000, samples: Array<number>(1000).fill(2), timeDeltas: Array<number>(1000).fill(1000) }, gaps: [{ startMs: -300, ms: 500 }] });
    expect(out.gaps[0]!.externalMs).toBeGreaterThan(0);
    expect(out.gaps[0]!.projectMs).toBe(0);
  });
});

describe('ranking and source lines', () => {
  it('ranks functions over tasks with seconds per task and the tasks they appear in', () => {
    const owner = { key: 'f @ src/f.ts', functionName: 'f', file: 'src/f.ts', transformedLine: 3, kind: 'project' as const };
    const gap = (ms: number) => ({ startMs: 0, ms, sampledMs: ms, projectMs: ms, idleMs: 0, gcMs: 0, programMs: 0, externalMs: 0, byOwner: { [owner.key]: ms }, byCaller: { [owner.key]: { [ms > 2000 ? 'g @ src/g.ts' : 'h @ src/h.ts']: ms } } });
    const a = summarizeTask('a', 10_000, 250, { gaps: [gap(1000)], owners: { [owner.key]: owner } });
    const b = summarizeTask('b', 10_000, 250, { gaps: [gap(3000)], owners: { [owner.key]: owner } });
    const ranked = rankFunctions([a, b], () => 'src/f.ts:3');
    const withWhole = rankFunctions([{ ...a, wholeTask: gap(5000) }, b], () => 'src/f.ts:3');
    expect(withWhole.rows[0]!.busySecondsPerTask).toBe(2.5);
    expect(ranked.rows).toHaveLength(1);
    expect(ranked.rows[0]).toMatchObject({ totalMs: 4000, secondsPerTask: 2, busySecondsPerTask: 0, tasks: ['a', 'b'], fileLine: 'src/f.ts:3', shareOfGaps: 1 });
    expect(ranked.rows[0]!.callers).toEqual([{ chain: 'g @ src/g.ts', ms: 3000 }, { chain: 'h @ src/h.ts', ms: 1000 }]);
    expect(ranked.coverage).toBe(1);
  });

  it('finds declarations for functions, arrow constants and methods', () => {
    const source = ['// x', 'export async function encodeThing(a: number) {', '}', 'const toBase64 = (x: Uint8Array) => x;', 'class C {', '  private async measure<T>(v: T) {}', '}'].join('\n');
    expect(declarationLine(source, 'encodeThing')).toBe(2);
    expect(declarationLine(source, 'toBase64')).toBe(4);
    expect(declarationLine(source, 'measure')).toBe(6);
    expect(declarationLine(source, 'missing')).toBeNull();
  });
});

describe('replay plumbing', () => {
  it('refuses held-out paths', () => {
    expect(() => assertNotHeldOut('/x/holdout-fixtures/a.png')).toThrow(/held-out/);
    expect(() => assertNotHeldOut('/x/HeldOut/a.png')).toThrow(/held-out/);
    expect(assertNotHeldOut('/x/runs/t3')).toBe('/x/runs/t3');
  });

  it('splits its own flags from the liveTask flags, whatever happened to a second --', () => {
    const { own, extra } = splitReplayArgs(['--capture-run', '/c', '--', '--toolkit-image', 'img', '--out', '/o', '--sam31-python', '/p', '--port', '4000']);
    expect(own).toEqual(['--capture-run', '/c', '--out', '/o', '--port', '4000']);
    expect(extra).toEqual(['--toolkit-image', 'img', '--sam31-python', '/p']);
  });

  it('orders recorded turns by start time and drops entries without text', () => {
    const turns = recordedTurns([
      { startMs: 9, role: 'critic', kind: 'layer-program-review', text: '{"b":1}' },
      { startMs: 2, role: 'planner', kind: 'layer-program-plan', text: '{"a":1}' },
      { startMs: 5, previews: [] },
    ]);
    expect(turns.map(turn => turn.kind)).toEqual(['layer-program-plan', 'layer-program-review']);
  });

  it('the fake agy answers ACP prompts with the recorded replies in order, wrapped, then refuses', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gapprofile-'));
    try {
      const replies = join(dir, 'replies.json'), counter = join(dir, 'served'), exe = join(dir, 'agy.cjs');
      await writeFile(replies, JSON.stringify([{ role: 'planner', kind: 'k1', text: '{"kind":"one"}' }, { role: 'critic', kind: 'k2', text: '{"kind":"two"}' }]));
      await writeFile(counter, '0');
      await writeFile(exe, fakeAgyScript(process.execPath, replies, counter));
      await chmod(exe, 0o755);
      const run = (input: string, args: string[]) => new Promise<string>((done, fail) => {
        const child = spawn(exe, args, { stdio: 'pipe' });
        let out = '';
        child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString('utf8'); });
        child.once('error', fail);
        child.once('close', () => done(out));
        child.stdin.end(input);
      });
      expect(await run('', ['--version'])).toBe(`${FAKE_AGY_VERSION}\n`);
      const lines = ['initialize', 'session/new', 'session/prompt', 'session/close', 'session/prompt', 'session/prompt']
        .map((method, id) => JSON.stringify({ jsonrpc: '2.0', id: id + 1, method, params: { sessionId: 'gap-1' } })).join('\n') + '\n';
      const frames = (await run(lines, ['acp', '--stdio'])).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
      const chunks = frames.filter(item => item.method === 'session/update')
        .map(item => ((item.params as { update: { content: { text: string } } }).update.content.text));
      expect(chunks).toEqual(['{"proposal":{"kind":"one"}}', '{"proposal":{"kind":"two"}}']);
      expect(frames.find(item => item.id === 6)?.error).toMatchObject({ message: expect.stringContaining('no recorded reply 2') as unknown });
      expect(await readFile(counter, 'utf8')).toBe('3');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
