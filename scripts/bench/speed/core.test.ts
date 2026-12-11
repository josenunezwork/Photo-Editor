import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { mkdtemp, rm, symlink, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { STARTUP_TIMING_PROFILE } from '../../check-startup-timing';
import {
  ADR0162_PROFILE, ASK_STAGES, ASK_STEP_MEANING, BROWSER_STEPS, DEFAULT_ENGINE_PORT, DEFAULT_PHOTO_COUNT, DEFAULT_STEPS, PHOTO_STEPS, RECEIPT_SCHEMA, SPEED_STEPS,
  askStages, buildAskReceipt, buildReceipt, formatAskStages, syntheticPhotoPng, type AskMarks, defaultPhotoNames, formatTable, hashInputs,
  inputSetDigest, median, parseListFile, parseSpeedBenchArgs, receiptFileName, refuseHeldOutPath, requireLoopbackUrl,
  findDefinitionLine, shortenLocation, stagedNameFor, stepStats, topSelfTime, totalSeconds, worstStep, type CpuProfile, type MachineInfo,
} from './core';

const machine: MachineInfo = { platform: 'darwin', release: '27.0.0', arch: 'arm64', cpuModel: 'test cpu', cpuCount: 8, memoryGiB: 16 };

describe('median and step statistics', () => {
  it('takes the middle value, or the mean of the middle two', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(() => median([])).toThrow(/empty/u);
  });

  it('reports median, max, min and spread rounded to milliseconds', () => {
    expect(stepStats([1.2344, 1.0, 1.5])).toEqual({ median: 1.234, max: 1.5, min: 1, spread: 0.5 });
  });

  it('counts import and first thumbnail once (they share a start event) and names the worst step', () => {
    const stats = { 'cold-start': stepStats([1]), 'import-folder': stepStats([2]), 'first-thumbnail': stepStats([3]), 'cli-batch': stepStats([10]) };
    expect(totalSeconds(stats)).toBe(14);
    expect(worstStep(stats)).toBe('cli-batch');
    expect(worstStep({})).toBeNull();
  });

  it('prints one table ending with the TOTAL line', () => {
    const runs = { 'cold-start': [0.1, 0.2, 0.3], 'cli-batch': [100, 101, 99] };
    const table = formatTable({ 'cold-start': stepStats(runs['cold-start']), 'cli-batch': stepStats(runs['cli-batch']) }, runs);
    const lines = table.split('\n');
    expect(lines[0]).toMatch(/^step\s+median s\s+max s\s+spread s\s+runs s$/u);
    expect(lines.some(line => line.startsWith('cold start') && line.includes('0.200'))).toBe(true);
    expect(lines.at(-1)).toBe('TOTAL 100.200s (median)');
  });
});

describe('held-out refusal and URL limits', () => {
  it.each(['/data/holdout/a.jpg', '/x/HeldOut/b', 'set-held_out', 'hold-out.jpg'])('refuses %s', value => {
    expect(() => refuseHeldOutPath(value)).toThrow(/held-out/u);
  });

  it('passes ordinary development paths through unchanged', () => {
    expect(refuseHeldOutPath('/photos/smb/mailboxes')).toBe('/photos/smb/mailboxes');
  });

  it('refuses held-out --folder and --list before anything is read', () => {
    expect(() => parseSpeedBenchArgs(['--folder', '/p/heldout'])).toThrow(/held-out folder/u);
    expect(() => parseSpeedBenchArgs(['--list', '/p/holdout.txt'])).toThrow(/held-out list/u);
  });

  it('refuses held-out names inside a list file', () => {
    expect(() => parseListFile('a.jpg\nholdout-b.jpg\n')).toThrow(/held-out photo name/u);
  });

  it('accepts only loopback URLs', () => {
    expect(requireLoopbackUrl('http://127.0.0.1:4190')).toBe('http://127.0.0.1:4190/');
    expect(requireLoopbackUrl('http://localhost:5173/x')).toBe('http://localhost:5173/x');
    expect(() => requireLoopbackUrl('https://example.com/')).toThrow(/this machine/u);
    expect(() => requireLoopbackUrl('file:///tmp/x')).toThrow(/http/u);
  });
});

