import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdtemp, mkdir, open, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseAutomationCommand } from '@/lib/automation/recipe/commands';
import { runAutomationLocalMethod } from '@/lib/automation/generalImage/methodAutomation';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import * as methodBrandMarksModule from '@/lib/automation/generalImage/methodBrandMarks';
import * as renderer from '@/lib/automation/generalImage/methodLocalPixels';
import { SAM31_BACKEND, SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/localSamIdentity';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { keepMethodWorkers } from './keptMethodWorkers';
import * as methodWorker from './methodWorker';
import * as samWorkerPlanModule from './samWorkerPlan';
import * as layerProgramRunner from '@/lib/automation/generalImage/layerProgramRunner';
import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { executeMethodWork, methodWorkerCount, methodWorkerMemoryEstimate } from './methodWorker';
import * as methodRecurringCaptions from './methodRecurringCaptions';
import { continueMethodRun } from './methodContinue';
import { LOOK_RUN_CODE_DIGEST } from '../methodLocalDigest/runCode';
import { assertMethodDestination, openCompletedMethodRun, retryMethodHold, runMethodFiles, verifyMethodOriginal, writeVerified, type MethodRunRow } from './methodRun';
import { smallPhotosNote } from './methodVerdict';
import { METHOD_EXCEPTION_ACTION_TEXT, METHOD_MARGIN_REVIEW_TITLE, methodExceptionReport } from './report';
import { LIFESTYLE_SOURCE_ACTION, LIFESTYLE_SOURCE_HOLD } from './lifestyleSource';

const roots: string[] = [];
afterEach(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'local-method-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out'); await mkdir(input);
  const source = localMethodPixels(), bytes = encodeRgba8Png({ ...source, data: source.rgba });
  await writeFile(join(input, 'product.png'), bytes);
  return { root, input, out, source, bytes, jobs: 1, execute: executeMethodWork, method: await localMethodFixture() };
}

it('binds catalogue release to resume and passes the policy to the worker', async () => {
  const fixture = await setup();
  const execute = vi.fn(executeMethodWork);
  const options = { ...fixture, catalogueRelease: true, execute };
  const result = await runMethodFiles(options);
  expect(execute).toHaveBeenCalledOnce();
  expect(execute.mock.calls[0]?.[0].catalogueRelease).toBe(true);
  expect(await runMethodFiles({ ...options, resume: true })).toEqual(result);
  await expect(runMethodFiles({ ...options, catalogueRelease: false, resume: true })).rejects.toThrow('The look, settings or prepared inputs changed');
});

it('runs only an explicitly approved baseline and binds it to resumable saved-look output', async () => {
  const fixture = await setup();
  const options = { ...fixture, baseline: 0.85, brandMarks: 'off' as const };
  const result = await runMethodFiles(options);
  expect(result.baseline).toBe(0.85);
  expect(result.rows[0]).toMatchObject({ status: 'written', originalUnchanged: true,
    execution: { baseline: { requested: 0.85, sourceContactY: expect.any(Number) } } });
  expect(await runMethodFiles({ ...options, resume: true })).toEqual(result);
  await expect(runMethodFiles({ ...options, baseline: 0.9, resume: true })).rejects.toThrow('The look, settings or prepared inputs changed');
});
it('executes identical method bytes through the command parser and CLI with verified PNG/native hashes, no provider, and unchanged originals', async () => {
  const fixture = await setup(), before = await readFile(join(fixture.input, 'product.png'));
  const executeProgram = vi.spyOn(layerProgramRunner, 'executeLayerProgram');
  const fetch = vi.fn(() => { throw new Error('No network'); }); vi.stubGlobal('fetch', fetch);
  const methodJson = JSON.stringify(fixture.method), parsed = parseAutomationCommand({ command: 'run-local-method', payload: { methodJson,
    source: { width: fixture.source.width, height: fixture.source.height, rgbaBase64: Buffer.from(fixture.source.rgba).toString('base64'), identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' } } });
  expect(parsed.errors).toEqual([]);
  if (parsed.command?.command !== 'run-local-method') throw new Error('Command not parsed');
  const browser = await runAutomationLocalMethod(parsed.command.request);
  const cli = await runMethodFiles({ ...fixture, method: JSON.parse(methodJson) });
  expect(executeProgram).toHaveBeenCalledOnce();
  expect(executeProgram.mock.calls[0]?.[0].program.reframe?.kind).toBe('frame');
  executeProgram.mockRestore();
  expect(cli).toMatchObject({ count: 1, written: 1, needsCheck: 0, providerRequests: 0, providerSpend: 0 });
  expect(cli.methodDigest).toBe(browser.receipt.methodDigest);
  expect(cli.rows[0]?.originalUnchanged).toBe(true);
  expect(browser.status).toBe('checks-passed');
  if (!('outputs' in browser)) throw new Error('Missing output');
  // Native archives include intake witnesses, so compare the visible PNG across the two decoder identities. The CLI
  // saves with the pinned wasm PNG encoder (scripts/catalogue/pngWasmEncoder.ts): same decoded pixels, other bytes.
  const browserPng = browser.outputs.find(output => output.name === 'result.png')!;
  const browserBytes = Buffer.from(browserPng.base64, 'base64');
  const png = await readFile(join(fixture.out, '0001-product.png-result.png'));
  const [cliPixels, browserPixels] = await Promise.all([decodeRgba8Png(png), decodeRgba8Png(browserBytes)]);
  expect({ width: cliPixels.width, height: cliPixels.height }).toEqual({ width: browserPixels.width, height: browserPixels.height });
  expect(Buffer.from(cliPixels.data).equals(Buffer.from(browserPixels.data))).toBe(true);
  for (const output of cli.rows[0]!.outputs) expect(hash(await readFile(join(fixture.out, output.path)))).toBe(output.sha256);
  // The GIMPSHOP_PNG_ENCODER=js opt-out keeps the browser's exact bytes.
  vi.stubEnv('GIMPSHOP_PNG_ENCODER', 'js');
  const jsFixture = await setup();
  await runMethodFiles({ ...jsFixture, method: JSON.parse(methodJson) });
  expect(await readFile(join(jsFixture.out, '0001-product.png-result.png'))).toEqual(browserBytes);
  vi.unstubAllEnvs();
  const native = unzipSync(await readFile(join(fixture.out, '0001-product.png-result.gimpshop')));
  const manifest = JSON.parse(new TextDecoder().decode(native['manifest.json']));
  expect(manifest.layers).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'source', visible: false, hasMask: true })]));
  expect(JSON.parse(new TextDecoder().decode(native['method.json']))).toEqual(fixture.method);
  expect((await decodeRgba8Png(native['layers/source.png']!)).data).toEqual(fixture.source.rgba);
  const archiveBytes = await readFile(join(fixture.out, '0001-product.png-result.gimpshop'));
  const parsedProject = await parseGimpshopProject(new File([Uint8Array.from(archiveBytes).buffer], 'result.gimpshop'));
  expect(parsedProject.document.layers.map(layer => layer.id)).toEqual(['result', 'source']);
  expect(parsedProject.document.layers[1]!.quad).toEqual(manifest.layers[1].quad);
  expect(parsedProject.document.layers[1]!.sourceSize).toEqual({ w: fixture.source.width, h: fixture.source.height });
  expect(await readFile(join(fixture.input, 'product.png'))).toEqual(before);
  const stored: unknown = JSON.parse(await readFile(join(fixture.out, 'receipt.json'), 'utf8'));
  expect(stored).toEqual(cli);
  expect(await digestCanonicalJson(cli, AUTOMATION_CORE_BUDGETS.parser)).toBe(await digestCanonicalJson(stored, AUTOMATION_CORE_BUDGETS.parser));
  expect(fetch).not.toHaveBeenCalled();
});
it('preserves the saved-look PNG and editable project bytes when rendered through a role program', async () => {
  const fixture = await setup();
  const work = { method: fixture.method, parameters: {}, bytes: fixture.bytes };
  const before = await executeMethodWork(work);
  const after = await executeMethodWork({ ...work, roleProgram: compileMethodV6ToRoleProgram(fixture.method) });
  expect(after.status).toBe(before.status);
  expect(after.receipt).toEqual(before.receipt);
  expect(after.outputs.map(output => ({ name: output.name, sha256: output.sha256 })))
    .toEqual(before.outputs.map(output => ({ name: output.name, sha256: output.sha256 })));
  expect(after.outputs).toHaveLength(2);
});
it('reports a work result only after its verified outputs and journal row exist', async () => {
  const fixture = await setup();
  let observed = false;
  await runMethodFiles({ ...fixture, onWorkResult: async (row, result) => {
    expect(result?.status).toBe('checks-passed');
    expect(row.originalUnchanged).toBe(true);
    expect(row.outputs).toHaveLength(2);
    for (const output of row.outputs) {
      expect(output.verified).toBe(true);
      expect(hash(await readFile(join(fixture.out, output.path)))).toBe(output.sha256);
    }
    expect(await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).toContain(row.source);
    observed = true;
  } });
  expect(observed).toBe(true);
});
it('continues after corrupt, unsupported and symlink inputs without touching them', async () => {
  const fixture = await setup(); await writeFile(join(fixture.input, 'a.png'), 'corrupt'); await writeFile(join(fixture.input, 'notes.txt'), 'private');
  await symlink(join(fixture.input, 'product.png'), join(fixture.input, 'linked.png'));
  const result = await runMethodFiles(fixture);
  expect(result).toMatchObject({ count: 4, written: 1, needsCheck: 3 });
  expect(result.rows.filter(row => row.status === 'needs-check').every(row => row.outputs.length === 0)).toBe(true);
  expect(await readFile(join(fixture.input, 'notes.txt'), 'utf8')).toBe('private');
});

it.skipIf(process.platform === 'win32')('reports a named pipe and continues without waiting for a writer', async () => {
  const fixture = await setup();
  const pipe = join(fixture.input, 'a-pipe.png');
  await promisify(execFile)('mkfifo', [pipe]);

  // Rescue a blocked open so a regression can fail without leaving the test worker hung.
  let rescue: ReturnType<typeof open> | undefined;
  const deadline = setTimeout(() => { rescue = open(pipe, constants.O_RDWR | constants.O_NONBLOCK); }, 5_000);
  try {
    const receipt = await runMethodFiles({ ...fixture, brandMarks: 'off' });
    expect(rescue).toBeUndefined();
    expect(receipt).toMatchObject({ count: 2, written: 1, needsCheck: 1 });
    expect(receipt.rows).toMatchObject([
      { source: 'a-pipe.png', status: 'needs-check', failures: [expect.stringMatching(/regular file/)], outputs: [] },
      { source: 'product.png', status: 'written' },
    ]);
  } finally {
    clearTimeout(deadline);
    await (await rescue)?.close();
  }
});

