import { access, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { summarizeRoleProgramCatalogue } from '@/lib/automation/generalImage/catalogueLayerRunner';
import { buildCatalogueFramingRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { ROLE_PROGRAM_SCHEMA, type CataloguePhotoMeasurement, type RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { prepareProjectRoleSample, synthesizeProjectRoleMethod } from '@/lib/automation/generalImage/projectMethodSynthesis';
import { runProjectRoleBatch } from '@/lib/automation/generalImage/projectRoleBatch';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { recordedAutomationFileTextV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { toProjectRoleMethodProgram } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedV1, storedCompiledV1 } from '@/lib/automation/recorded/recordedCompile';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { recordedAutomationFromDraftV1 } from '@/ui/panels/recorded-lazy/recordedSheetModel';
import { decodeSource } from '../marketplaceBatch/decode';
import { ROLE_RUN_CODE_DIGEST } from '../methodLocalDigest/runCode';
import { recordedCatalogueHold, recordedRunReport, runRecordedAutomation, type RecordedRunReport } from './recordedRun';

/** On a USB stick (exFAT) macOS puts a `._` file beside every folder it makes. */
const stick = vi.hoisted(() => ({ on: false }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return { ...fs, mkdir: async (...args: Parameters<typeof fs.mkdir>) => {
    const made = await fs.mkdir(...args);
    const path = String(args[0]);
    if (stick.on) await fs.writeFile(join(dirname(path), '._' + basename(path)), '');
    return made;
  } };
});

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

  it('writes to a USB stick, where macOS adds a file beside every new folder', async () => {
    const file = await write('stick.json', automationJson(false));
    stick.on = true;
    try { expect(await run(file, 'stick')).toBe(0); } finally { stick.on = false; }
    expect(await readdir(join(dir, 'stick'))).toEqual(expect.arrayContaining(['a-result.png', 'b-result.png', 'c-result.png', 'report.json']));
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

  it('never writes one photo over another, and names what it left out', async () => {
    const file = await write('names.json', automationJson(false));
    const go = async (folder: string, out: string, photos: Readonly<Record<string, Uint8Array | string>>) => {
      await mkdir(join(dir, folder), { recursive: true });
      for (const [name, bytes] of Object.entries(photos)) await writeFile(join(dir, folder, name), bytes);
      const said: string[] = [];
      return { code: await runRecordedAutomation(['--automation', file, '--in', join(dir, folder), '--out', join(dir, out)], line => { said.push(line); }), said: said.join(' ') };
    };
    for (const [index, [one, other]] of [['gr\u00fcn.png', 'gru\u0308n.jpg'], ['Ma\u00df.png', 'MASS.jpg'], ['WEI\u1e9e.png', 'wei\u00df.jpg']].entries()) {
      const { code, said } = await go(`same${index.toString()}`, 'same-out', { [one!]: photo(80, 96, 120), [other!]: photo(96, 80, 90) });
      expect(code, one).toBe(1);
      expect(said).toContain('Two photos would write the same output name');
    }
    expect(await readdir(dir)).not.toContain('same-out');

    // Two runs at once into one new folder: one has it, the other says so.
    const both = await Promise.all([go('twice1', 'twice-out', { 'a.png': photo(80, 96, 120) }), go('twice2', 'twice-out', { 'a.png': photo(96, 80, 90) })]);
    expect(both.map(({ code }) => code).sort()).toEqual([0, 1]);
    expect((await readdir(join(dir, 'twice-out'))).sort()).toEqual(['a-result.png', 'report.json']);

    await mkdir(join(dir, 'mixed', 'sub'), { recursive: true });
    await symlink(join(dir, 'photos', 'a.png'), join(dir, 'mixed', 'linked.png'));
    const mixed = await go('mixed', 'mixed-out', { 'a.png': photo(80, 96, 120), 'phone.heic': 'x' });
    expect(mixed.code).toBe(0);
    expect(mixed.said).toContain('3 other things in the folder were not touched: 1 link, 1 file of another kind, 1 subfolder.');
    expect(JSON.parse(await readFile(join(dir, 'mixed-out', 'report.json'), 'utf8')).leftOut).toEqual([
      { name: 'linked.png', kind: 'link' }, { name: 'phone.heic', kind: 'other-file' }, { name: 'sub', kind: 'subfolder' }]);
  }, 60_000);

  it('counts held rows by reason', () => {
    const report = recordedRunReport('x', [
      { input: 'a', sha256: null, status: 'held', output: null, reason: 'has-a-person', notes: [] },
      { input: 'b', sha256: null, status: 'released', output: 'b-result.png', reason: null, notes: [] },
    ]);
    expect(report.code).toBe(ROLE_RUN_CODE_DIGEST);
    expect(report.heldByReason).toEqual({ 'has-a-person': 1 });
    expect(report.counts).toEqual({ photos: 2, released: 1, held: 1 });
  });

  it('imports no provider or network code', async () => {
    const source = await readFile(new URL('./recordedRun.ts', import.meta.url), 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/gu)].map(match => match[1]!);
    expect(imports.filter(path => /provider|openai|anthropic|gemini|fetch|http/iu.test(path))).toEqual([]);
    expect(source).not.toMatch(/\bfetch\(|node:https?|node:net/u);
  });

  it('runs an app-saved .automation.json without compiled (F1a)', async () => {
    const inDir = join(dir, 'f1a-in');
    const outDir = join(dir, 'f1a-out');
    await mkdir(inDir);
    await writeFile(join(inDir, 'item.png'), photo(96, 96, 90));
    const exposureStep: RecordedStepV1 = {
      id: 's1',
      say: 'Exposure on the whole photo',
      from: { historyIndex: 0, producer: 'operator-add-adjustment' },
      kind: 'role-layer',
      literal: {
        id: 's1',
        kind: 'adjust',
        intent: 'Recorded exposure',
        where: { role: 'full-frame' },
        node: { type: 'exposure', params: { exposure: 0.3 } },
      },
      binding: { kind: 'role', where: { role: 'full-frame' } },
      status: 'decided',
    };
    const draft = recordedAutomationFromDraftV1({
      id: 'recorded-f1a',
      name: 'Brighten product',
      createdAt: '2026-12-12T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [exposureStep],
    });
    const text = recordedAutomationFileTextV1(draft);
    expect(text).not.toBeNull();
    const autoPath = await write('f1a.automation.json', text!);
    const logs: string[] = [];
    const errs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line), line => errs.push(line));
    expect({ code, logs }).toEqual({ code: 0, logs: ['Released 1 of 1 photos.'] });
    expect(errs).toContain('[1/1] released "item.png"');
    expect((await readdir(outDir)).sort()).toEqual(['item-result.png', 'report.json']);
  });

  it('compiles from steps and constraints instead of trusting stale compiled.roleProgram (F1b)', async () => {
    const inDir = join(dir, 'f1b-in');
    const outDir = join(dir, 'f1b-out');
    await mkdir(inDir);
    await writeFile(join(inDir, 'item.png'), photo(128, 128, 90));
    const exposureStep: RecordedStepV1 = {
      id: 's1',
      say: 'Exposure on the whole photo',
      from: { historyIndex: 0, producer: 'operator-add-adjustment' },
      kind: 'role-layer',
      literal: {
        id: 's1',
        kind: 'adjust',
        intent: 'Recorded exposure',
        where: { role: 'full-frame' },
        node: { type: 'exposure', params: { exposure: 0.3 } },
      },
      binding: { kind: 'role', where: { role: 'full-frame' } },
      status: 'decided',
    };
    const base: RecordedAutomationV1 = {
      schema: 'recorded-automation-v1',
      id: 'recorded-f1b',
      name: 'Frame to 64',
      createdAt: '2026-12-12T00:00:00.000Z',
      steer: { text: 'square, 64 px, 10% margin', history: [] },
      constraints: [{ kind: 'frame', width: 64, height: 64, margin: 0.1 }],
      steps: [exposureStep],
    };
    // Stale compiled built without applying constraints (no frame).
    const stale: RecordedAutomationV1 = { ...base, compiled: storedCompiledV1(compileRecordedV1(base)) };
    const autoPath = await write('f1b.automation.json', recordedAutomationFileTextV1(stale)!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line));
    expect(code).toBe(0);
    const decoded = decodeSource(await readFile(join(outDir, 'item-result.png')));
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect([decoded.source.width, decoded.source.height]).toEqual([64, 64]);
  });

  it('refuses automations whose compiled plan has unrepeatable steps without creating --out', async () => {
    const outDir = join(dir, 'unrep-out');
    const stepA: RecordedStepV1 = {
      id: 'r1',
      say: 'First frame',
      from: { historyIndex: 0, producer: 'operator-resize-canvas' },
      kind: 'reframe',
      literal: { kind: 'frame', width: 64, height: 64, square: true, margin: 0.1, marginPixels: null, padding: [255, 255, 255] },
      binding: { kind: 'frame', frame: { kind: 'frame', width: 64, height: 64, square: true, margin: 0.1, marginPixels: null, padding: [255, 255, 255] } },
      status: 'decided',
    };
    const stepB: RecordedStepV1 = { ...structuredClone(stepA), id: 'r2', say: 'Second frame', from: { historyIndex: 1, producer: 'operator-resize-canvas' } };
    const draft = recordedAutomationFromDraftV1({
      id: 'recorded-unrep',
      name: 'Two frames',
      createdAt: '2026-12-12T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [stepA, stepB],
    });
    const text = recordedAutomationFileTextV1(draft);
    expect(text).not.toBeNull();
    const autoPath = await write('unrep.automation.json', text!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', join(dir, 'photos'), '--out', outDir], line => logs.push(line));
    expect(code).toBe(1);
    expect(logs.join(' ')).toMatch(/cannot repeat/iu);
    expect(await access(outDir).then(() => true, () => false)).toBe(false);
  });

  it('refuses an automation with an effect the batch path cannot draw, naming the step, and writes nothing', async () => {
    const inDir = join(dir, 'effect-in');
    const outDir = join(dir, 'effect-out');
    await mkdir(inDir);
    await writeFile(join(inDir, 'item.png'), photo(128, 128, 90));
    const step = (id: string, say: string, node: { type: 'exposure' | 'tritone'; params: Record<string, number | string> }): RecordedStepV1 => ({
      id, say, from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
      literal: { id, kind: 'adjust', intent: say, where: { role: 'full-frame' }, node },
      binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided',
    });
    const autoPath = await write('effect.automation.json', recordedAutomationFileTextV1({
      schema: 'recorded-automation-v1', id: 'recorded-effect', name: 'Tritone look', createdAt: '2026-12-22T00:00:00.000Z', steer: null, constraints: [],
      steps: [step('s1', 'Exposure on the whole photo', { type: 'exposure', params: { exposure: 0.3 } }),
        step('s2', 'Tritone on the whole photo', { type: 'tritone', params: { shadowColor: '#102040' } })],
    })!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line));
    expect({ code, wrote: await access(outDir).then(() => true, () => false) }).toEqual({ code: 1, wrote: false });
    expect(logs.join(' ')).toContain('Tritone on the whole photo');
  });

  it('draws a recorded Black & White, which a run once released as the photo without it', async () => {
    const inDir = join(dir, 'bw-in');
    await mkdir(inDir);
    await writeFile(join(inDir, 'item.png'), photo(128, 128, 90));
    const step = (id: string, node: { type: 'exposure' | 'black-white'; params: Record<string, number> }): RecordedStepV1 => ({
      id, say: id, from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
      literal: { id, kind: 'adjust', intent: id, where: { role: 'full-frame' }, node },
      binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided',
    });
    const autoPath = await write('bw.automation.json', recordedAutomationFileTextV1({
      schema: 'recorded-automation-v1', id: 'recorded-bw', name: 'Black and white', createdAt: '2026-12-22T00:00:00.000Z', steer: null, constraints: [],
      steps: [step('s1', { type: 'exposure', params: { exposure: 0.3 } }), step('s2', { type: 'black-white', params: { blue: 0.9, cyan: 0.9 } })],
    })!);
    const logs: string[] = [];
    expect(await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', join(dir, 'bw-out')], line => logs.push(line)), logs.join(' ')).toBe(0);
    const out = decodeSource(await readFile(join(dir, 'bw-out', 'item-result.png')));
    if (!out.ok) throw new Error(out.reason);
    const { rgba, width } = out.source;
    const centre = (64 * width + 64) * 4;
    expect(rgba[centre]).toBeGreaterThan(90);
    expect([rgba[centre + 1], rgba[centre + 2]]).toEqual([rgba[centre], rgba[centre]]);
  });

  it('holds over-enlarged photos as needs-a-look and writes no result PNG (F4)', async () => {
    const inDir = join(dir, 'f4-in');
    const outDir = join(dir, 'f4-out');
    await mkdir(inDir);
    await writeFile(join(inDir, 'tiny.png'), photo(64, 64, 80));
    const frameSpec = {
      kind: 'frame' as const,
      width: 256,
      height: 256,
      square: true,
      margin: 0.08,
      marginPixels: null,
      subject: { role: 'subject' as const },
      padding: [255, 255, 255] as [number, number, number],
      maxEnlargement: 1,
      whenTooSmall: 'needs-check' as const,
    };
    const base: RecordedAutomationV1 = {
      schema: 'recorded-automation-v1',
      id: 'recorded-f4',
      name: 'Frame 256 never enlarge',
      createdAt: '2026-12-12T00:00:00.000Z',
      steer: { text: 'never make photos bigger', history: [] },
      constraints: [{ kind: 'policy', maxEnlargement: 1, whenTooSmall: 'needs-check' }],
      steps: [{
        id: 's1',
        say: 'Frame the product at 256 × 256 with an 8% margin',
        from: { historyIndex: 0, producer: 'operator-resize-canvas' },
        kind: 'reframe',
        literal: structuredClone(frameSpec),
        binding: { kind: 'frame', frame: structuredClone(frameSpec) },
        status: 'decided',
      }],
    };
    const autoPath = await write('f4.automation.json', recordedAutomationFileTextV1(base)!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line));
    const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')) as RecordedRunReport;
    expect({ code, status: report.rows[0]?.status, reason: report.rows[0]?.reason }).toEqual({
      code: 2,
      status: 'held',
      reason: 'needs-a-look',
    });
    expect(report.rows[0]?.notes.join(' ')).toMatch(/enlargement/iu);
    expect(await readdir(outDir)).toEqual(['report.json']);
  });

  it('refuses --out overlapping --in before creating any folder (F10a)', async () => {
    const inDir = join(dir, 'f10a-in');
    const nestedOut = join(inDir, 'nested-out');
    await mkdir(inDir);
    await writeFile(join(inDir, 'a.png'), photo(64, 64, 90));
    const autoPath = await write('f10a.automation.json', recordedAutomationFileTextV1(recordedAutomationFromDraftV1({
      id: 'recorded-f10a',
      name: 'Simple exposure',
      createdAt: '2026-12-12T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [{
        id: 's1',
        say: 'Exposure on the whole photo',
        from: { historyIndex: 0, producer: 'operator-add-adjustment' },
        kind: 'role-layer',
        literal: {
          id: 's1',
          kind: 'adjust',
          intent: 'Recorded exposure',
          where: { role: 'full-frame' },
          node: { type: 'exposure', params: { exposure: 0.2 } },
        },
        binding: { kind: 'role', where: { role: 'full-frame' } },
        status: 'decided',
      }],
    }))!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', nestedOut], line => logs.push(line));
    expect(code).toBe(1);
    expect(await access(nestedOut).then(() => true, () => false)).toBe(false);

    const sameCode = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', inDir], line => logs.push(line));
    expect(sameCode).toBe(1);

    const linkOut = join(dir, 'f10a-link');
    await symlink(inDir, linkOut);
    const linkCode = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', join(linkOut, 'via-link')], line => logs.push(line));
    expect(linkCode).toBe(1);
    expect(await access(join(inDir, 'via-link')).then(() => true, () => false)).toBe(false);
  });

  it('produces PNG bytes byte-identical to the in-app role-method runner on the same synthetic photos', async () => {
    const inDir = join(dir, 'parity-in');
    const outDir = join(dir, 'parity-out');
    await mkdir(inDir);
    const specs = [
      { id: 'p1.png', width: 80, height: 96, shade: 95 },
      { id: 'p2.png', width: 96, height: 80, shade: 100 },
      { id: 'p3.png', width: 100, height: 100, shade: 90 },
    ];
    const rasters = new Map<string, { width: number; height: number; data: Uint8Array }>();
    for (const spec of specs) {
      const bytes = photo(spec.width, spec.height, spec.shade);
      await writeFile(join(inDir, spec.id), bytes);
      const decoded = decodeSource(bytes);
      expect(decoded.ok).toBe(true);
      if (decoded.ok) rasters.set(spec.id, { width: decoded.source.width, height: decoded.source.height, data: decoded.source.rgba });
    }
    const automation = recordedAutomationFromDraftV1({
      id: 'recorded-parity',
      name: 'Brighten and square',
      createdAt: '2026-12-12T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [
        {
          id: 'exp',
          say: 'Exposure on the whole photo',
          from: { historyIndex: 0, producer: 'operator-add-adjustment' },
          kind: 'role-layer',
          literal: {
            id: 'exp',
            kind: 'adjust',
            intent: 'Recorded exposure',
            where: { role: 'full-frame' },
            node: { type: 'exposure', params: { exposure: 0.25 } },
          },
          binding: { kind: 'role', where: { role: 'full-frame' } },
          status: 'decided',
        },
        {
          id: 'frm',
          say: 'Square frame around the product',
          from: { historyIndex: 1, producer: 'operator-resize-canvas' },
          kind: 'reframe',
          literal: { kind: 'frame', width: 64, height: 64, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' }, padding: [255, 255, 255] },
          binding: { kind: 'frame', frame: { kind: 'frame', width: 64, height: 64, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' }, padding: [255, 255, 255] } },
          status: 'decided',
        },
      ],
    });
    const autoPath = await write('parity.automation.json', recordedAutomationFileTextV1(automation)!);
    const logs: string[] = [];
    expect(await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line))).toBe(0);

    // In-app role-method runner on the exact same compiled program and synthetic photos.
    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation));
    expect(program).not.toBeNull();
    const first = specs[0]!;
    const sample = await prepareProjectRoleSample(program!, { photoId: first.id, source: rasters.get(first.id)!, peopleChecked: 'clear' });
    expect(sample.raster).not.toBeNull();
    const method = await synthesizeProjectRoleMethod(program!, [sample]);
    expect(method).not.toBeNull();
    const appPngs = new Map<string, Uint8Array>();
    await runProjectRoleBatch(
      method!,
      specs.map(s => s.id),
      async photoId => ({ source: rasters.get(photoId)!, peopleChecked: 'clear' }),
      (row, raster) => {
        expect(row.confidence.tier).toBe('auto-pass');
        expect(raster).not.toBeNull();
        appPngs.set(row.photoId, encodeRgba8Png(raster!));
      },
    );

    for (const spec of specs) {
      const cliBytes = await readFile(join(outDir, spec.id.replace(/\.png$/u, '-result.png')));
      const appBytes = Buffer.from(appPngs.get(spec.id)!);
      expect(cliBytes.equals(appBytes)).toBe(true);
    }
  }, 120_000);

  it('releases a full-frame exposure automation on a non-white off-center photo without false framing holds', async () => {
    const inDir = join(dir, 'gray-in');
    const outDir = join(dir, 'gray-out');
    await mkdir(inDir);
    const width = 96, height = 96;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4;
        const offCenter = x >= 10 && x < 42 && y >= 24 && y < 72;
        data[p] = offCenter ? 80 : 165;
        data[p + 1] = offCenter ? 60 : 165;
        data[p + 2] = offCenter ? 50 : 165;
        data[p + 3] = 255;
      }
    }
    await writeFile(join(inDir, 'offcenter.png'), encodeRgba8Png({ width, height, data }));
    const autoPath = await write('gray.automation.json', recordedAutomationFileTextV1(recordedAutomationFromDraftV1({
      id: 'recorded-gray',
      name: 'Brighten whole photo',
      createdAt: '2026-12-12T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [{
        id: 's1',
        say: 'Exposure on the whole photo',
        from: { historyIndex: 0, producer: 'operator-add-adjustment' },
        kind: 'role-layer',
        literal: {
          id: 's1',
          kind: 'adjust',
          intent: 'Recorded exposure',
          where: { role: 'full-frame' },
          node: { type: 'exposure', params: { exposure: 0.2 } },
        },
        binding: { kind: 'role', where: { role: 'full-frame' } },
        status: 'decided',
      }],
    }))!);
    const logs: string[] = [];
    const errs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line), line => errs.push(line));
    expect({ code, logs }).toEqual({ code: 0, logs: ['Released 1 of 1 photos.'] });
    expect(errs).toContain('[1/1] released "offcenter.png"');
  });

  it('refuses to overwrite an output folder left with partial staging after an interrupted run', async () => {
    const partialOut = join(dir, 'interrupted-out');
    await mkdir(join(partialOut, '.batch-pending'), { recursive: true });
    await writeFile(join(partialOut, '.batch-pending', 'staged.tmp'), 'partial');
    const file = await write('interrupted.json', automationJson(false));
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', file, '--in', join(dir, 'photos'), '--out', partialOut], line => logs.push(line));
    expect(code).toBe(1);
    expect(logs.join(' ')).toMatch(/not empty/iu);
    expect(await readFile(join(partialOut, '.batch-pending', 'staged.tmp'), 'utf8')).toBe('partial');
  });

  it('holds app-saved document-step automations (without compiled) as needs-the-app', async () => {
    const outDir = join(dir, 'doc-app-out');
    const draft = recordedAutomationFromDraftV1({
      id: 'recorded-doc-app',
      name: 'Add sale badge',
      createdAt: '2026-12-12T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [{
        id: 't1',
        say: 'Put "SALE" on the photo',
        from: { historyIndex: 0, producer: 'operator-add-text' },
        kind: 'document',
        literal: { type: 'add-text-layer', text: { content: 'SALE', align: 'center', fontSize: 32 } },
        binding: { kind: 'literal' },
        status: 'decided',
      }],
    });
    const text = recordedAutomationFileTextV1(draft);
    expect(text).not.toBeNull();
    const autoPath = await write('doc-app.automation.json', text!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', join(dir, 'photos'), '--out', outDir], line => logs.push(line));
    expect(code).toBe(2);
    expect(await readdir(outDir)).toEqual(['report.json']);
    const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')) as RecordedRunReport;
    expect(report.heldByReason).toEqual({ 'needs-the-app': 3 });
  });

  it('holds a framing automation photo when no foreground subject can be isolated', async () => {
    const inDir = join(dir, 'nosubj-in');
    const outDir = join(dir, 'nosubj-out');
    await mkdir(inDir);
    // Uniform white raster: no foreground subject exists.
    const blank = new Uint8Array(64 * 64 * 4).fill(255);
    await writeFile(join(inDir, 'blank.png'), encodeRgba8Png({ width: 64, height: 64, data: blank }));
    const autoPath = await write('nosubj.automation.json', recordedAutomationFileTextV1(recordedAutomationFromDraftV1({
      id: 'recorded-nosubj',
      name: 'Square frame',
      createdAt: '2026-12-12T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [{
        id: 'f1',
        say: 'Square frame around the product',
        from: { historyIndex: 0, producer: 'operator-resize-canvas' },
        kind: 'reframe',
        literal: { kind: 'frame', width: 64, height: 64, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' }, padding: [255, 255, 255] },
        binding: { kind: 'frame', frame: { kind: 'frame', width: 64, height: 64, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' }, padding: [255, 255, 255] } },
        status: 'decided',
      }],
    }))!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line));
    expect(code).toBe(2);
    expect(await readdir(outDir)).toEqual(['report.json']);
    const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')) as RecordedRunReport;
    expect(report.rows[0]?.status).toBe('held');
    expect(report.rows[0]?.reason).toBe('needs-a-look');
  });

  it('evaluates catalogue holds for enlargement, outside-matte delta, subject-unreliable, and output-size mismatch', () => {
    const framingTemplate = buildCatalogueFramingRoleProgram({
      name: 'Frame check', width: 128, height: 128, margin: 0.1, background: [255, 255, 255], removeCornerMarks: false, shadow: 'keep',
    });
    const fullFrameTemplate: RoleProgram = {
      schema: ROLE_PROGRAM_SCHEMA,
      templateId: 'recorded-automation',
      name: 'Full frame exposure',
      description: 'Recorded on this device.',
      execution: 'device-local',
      parameters: [],
      pre: [{
        id: 'exp',
        kind: 'adjust',
        intent: 'Exposure',
        where: { role: 'full-frame' },
        node: { type: 'exposure', params: { exposure: 0.2 } },
      }],
      reframe: null,
      post: [],
      policies: { personProtection: 'fail-closed', browserFallback: 'degrade' },
    };
    const baseMeasurement = (overrides: Partial<CataloguePhotoMeasurement> = {}): CataloguePhotoMeasurement => ({
      photoId: 'p.png',
      sourceSha256: 'a'.repeat(64),
      width: 128,
      height: 128,
      outputWidth: 128,
      outputHeight: 128,
      subjectFound: true,
      subjectReliable: true,
      touchesBorder: false,
      personDetected: false,
      fill: 0.8,
      center: [0.5, 0.5],
      margins: [0.1, 0.1, 0.1, 0.1],
      backgroundRgb: [255, 255, 255],
      backgroundResidualRms: 0,
      exposureLog2: -1,
      whiteBalanceLog2: [0, 0],
      enlargementScale: 1,
      outsideMatteMaxDelta: 0,
      cornerMarkResidual: 0,
      cornerMarksDetected: 0,
      ...overrides,
    });
    const check = (
      template: RoleProgram,
      overrides: Partial<CataloguePhotoMeasurement>,
      holdPerson = false,
      outputSha256?: string,
    ) => {
      const raw = {
        photoId: 'p.png',
        sourceSha256: 'a'.repeat(64),
        ...(outputSha256 !== undefined ? { outputSha256 } : {}),
        measurement: baseMeasurement(overrides),
        verdict: { state: 'clean' as const, doubts: [] },
        outlier: null,
      };
      const summarized = summarizeRoleProgramCatalogue({ template }, { templateDigest: '0'.repeat(64), markSet: null }, [raw]);
      return recordedCatalogueHold(template, raw.verdict, summarized.photos[0]!, holdPerson);
    };

    expect(check(framingTemplate, {})).toBeNull();
    expect(check(framingTemplate, { enlargementScale: 5.2 })?.notes.join(' ')).toMatch(/enlargement/iu);
    expect(check(framingTemplate, { outsideMatteMaxDelta: 12 })?.notes.join(' ')).toMatch(/outside the resolved matte/iu);
    expect(check(framingTemplate, { subjectReliable: false })?.notes.join(' ')).toMatch(/confidence/iu);
    expect(check(framingTemplate, { outputWidth: 64, outputHeight: 64 })?.notes.join(' ')).toMatch(/64 × 64/u);
    expect(check(fullFrameTemplate, { outputWidth: 64, outputHeight: 64 })?.notes.join(' ')).toMatch(/64 × 64/u);
    expect(check(fullFrameTemplate, { outsideMatteMaxDelta: 8 })?.reason).toBe('needs-a-look');
    expect(check(fullFrameTemplate, { personDetected: true }, true)?.reason).toBe('has-a-person');
    expect(check(fullFrameTemplate, { personDetected: true }, false)?.reason).toBe('needs-a-look');
    // Unframed full-frame edit must not falsely hold for framing/backdrop-only outlier rules.
    expect(check(fullFrameTemplate, { backgroundResidualRms: 60, subjectFound: false, subjectReliable: false, center: [0.25, 0.5] })).toBeNull();
    // Framing fill/centering outlier rules are not part of the in-app role-method holds (F3).
    expect(check(framingTemplate, { fill: 0.53, center: [0.35, 0.5] })).toBeNull();
    // No-measured-change hold matches renderProjectRolePhoto when output pixels and size equal source (F1).
    expect(check(fullFrameTemplate, {}, false, 'a'.repeat(64))?.notes.join(' ')).toMatch(/no measured change/iu);
    expect(check(fullFrameTemplate, {}, false, 'b'.repeat(64))).toBeNull();
  });

  it('matches in-app hold/release parity across a mixed framing set (normal, two products, edge, tiny)', async () => {
    const inDir = join(dir, 'parity-holds-in');
    const outDir = join(dir, 'parity-holds-out');
    await mkdir(inDir);
    const makeCanvas = (w: number, h: number) => ({ width: w, height: h, data: new Uint8Array(w * h * 4).fill(255) });
    const paintRect = (r: { width: number; data: Uint8Array }, x0: number, y0: number, x1: number, y1: number, shade: number) => {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) r.data.set([shade, shade + 10, shade + 20, 255], (y * r.width + x) * 4);
      }
    };
    const normal = makeCanvas(96, 96); paintRect(normal, 28, 24, 68, 72, 90);
    const twoProducts = makeCanvas(120, 96); paintRect(twoProducts, 8, 24, 40, 72, 90); paintRect(twoProducts, 80, 24, 112, 72, 90);
    const edge = makeCanvas(96, 96); paintRect(edge, 0, 20, 40, 76, 90);
    const tiny = makeCanvas(96, 96); paintRect(tiny, 46, 46, 50, 50, 90);
    const photos = { 'normal.png': normal, 'two.png': twoProducts, 'edge.png': edge, 'tiny.png': tiny };
    for (const [name, raster] of Object.entries(photos)) await writeFile(join(inDir, name), encodeRgba8Png(raster));

    const frameSpec = {
      kind: 'frame' as const,
      width: 64,
      height: 64,
      square: true,
      margin: 0.1,
      marginPixels: null,
      subject: { role: 'subject' as const },
      padding: [255, 255, 255] as [number, number, number],
    };
    const automation = recordedAutomationFromDraftV1({
      id: 'recorded-parity-holds',
      name: 'Framing hold parity',
      createdAt: '2026-12-13T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [
        {
          id: 'exp',
          say: 'Exposure on the whole photo',
          from: { historyIndex: 0, producer: 'operator-add-adjustment' },
          kind: 'role-layer',
          literal: {
            id: 'exp',
            kind: 'adjust',
            intent: 'Recorded exposure',
            where: { role: 'full-frame' },
            node: { type: 'exposure', params: { exposure: 0.25 } },
          },
          binding: { kind: 'role', where: { role: 'full-frame' } },
          status: 'decided',
        },
        {
          id: 'frm',
          say: 'Square frame around the product',
          from: { historyIndex: 1, producer: 'operator-resize-canvas' },
          kind: 'reframe',
          literal: structuredClone(frameSpec),
          binding: { kind: 'frame', frame: structuredClone(frameSpec) },
          status: 'decided',
        },
      ],
    });
    const autoPath = await write('parity-holds.automation.json', recordedAutomationFileTextV1(automation)!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line));
    const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')) as RecordedRunReport;

    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation))!;
    const appReleased: Record<string, boolean> = {};
    const cliReleased: Record<string, boolean> = {};
    for (const [name, raster] of Object.entries(photos)) {
      const appSample = await prepareProjectRoleSample(program, { photoId: name, source: raster, peopleChecked: 'clear' });
      appReleased[name] = appSample.raster !== null;
      const row = report.rows.find(r => r.input === name);
      cliReleased[name] = row?.status === 'released';
    }
    expect(code).toBe(2);
    expect(cliReleased).toEqual(appReleased);
    expect(cliReleased['normal.png']).toBe(true);
    expect(cliReleased['two.png']).toBe(false);
    expect(cliReleased['edge.png']).toBe(false);
    expect(cliReleased['tiny.png']).toBe(false);
  }, 120_000);

  it('holds an unchanged photo as needs-a-look matching the in-app no-measured-change hold (Fix 1 / F1)', async () => {
    const inDir = join(dir, 'fix1-in');
    const outDir = join(dir, 'fix1-out');
    await mkdir(inDir);
    const white = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(255) };
    await writeFile(join(inDir, 'white.png'), encodeRgba8Png(white));
    const automation = recordedAutomationFromDraftV1({
      id: 'recorded-fix1',
      name: 'Exposure on white',
      createdAt: '2026-12-13T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [{
        id: 's1',
        say: 'Exposure on the whole photo',
        from: { historyIndex: 0, producer: 'operator-add-adjustment' },
        kind: 'role-layer',
        literal: {
          id: 's1',
          kind: 'adjust',
          intent: 'Recorded exposure',
          where: { role: 'full-frame' },
          node: { type: 'exposure', params: { exposure: 0.2 } },
        },
        binding: { kind: 'role', where: { role: 'full-frame' } },
        status: 'decided',
      }],
    });
    const autoPath = await write('fix1.automation.json', recordedAutomationFileTextV1(automation)!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line));
    const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')) as RecordedRunReport;

    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation))!;
    const appSample = await prepareProjectRoleSample(program, { photoId: 'white.png', source: white, peopleChecked: 'clear' });
    expect(appSample.raster).toBeNull();
    expect(appSample.confidence.reasons).toContain('no-measured-change');

    expect(code).toBe(2);
    expect(report.rows[0]?.status).toBe('held');
    expect(report.rows[0]?.reason).toBe('needs-a-look');
    expect(report.rows[0]?.notes.join(' ')).toMatch(/no measured change/iu);
    expect(await readdir(outDir)).toEqual(['report.json']);
  }, 60_000);

  it('releases clean framing photos above GENERAL_IMAGE_LIMITS.maxPixels with byte parity to the app (Fix 1 / F2)', async () => {
    const inDir = join(dir, 'fix2-in');
    const outDir = join(dir, 'fix2-out');
    await mkdir(inDir);
    const width = 2100;
    const height = 2100;
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let y = 500; y < 1600; y++) {
      for (let x = 600; x < 1500; x++) {
        const p = (y * width + x) * 4;
        data[p] = 90;
        data[p + 1] = 100;
        data[p + 2] = 110;
        data[p + 3] = 255;
      }
    }
    const big = { width, height, data };
    await writeFile(join(inDir, 'big.png'), encodeRgba8Png(big));
    const frameSpec = {
      kind: 'frame' as const,
      width: 64,
      height: 64,
      square: true,
      margin: 0.1,
      marginPixels: null,
      subject: { role: 'subject' as const },
      padding: [255, 255, 255] as [number, number, number],
    };
    const automation = recordedAutomationFromDraftV1({
      id: 'recorded-fix2',
      name: 'Brighten and square big',
      createdAt: '2026-12-13T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [
        {
          id: 'exp',
          say: 'Exposure on the whole photo',
          from: { historyIndex: 0, producer: 'operator-add-adjustment' },
          kind: 'role-layer',
          literal: {
            id: 'exp',
            kind: 'adjust',
            intent: 'Recorded exposure',
            where: { role: 'full-frame' },
            node: { type: 'exposure', params: { exposure: 0.25 } },
          },
          binding: { kind: 'role', where: { role: 'full-frame' } },
          status: 'decided',
        },
        {
          id: 'frm',
          say: 'Square frame around the product',
          from: { historyIndex: 1, producer: 'operator-resize-canvas' },
          kind: 'reframe',
          literal: structuredClone(frameSpec),
          binding: { kind: 'frame', frame: structuredClone(frameSpec) },
          status: 'decided',
        },
      ],
    });
    const autoPath = await write('fix2.automation.json', recordedAutomationFileTextV1(automation)!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line));
    const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')) as RecordedRunReport;

    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation))!;
    const appSample = await prepareProjectRoleSample(program, { photoId: 'big.png', source: big, peopleChecked: 'clear' });
    expect(appSample.raster).not.toBeNull();

    expect(code).toBe(0);
    expect(report.rows[0]?.status).toBe('released');
    const cliBytes = await readFile(join(outDir, 'big-result.png'));
    const appBytes = Buffer.from(encodeRgba8Png(appSample.raster!));
    expect(cliBytes.equals(appBytes)).toBe(true);
  }, 180_000);

  it('does not over-hold framed subject-adjust photos on fill-outlier when the app releases them (Fix 1 / F3)', async () => {
    const inDir = join(dir, 'fix3-in');
    const outDir = join(dir, 'fix3-out');
    await mkdir(inDir);
    const makeCanvas = () => ({ width: 96, height: 96, data: new Uint8Array(96 * 96 * 4).fill(255) });
    const paintRect = (r: { width: number; data: Uint8Array }, x0: number, y0: number, x1: number, y1: number, shade: number) => {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) r.data.set([shade, shade + 10, shade + 20, 255], (y * r.width + x) * 4);
      }
    };
    const normal = makeCanvas();
    paintRect(normal, 28, 24, 68, 72, 90);
    const soft = makeCanvas();
    paintRect(soft, 20, 20, 76, 76, 200);
    paintRect(soft, 30, 30, 66, 66, 90);
    await writeFile(join(inDir, 'normal.png'), encodeRgba8Png(normal));
    await writeFile(join(inDir, 'soft.png'), encodeRgba8Png(soft));

    const frameSpec = {
      kind: 'frame' as const,
      width: 64,
      height: 64,
      square: true,
      margin: 0.1,
      marginPixels: null,
      subject: { role: 'subject' as const },
      padding: [255, 255, 255] as [number, number, number],
    };
    const automation = recordedAutomationFromDraftV1({
      id: 'recorded-fix3',
      name: 'Brighten subject and square',
      createdAt: '2026-12-13T00:00:00.000Z',
      steerText: '',
      constraints: [],
      steps: [
        {
          id: 'exp',
          say: 'Exposure on the product',
          from: { historyIndex: 0, producer: 'operator-add-adjustment' },
          kind: 'role-layer',
          literal: {
            id: 'exp',
            kind: 'adjust',
            intent: 'Recorded exposure',
            where: { role: 'subject' },
            node: { type: 'exposure', params: { exposure: 1.5 } },
          },
          binding: { kind: 'role', where: { role: 'subject' } },
          status: 'decided',
        },
        {
          id: 'frm',
          say: 'Square frame around the product',
          from: { historyIndex: 1, producer: 'operator-resize-canvas' },
          kind: 'reframe',
          literal: structuredClone(frameSpec),
          binding: { kind: 'frame', frame: structuredClone(frameSpec) },
          status: 'decided',
        },
      ],
    });
    const autoPath = await write('fix3.automation.json', recordedAutomationFileTextV1(automation)!);
    const logs: string[] = [];
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], line => logs.push(line));
    const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')) as RecordedRunReport;

    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation))!;
    for (const [name, raster] of [['normal.png', normal], ['soft.png', soft]] as const) {
      const appSample = await prepareProjectRoleSample(program, { photoId: name, source: raster, peopleChecked: 'clear' });
      expect(appSample.raster).not.toBeNull();
      const row = report.rows.find(r => r.input === name);
      expect(row?.status).toBe('released');
      const cliBytes = await readFile(join(outDir, name.replace(/\.png$/u, '-result.png')));
      expect(cliBytes.equals(Buffer.from(encodeRgba8Png(appSample.raster!)))).toBe(true);
    }
    expect(code).toBe(0);
  }, 60_000);

  // Review round 2, F4: the app's set-median tone check (projectMethodSynthesis scoreAgainstRun) has to hold the
  // same rows in the CLI. Both cases are sample-independent: the CLI has no approved samples, the app's check here
  // depends only on the program, the run median and the tone move.
  async function toneSyncedParity(label: string, steps: unknown[], shades: readonly number[]) {
    const draft = recordedAutomationFromDraftV1({
      id: 'recorded-' + label, name: 'Tone ' + label, createdAt: '2026-12-13T00:00:00.000Z', steerText: '', constraints: [], steps,
    } as never);
    const automation = { ...draft, constraints: [{ kind: 'tone', toneSync: 'set-median' }] } as typeof draft;
    const photos: Record<string, { width: number; height: number; data: Uint8Array }> = {};
    shades.forEach((shade, index) => {
      const raster = { width: 96, height: 96, data: new Uint8Array(96 * 96 * 4).fill(255) };
      for (let y = 24; y < 72; y++) for (let x = 26 + index; x < 68 + index; x++) raster.data.set([shade, shade + 10, shade + 20, 255], (y * 96 + x) * 4);
      photos['t' + index.toString() + '.png'] = raster;
    });
    const inDir = join(dir, label + '-in');
    const outDir = join(dir, label + '-out');
    await mkdir(inDir);
    for (const [name, raster] of Object.entries(photos)) await writeFile(join(inDir, name), encodeRgba8Png(raster));
    const autoPath = await write(label + '.automation.json', recordedAutomationFileTextV1(automation)!);
    const code = await runRecordedAutomation(['--automation', autoPath, '--in', inDir, '--out', outDir], () => undefined);
    const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8')) as RecordedRunReport;

    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation))!;
    expect(program.policies.toneSync).toBe('set-median');
    const sample = await prepareProjectRoleSample(program, { photoId: 't1.png', source: photos['t1.png']!, peopleChecked: 'clear' });
    const method = (await synthesizeProjectRoleMethod(program, [sample]))!;
    const app: Record<string, { reasons: readonly string[]; bytes: Buffer | null }> = {};
    await runProjectRoleBatch(method, Object.keys(photos), async id => ({ source: photos[id]!, peopleChecked: 'clear' }),
      (row, raster) => { app[row.photoId] = { reasons: row.confidence.reasons, bytes: raster ? Buffer.from(encodeRgba8Png(raster)) : null }; });
    return { code, report, app, names: Object.keys(photos) };
  }

  it('holds every row of an unsupported set-median tone-synced automation, as the app does (review 2 / F4)', async () => {
    const frameSpec = { kind: 'frame', width: 64, height: 64, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' }, padding: [255, 255, 255] };
    const { code, report, app, names } = await toneSyncedParity('tone-frame', [
      { id: 'exp', say: 'Exposure on the whole photo', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
        literal: { id: 'exp', kind: 'adjust', intent: 'Recorded exposure', where: { role: 'full-frame' }, node: { type: 'exposure', params: { exposure: 0.25 } } },
        binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided' },
      { id: 'frm', say: 'Square frame around the product', from: { historyIndex: 1, producer: 'operator-resize-canvas' }, kind: 'reframe',
        literal: structuredClone(frameSpec), binding: { kind: 'frame', frame: structuredClone(frameSpec) }, status: 'decided' },
    ], [60, 90, 120, 150]);
    for (const name of names) {
      expect([name, app[name]!.bytes]).toEqual([name, null]);
      expect(app[name]!.reasons).toContain('tone-check-unsupported');
      const row = report.rows.find(r => r.input === name)!;
      expect([name, row.status, row.reason]).toEqual([name, 'held', 'needs-a-look']);
      expect(row.notes.join(' ')).toMatch(/can only be checked for a plain exposure/u);
      await expect(access(join(dir, 'tone-frame-out', name.replace(/\.png$/u, '-result.png')))).rejects.toThrow();
    }
    expect(code).toBe(2);
  }, 180_000);

  it('holds and releases the same rows as the app for the supported set-median shape (review 2 / F4)', async () => {
    const { code, report, app, names } = await toneSyncedParity('tone-plain', [
      { id: 'exp', say: 'Exposure on the product', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
        literal: { id: 'exp', kind: 'adjust', intent: 'Recorded exposure', where: { role: 'subject' }, node: { type: 'exposure', params: { exposure: 0.5 } } },
        binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided' },
    ], [20, 90, 100, 110, 230]);
    let held = 0;
    for (const name of names) {
      const row = report.rows.find(r => r.input === name)!;
      const appHeld = app[name]!.bytes === null;
      held += appHeld ? 1 : 0;
      expect([name, row.status, app[name]!.reasons]).toEqual([name, appHeld ? 'held' : 'released', app[name]!.reasons]);
      if (!appHeld) {
        const cliBytes = await readFile(join(dir, 'tone-plain-out', row.output!));
        expect([name, cliBytes.equals(app[name]!.bytes!)]).toEqual([name, true]);
      }
    }
    expect(code).toBe(held ? 2 : 0);
  }, 180_000);

  it('prints usage to stdout on --help and -h and keeps invalid-flag errors on stdout as before', async () => {
    for (const flag of ['--help', '-h']) {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runRecordedAutomation([flag], line => out.push(line), line => err.push(line));
      expect(code).toBe(0);
      expect(out.join('\n')).toContain('npm run automation:run -- --automation FILE --in DIR --out DIR [--recursive]');
      expect(out.join('\n')).toMatch(/Exit codes:/u);
      expect(err).toEqual([]);
    }
    const badOut: string[] = [];
    const badErr: string[] = [];
    const badCode = await runRecordedAutomation(['--bogus'], line => badOut.push(line), line => badErr.push(line));
    expect(badCode).toBe(1);
    expect(badErr).toEqual([]);
    expect(badOut.join('\n')).toContain('Unknown option --bogus');
  });

  it('accepts bare -- and emits per-photo progress to stderr while keeping byte-identical outputs', async () => {
    const file = await write('progress-role.json', automationJson(false));
    const plainOut = join(dir, 'progress-plain-out');
    const bareOut = join(dir, 'progress-bare-out');
    const stdout: string[] = [];
    const stderr: string[] = [];
    expect(await runRecordedAutomation(
      ['--automation', file, '--in', join(dir, 'photos'), '--out', plainOut],
      () => undefined,
      () => undefined,
    )).toBe(0);
    const code = await runRecordedAutomation(
      ['--', '--automation', file, '--in', join(dir, 'photos'), '--out', bareOut],
      line => stdout.push(line),
      line => stderr.push(line),
    );
    expect(code).toBe(0);
    expect(stdout).toEqual(['Released 3 of 3 photos.']);
    expect(stderr).toEqual(expect.arrayContaining([
      'Rendered [1/3] "a.png"',
      'Rendered [2/3] "b.png"',
      'Rendered [3/3] "c.png"',
      '[1/3] released "a.png"',
      '[2/3] released "b.png"',
      '[3/3] released "c.png"',
    ]));
    const names = (await readdir(plainOut)).sort();
    expect((await readdir(bareOut)).sort()).toEqual(names);
    for (const name of names) {
      expect((await readFile(join(bareOut, name))).equals(await readFile(join(plainOut, name)))).toBe(true);
    }

    const textFile = await write('progress-text.json', automationJson(true));
    const heldOut: string[] = [];
    const heldErr: string[] = [];
    const heldCode = await runRecordedAutomation(
      ['--', '--automation', textFile, '--in', join(dir, 'photos'), '--out', join(dir, 'progress-held-out')],
      line => heldOut.push(line),
      line => heldErr.push(line),
    );
    expect(heldCode).toBe(2);
    expect(heldOut).toEqual(['Released 0 of 3 photos; held 3 (see report.json).']);
    expect(heldErr).toEqual([
      '[1/3] held "a.png" (needs-the-app)',
      '[2/3] held "b.png" (needs-the-app)',
      '[3/3] held "c.png" (needs-the-app)',
    ]);
  }, 120_000);
});