describe('arguments', () => {
  it('defaults to the shared preview, 3 runs, no throttling, the seven photo-set steps', () => {
    expect(parseSpeedBenchArgs([])).toEqual({ url: 'http://127.0.0.1:4190/', runs: 3, profile: 'none', folder: null, list: null, steps: DEFAULT_STEPS, cpuProfile: null, out: null, enginePort: 48732 });
    expect(DEFAULT_STEPS).toEqual(['cold-start', 'import-folder', 'first-thumbnail', 'open-photo', 'apply-edit', 'export-batch', 'cli-batch']);
    expect(DEFAULT_ENGINE_PORT).toBe(48732);
  });

  it('runs the Ask step only when asked, apart from the photo-set browser pass', () => {
    const options = parseSpeedBenchArgs(['--steps', 'ask-first-result', '--engine-port', '52300', '--url', 'http://127.0.0.1:51421/']);
    expect(options.steps).toEqual(['ask-first-result']);
    expect(options.enginePort).toBe(52300);
    expect(SPEED_STEPS).toContain('ask-first-result');
    expect(BROWSER_STEPS).not.toContain('ask-first-result');
    expect(PHOTO_STEPS).not.toContain('ask-first-result');
    expect(parseSpeedBenchArgs(['--steps', 'open-photo,ask-first-result']).steps).toEqual(['open-photo', 'ask-first-result']);
    expect(parseSpeedBenchArgs(['--cpu-profile', 'ask-first-result']).steps).toEqual([...DEFAULT_STEPS, 'ask-first-result']);
    expect(() => parseSpeedBenchArgs(['--engine-port', '80'])).toThrow(/1024 to 65535/u);
    expect(() => parseSpeedBenchArgs(['--engine-port', 'x'])).toThrow(/1024 to 65535/u);
  });

  it('parses flags, keeps step order, and adds the profiled step to the selection', () => {
    const options = parseSpeedBenchArgs(['--', '--runs', '5', '--profile', 'adr0162', '--steps', 'cli-batch,cold-start', '--cpu-profile', 'open-photo']);
    expect(options.runs).toBe(5);
    expect(options.profile).toBe('adr0162');
    expect(options.steps).toEqual(['cold-start', 'open-photo', 'cli-batch']);
    expect(options.cpuProfile).toBe('open-photo');
  });

  it('rejects unknown flags, steps, profiles and run counts', () => {
    expect(() => parseSpeedBenchArgs(['--fast'])).toThrow(/Unknown flag/u);
    expect(() => parseSpeedBenchArgs(['--steps', 'warp'])).toThrow(/unknown step/u);
    expect(() => parseSpeedBenchArgs(['--profile', 'slow'])).toThrow(/adr0162/u);
    expect(() => parseSpeedBenchArgs(['--runs', '0'])).toThrow(/1 to 25/u);
    expect(() => parseSpeedBenchArgs(['--runs'])).toThrow(/needs a value/u);
  });
});

describe('photo lists', () => {
  it('fixes the default set as the first 30 of the sorted named list', () => {
    const named = Array.from({ length: 43 }, (_, i) => `${String(43 - i).padStart(2, '0')}-x.jpg`);
    const picked = defaultPhotoNames(named);
    expect(picked).toHaveLength(DEFAULT_PHOTO_COUNT);
    expect(picked[0]).toBe('01-x.jpg');
    expect(picked.at(-1)).toBe('30-x.jpg');
    expect(() => defaultPhotoNames(named.slice(0, 10))).toThrow(/needs 30/u);
  });

  it('reads JSON or line lists and refuses paths, repeats and non-images', () => {
    expect(parseListFile('["b.png","a.jpg"]')).toEqual(['a.jpg', 'b.png']);
    expect(parseListFile('# set\nb.jpg\n\na.jpeg\n')).toEqual(['a.jpeg', 'b.jpg']);
    expect(() => parseListFile('sub/a.jpg')).toThrow(/plain/u);
    expect(() => parseListFile('a.jpg\na.jpg')).toThrow(/repeats/u);
    expect(() => parseListFile('notes.txt')).toThrow(/plain/u);
  });

  it('hands the app and the CLI neutral staged names', () => {
    expect(stagedNameFor(0, 'Some-Store-Name.JPG')).toBe('photo-01.jpg');
    expect(stagedNameFor(29, 'x.png')).toBe('photo-30.png');
  });
});