it('journals a corrupt photo separately from an internal method error and writes the next photo', async () => {
  const fixture = await setup();
  const broken = fixture.bytes.slice();
  broken[broken.length - 1] ^= 1;
  await writeFile(join(fixture.input, 'a-broken.png'), broken);
  await writeFile(join(fixture.input, 'b-internal.png'), fixture.bytes);
  const execute = vi.fn(executeMethodWork)
    .mockImplementationOnce(executeMethodWork)
    .mockRejectedValueOnce(new TypeError('private implementation detail'));
  const result = await runMethodFiles({ ...fixture, execute });
  expect(result.rows.map(row => row.failures)).toEqual([
    ['decode-failed: invalid PNG data'], ['internal-method-error'], [],
  ]);
  expect(result.rows.map(row => row.status)).toEqual(['needs-check', 'needs-check', 'written']);
  const rowLedger: unknown[] = (await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
  expect(await digestCanonicalJson(result.rows, AUTOMATION_CORE_BUDGETS.parser)).toBe(await digestCanonicalJson(rowLedger, AUTOMATION_CORE_BUDGETS.parser));
  expect(await readFile(join(fixture.out, 'receipt.json'), 'utf8')).not.toContain('private implementation detail');
  expect(await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).not.toContain('private implementation detail');
});
it('refuses an existing destination without overwriting any previous output', async () => {
  const fixture = await setup(); await mkdir(fixture.out); await writeFile(join(fixture.out, '0001-product.png-result.png'), 'prior');
  await expect(runMethodFiles(fixture)).rejects.toThrow();
  expect(await readFile(join(fixture.out, '0001-product.png-result.png'), 'utf8')).toBe('prior');
  expect(await readdir(fixture.out)).toEqual(['0001-product.png-result.png']);
});
it('fences originals from output paths and detects changed bytes', async () => {
  const fixture = await setup(), path = join(fixture.input, 'product.png');
  expect(() => assertMethodDestination(fixture.input, join(fixture.input, 'child'))).toThrow('separate');
  expect(() => assertMethodDestination(fixture.input, fixture.root)).toThrow('separate');
  expect(() => assertMethodDestination(fixture.input, fixture.input)).toThrow('separate');
  await writeFile(path, 'changed externally');
  await expect(verifyMethodOriginal(path, hash(fixture.bytes), 1024 * 1024)).rejects.toThrow('original-changed');
});
it('refuses unavailable capabilities and invalid parameters before creating a destination', async () => {
  const fixture = await setup();
  await expect(runMethodFiles({ ...fixture, parameters: { margin: 3 } })).rejects.toThrow('parameter-out-of-range');
  const method = structuredClone(fixture.method);
  (method.artifact.helpers[0] as { digest: string }).digest = '0'.repeat(64);
  const execute = vi.fn(executeMethodWork);
  await expect(runMethodFiles({ ...fixture, method, execute })).rejects.toThrow(
    /made with an earlier version of the editor.*Make These Consistent.*try the look on samples again.*updated method file/i,
  );
  expect(execute).not.toHaveBeenCalled();
  expect(await readdir(fixture.root)).toEqual(['in']);
});

it('refuses an output that appears after destination admission', async () => {
  const fixture = await setup(); await mkdir(fixture.out);
  const path = join(fixture.out, 'result.png'); await writeFile(path, 'prior');
  const bytes = new TextEncoder().encode('replacement');
  await expect(writeVerified(path, bytes, hash(bytes))).rejects.toThrow();
  expect(await readFile(path, 'utf8')).toBe('prior');
});

it('resumes a completed destination only after verifying source, method, parameters and output bytes', async () => {
  const fixture = await setup();
  const first = await runMethodFiles(fixture), execute = vi.fn(executeMethodWork);
  const progress = vi.fn();
  expect(await runMethodFiles({ ...fixture, resume: true, execute, onProgress: progress })).toEqual(first);
  expect(execute).not.toHaveBeenCalled();
  expect(progress).toHaveBeenCalledWith(expect.objectContaining({ skipped: true }));
  await expect(runMethodFiles({ ...fixture, resume: true, parameters: { margin: 0.15 } })).rejects.toThrow('existing-output-hash-mismatch');
  const changed = { ...fixture.method, name: 'Different method' };
  await expect(runMethodFiles({ ...fixture, method: changed, resume: true })).rejects.toThrow('existing-output-hash-mismatch');
  const output = join(fixture.out, first.rows[0]!.outputs[0]!.path);
  await writeFile(output, 'corrupt');
  await expect(runMethodFiles({ ...fixture, resume: true, execute })).rejects.toThrow('existing-output-hash-mismatch');
  expect(execute).not.toHaveBeenCalled();
  expect(await readFile(output, 'utf8')).toBe('corrupt');
});

it('keeps journaled needs-check rows when continuing an interrupted run', async () => {
  const fixture = await setup();
  await writeFile(join(fixture.input, 'a-broken.png'), 'corrupt');
  await expect(runMethodFiles({ ...fixture, brandMarks: 'off', onProgress: () => { throw new Error('interrupted'); } }))
    .rejects.toThrow('interrupted');
  const execute = vi.fn(executeMethodWork), progress = vi.fn();
  const resumed = await runMethodFiles({ ...fixture, brandMarks: 'off', resume: true, execute, onProgress: progress });
  expect(resumed).toMatchObject({ count: 2, written: 1, needsCheck: 1 });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(progress).toHaveBeenNthCalledWith(1, expect.objectContaining({
    skipped: true, row: expect.objectContaining({ source: 'a-broken.png', status: 'needs-check' }),
  }));
  const journal = (await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).trimEnd().split('\n');
  expect(journal.map(line => JSON.parse(line).source)).toEqual(['a-broken.png', 'product.png']);
});

it('keeps lifestyle review grouping when reopening and resuming the Method receipt', async () => {
  const fixture = await setup();
  const execute: typeof executeMethodWork = async () => ({
    status: 'needs-check', holdReason: LIFESTYLE_SOURCE_HOLD, outputs: [],
    receipt: { originalByteDigest: hash(fixture.bytes), failures: ['more-than-one-product'] },
  });
  const options = { ...fixture, execute, brandMarks: 'off' as const };
  const first = await runMethodFiles(options);
  expect(first).toMatchObject({ written: 0, needsCheck: 1, holdGroups: [{
    reason: LIFESTYLE_SOURCE_HOLD, photos: ['product.png'], recommendedNextStep: LIFESTYLE_SOURCE_ACTION,
  }] });
  expect(first.rows[0]).toMatchObject({ status: 'needs-check', failures: ['more-than-one-product'], outputs: [] });
  expect(await readFile(join(fixture.out, 'needs-check.html'), 'utf8')).toContain(LIFESTYLE_SOURCE_ACTION);
  const resumed = vi.fn(execute);
  expect(await runMethodFiles({ ...options, resume: true, execute: resumed })).toEqual(first);
  expect(resumed).not.toHaveBeenCalled();
});

it('checks journaled inputs and outputs before dispatching unfinished work on resume', async () => {
  const fixture = await setup();
  await writeFile(join(fixture.input, 'z-unfinished.png'), fixture.bytes);
  const options = { ...fixture, brandMarks: 'off' as const };
  await expect(runMethodFiles({ ...options, onProgress: () => { throw new Error('interrupted'); } }))
    .rejects.toThrow('interrupted');
  const journalPath = join(fixture.out, 'rows.ndjson');
  const journal = await readFile(journalPath, 'utf8');
  const output = join(fixture.out, '0001-product.png-result.png');
  const originalOutput = await readFile(output);
  await writeFile(output, 'changed externally');
  const execute = vi.fn(executeMethodWork);
  await expect(runMethodFiles({ ...options, resume: true, execute }))
    .rejects.toThrow(/resume-output-hash-mismatch.*product\.png.*new --out/i);
  await writeFile(output, originalOutput);
  await writeFile(join(fixture.input, 'product.png'), 'changed externally');
  await expect(runMethodFiles({ ...options, resume: true, execute }))
    .rejects.toThrow(/resume-source-hash-mismatch.*product\.png.*new --out/i);
  expect(execute).not.toHaveBeenCalled();
  expect(await readFile(journalPath, 'utf8')).toBe(journal);
  const files = await readdir(fixture.out);
  expect(files).not.toContain('0002-z-unfinished.png-result.png');
  expect(files).not.toContain('receipt.json');
  await writeFile(join(fixture.input, 'product.png'), fixture.bytes);
  expect((await runMethodFiles({ ...options, resume: true, execute })).written).toBe(2);
  expect(execute).toHaveBeenCalledTimes(1);
});

it('refuses added inputs when resuming a finalized run before doing more work', async () => {
  const fixture = await setup();
  const options = { ...fixture, brandMarks: 'off' as const };
  await runMethodFiles(options);
  const before = await readdir(fixture.out);
  await writeFile(join(fixture.input, 'z-new.png'), fixture.bytes);
  const execute = vi.fn(executeMethodWork);
  await expect(runMethodFiles({ ...options, resume: true, execute }))
    .rejects.toThrow(/input file list changed.*new --out/i);
  expect(execute).not.toHaveBeenCalled();
  expect(await readdir(fixture.out)).toEqual(before);
});

it('writes an audited smaller frame only on opt-in and skips completed results and holds on resume', async () => {
  const fixture = await setup();
  const method = { ...fixture.method, artifact: { ...fixture.method.artifact,
    targetProfile: { ...fixture.method.artifact.targetProfile, width: 400, height: 320 },
    maxEnlargement: 1.3, whenTooSmall: 'needs-check' as const,
  } };
  const multi = { ...fixture.source, rgba: new Uint8Array(fixture.source.rgba.length) };
  for (let y = 30; y < 130; y++) {
    for (let x = 15; x < 185; x++) {
      if (x < 70 || x >= 130) multi.rgba.set([80, 100, 120, 255], 4 * (y * multi.width + x));
    }
  }
  const multiBytes = encodeRgba8Png({ ...multi, data: multi.rgba });
  await writeFile(join(fixture.input, 'two.png'), multiBytes);
  const strictOptions = { ...fixture, method };
  const strict = await runMethodFiles(strictOptions);
  expect(strict).toMatchObject({ written: 0, needsCheck: 2, rows: [
    { failures: ['source-enlargement-required'], outputs: [] },
    { failures: ['more-than-one-product'], outputs: [] },
  ] });
  expect(strict.rows[0]).not.toHaveProperty('fallback');
  expect(await readFile(join(fixture.out, 'run.json'), 'utf8')).not.toContain('allowSmaller');
  await expect(runMethodFiles({ ...strictOptions, allowSmaller: true, resume: true })).rejects.toThrow('existing-output-hash-mismatch');

  const options = { ...strictOptions, out: join(fixture.root, 'smaller'), allowSmaller: true };
  const first = await runMethodFiles(options);
  expect(first).toMatchObject({ written: 1, needsCheck: 1, rows: [
    { fallback: 'smaller-frame', outputWidth: 200, outputHeight: 160, originalUnchanged: true, sourceSha256: hash(fixture.bytes) },
    strict.rows[1],
  ] });
  const [result] = first.rows;
  const png = await decodeRgba8Png(await readFile(join(options.out, result!.outputs[0]!.path)));
  expect(png).toMatchObject({ width: 200, height: 160 });
  const native = unzipSync(await readFile(join(options.out, result!.outputs[1]!.path)));
  const applied = JSON.parse(new TextDecoder().decode(native['method.json']));
  expect(applied.artifact.targetProfile).toMatchObject({ width: 200, height: 160 });
  expect(applied.artifact.maxEnlargement).toBe(1.3);
  expect(hash(await readFile(join(fixture.input, 'product.png')))).toBe(hash(fixture.bytes));
  expect(hash(await readFile(join(fixture.input, 'two.png')))).toBe(hash(multiBytes));
  const journalPath = join(options.out, 'rows.ndjson');
  const journal = await readFile(journalPath, 'utf8');
  expect(journal.trimEnd().split('\n').map(line => JSON.parse(line))).toEqual(first.rows);
  const execute = vi.fn(executeMethodWork), onProgress = vi.fn();
  expect(await runMethodFiles({ ...options, resume: true, execute, onProgress })).toEqual(first);
  expect(execute).not.toHaveBeenCalled();
  expect(onProgress.mock.calls.map(([item]) => item.skipped)).toEqual([true, true]);
  expect(await readFile(journalPath, 'utf8')).toBe(journal);
  await expect(runMethodFiles({ ...options, resume: true, allowSmaller: false })).rejects.toThrow('existing-output-hash-mismatch');
});

it('keeps a smaller retry held when its own required proof check fails', async () => {
  const fixture = await setup();
  const { localMethodIdentity } = await import('@/lib/automation/generalImage/methodLocalCatalog');
  const method = { ...fixture.method, artifact: { ...fixture.method.artifact,
    targetProfile: { ...fixture.method.artifact.targetProfile, width: 400, height: 400 },
    maxEnlargement: 1.3,
    checks: [...fixture.method.artifact.checks,
      { ...await localMethodIdentity('subject-fill'), scope: 'subject' as const, unit: 'fraction' as const, required: true, tolerance: 0 }],
  } };
  const run = await runMethodFiles({ ...fixture, method, allowSmaller: true, parameters: { margin: 0.11 } });
  expect(run).toMatchObject({ written: 0, needsCheck: 1, rows: [{ failures: [expect.stringMatching(/^subject-fill:/)], outputs: [] }] });
  expect(run.rows[0]).not.toHaveProperty('fallback');
});

it('writes a same-size fallback with native scale, actual fill and the applied Look', async () => {
  const fixture = await setup();
  const edge = 1000;
  const pixels = new Uint8Array(edge * edge * 4).fill(255);
  for (let y = 205; y < 795; y++) {
    for (let x = 105; x < 695; x++) pixels.set([70, 90, 110, 255], 4 * (y * edge + x));
  }
  const bytes = encodeRgba8Png({ width: edge, height: edge, data: pixels });
  await writeFile(join(fixture.input, 'product.png'), bytes);
  const method = { ...fixture.method, artifact: { ...fixture.method.artifact,
    targetProfile: { ...fixture.method.artifact.targetProfile, width: edge, height: edge },
  } };
  const strict = await runMethodFiles({ ...fixture, method });
  expect(strict.rows[0]).toMatchObject({ status: 'needs-check', failures: ['source-enlargement-required'], outputs: [],
    execution: { keepSizeEligible: true } });
  const sheetPath = join(fixture.out, 'needs-check.html');
  expect(await readFile(sheetPath, 'utf8')).toContain(METHOD_EXCEPTION_ACTION_TEXT['keep-size']);
  const { methodContactSheet } = await import('./proofSheet');
  const previousReport = methodExceptionReport(strict.methodDigest, strict.rows);
  const previousSheet = methodContactSheet(strict.rows, previousReport, fixture.input, fixture.out);
  await writeFile(sheetPath, previousSheet);
  await writeFile(join(fixture.out, 'exceptions.json'), JSON.stringify(previousReport, null, 2) + '\n');
  const execute = vi.fn(executeMethodWork);
  expect(await runMethodFiles({ ...fixture, method, execute, resume: true })).toEqual(strict);
  expect(execute).not.toHaveBeenCalled();
  expect(await readFile(sheetPath, 'utf8')).toBe(previousSheet);

  const options = { ...fixture, method, out: join(fixture.root, 'native-size'), allowSmaller: true };
  const result = await runMethodFiles(options);
  expect(result).toMatchObject({ written: 1, needsCheck: 0, rows: [{
    status: 'written', fallback: 'keep-size', outputWidth: edge, outputHeight: edge, outputFill: expect.closeTo(0.59, 2),
    originalUnchanged: true, sourceSha256: hash(bytes), execution: { derived: { transform: { scale: 1 } } },
  }] });
  const outputs = result.rows[0]!.outputs;
  const png = await decodeRgba8Png(await readFile(join(options.out, outputs[0]!.path)));
  expect(png).toMatchObject({ width: edge, height: edge });
  const outputPixel = (x: number) => Array.from(png.data.subarray(4 * (500 * edge + x), 4 * (500 * edge + x + 1)));
  expect(outputPixel(150)).toEqual([255, 255, 255, 255]);
  expect(outputPixel(750)).toEqual([70, 90, 110, 255]);
  const native = unzipSync(await readFile(join(options.out, outputs[1]!.path)));
  const applied = JSON.parse(new TextDecoder().decode(native['method.json']));
  expect(applied.artifact).toEqual({ ...method.artifact, whenTooSmall: 'keep-size' });
  expect(await readFile(join(options.out, 'receipt.json'), 'utf8').then(JSON.parse)).toEqual(result);
  expect(await runMethodFiles({ ...options, execute, resume: true })).toEqual(result);
  expect(execute).not.toHaveBeenCalled();
});

it('finishes the small photos of a folder with one answer, which is a setting of the run and changes no other photo', async () => {
  const fixture = await setup();
  // The product of product.png is 100 px wide and needs 1.28 times its size here; the one of large.png fits as it is.
  const method = { ...fixture.method, artifact: { ...fixture.method.artifact,
    targetProfile: { ...fixture.method.artifact.targetProfile, width: 160, height: 160 } } };
  const large = { width: 200, height: 160, data: new Uint8Array(200 * 160 * 4) };
  for (let y = 10; y < 150; y++) for (let x = 30; x < 170; x++) large.data.set([80, 100, 120, 255], (y * 200 + x) * 4);
  await writeFile(join(fixture.input, 'large.png'), encodeRgba8Png(large));
  const options = { ...fixture, method, brandMarks: 'off' as const, keepCaptions: true };
  const asked = await runMethodFiles(options);
  expect(asked.rows).toMatchObject([{ source: 'large.png', status: 'written' }, { status: 'needs-check', failures: ['source-enlargement-required'], outputs: [] }]);
  for (const name of ['run.json', 'receipt.json', 'rows.ndjson']) {
    expect(await readFile(join(fixture.out, name), 'utf8')).not.toMatch(/"(?:answers|notes|smallPhoto)"/);
  }
  expect(await runMethodFiles({ ...options, answers: { smallPhotos: 'ask' }, resume: true })).toEqual(asked);

  await expect(runMethodFiles({ ...options, answers: { smallPhotos: 'finish' }, resume: true })).rejects.toThrow('--small-photos changed');
  const answered = await runMethodFiles({ ...options, answers: { smallPhotos: 'finish' }, out: join(fixture.root, 'finished') });
  expect(answered.rows[0]).toEqual(asked.rows[0]);
  expect(answered).toMatchObject({ written: 2, needsCheck: 0, answers: { smallPhotos: 'finish' }, notes: [expect.stringMatching(/^1 small photo finished: /)] });
  expect(answered.rows[1]).toMatchObject({ verdict: 'pass', fallback: 'limited-enlargement', outputWidth: 160, outputHeight: 160,
    smallPhoto: { scale: expect.closeTo(1.245, 2), margin: expect.closeTo(0.11, 2) } });
  expect(await runMethodFiles({ ...options, answers: { smallPhotos: 'finish' }, out: join(fixture.root, 'finished'), resume: true })).toEqual(answered);
  await expect(runMethodFiles({ ...options, baseline: 0.9, answers: { smallPhotos: 'finish' }, out: join(fixture.root, 'line') })).rejects.toThrow('--baseline');
});

it('keeps the picture of a small photo that its answer fitted and a later check held, and does not count it as finished', async () => {
  const fixture = await setup();
  const method = { ...fixture.method, artifact: { ...fixture.method.artifact,
    targetProfile: { ...fixture.method.artifact.targetProfile, width: 160, height: 160 } } };
  const draw = renderer.renderLocalBackground;
  const altered = vi.spyOn(renderer, 'renderLocalBackground').mockImplementation(async options => ({ ...await draw(options), bodyAltered: true }));
  try {
    const run = await runMethodFiles({ ...fixture, method, brandMarks: 'off', keepCaptions: true, answers: { smallPhotos: 'finish' } });
    expect(run).toMatchObject({ written: 0, needsCheck: 1, rows: [{ status: 'needs-check', verdict: 'held', failures: ['product-body-altered'],
      fallback: 'limited-enlargement', outputWidth: 160, outputHeight: 160 }] });
    expect(run.rows[0]!.outputs.map(output => output.path)).toEqual([expect.stringMatching(/^needs-check\/.*\.png$/), expect.stringMatching(/^needs-check\/.*\.gimpshop$/)]);
    expect(run.rows[0]).not.toHaveProperty('smallPhoto');
    expect(run).not.toHaveProperty('notes');
  } finally { altered.mockRestore(); }
});

it.each([
  [{}, {}, ['--small-photos finish', '--resume']],
  [{ allowSmaller: true }, {}, ['--allow-smaller', '--small-photos finish', '--resume']],
  [{ baseline: 0.9 }, {}, ['--small-photos keep-size', '--resume']],
  [{ baseline: 0.9, answers: { smallPhotos: 'larger' } }, { makesAgain: true }, ['--small-photos larger', '--small-photos keep-size']],
  [{ baseline: 0.9, answers: { smallPhotos: 'keep-size' } }, {}, []],
  [{ answers: { smallPhotos: 'keep-size' } }, { savesMarks: true }, ['--small-photos keep-size', '--small-photos finish', '--resume', '--save-brand-marks']],
] as const)('the note on small photos of a run with %j %j names only the options to change', (run, command, options) => {
  const row = { source: 'a.png', status: 'needs-check', failures: ['source-enlargement-required'] } as unknown as MethodRunRow;
  expect(smallPhotosNote([row], run, command)!.match(/--small-photos [a-z-]+|--[a-z-]+/g) ?? []).toEqual(options);
});

it.each([1, 2])('syncs each photo before progress and resumes after a torn journal tail with %i jobs', async jobs => {
  const concurrency = vi.spyOn(methodWorker, 'methodWorkerCount').mockReturnValue(jobs);
  try {
    await checkInterruptedRun(jobs);
  } finally {
    concurrency.mockRestore();
  }
});

async function checkInterruptedRun(jobs: number) {
  const fixture = await setup();
  for (let i = 0; i < 4; i++) await writeFile(join(fixture.input, `${i}.png`), fixture.bytes);
  await expect(runMethodFiles({ ...fixture, jobs, onProgress: async progress => {
    const lines = (await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).trim().split('\n');
    expect(lines).toHaveLength(progress.completed);
    if (progress.completed === 3) {
      expect((await readdir(fixture.out)).some(file => file.startsWith('0004-'))).toBe(false);
      throw new Error('simulated-crash');
    }
  } })).rejects.toThrow('simulated-crash');
  await writeFile(join(fixture.out, 'rows.ndjson'), '{"torn":', { flag: 'a' });
  const execute = vi.fn(executeMethodWork), progress = vi.fn();
  const result = await runMethodFiles({ ...fixture, jobs, resume: true, execute, onProgress: progress });
  expect(result).toMatchObject({ count: 5, written: 5 });
  expect(execute).toHaveBeenCalledTimes(2);
  expect(progress.mock.calls.slice(0, 3).every(([item]) => item.skipped)).toBe(true);
  expect((await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line).source))
    .toEqual(['0.png', '1.png', '2.png', '3.png', 'product.png']);
}

