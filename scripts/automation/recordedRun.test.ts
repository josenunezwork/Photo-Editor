import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCatalogueFramingRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { recordedRunReport, runRecordedAutomation } from './recordedRun';

let dir = '';
const lines: string[] = [];
const log = (line: string) => { lines.push(line); };

function photo(width: number, height: number, shade: number) {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = Math.floor(height * 0.25); y < Math.floor(height * 0.75); y++) {
    for (let x = Math.floor(width * 0.3); x < Math.floor(width * 0.7); x++) data.set([shade, shade + 10, shade + 20, 255], (y * width + x) * 4);
  }
  return encodeRgba8Png({ width, height, data });
}

function frame() {
  return { kind: 'frame', width: 64, height: 64, square: true, margin: 0.1, marginPixels: null, padding: [255, 255, 255] };
}

function automationJson(withText: boolean) {
  const program = buildCatalogueFramingRoleProgram({
    name: 'Run test', width: 64, height: 64, margin: 0.1, background: [255, 255, 255], removeCornerMarks: false, shadow: 'keep',
  });
  const steps: Record<string, unknown>[] = [{
    id: 'square', say: 'Square frame around the product', from: { historyIndex: 1, producer: 'operator-resize-canvas' },
    kind: 'reframe', literal: frame(), binding: { kind: 'frame', frame: frame() }, status: 'decided',
  }];
  const documentSteps: unknown[] = [];
  if (withText) {
    const step = { type: 'add-text-layer', text: { content: 'SALE', align: 'center', fontSize: 48 } };
    steps.push({
      id: 'text', say: 'Put "SALE" under the product', from: { historyIndex: 2, producer: 'operator-add-text' },
      kind: 'document', literal: step, binding: { kind: 'literal' }, status: 'decided',
    });
    documentSteps.push({ stepId: 'text', step, binding: { kind: 'literal' } });
  }
  return {
    schema: 'recorded-automation-v1', id: 'run-test', name: 'Run test', createdAt: '2026-12-11T23:25:00.000Z',
    steer: null, constraints: [], steps, compiled: { roleProgram: JSON.parse(JSON.stringify(program)), documentSteps },
  };
}

async function write(name: string, value: unknown) {
  const path = join(dir, name);
  await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value));
  return path;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'recorded-run-'));
  await mkdir(join(dir, 'photos'));
  await writeFile(join(dir, 'photos', 'b.png'), photo(96, 80, 90));
  await writeFile(join(dir, 'photos', 'a.png'), photo(80, 96, 120));
  await writeFile(join(dir, 'photos', 'c.png'), photo(100, 100, 60));
}, 60_000);
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

async function run(automation: string, out: string, extra: string[] = []) {
  lines.length = 0;
  return runRecordedAutomation(['--automation', automation, '--in', join(dir, 'photos'), '--out', join(dir, out), ...extra], log);
}

describe('automation:run', () => {
  it('releases every photo of a role-only automation and is byte-stable', async () => {
    const file = await write('role.json', automationJson(false));
    expect(await run(file, 'out1')).toBe(0);
    expect(await run(file, 'out2')).toBe(0);
    const names = (await readdir(join(dir, 'out1'))).sort();
    expect(names).toEqual(['a-result.png', 'b-result.png', 'c-result.png', 'report.json']);
    for (const name of names) expect((await readFile(join(dir, 'out1', name))).equals(await readFile(join(dir, 'out2', name)))).toBe(true);
    const report = JSON.parse(await readFile(join(dir, 'out1', 'report.json'), 'utf8'));
    expect(report.counts).toEqual({ photos: 3, released: 3, held: 0 });
    expect(report.rows.map((row: { input: string }) => row.input)).toEqual(['a.png', 'b.png', 'c.png']);
    expect(report.rows[0].sha256).toMatch(/^[0-9a-f]{64}$/u);
  }, 120_000);

  it('holds every photo as needs-the-app when a step changes text', async () => {
    expect(await run(await write('text.json', automationJson(true)), 'out3')).toBe(2);
    expect(await readdir(join(dir, 'out3'))).toEqual(['report.json']);
    const report = JSON.parse(await readFile(join(dir, 'out3', 'report.json'), 'utf8'));
    expect(report.heldByReason).toEqual({ 'needs-the-app': 3 });
    expect(report.counts.released).toBe(0);
  });

  it('exits 1 for an invalid file and writes nothing', async () => {
    expect(await run(await write('bad.json', '{"schema":"nope"}'), 'out4')).toBe(1);
    expect(await run(await write('broken.json', '{'), 'out4')).toBe(1);
    expect(await run(join(dir, 'missing.json'), 'out4')).toBe(1);
    expect(await readdir(dir)).not.toContain('out4');
  });

  it('refuses a non-empty output folder, held-out paths, and unknown flags', async () => {
    const file = await write('role2.json', automationJson(false));
    expect(await run(file, 'out1')).toBe(1);
    expect(lines.join(' ')).toMatch(/not empty/u);
    lines.length = 0;
    expect(await runRecordedAutomation(['--automation', file, '--in', join(dir, 'photos'), '--out', join(dir, 'holdout-x')], log)).toBe(1);
    expect(await runRecordedAutomation(['--automation', file, '--in', join(dir, 'photos'), '--out', join(dir, 'o'), '--bogus'], log)).toBe(1);
    expect(await readdir(dir)).not.toContain('holdout-x');
  });

  it('reads photos from subfolders only with --recursive', async () => {
    await mkdir(join(dir, 'tree', 'sub'), { recursive: true });
    await writeFile(join(dir, 'tree', 'top.png'), photo(80, 80, 100));
    await writeFile(join(dir, 'tree', 'sub', 'deep.png'), photo(80, 80, 110));
    const file = await write('role3.json', automationJson(false));
    lines.length = 0;
    expect(await runRecordedAutomation(['--automation', file, '--in', join(dir, 'tree'), '--out', join(dir, 'out5'), '--recursive'], log)).toBe(0);
    expect((await readdir(join(dir, 'out5', 'sub')))).toEqual(['deep-result.png']);
    expect(await runRecordedAutomation(['--automation', file, '--in', join(dir, 'tree'), '--out', join(dir, 'out6')], log)).toBe(0);
    expect(await readdir(join(dir, 'out6'))).toEqual(['report.json', 'top-result.png']);
  }, 120_000);

  it('counts held rows by reason', () => {
    const report = recordedRunReport('x', [
      { input: 'a', sha256: null, status: 'held', output: null, reason: 'has-a-person', notes: [] },
      { input: 'b', sha256: null, status: 'released', output: 'b-result.png', reason: null, notes: [] },
    ]);
    expect(report.heldByReason).toEqual({ 'has-a-person': 1 });
    expect(report.counts).toEqual({ photos: 2, released: 1, held: 1 });
  });

  it('imports no provider or network code', async () => {
    const source = await readFile(new URL('./recordedRun.ts', import.meta.url), 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/gu)].map(match => match[1]!);
    expect(imports.filter(path => /provider|openai|anthropic|gemini|fetch|http/iu.test(path))).toEqual([]);
    expect(source).not.toMatch(/\bfetch\(|node:https?|node:net/u);
  });
});