describe('input hashing', () => {
  let dir = '';
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'speedbench-test-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('hashes synthetic files in list order with sha256 and byte size', async () => {
    const a = Buffer.from([1, 2, 3]);
    const b = Buffer.from('synthetic pixels');
    await writeFile(join(dir, 'a.jpg'), a);
    await writeFile(join(dir, 'b.jpg'), b);
    const inputs = await hashInputs(dir, ['a.jpg', 'b.jpg']);
    expect(inputs.map(input => [input.stagedName, input.sha256, input.bytes])).toEqual([
      ['photo-01.jpg', createHash('sha256').update(a).digest('hex'), 3],
      ['photo-02.jpg', createHash('sha256').update(b).digest('hex'), b.byteLength],
    ]);
    expect(inputSetDigest(inputs)).toBe(inputSetDigest(inputs.map(({ sha256, bytes }) => ({ sha256, bytes }))));
    expect(inputSetDigest(inputs)).not.toBe(inputSetDigest([...inputs].reverse()));
  });

  it('refuses a symlink that resolves into held-out data', async () => {
    const heldOut = join(dir, 'holdout');
    await mkdir(heldOut);
    await writeFile(join(heldOut, 'secret.jpg'), Buffer.from([9]));
    await symlink(join(heldOut, 'secret.jpg'), join(dir, 'innocent.jpg'));
    await expect(hashInputs(dir, ['innocent.jpg'])).rejects.toThrow(/held-out photo path/u);
  });
});

describe('receipt', () => {
  it('records numbers and hashes only: no names, no paths', () => {
    const receipt = buildReceipt({
      createdAt: new Date('2026-12-06T12:00:00.000Z'),
      previewCommit: 'abc1234',
      checkoutCommit: 'def5678',
      checkoutDirty: false,
      machine,
      node: 'v24.0.0',
      chromium: '149.0',
      profile: 'none',
      viewport: { width: 1440, height: 900 },
      runsPerStep: 3,
      inputs: [{ sha256: 'a'.repeat(64), bytes: 10 }, { sha256: 'b'.repeat(64), bytes: 20 }],
      cli: { command: 'npm run catalogue:release', exitCodes: [2, 2, 2], released: [1, 1, 1], held: [1, 1, 1] },
      runs: { 'cold-start': [0.2, 0.1, 0.3], 'cli-batch': [100.0004, 99, 101] },
      nonLoopbackRequests: 0,
    });
    expect(receipt.schema).toBe(RECEIPT_SCHEMA);
    expect(receipt.inputs).toEqual({ count: 2, totalBytes: 30, digest: inputSetDigest([{ sha256: 'a'.repeat(64), bytes: 10 }, { sha256: 'b'.repeat(64), bytes: 20 }]), files: [{ sha256: 'a'.repeat(64), bytes: 10 }, { sha256: 'b'.repeat(64), bytes: 20 }] });
    expect(receipt.steps['cold-start']).toEqual({ median: 0.2, max: 0.3, min: 0.1, spread: 0.2, runs: [0.2, 0.1, 0.3] });
    expect(receipt.steps['cli-batch']?.runs).toEqual([100, 99, 101]);
    expect(receipt.steps['open-photo']).toBeUndefined();
    expect(receipt.totalSeconds).toBe(100.2);
    expect(receipt.worstStep).toBe('cli-batch');
    expect(receipt.cpuProfile).toBeNull();
    expect(Object.keys(receipt).sort()).toEqual(['checkoutCommit', 'checkoutDirty', 'chromium', 'cli', 'cpuProfile', 'createdAt', 'inputs', 'machine', 'node', 'nonLoopbackRequests', 'previewCommit', 'profile', 'runsPerStep', 'schema', 'steps', 'totalSeconds', 'viewport', 'worstStep']);
    expect(JSON.stringify(receipt)).not.toMatch(/\.jpe?g|\/Users\/|photo-/u);
    expect(receipt.ask).toBeUndefined();
  });

  it('adds the Ask stage breakdown only when the Ask step ran', () => {
    const run = askStages({ send: 0, turns: [{ start: 100, end: 110 }], draws: [{ draw: 400, frame: 416, width: 300, height: 300 }] }, 4);
    const receipt = buildReceipt({
      createdAt: new Date('2026-12-06T12:00:00.000Z'), previewCommit: null, checkoutCommit: null, checkoutDirty: null, machine, node: 'v24.0.0', chromium: '149.0',
      profile: 'none', viewport: { width: 1440, height: 900 }, runsPerStep: 1, inputs: [], cli: null, runs: { 'ask-first-result': [run.seconds] }, nonLoopbackRequests: 0, askRuns: [run],
    });
    expect(receipt.schema).toBe(RECEIPT_SCHEMA);
    expect(receipt.steps['ask-first-result']?.median).toBe(0.416);
    expect(receipt.totalSeconds).toBe(0);
    expect(receipt.worstStep).toBeNull();
    expect(receipt.inputs.count).toBe(0);
    expect(receipt.ask?.stages['program run'].median).toBe(0.29);
    expect(receipt.ask?.turnsBeforeDraft).toEqual([1]);
    expect(Object.keys(receipt.ask ?? {}).sort()).toEqual(['draftCanvas', 'engine', 'loadAverage1m', 'meaning', 'photo', 'request', 'slowestStage', 'stages', 'turnsBeforeDraft']);
  });

  it('names receipt files by timestamp without colons', () => {
    expect(receiptFileName(new Date('2026-12-06T12:30:05.123Z'))).toBe('2026-12-06T12-30-05Z.json');
  });
});