it.each([1, 2])('finishes the photos in hand when the run is stopped, and the next run makes only the others, with %i jobs', async jobs => {
  const fixture = await setup();
  for (let i = 0; i < 8; i++) await writeFile(join(fixture.input, `${i}.png`), fixture.bytes);
  const concurrency = vi.spyOn(methodWorker, 'methodWorkerCount').mockReturnValue(jobs);
  try {
    const stop = new AbortController();
    let started = 0;
    const finished: string[] = [];
    await expect(runMethodFiles({ ...fixture, jobs, signal: stop.signal, execute: work => {
      if (++started === 3) stop.abort(new Error('stopped-by-person'));
      return executeMethodWork(work);
    }, onProgress: progress => { finished.push(progress.row.source); } })).rejects.toThrow('stopped-by-person');
    expect(started).toBeLessThan(9);
    expect(finished).toEqual(['0.png', '1.png', '2.png', '3.png', '4.png', '5.png', '6.png', '7.png'].slice(0, started));
    const execute = vi.fn(executeMethodWork);
    expect(await runMethodFiles({ ...fixture, jobs, resume: true, execute })).toMatchObject({ count: 9, written: 9 });
    expect(execute).toHaveBeenCalledTimes(9 - started);
  } finally { concurrency.mockRestore(); }
});

it('publishes in input order even when another photo fails before the first photo finishes', async () => {
  const fixture = await setup();
  await writeFile(join(fixture.input, 'a.png'), fixture.bytes);
  await writeFile(join(fixture.input, 'b.png'), fixture.bytes);
  const subjectMap = join(fixture.root, 'subjects.json');
  await writeFile(subjectMap, JSON.stringify({ 'a.png': 'locker', 'b.png': 'mailbox' }));
  const callbackOrder: string[] = [];
  const computeOrder: string[] = [];
  let releaseFirst!: () => void;
  const secondFailed = new Promise<void>(resolve => { releaseFirst = resolve; });
  const concurrency = vi.spyOn(methodWorker, 'methodWorkerCount').mockReturnValue(2);
  try {
    const receipt = await runMethodFiles({
      ...fixture, subjectMap, brandMarks: 'off', jobs: 2,
      async execute(work) {
        if (work.subjectOverride === 'mailbox') {
          computeOrder.push('b.png');
          releaseFirst();
          throw new Error('decoder crashed on one photo');
        }
        if (work.subjectOverride === 'locker') {
          await secondFailed;
          computeOrder.push('a.png');
        }
        return executeMethodWork(work);
      },
      onProgress: progress => { callbackOrder.push(progress.row.source); },
    });
    expect(computeOrder).toEqual(['b.png', 'a.png']);
    expect(callbackOrder).toEqual(['a.png', 'b.png', 'product.png']);
    expect(receipt.rows.map(row => row.status)).toEqual(['written', 'needs-check', 'written']);
    expect(receipt.rows[1]?.failures).toEqual(['internal-method-error']);
    expect((await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line).source))
      .toEqual(callbackOrder);
  } finally {
    concurrency.mockRestore();
  }
});

const admission = {
  localMethodImplementationDigest: LOOK_RUN_CODE_DIGEST,
  sam31: { enabled: false, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: SAM31_BACKEND },
  isNet: { enabled: false, modelId: SALIENT_OBJECT_MODEL.id, sha256: SALIENT_OBJECT_MODEL.sha256, url: SALIENT_OBJECT_MODEL.url },
};

it.each([
  ['an old journal', undefined, /missing subject-admission binding/i],
  ['a missing SAM checkpoint field', { ...admission, sam31: { ...admission.sam31, checkpointSha256: undefined } }, /SAM 3\.1.*checkpoint.*missing/i],
  ['an older local implementation', { ...admission, localMethodImplementationDigest: '1'.repeat(64) }, /local method implementation/i],
  ['a different SAM checkpoint', { ...admission, sam31: { ...admission.sam31, checkpointSha256: '2'.repeat(64) } }, /SAM 3\.1.*checkpoint/i],
  ['a different SAM backend', { ...admission, sam31: { ...admission.sam31, backend: 'cpu' } }, /SAM 3\.1.*backend/i],
  ['a different IS-Net model', { ...admission, isNet: { ...admission.isNet, sha256: '3'.repeat(64) } }, /IS-Net.*model pin/i],
] as const)('refuses to resume with %s before changing the journal or dispatching work', async (_, savedAdmission, reason) => {
  const fixture = await setup();
  await writeFile(join(fixture.input, 'second.png'), fixture.bytes);
  await expect(runMethodFiles({ ...fixture, onProgress: () => { throw new Error('interrupted'); } })).rejects.toThrow('interrupted');
  const runPath = join(fixture.out, 'run.json'), journalPath = join(fixture.out, 'rows.ndjson');
  const binding = JSON.parse(await readFile(runPath, 'utf8'));
  const savedBinding = JSON.stringify({ ...binding, subjectAdmission: savedAdmission }) + '\n';
  await writeFile(runPath, savedBinding);
  await writeFile(journalPath, '{"torn":', { flag: 'a' });
  const savedJournal = await readFile(journalPath, 'utf8');
  const execute = vi.fn(executeMethodWork);
  const progress = vi.fn();
  const method = structuredClone(fixture.method);
  if (savedAdmission?.localMethodImplementationDigest === '1'.repeat(64)) {
    (method.artifact.helpers[0] as { digest: string }).digest = '0'.repeat(64);
  }
  const resume = runMethodFiles({ ...fixture, method, resume: true, execute, onProgress: progress });
  await expect(resume).rejects.toThrow(reason);
  await expect(resume).rejects.toThrow(/new --out directory.*omit --resume/i);
  if (savedAdmission?.localMethodImplementationDigest === '1'.repeat(64)) {
    await expect(resume).rejects.toThrow(/try the look on samples again.*updated method file/i);
  }
  expect(execute).not.toHaveBeenCalled();
  expect(progress).not.toHaveBeenCalled();
  expect(await readFile(runPath, 'utf8')).toBe(savedBinding);
  expect(await readFile(journalPath, 'utf8')).toBe(savedJournal);
});

it('refuses to add a new binding to an existing journal with no run.json', async () => {
  const fixture = await setup();
  await expect(runMethodFiles({ ...fixture, onProgress: () => { throw new Error('interrupted'); } })).rejects.toThrow('interrupted');
  await rm(join(fixture.out, 'run.json'));
  const execute = vi.fn(executeMethodWork);
  await expect(runMethodFiles({ ...fixture, resume: true, execute })).rejects.toThrow(/run\.json is missing.*new --out directory.*omit --resume/i);
  expect(execute).not.toHaveBeenCalled();
  expect(await readdir(fixture.out)).not.toContain('run.json');
});
it('mirrors nested product folders and creates a missing destination parent recursively', async () => {
  const fixture = await setup();
  await mkdir(join(fixture.input, 'product', 'detail'), { recursive: true });
  await writeFile(join(fixture.input, 'product', 'detail', 'photo.png'), fixture.bytes);
  const out = join(fixture.out, 'nested', 'run');
  const result = await runMethodFiles({ ...fixture, out });
  const row = result.rows.find(row => row.source === 'product/detail/photo.png')!;
  expect(row.status).toBe('written');
  expect(row.outputs.map(output => output.path)).toEqual(['product/detail/0001-photo.png-result.png', 'product/detail/0001-photo.png-result.gimpshop']);
  for (const output of row.outputs) expect(hash(await readFile(join(out, output.path)))).toBe(output.sha256);
});
it('writes failed-check drafts only into needs-check and includes them in a sorted contact sheet', async () => {
  const fixture = await setup();
  const { localMethodIdentity } = await import('@/lib/automation/generalImage/methodLocalCatalog');
  const method = { ...fixture.method, artifact: { ...fixture.method.artifact,
    targetProfile: { ...fixture.method.artifact.targetProfile, width: 119, height: 119 },
    checks: [...fixture.method.artifact.checks, { ...await localMethodIdentity('subject-fill'), scope: 'subject' as const, unit: 'fraction' as const, required: true, tolerance: 0 }],
  } };
  const result = await runMethodFiles({ ...fixture, method });
  expect(result).toMatchObject({ written: 0, needsCheck: 1 });
  expect(result.rows[0]!.outputs).toHaveLength(2);
  expect(result.rows[0]!.outputs.every(output => output.path.startsWith('needs-check/'))).toBe(true);
  expect(await readdir(fixture.out)).not.toContain('0001-product.png-result.png');
  const sheet = await readFile(join(fixture.out, 'needs-check.html'), 'utf8');
  expect(sheet).toContain('needs-check/0001-product.png-result.png');
  const { methodContactSheet } = await import('./proofSheet');
  const row = result.rows[0]!;
  const rows = [{ ...row, source: 'far.png', thresholdDistance: 0.8 }, { ...row, source: 'near.png', thresholdDistance: 0.1 }];
  const sorted = methodContactSheet(rows, methodExceptionReport(result.methodDigest, rows), fixture.input, fixture.out);
  expect(sorted.indexOf('near.png')).toBeLessThan(sorted.indexOf('far.png'));
});

it('verifies earlier reports on resume without rewriting them or appending a duplicate completed hold', async () => {
  const fixture = await setup();
  const { legacyMethodContactSheet } = await import('./proofSheet');
  const { legacyMethodExceptionReport } = await import('./report');
  const method = { ...fixture.method, artifact: { ...fixture.method.artifact,
    targetProfile: { ...fixture.method.artifact.targetProfile, width: 400, height: 400 },
    maxEnlargement: 1.3,
  } };
  const options = { ...fixture, method };
  const receipt = await runMethodFiles(options);
  expect(receipt.rows[0]).toMatchObject({ failures: ['source-enlargement-required'], outputs: [] });
  const sheet = legacyMethodContactSheet(receipt.rows);
  const exceptions = JSON.stringify(legacyMethodExceptionReport(receipt.methodDigest, receipt.rows), null, 2) + '\n';
  const sheetPath = join(fixture.out, 'needs-check.html'), exceptionsPath = join(fixture.out, 'exceptions.json');
  const journalPath = join(fixture.out, 'rows.ndjson'), journal = await readFile(journalPath, 'utf8');
  await writeFile(sheetPath, sheet);
  await writeFile(exceptionsPath, exceptions);
  const execute = vi.fn(executeMethodWork);
  expect(await runMethodFiles({ ...options, execute, resume: true })).toEqual(receipt);
  expect(execute).not.toHaveBeenCalled();
  expect(await readFile(sheetPath, 'utf8')).toBe(sheet);
  expect(await readFile(exceptionsPath, 'utf8')).toBe(exceptions);
  expect(await readFile(journalPath, 'utf8')).toBe(journal);
  await writeFile(exceptionsPath, exceptions + '\n');
  await expect(runMethodFiles({ ...options, resume: true })).rejects.toThrow('existing-output-hash-mismatch');
});