describe('Ask first result', () => {
  // Page-clock ms: send at 1000, planner turn 1950-1952, program until the review turn at 2905, draw at 2930.
  const marks: AskMarks = {
    send: 1000,
    turns: [{ start: 2905, end: 2907 }, { start: 1950, end: 1952 }],
    draws: [
      { draw: 1020, frame: 1030, width: 972, height: 760 },
      { draw: 2930, frame: 2936, width: 972, height: 760 },
      { draw: 2950, frame: 2960, width: 972, height: 760 },
    ],
  };

  it('splits send -> first draft painted into stages that add up to the step', () => {
    const run = askStages(marks, 12.34567);
    expect(run.seconds).toBe(1.936);
    expect(run.stages).toEqual({
      'request built': 0.95, 'planner turn (replayed)': 0.002, 'program run': 0.953, 'review turns (replayed)': 0.002, 'to first draw': 0.023, 'first draft painted': 0.006,
    });
    expect(Object.values(run.stages).reduce((sum, value) => sum + value, 0)).toBeCloseTo(run.seconds, 6);
    expect(run.turnsBeforeDraft).toBe(2);
    expect(run.draftCanvas).toEqual({ width: 972, height: 760 });
    expect(run.loadAverage1m).toBe(12.346);
  });

  it('ignores draws before the planner answered and counts a draft drawn before any review turn', () => {
    const run = askStages({ send: 0, turns: [{ start: 100, end: 110 }, { start: 600, end: 610 }], draws: [{ draw: 50, frame: 60, width: 300, height: 300 }, { draw: 400, frame: 416, width: 300, height: 300 }] }, 1);
    expect(run.stages).toEqual({ 'request built': 0.1, 'planner turn (replayed)': 0.01, 'program run': 0.29, 'review turns (replayed)': 0, 'to first draw': 0, 'first draft painted': 0.016 });
    expect(run.turnsBeforeDraft).toBe(1);
  });

  it('refuses a run the engine never answered or that drew nothing after it', () => {
    expect(() => askStages({ ...marks, turns: [] }, 0)).toThrow(/no engine turn/u);
    expect(() => askStages({ ...marks, draws: marks.draws.slice(0, 1) }, 0)).toThrow(/No draft was drawn/u);
    expect(() => askStages({ ...marks, turns: [{ start: 900, end: 950 }] }, 0)).toThrow(/before the send/u);
  });

  it('summarises stages as median and spread, names the slowest, and labels the replayed turn', () => {
    const runs = [askStages(marks, 1), askStages({ ...marks, send: 900 }, 2), askStages({ ...marks, send: 1100 }, 3)];
    const ask = buildAskReceipt(runs);
    expect(ask.meaning).toBe(ASK_STEP_MEANING);
    expect(ask.meaning).toMatch(/replayed turn/u);
    expect(ask.meaning).toMatch(/not end-to-end Ask latency/u);
    expect(ask.engine).toBe('replay');
    expect(Object.keys(ask.stages)).toEqual([...ASK_STAGES]);
    expect(ask.stages['request built']).toEqual({ median: 0.95, max: 1.05, min: 0.85, spread: 0.2, runs: [0.95, 1.05, 0.85] });
    expect(ask.slowestStage).toBe('program run');
    expect(ask.loadAverage1m).toEqual([1, 2, 3]);
    expect(ask.photo).toEqual({ synthetic: true, width: 1600, height: 1200 });
    const printed = formatAskStages(ask);
    expect(printed.split('\n')[0]).toMatch(/^Ask stage\s+median s\s+spread s\s+runs s$/u);
    expect(printed).toMatch(/slowest stage: program run/u);
    expect(() => buildAskReceipt([])).toThrow(/No Ask runs/u);
  });

  it('keeps the Ask step out of TOTAL and the worst step', () => {
    const stats = { 'cold-start': stepStats([1]), 'ask-first-result': stepStats([50]) };
    expect(totalSeconds(stats)).toBe(1);
    expect(worstStep(stats)).toBe('cold-start');
    expect(formatTable(stats, { 'cold-start': [1], 'ask-first-result': [50] })).toMatch(/outside TOTAL: editor\+worker cost with a replayed model turn\)$/u);
  });

  it('generates a valid synthetic PNG of the requested size', () => {
    const png = syntheticPhotoPng(40, 30);
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(40);
    expect(png.readUInt32BE(20)).toBe(30);
    const idatLength = png.readUInt32BE(33);
    expect(png.subarray(37, 41).toString('ascii')).toBe('IDAT');
    expect(inflateSync(png.subarray(41, 41 + idatLength)).length).toBe((40 * 4 + 1) * 30);
    expect(syntheticPhotoPng(40, 30).equals(png)).toBe(true);
  });
});