it('resumes a saved run whose report predates local review advice', async () => {
  const fixture = await setup();
  const { methodContactSheet } = await import('./proofSheet');
  const reason = 'mark-not-on-plain-background';
  const execute = vi.fn(async (work: Parameters<typeof executeMethodWork>[0]) => {
    const result = await executeMethodWork(work);
    return { status: 'needs-check' as const, outputs: [], receipt: { ...result.receipt, failures: [reason] } };
  });
  const receipt = await runMethodFiles({ ...fixture, execute });
  const report = methodExceptionReport(receipt.methodDigest, receipt.rows);
  const prior = { ...report,
    exceptions: report.exceptions.map(exception => ({ ...exception, recommendedNextStep: null })),
    groups: report.groups.map(group => ({ ...group, recommendedNextStep: null })),
  };
  const exceptionsPath = join(fixture.out, 'exceptions.json');
  const sheetPath = join(fixture.out, 'needs-check.html');
  const exceptions = JSON.stringify(prior, null, 2) + '\n';
  const sheet = methodContactSheet(receipt.rows, prior, fixture.input, fixture.out);
  expect(await readFile(exceptionsPath, 'utf8')).not.toBe(exceptions);
  expect(await readFile(sheetPath, 'utf8')).not.toBe(sheet);
  await writeFile(exceptionsPath, exceptions);
  await writeFile(sheetPath, sheet);

  execute.mockClear();
  await writeFile(exceptionsPath, exceptions + '\n');
  await expect(runMethodFiles({ ...fixture, execute, resume: true })).rejects.toThrow('A report does not match the journal');
  expect(execute).not.toHaveBeenCalled();
  await writeFile(exceptionsPath, exceptions);
  expect(await runMethodFiles({ ...fixture, execute, resume: true })).toEqual(receipt);
  expect(execute).not.toHaveBeenCalled();
  expect(await readFile(exceptionsPath, 'utf8')).toBe(exceptions);
  expect(await readFile(sheetPath, 'utf8')).toBe(sheet);
});

it('publishes grouped margin review advice while leaving the photo held', async () => {
  const fixture = await setup();
  const fetch = vi.fn(() => { throw new Error('No network'); }); vi.stubGlobal('fetch', fetch);
  const execute = vi.fn(async (work: Parameters<typeof executeMethodWork>[0]) => {
    const result = await executeMethodWork(work);
    return { status: 'needs-check' as const, outputs: [], receipt: { ...result.receipt, failures: ['margin-text'] } };
  });
  const receipt = await runMethodFiles({ ...fixture, execute });
  expect(receipt).toMatchObject({ written: 0, needsCheck: 1, providerRequests: 0, providerSpend: 0,
    rows: [{ status: 'needs-check', originalUnchanged: true, failures: ['margin-text'], outputs: [] }] });
  expect(execute).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
  const report = JSON.parse(await readFile(join(fixture.out, 'exceptions.json'), 'utf8'));
  const sheet = await readFile(join(fixture.out, 'needs-check.html'), 'utf8');
  expect(sheet).toContain(`<h2>${METHOD_MARGIN_REVIEW_TITLE} (1)</h2>`);
  expect(report).toMatchObject({ methodDigest: receipt.methodDigest, count: 1,
    exceptions: [{ reason: 'margin-text', recommendedNextStep: 'review-margin-marks' }],
    groups: [{ reason: 'margin-text', recommendedNextStep: 'review-margin-marks', count: 1, photos: ['product.png'] }] });
  expect(sheet).toContain(METHOD_EXCEPTION_ACTION_TEXT['review-margin-marks'].replace('<folder>', '&lt;folder&gt;'));
  expect(sheet).not.toContain('<folder>');
});

it('renders margin advice beside manual crops and engine overlay advice', async () => {
  const { methodContactSheet } = await import('./proofSheet');
  const holds = ['margin-text', 'edge-text-or-marks', 'adjacent-text-or-marks', 'overlay-text'];
  const rows = holds.map(reason => ({ source: `${reason} & more.png`, status: 'needs-check' as const,
    sourceSha256: 'a'.repeat(64), originalUnchanged: true, failures: [reason], outputs: [] }));
  const report = methodExceptionReport('digest', rows);
  const sheet = methodContactSheet(rows, report, '/in', '/out');
  expect(report.count).toBe(4);
  expect(sheet.match(/<h2>[^<]+<\/h2>/g)).toEqual([
    '<h2>adjacent-text-or-marks (1)</h2>', '<h2>edge-text-or-marks (1)</h2>',
    `<h2>${METHOD_MARGIN_REVIEW_TITLE} (1)</h2>`, '<h2>overlay-text (1)</h2>',
  ]);
  expect(sheet.split(METHOD_EXCEPTION_ACTION_TEXT['manual-crop'])).toHaveLength(3);
  expect(sheet).toContain(METHOD_EXCEPTION_ACTION_TEXT['engine-overlay-text']);
  expect(sheet).toContain('margin-text &amp; more.png');
  expect(sheet).toContain('../in/margin-text%20%26%20more.png');
  expect(sheet).not.toMatch(/<(?:button|form|script)\b/iu);
});

it.each(['before-margin-review', 'before-local-review'] as const)('resumes mixed review reports from %s', async version => {
  const fixture = await setup();
  await writeFile(join(fixture.input, 'second.png'), fixture.bytes);
  const { methodContactSheet } = await import('./proofSheet');
  const hold = (reason: string) => async (work: Parameters<typeof executeMethodWork>[0]) => {
    const result = await executeMethodWork(work);
    return { status: 'needs-check' as const, outputs: [], receipt: { ...result.receipt, failures: [reason] } };
  };
  const execute = vi.fn(hold('margin-text')).mockImplementationOnce(hold('mark-not-on-plain-background'));
  const receipt = await runMethodFiles({ ...fixture, execute });
  expect(receipt.rows.map(row => row.failures)).toEqual([['mark-not-on-plain-background'], ['margin-text']]);
  const report = methodExceptionReport(receipt.methodDigest, receipt.rows);
  const earlierStep = (reason: string) => {
    if (reason === 'margin-text') return 'manual-crop' as const;
    return version === 'before-margin-review' ? 'review-mark' as const : null;
  };
  const prior = { ...report,
    exceptions: report.exceptions.map(exception => ({ ...exception, recommendedNextStep: earlierStep(exception.reason) })),
    groups: report.groups.map(group => ({ ...group, recommendedNextStep: earlierStep(group.reason) })),
  };
  const exceptions = JSON.stringify(prior, null, 2) + '\n';
  const sheet = methodContactSheet(receipt.rows, prior, fixture.input, fixture.out);
  const exceptionsPath = join(fixture.out, 'exceptions.json');
  const sheetPath = join(fixture.out, 'needs-check.html');
  const journalPath = join(fixture.out, 'rows.ndjson');
  const journal = await readFile(journalPath, 'utf8');
  await writeFile(sheetPath, sheet);
  await writeFile(exceptionsPath, exceptions + '\n');
  execute.mockClear();
  await expect(runMethodFiles({ ...fixture, execute, resume: true })).rejects.toThrow('A report does not match the journal');
  await writeFile(exceptionsPath, exceptions.replace('manual-crop', 'engine-overlay-text'));
  await expect(runMethodFiles({ ...fixture, execute, resume: true })).rejects.toThrow('A report does not match the journal');
  await writeFile(exceptionsPath, exceptions);
  expect(await runMethodFiles({ ...fixture, execute, resume: true })).toEqual(receipt);
  expect(execute).not.toHaveBeenCalled();
  expect(await readFile(exceptionsPath, 'utf8')).toBe(exceptions);
  expect(await readFile(sheetPath, 'utf8')).toBe(sheet);
  expect(await readFile(journalPath, 'utf8')).toBe(journal);
});

it('retries a hold when a local subject model was unavailable', async () => {
  const fixture = await setup();
  const execute = vi.fn(async (work: Parameters<typeof executeMethodWork>[0]) => {
    const prepared = await executeMethodWork(work);
    return { status: 'needs-check' as const, outputs: [],
      receipt: { ...prepared.receipt, failures: ['local-segmenter-unavailable; local-object-model-unavailable'] } };
  });
  const options = { ...fixture, execute, allowSmaller: true };
  const first = await runMethodFiles(options);
  const journalPath = join(fixture.out, 'rows.ndjson'), journal = await readFile(journalPath, 'utf8');
  expect(first).toMatchObject({ written: 0, needsCheck: 1 });
  expect(await runMethodFiles({ ...options, resume: true })).toEqual(first);
  expect(execute).toHaveBeenCalledTimes(2);
  expect(await readFile(journalPath, 'utf8')).toBe(journal);
});
it('recovers a report update interrupted after a retry delivers a formerly held photo', async () => {
  const fixture = await setup();
  const first = await runMethodFiles({ ...fixture, execute: async work => {
    const checked = await executeMethodWork(work);
    return { status: 'needs-check', outputs: [], receipt: { ...checked.receipt, failures: ['local-object-model-unavailable'] } };
  } });
  expect(first).toMatchObject({ written: 0, needsCheck: 1 });
  const reportPath = join(fixture.out, 'receipt.json');
  const checkPath = join(fixture.out, 'exceptions.json');
  const before = await readFile(reportPath, 'utf8');
  const beforeChecks = await readFile(checkPath, 'utf8');
  await writeFile(checkPath, beforeChecks + '\n');
  const execute = vi.fn(executeMethodWork);
  await expect(runMethodFiles({ ...fixture, resume: true, execute })).rejects.toThrow('A report does not match the journal');
  expect(execute).not.toHaveBeenCalled();
  await writeFile(checkPath, beforeChecks);

  await expect(runMethodFiles({ ...fixture, resume: true, onProgress: () => { throw new Error('interrupted after journal sync'); } }))
    .rejects.toThrow('interrupted after journal sync');
  expect(await readFile(reportPath, 'utf8')).toBe(before);
  const deliveredPath = join(fixture.out, '0001-product.png-result.png');
  const delivered = await readFile(deliveredPath);
  const final = await runMethodFiles({ ...fixture, resume: true, execute });
  expect(final).toMatchObject({ written: 1, needsCheck: 0 });
  expect(execute).not.toHaveBeenCalled();
  expect(JSON.parse(await readFile(reportPath, 'utf8'))).toEqual(final);
  expect(JSON.parse(await readFile(checkPath, 'utf8'))).toMatchObject({ count: 0, groups: [] });
  expect(await readFile(deliveredPath)).toEqual(delivered);
  expect(await readFile(join(fixture.input, 'product.png'))).toEqual(Buffer.from(fixture.bytes));
});

it('does not deliver a candidate when the original changes during execution', async () => {
  const fixture = await setup();
  const result = await runMethodFiles({ ...fixture, execute: async work => {
    const result = await executeMethodWork(work);
    await writeFile(join(fixture.input, 'product.png'), 'external-change');
    return result;
  } });
  expect(result.rows[0]).toMatchObject({ status: 'needs-check', originalUnchanged: false, outputs: [], failures: ['original-changed-during-run'] });
  expect(await readdir(fixture.out)).not.toContain('0001-product.png-result.png');
});
it('verifies an orphan output after a crash and never overwrites conflicting bytes', async () => {
  const fixture = await setup();
  await expect(runMethodFiles({ ...fixture, onProgress: () => { throw new Error('crash'); } })).rejects.toThrow('crash');
  // A crash before the append leaves files without their row; deterministic encoding can recover them.
  await writeFile(join(fixture.out, 'rows.ndjson'), '');
  const firstBytes = await readFile(join(fixture.out, '0001-product.png-result.png'));
  const result = await runMethodFiles({ ...fixture, resume: true });
  expect(result.written).toBe(1);
  expect(await readFile(join(fixture.out, '0001-product.png-result.png'))).toEqual(firstBytes);
});
it('budgets workers from the largest source with 1 GiB of headroom and a floor of one', () => {
  const gib = 1024 ** 3, megapixels = 1_000_000;
  expect(methodWorkerMemoryEstimate()).toBe(5 * gib);
  expect(methodWorkerMemoryEstimate(0)).toBe(5 * gib);
  expect(methodWorkerMemoryEstimate(1 * megapixels)).toBe(2 * gib);
  expect(methodWorkerMemoryEstimate(12 * megapixels)).toBe(1.5 * gib + 12 * megapixels * 64);
  expect(methodWorkerMemoryEstimate(64 * megapixels)).toBe(5 * gib);
  const table: readonly (readonly [memory: number, cores: number, largest: number | undefined, expected: number])[] = [
    // An unknown largest source keeps the 5 GiB allowance.
    [100, 18, undefined, 18], [35, 18, undefined, 6], [35, 18, 64, 6], [300, 64, 64, 32],
    // 12 megapixels budgets about 2.2 GiB a worker.
    [35, 18, 12, 15], [17, 18, 12, 7], [17, 4, 12, 4],
    // Small sources stop at the 2 GiB floor per worker.
    [17, 18, 1, 8], [300, 64, 1, 32],
    // Too little memory still runs one worker.
    [3, 18, 12, 1], [2, 18, 12, 1], [0.5, 18, 12, 1], [100, 1, 12, 1],
  ];
  for (const [memory, cores, largest, expected] of table) {
    expect(methodWorkerCount(undefined, memory * gib, cores, largest === undefined ? undefined : largest * megapixels),
      JSON.stringify({ memory, cores, largest })).toBe(expected);
  }
  // A run whose Look needs a subject with SAM 3.1 configured sets its one shared child aside first.
  const reserve = methodWorker.SHARED_SAM_RESERVE_BYTES;
  expect(methodWorkerCount(undefined, 32 * gib, 18, 1 * megapixels)).toBe(15);
  expect(methodWorkerCount(undefined, 32 * gib, 18, 1 * megapixels, reserve)).toBe(Math.floor((31 * gib - reserve) / (2 * gib)));
  expect(methodWorkerCount(undefined, 9 * gib, 18, 1 * megapixels, reserve)).toBe(1);
  expect(methodWorkerCount(3, 9 * gib, 18, 1 * megapixels, reserve)).toBe(3);
});
it('runs exactly the requested jobs whatever the memory and cores, and validates the request', () => {
  const gib = 1024 ** 3;
  expect(methodWorkerCount(32, 100 * gib, 12)).toBe(32);
  expect(methodWorkerCount(2, 100 * gib, 1)).toBe(2);
  expect(methodWorkerCount(2, 6 * gib, 18)).toBe(2);
  expect(methodWorkerCount(8, 2 * gib, 18, 64_000_000)).toBe(8);
  expect(() => methodWorkerCount(0)).toThrow('Jobs');
  expect(() => methodWorkerCount(1.5)).toThrow('Jobs');
  expect(() => methodWorkerCount(33)).toThrow('Jobs');
});

/** Ten photos run through stand-in workers, so the test counts the workers a run starts without starting any. */
async function workerRun(photos: number) {
  const fixture = await setup();
  for (let i = 1; i < photos; i++) await writeFile(join(fixture.input, `${i}.png`), fixture.bytes);
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(fixture.root, 'engine.json'));
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  const noBrowser = () => Promise.reject(new Error('These photos decode without a browser.'));
  const prepare = vi.spyOn(methodWorker, 'prepareMethodSetPhoto');
  const captions = vi.spyOn(methodRecurringCaptions, 'learnRecurringCatalogueCaptions');
  const execute = vi.fn(executeMethodWork);
  const close = vi.fn(async () => {});
  const started = vi.spyOn(methodWorker, 'createMethodWorker').mockImplementation(() => ({
    prepare: photo => methodWorker.prepareMethodSetPhoto(photo, noBrowser),
    caption: photo => methodRecurringCaptions.measureCaptionPhoto(photo, noBrowser),
    execute: (photo, context) => execute({ ...context.run, ...photo }),
    person: () => Promise.reject(new Error('unused')),
    close,
  }));
  const budget = vi.spyOn(methodWorker, 'methodWorkerCount').mockReturnValue(8);
  const { execute: _inProcess, jobs: _jobs, ...options } = fixture;
  return { options, prepare, captions, execute, started, close, budget, restore: () => [prepare, captions, started, budget].forEach(spy => spy.mockRestore()) };
}
const runFiles = async (out: string) => Object.fromEntries(await Promise.all(
  ['run.json', 'rows.ndjson', 'receipt.json', 'exceptions.json', 'needs-check.html'].map(async name => [name, hash(await readFile(join(out, name)))])));

it('leaves its workers open for the person check only when the run succeeds, and ends the ones kept before', async () => {
  const { options, close, restore } = await workerRun(2);
  const kept = keepMethodWorkers(), earlier = vi.fn(async () => {});
  kept.keep({ readers: [], close: earlier });
  try {
    expect(await runMethodFiles({ ...options, keepWorkers: kept })).toMatchObject({ count: 2, written: 2 });
    expect(earlier).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(kept.readers).toHaveLength(2);
    await kept.close();
    expect(close).toHaveBeenCalledTimes(2);
    close.mockClear();
    await expect(runMethodFiles({ ...options, out: join(options.out, '../again'), keepWorkers: kept, onProgress: () => { throw new Error('stopped'); } })).rejects.toThrow('stopped');
    expect(close).toHaveBeenCalledTimes(2);
    expect(kept.readers).toHaveLength(0);
  } finally { restore(); }
});

it('resumes a finished run without starting a worker, preparing the set or scanning captions', async () => {
  const { options, prepare, captions, execute, started, restore } = await workerRun(4);
  try {
    const first = await runMethodFiles(options);
    expect(first).toMatchObject({ count: 4, written: 4 });
    expect(started).toHaveBeenCalledTimes(4);
    expect(prepare).toHaveBeenCalledTimes(4);
    expect(captions).toHaveBeenCalledOnce();
    const files = await runFiles(options.out);
    for (const spy of [started, prepare, captions, execute]) spy.mockClear();

    const progress = vi.fn();
    expect(await runMethodFiles({ ...options, resume: true, onProgress: progress })).toEqual(first);
    expect(started).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(captions).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(progress.mock.calls.map(([item]) => [item.completed, item.count, item.skipped, item.row.source]))
      .toEqual([[1, 4, true, '1.png'], [2, 4, true, '2.png'], [3, 4, true, '3.png'], [4, 4, true, 'product.png']]);
    expect(await runFiles(options.out)).toEqual(files);

    // Every check the full resume makes still refuses: a changed setting, a changed report, a changed original.
    await expect(runMethodFiles({ ...options, resume: true, keepCaptions: true })).rejects.toThrow('The look, settings or prepared inputs changed');
    await expect(runMethodFiles({ ...options, resume: true, brandMarks: 'off' })).rejects.toThrow('The look, settings or prepared inputs changed');
    await expect(runMethodFiles({ ...options, resume: true, baseline: 0.9 })).rejects.toThrow('The look, settings or prepared inputs changed');
    // The release policy lives only in run.json, so this one is refused by the binding and nothing else.
    await expect(runMethodFiles({ ...options, resume: true, catalogueRelease: true })).rejects.toThrow('The look, settings or prepared inputs changed');
    const sheet = join(options.out, 'needs-check.html'), sheetBytes = await readFile(sheet);
    await writeFile(sheet, 'edited');
    await expect(runMethodFiles({ ...options, resume: true })).rejects.toThrow('A report does not match the journal');
    await writeFile(sheet, sheetBytes);
    expect(await runMethodFiles({ ...options, resume: true })).toEqual(first);
    await writeFile(join(options.input, '2.png'), 'changed');
    await expect(runMethodFiles({ ...options, resume: true })).rejects.toThrow('resume-source-hash-mismatch');
  } finally { restore(); }
}, 120_000);

it('starts no more workers than the photos left to run', async () => {
  const { options, execute, started, restore } = await workerRun(10);
  try {
    await expect(runMethodFiles({ ...options, onProgress: progress => {
      if (progress.completed === 7) throw new Error('simulated-crash');
    } })).rejects.toThrow('simulated-crash');
    expect(started).toHaveBeenCalledTimes(8);
    started.mockClear(); execute.mockClear();
    const resumed = await runMethodFiles({ ...options, resume: true });
    expect(resumed).toMatchObject({ count: 10, written: 10 });
    // The set scans visit all ten photos, so the pool is sized to the set; only the three left run photo work.
    expect(started).toHaveBeenCalledTimes(8);
    expect(execute).toHaveBeenCalledTimes(3);

    const fresh = await runMethodFiles({ ...options, out: join(options.root, 'fresh') });
    expect(resumed).toEqual(fresh);
    expect(await runFiles(options.out)).toEqual(await runFiles(join(options.root, 'fresh')));
  } finally { restore(); }
}, 120_000);

it('plans the shared SAM 3.1 children from memory and hands each group of workers one queued port', async () => {
  const { options, started, budget, restore } = await workerRun(6);
  // A 64 GiB, 18-core machine whatever this one is, through the real plan.
  const realPlan = samWorkerPlanModule.methodRunSamWorkers;
  const plan = vi.spyOn(samWorkerPlanModule, 'methodRunSamWorkers').mockImplementation(input => realPlan({ ...input, available: 64 * 1024 ** 3, cores: 18 }));
  try {
    await runMethodFiles(options);
    // No SAM 3.1 settings: no reserve, no cap, and every worker starts as before.
    expect(budget.mock.calls.at(-1)?.[4]).toBeUndefined();
    expect(started).toHaveBeenCalledTimes(6);
    expect(started.mock.calls.every(([workerOptions]) => workerOptions?.segmenter === undefined)).toBe(true);
    await writeFile(join(options.root, 'engine.json'), JSON.stringify({ 'sam31-python': '/trusted/python',
      'sam31-checkpoint': '/trusted/model.pt', 'sam31-code-root': '/trusted/code' }));
    started.mockClear();
    const run = await runMethodFiles({ ...options, out: join(options.root, 'with-sam') });
    expect(run).toMatchObject({ count: 6, written: 6 });
    expect(plan).toHaveBeenCalledOnce();
    // The plan gives 8 workers on two children (5.25 GiB each); the six photos cap it at six, the first four on one
    // child and the other two on a second. The old fixed reserve and cap gave four workers on one child.
    const ports = started.mock.calls.map(([workerOptions]) => workerOptions?.segmenter);
    expect(started).toHaveBeenCalledTimes(6);
    expect(new Set(ports.slice(0, methodWorker.SHARED_SAM_MAX_WORKERS)).size).toBe(1);
    expect(new Set(ports).size).toBe(2);
    expect(ports.every(port => port !== undefined)).toBe(true);
  } finally { plan.mockRestore(); restore(); }
});