describe('ADR 0162 profile copy', () => {
  it('matches STARTUP_TIMING_PROFILE in check-startup-timing.ts', () => {
    expect(ADR0162_PROFILE).toEqual(STARTUP_TIMING_PROFILE);
  });
});

describe('CPU profile hot spots', () => {
  const profile: CpuProfile = {
    startTime: 0,
    endTime: 10_000,
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 } },
      { id: 2, callFrame: { functionName: 'decode', url: 'file:///repo/src/lib/decode.ts', lineNumber: 9 } },
      { id: 3, callFrame: { functionName: '', url: 'file:///repo/node_modules/sharp/lib/index.js', lineNumber: 0 } },
      { id: 4, callFrame: { functionName: '(garbage collector)', url: '', lineNumber: -1 } },
      { id: 5, callFrame: { functionName: '(idle)', url: '', lineNumber: -1 } },
      { id: 6, callFrame: { functionName: 'paint', url: 'http://127.0.0.1:4190/assets/app.js', lineNumber: 41 } },
    ],
    samples: [2, 2, 3, 4, 5, 2, 6],
    timeDeltas: [1000, 1000, 2000, 500, 9000, 1000, 250],
  };

  it('ranks self time from sample deltas, leaves idle and GC out of the ranking, and reports file:line', () => {
    const { hotSpots, totalMs, gcMs } = topSelfTime([profile], 3, '/repo');
    expect(hotSpots).toEqual([
      { functionName: 'decode', location: 'src/lib/decode.ts:10', selfMs: 3, selfShare: 0.571 },
      { functionName: '(anonymous)', location: 'node_modules/sharp/lib/index.js:1', selfMs: 2, selfShare: 0.381 },
      { functionName: 'paint', location: 'assets/app.js:42', selfMs: 0.25, selfShare: 0.048 },
    ]);
    expect(totalMs).toBe(5.25);
    expect(gcMs).toBe(0.5);
  });

  it('sums the same function across several profiles and falls back to hit counts', () => {
    const hits: CpuProfile = { startTime: 0, endTime: 4000, nodes: [{ id: 1, callFrame: { functionName: 'decode', url: 'file:///repo/src/lib/decode.ts', lineNumber: 9 }, hitCount: 4 }] };
    expect(topSelfTime([profile, hits], 1, '/repo').hotSpots[0]).toEqual({ functionName: 'decode', location: 'src/lib/decode.ts:10', selfMs: 7, selfShare: 0.757 });
  });

  it('shortens locations', () => {
    expect(shortenLocation('', '/repo')).toBe('(native)');
    expect(shortenLocation('node:internal/fs/promises', '/repo')).toBe('node:internal/fs/promises');
    expect(shortenLocation('/elsewhere/node_modules/x/y.js', '/repo')).toBe('node_modules/x/y.js');
  });
});

describe('source lines for transformed TypeScript', () => {
  const source = ['// header', 'export function qualify(input: X): Y {', '  const pass = (length: number): void => {', '  };', '}', 'class A {', '  async render(a: number): Promise<void> {', '  }', '}', 'const twice = 1;', 'let twice = 2;'].join('\n');
  it('finds function, arrow and method definitions by name', () => {
    expect(findDefinitionLine(source, 'qualify')).toBe(2);
    expect(findDefinitionLine(source, 'pass')).toBe(3);
    expect(findDefinitionLine(source, 'render')).toBe(7);
  });
  it('returns null for anonymous, missing or ambiguous names', () => {
    expect(findDefinitionLine(source, '(anonymous)')).toBeNull();
    expect(findDefinitionLine(source, 'missing')).toBeNull();
    expect(findDefinitionLine(source, 'twice')).toBeNull();
  });
});