it('refuses to resume a finished run whose saved implementation digest differs, without starting a worker', async () => {
  const { options, started, restore } = await workerRun(3);
  try {
    await runMethodFiles(options);
    const path = join(options.out, 'run.json');
    const saved = JSON.parse(await readFile(path, 'utf8'));
    // run.json already binds the implementation digest through subjectAdmission.
    expect(saved.subjectAdmission.localMethodImplementationDigest).toBe(LOOK_RUN_CODE_DIGEST);
    saved.subjectAdmission.localMethodImplementationDigest = '0'.repeat(64);
    await writeFile(path, JSON.stringify(saved) + '\n');
    const before = (await readdir(options.out)).sort();
    started.mockClear();
    await expect(runMethodFiles({ ...options, resume: true })).rejects.toThrow('Local method implementation changed');
    expect(started).not.toHaveBeenCalled();
    // A pre-change destination carries nothing the resume has to add; no file is written into it.
    expect((await readdir(options.out)).sort()).toEqual(before);
  } finally { restore(); }
}, 120_000);

it('documents the default job count, the cap on both kinds of work and the workerless resume in --help', async () => {
  const help = await promisify(execFile)(process.execPath, ['./node_modules/vite-node/vite-node.mjs', 'scripts/method.ts', '--help'], { cwd: process.cwd() });
  expect(help.stdout.split('\n').filter(line => /--jobs N|resumes with no workers/.test(line))).toMatchInlineSnapshot(`
    [
      "  --jobs N               Limit worker slots (1–32), for the set scans and for photo work alike. Default: the smaller of the",
      "                         CPU count, 32 and free memory (minus 1 GiB) over each worker's share. A finished run resumes with no workers.",
    ]
  `);
}, 60_000);

it('accepts WebP through the existing colour-managed browser decoder', async () => {
  const fixture = await setup();
  const decoder = await import('../marketplaceBatch/decode');
  const bytes = Buffer.from('RIFF0000WEBPpayload');
  const decodeToSrgb = vi.fn(async () => ({ ok: true as const, source: { ...fixture.source, format: 'webp' as const, orientation: 1, alphaInput: true } }));
  const result = await decoder.decodeSourceSrgb(bytes, async () => ({ decodeToSrgb, close: async () => {} }));
  expect(decodeToSrgb).toHaveBeenCalledWith(bytes, 'webp');
  expect(result.ok).toBe(true);
  await writeFile(join(fixture.input, 'product.webp'), bytes);
  const execute = vi.fn(executeMethodWork);
  const managed = vi.spyOn(decoder, 'decodeSourceSrgb').mockImplementation(async input => input[0] === 82 ? result : decoder.decodeSource(input));
  try { expect((await runMethodFiles({ ...fixture, execute })).written).toBe(2); }
  finally { managed.mockRestore(); }
});
it('refuses symlink output folders during resume', async () => {
  const fixture = await setup();
  await runMethodFiles(fixture);
  await mkdir(join(fixture.root, 'elsewhere'));
  await symlink(join(fixture.root, 'elsewhere'), join(fixture.out, 'linked'));
  const journal = JSON.parse((await readFile(join(fixture.out, 'rows.ndjson'), 'utf8')).trim());
  journal.outputs[0].path = 'linked/result.png';
  await writeFile(join(fixture.out, 'rows.ndjson'), JSON.stringify(journal) + '\n');
  const execute = vi.fn(executeMethodWork);
  await expect(runMethodFiles({ ...fixture, resume: true, execute })).rejects.toThrow('existing-output-hash-mismatch');
  expect(execute).not.toHaveBeenCalled();
  expect(await readdir(join(fixture.root, 'elsewhere'))).toEqual([]);
});

it('binds --subject-map to the run, preferring SHA-256 to paths and refusing invalid product nouns', async () => {
  const fixture = await setup();
  const subjectMap = join(fixture.root, 'subjects.json');
  const second = join(fixture.input, 'other.png');
  await writeFile(second, new Uint8Array([1]));
  const execute = vi.fn(async () => ({ status: 'needs-check' as const, receipt: { originalByteDigest: '', failures: ['test'] }, outputs: [] }));
  await writeFile(subjectMap, JSON.stringify({ 'product.png': 'jar', [hash(fixture.bytes)]: 'bottle', [second]: 'shoe' }));
  await runMethodFiles({ ...fixture, execute, subjectMap });
  expect(execute).toHaveBeenNthCalledWith(1, expect.objectContaining({ subjectOverride: 'shoe' }));
  expect(execute).toHaveBeenNthCalledWith(2, expect.objectContaining({ subjectOverride: 'bottle' }));
  expect(JSON.parse(await readFile(join(fixture.out, 'run.json'), 'utf8')).subjectMapDigest).toMatch(/^[a-f0-9]{64}$/);
  await writeFile(subjectMap, JSON.stringify({ 'product.png': 'woman' }));
  await expect(runMethodFiles({ ...fixture, execute, subjectMap, resume: true })).rejects.toThrow(/valid product nouns/);
  await writeFile(subjectMap, JSON.stringify({ 'product.png': 'bag' }));
  await expect(runMethodFiles({ ...fixture, execute, subjectMap, resume: true })).rejects.toThrow('existing-output-hash-mismatch');
  expect(execute).toHaveBeenCalledTimes(2);
});

it('lists every unmatched subject-map key before dispatching work or writing output', async () => {
  const fixture = await setup();
  const subjectMap = join(fixture.root, 'subjects.json');
  const missingDigest = 'f'.repeat(64);
  const missingPath = './missing.png';
  await writeFile(subjectMap, JSON.stringify({ 'product.png': 'jar', [missingPath]: 'bottle', [missingDigest]: 'shoe' }));
  const execute = vi.fn(executeMethodWork);
  await expect(runMethodFiles({ ...fixture, execute, subjectMap })).rejects.toThrow(
    `Unmatched --subject-map keys: "${missingPath}", "${missingDigest}"`,
  );
  expect(execute).not.toHaveBeenCalled();
  await expect(readdir(fixture.out)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('counts unreadable photos during CLI auto brand-mark learning and records marks as not checked when fewer than 3 remain learnable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'local-method-unreadable-'));
  roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  const w = 240, h = 240;
  for (let i = 0; i < 2; i++) {
    const rgba = new Uint8Array(w * h * 4).fill(255);
    const r = 40 + i * 50, g = 90 + i * 25, b = 150 - i * 30;
    for (let y = 30; y < 210; y++) {
      for (let x = 35; x < 205; x++) rgba.set([r, g, b, 255], (y * w + x) * 4);
    }
    await writeFile(join(input, `good-${i}.png`), encodeRgba8Png({ width: w, height: h, data: rgba }));
  }
  // Two corrupt PNG files that cannot be decoded during learning.
  await writeFile(join(input, 'corrupt-0.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
  await writeFile(join(input, 'corrupt-1.png'), new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));

  const baseMethod = await localMethodFixture();
  const receipt = await runMethodFiles({ method: baseMethod, input, out, jobs: 1, execute: executeMethodWork });
  expect(receipt.brandMarks).toEqual({
    mode: 'auto',
    photos: 2,
    distinctPhotos: 2,
    unreadablePhotos: 2,
    templates: 0,
    checked: false,
    notCheckedReason: 'too-few-photos',
  });
  const goodRows = receipt.rows.filter(r => r.source.startsWith('good-'));
  expect(goodRows).toHaveLength(2);
  for (const row of goodRows) {
    const exec = row.execution as { derived?: { markAction?: string; markNotCheckedReason?: string } };
    expect(exec.derived?.markAction).toBe('not-checked');
    expect(exec.derived?.markNotCheckedReason).toBe('too-few-photos');
  }
});

it('counts unreadable files in the under-three-photos CLI brand-mark tally', async () => {
  const root = await mkdtemp(join(tmpdir(), 'local-method-under3-'));
  roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  const w = 240, h = 240;
  const rgba = new Uint8Array(w * h * 4).fill(255);
  for (let y = 30; y < 210; y++) {
    for (let x = 35; x < 205; x++) rgba.set([60, 95, 130, 255], (y * w + x) * 4);
  }
  await writeFile(join(input, 'good-0.png'), encodeRgba8Png({ width: w, height: h, data: rgba }));
  await writeFile(join(input, 'corrupt-0.png'), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));

  const baseMethod = await localMethodFixture();
  const receipt = await runMethodFiles({ method: baseMethod, input, out, jobs: 1, execute: executeMethodWork });
  expect(receipt.brandMarks).toEqual({
    mode: 'auto',
    photos: 1,
    distinctPhotos: 1,
    unreadablePhotos: 1,
    templates: 0,
    checked: false,
    notCheckedReason: 'too-few-photos',
  });
});

it('writes a receipt and readable error instead of leaving a missing output directory when CLI preparation fails', async () => {
  const root = await mkdtemp(join(tmpdir(), 'local-method-preperr-'));
  roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out');
  await mkdir(input);
  const w = 220, h = 220;
  for (let i = 0; i < 3; i++) {
    const rgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = 30; y < 190; y++) {
      for (let x = 30; x < 190; x++) rgba.set([50 + i * 30, 90, 130, 255], (y * w + x) * 4);
    }
    await writeFile(join(input, `p-${i}.png`), encodeRgba8Png({ width: w, height: h, data: rgba }));
  }

  const baseMethod = await localMethodFixture();
  const spy = vi.spyOn(methodBrandMarksModule, 'createBrandMarkLearner').mockImplementation(() => {
    throw new Error('learner crashed during preparation');
  });
  try {
    await expect(runMethodFiles({ method: baseMethod, input, out, jobs: 1, execute: executeMethodWork }))
      .rejects.toThrow(/learner crashed during preparation/i);
  } finally {
    spy.mockRestore();
  }

  const files = await readdir(out);
  expect(files).toEqual(expect.arrayContaining(['receipt.json', 'exceptions.json', 'needs-check.html']));
  const receipt = JSON.parse(await readFile(join(out, 'receipt.json'), 'utf8')) as {
    written: number;
    needsCheck: number;
    preparationError?: string;
    brandMarks: { mode: string; status?: string; error?: string };
    rows: Array<{ status: string; failures: string[] }>;
  };
  expect(receipt.written).toBe(0);
  expect(receipt.needsCheck).toBe(3);
  expect(receipt.preparationError).toContain('learner crashed during preparation');
  expect(receipt.brandMarks).toMatchObject({ mode: 'auto', status: 'failed', error: 'learner crashed during preparation' });
  expect(receipt.rows.every(r => r.status === 'needs-check' && r.failures.includes('mark-check-failed'))).toBe(true);
});

it('resumes and opens a legacy receipt without an own-size count', async () => {
  const fixture = await setup();
  const first = await runMethodFiles(fixture);
  const receiptPath = join(fixture.out, 'receipt.json');
  const legacy = JSON.stringify({ ...first, keptOwnSize: undefined }, null, 2) + '\n';
  await writeFile(receiptPath, legacy);
  expect((await openCompletedMethodRun(fixture)).rows).toEqual(first.rows);
  const execute = vi.fn(executeMethodWork);
  expect(await runMethodFiles({ ...fixture, execute, resume: true })).toMatchObject({ rows: first.rows, keptOwnSize: 0 });
  expect(execute).not.toHaveBeenCalled();
  expect(await readFile(receiptPath, 'utf8')).toBe(legacy);
});

it('fails fast on static --resume mismatches naming the changed field without spawning workers or running set scans', async () => {
  const fixture = await setup();
  const secondBytes = await readFile(join(fixture.input, 'product.png'));
  await writeFile(join(fixture.input, 'second.png'), secondBytes);
  const otherInput = join(fixture.root, 'other-in');
  await mkdir(otherInput);
  await writeFile(join(otherInput, 'different.png'), secondBytes);
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(fixture.root, 'no-engine.json'));
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  const options = { ...fixture, brandMarks: 'auto' as const, baseline: 0.8 };
  await runMethodFiles(options);

  const workerSpy = vi.spyOn(methodWorker, 'createMethodWorker');
  const prepareSpy = vi.spyOn(methodWorker, 'prepareMethodSetPhoto');
  const captionSpy = vi.spyOn(methodRecurringCaptions, 'learnRecurringCatalogueCaptions');
  try {
    const otherLook = { ...fixture.method, name: 'Different Look' };
    await expect(runMethodFiles({ ...options, method: otherLook, resume: true, execute: undefined }))
      .rejects.toThrow(/The Look changed/u);
    await expect(runMethodFiles({ ...options, parameters: { margin: 0.2 }, resume: true, execute: undefined }))
      .rejects.toThrow(/--parameters changed/u);
    await expect(runMethodFiles({ ...options, baseline: 0.9, resume: true, execute: undefined }))
      .rejects.toThrow(/--baseline changed/u);
    await expect(runMethodFiles({ ...options, sources: ['product.png'], resume: true, execute: undefined }))
      .rejects.toThrow(/--sources changed/u);
    await expect(runMethodFiles({ ...options, input: otherInput, resume: true, execute: undefined }))
      .rejects.toThrow(/--in changed/u);
    expect(workerSpy).not.toHaveBeenCalled();
    expect(prepareSpy).not.toHaveBeenCalled();
    expect(captionSpy).not.toHaveBeenCalled();
  } finally {
    workerSpy.mockRestore();
    prepareSpy.mockRestore();
    captionSpy.mockRestore();
  }
});

it('tries a photo whose worker died once more, records it when that fails too, and finishes it on the next run', async () => {
  const { options, execute, started, restore } = await workerRun(4);
  const other = localMethodPixels();
  for (const name of ['1', '2', '3']) {
    // Distinct bytes, so the stand-in can tell the photos apart.
    other.rgba[Number(name) * 4] = 250;
    await writeFile(join(options.input, `${name}.png`), encodeRgba8Png({ ...other, data: other.rgba }));
  }
  const bytesOf = async (name: string) => hash(await readFile(join(options.input, name)));
  const [once, always] = [await bytesOf('1.png'), await bytesOf('2.png')];
  let deaths = 0;
  execute.mockImplementation(async work => {
    const photo = hash(work.bytes);
    if (photo === once && deaths++ === 0 || photo === always) throw new Error('method-worker-exited');
    return executeMethodWork(work);
  });
  try {
    const first = await continueMethodRun({ ...options, brandMarks: 'off' }, { log: () => {} });
    expect(first.tally).toMatchObject({ done: 2, retriedAndDone: ['1.png'], failed: [{ photo: '2.png' }] });
    expect(first.receipt.rows.map(row => [row.source, row.status, row.verdict])).toEqual([
      ['1.png', 'written', 'pass'], ['2.png', 'needs-check', 'held'], ['3.png', 'written', 'pass'], ['product.png', 'written', 'pass']]);
    expect(first.receipt.rows[1]!.outputs).toEqual([]);

    execute.mockReset().mockImplementation(executeMethodWork);
    const second = await continueMethodRun({ ...options, brandMarks: 'off' }, { log: () => {} });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(second.tally).toMatchObject({ done: 1, alreadyDone: 3, failed: [] });
    const clean = await continueMethodRun({ ...options, brandMarks: 'off', out: join(options.root, 'clean') }, { log: () => {} });
    expect(second.receipt.rows).toEqual(clean.receipt.rows);
    expect(started).toHaveBeenCalled();
  } finally { restore(); }
}, 120_000);

it('continues an interrupted run, makes only a changed output again and keeps the changed file', async () => {
  const fixture = await setup();
  await writeFile(join(fixture.input, 'second.png'), fixture.bytes);
  const options = { ...fixture, brandMarks: 'off' as const }, quiet = { log: () => {} };
  await expect(continueMethodRun({ ...options, onProgress: () => { throw new Error('interrupted'); } }, quiet)).rejects.toThrow('interrupted');
  const execute = vi.fn(executeMethodWork);
  const { receipt } = await continueMethodRun({ ...options, execute }, quiet);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(receipt.rows).toEqual((await continueMethodRun({ ...options, out: join(fixture.root, 'clean') }, quiet)).receipt.rows);

  const output = join(fixture.out, receipt.rows[0]!.outputs[0]!.path), made = await readFile(output);
  await writeFile(output, 'edited by hand');
  execute.mockClear();
  expect((await continueMethodRun({ ...options, execute }, quiet)).receipt).toEqual(receipt);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(await readFile(output)).toEqual(made);
  expect(await readFile(join(fixture.out, '.replaced-outputs', receipt.rows[0]!.outputs[0]!.path), 'utf8')).toBe('edited by hand');
  // A second replacement of the same file does not overwrite the first.
  await writeFile(output, 'edited again');
  await continueMethodRun(options, quiet);
  expect((await Promise.all((await readdir(join(fixture.out, '.replaced-outputs'))).map(name => readFile(join(fixture.out, '.replaced-outputs', name), 'utf8')))).sort())
    .toEqual(['edited again', 'edited by hand']);
  // The delivery commands read the same journal strictly.
  expect((await openCompletedMethodRun(options)).written).toBe(2);
});

it('leaves the folder untouched when the Look changed or no method run made it, and makes every photo again on --resume', async () => {
  const fixture = await setup();
  const options = { ...fixture, brandMarks: 'off' as const }, quiet = { log: () => {} };
  await continueMethodRun(options, quiet);
  const files = async (root: string) => {
    const names = (await readdir(root, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort();
    return Promise.all(names.map(async name => [name, hash(await readFile(name))]));
  };
  const before = await files(fixture.out);
  const changed = { ...options, parameters: { margin: 0.2 } };
  await expect(continueMethodRun(changed, quiet)).rejects.toThrow(/--parameters changed/u);
  expect(await files(fixture.out)).toEqual(before);
  const remade = await continueMethodRun(changed, { ...quiet, resume: true });
  expect(remade.receipt.rows).toEqual((await continueMethodRun({ ...changed, out: join(fixture.root, 'clean') }, quiet)).receipt.rows);

  const own = join(fixture.root, 'own');
  await mkdir(own);
  await writeFile(join(own, 'notes.txt'), 'mine');
  for (const how of [{}, { resume: true }, { fresh: true }]) {
    await expect(continueMethodRun({ ...options, out: own }, { ...quiet, ...how })).rejects.toThrow(/notes\.txt/u);
  }
  expect(await readdir(own)).toEqual(['notes.txt']);
});

it('makes photos again when what they depend on outside their own file changed: a witness, a matte, or a photo the scans lost', async () => {
  const { options, execute, started, restore } = await workerRun(4);
  const quiet = { log: () => {} };
  const again = async (changed: Parameters<typeof continueMethodRun>[0], out: string) => {
    execute.mockClear();
    const { receipt } = await continueMethodRun(changed, quiet);
    const made = execute.mock.calls.length;
    const clean = await continueMethodRun({ ...changed, out: join(options.root, out) }, quiet);
    const untimed = (rows: typeof receipt.rows) => rows.map(({ processingMs: _time, ...row }) => row);
    expect({ ...receipt, rows: untimed(receipt.rows) }).toEqual({ ...clean.receipt, rows: untimed(clean.receipt.rows) });
    return made;
  };
  try {
    const witnessed = { ...options, out: join(options.root, 'witnessed'), sources: ['1.png'], witnessSources: ['1.png', '2.png', '3.png'] };
    await continueMethodRun(witnessed, quiet);
    const other = localMethodPixels();
    other.rgba[4] = 250;
    await writeFile(join(options.input, '3.png'), encodeRgba8Png({ ...other, data: other.rgba }));
    expect(await again(witnessed, 'clean-witnessed')).toBe(1);

    const mattes = join(options.root, 'mattes'), matted = { ...options, out: join(options.root, 'matted'), mattes, sources: ['3.png'] };
    await mkdir(mattes);
    await continueMethodRun(matted, quiet);
    await writeFile(join(mattes, hash(await readFile(join(options.input, '3.png'))) + '.png'), options.bytes);
    expect(await again(matted, 'clean-matted')).toBe(1);

    const ports = started.getMockImplementation()!;
    let lost = 0;
    started.mockImplementation(() => ({ ...ports(), prepare: async photo => {
      if (hash(photo.bytes) === hash(await readFile(join(options.input, '3.png'))) && lost++ < 2) throw new Error('method-worker-exited');
      return ports().prepare(photo);
    } }));
    const scanned = { ...options, out: join(options.root, 'scanned') };
    expect((await continueMethodRun(scanned, quiet)).receipt.brandMarks).toMatchObject({ unreadablePhotos: 1 });
    expect(await again(scanned, 'clean-scanned')).toBe(4);
    // A strict caller (catalogue:release) can only start over, so its run ends before it writes anything.
    lost = 0;
    const strict = { ...options, out: join(options.root, 'strict') };
    await expect(runMethodFiles(strict)).rejects.toThrow('worker process ended');
    await expect(readdir(strict.out)).rejects.toThrow('ENOENT');
  } finally { restore(); }
}, 120_000);

it('tries a held photo again with new mattes only when no check was measured, whether or not it kept its picture', () => {
  const output = { path: 'needs-check/0001-a-result.png', sha256: 'a'.repeat(64), verified: true as const };
  const held = (status: string, pictures: number) => retryMethodHold({ source: 'a.png', sourceSha256: null, originalUnchanged: true, status: 'needs-check',
    failures: ['detached-ink-islands'], outputs: Array.from({ length: pictures }, () => output), execution: { checks: [{ status }, { status }] } }, true);
  expect([held('unavailable', 0), held('unavailable', 2), held('fail', 2)]).toEqual([true, true, false]);
});
