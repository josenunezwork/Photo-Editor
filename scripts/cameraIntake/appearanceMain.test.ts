import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeSource } from '../graphicsPack/decode';
import * as capture from './appearanceCapture';
import { prepareAppearance, publishAppearance, verifyAppearance, verifyPreparedAppearance } from './appearanceMain';
import { appearanceCommand } from './appearanceArgs';
import { decisionTemplate } from './appearanceProof';
import { json } from './contract';
import { photo } from './fixtures.test-support';
import { normalize } from './main';

const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const p of roots.splice(0)) await rm(p, { recursive: true, force: true }); });
async function prepared() {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'appearance-tests-')); roots.push(root);
  const input = join(root, 'input'), out = join(root, 'prepared'), approval = join(root, 'decisions.json'); await mkdir(input);
  await writeFile(join(input, 'one.jpg'), photo()); await writeFile(join(input, 'two.jpg'), photo());
  const raster = await decodeSource(photo());
  vi.spyOn(capture, 'captureAppearance').mockResolvedValue({ ...raster, renderer: { browser: 'fixture-only', version: 'test', executableSha256: 'a'.repeat(64), playwright: 'test',
    platform: process.platform, arch: process.arch, flags: [], workerSha256: 'b'.repeat(64) } });
  const report = await prepareAppearance({ input, out, assumeSrgb: true, allowHeld: false });
  const template = decisionTemplate(report);
  return { root, input, out, approval, report, template, publish: { prepared: out, approval, out: join(root, 'published') } };
}
describe('exact local appearance decisions and publication', () => {
  it('prepares without authority, publishes only explicit exact subset by byte copy, and verifies', async () => {
    const p = await prepared();
    expect(p.report.status).toBe('prepared');
    await writeFile(p.approval, json(p.template));
    await expect(publishAppearance(p.publish)).rejects.toThrow('appearance-no-approved-candidates');
    await expect(readdir(p.publish.out)).rejects.toThrow();
    p.template.decisions[0]!.decision = 'approve'; await writeFile(p.approval, json(p.template));
    const report = await publishAppearance(p.publish);
    expect(report.delivered).toBe(1); expect(report.unapproved).toBe(1);
    const name = p.report.rows[0]!.candidate!;
    expect(await readFile(join(p.publish.out, name))).toEqual(await readFile(join(p.out, name)));
    expect(await verifyAppearance(p.publish.out)).toEqual(report);
    for (const file of ['report.json', 'review.html', 'decisions-template.json', 'receipt.json']) expect(await readFile(join(p.out, file), 'utf8')).not.toContain(p.input);
    await writeFile(join(p.publish.out, 'unexpected.txt'), 'unexpected');
    await expect(verifyAppearance(p.publish.out)).rejects.toThrow();
  });
  it('rejects stale, duplicate, missing, widened or non-string decisions and artifacts', async () => {
    const p = await prepared(); p.template.decisions[0]!.decision = 'approve';
    const valid = json(p.template);
    const variants = [
      { ...p.template, reportSha256: 'f'.repeat(64) },
      { ...p.template, decisions: [] },
      { ...p.template, decisions: [p.template.decisions[0], p.template.decisions[0]] },
      { ...p.template, decisions: p.template.decisions.map((r, i) => i ? r : { ...r, decision: true }) },
      ...[['hold'], ['approve']].map(decision => ({ ...p.template, decisions: p.template.decisions.map((r, i) => i ? { ...r, decision } : r) })),
      { ...p.template, decisions: p.template.decisions.map((r, i) => i ? r : { ...r, width: r.width! + 1 }) },
      { ...p.template, decisions: p.template.decisions.map((r, i) => i ? r : { ...r, rendererSha256: 'f'.repeat(64) }) },
    ];
    for (const v of variants) { await writeFile(p.approval, json(v)); await expect(publishAppearance(p.publish)).rejects.toThrow(); }
    await writeFile(p.approval, valid.replace('"schemaVersion": 1,', '"schemaVersion": 1, "schemaVersion": 1,'));
    await expect(publishAppearance(p.publish)).rejects.toThrow();
    await writeFile(p.approval, valid);
    const candidate = join(p.out, p.report.rows[0]!.candidate!), changed = await readFile(candidate); changed[0] = 0; await writeFile(candidate, changed);
    await expect(publishAppearance(p.publish)).rejects.toThrow('appearance-artifact-changed');
  });
  it('refuses changed source, review artifacts, nonempty destinations and permissive CLI options', async () => {
    const p = await prepared();
    expect((await verifyPreparedAppearance(p.out)).report).toEqual(p.report);
    p.template.decisions[0]!.decision = 'approve'; await writeFile(p.approval, json(p.template));
    await mkdir(p.publish.out); await expect(publishAppearance(p.publish)).rejects.toThrow();
    const display = join(p.out, p.report.rows[0]!.display!), saved = await readFile(display);
    const changed = Buffer.from(saved); changed[0] = 0;
    await writeFile(display, changed); await expect(verifyPreparedAppearance(p.out)).rejects.toThrow('appearance-artifact-changed'); await writeFile(display, saved);
    await writeFile(join(p.input, 'one.jpg'), photo()); await expect(verifyPreparedAppearance(p.out)).rejects.toThrow('appearance-source-or-plan-changed');
    for (const argv of [[], ['appearance-publish', '--all'], ['appearance-verify', '--out', p.out, '--allow-held'], ['appearance-prepare', '--input', p.input, '--out', p.out, '--profile', 'srgb']]) {
      await expect(appearanceCommand(argv)).rejects.toThrow();
    }
  });
  it('leaves a categorical failure receipt without completion after decoder failure', async () => {
    const p = await prepared();
    vi.mocked(capture.captureAppearance).mockRejectedValue(new Error('private-path-or-provider-text'));
    const out = join(p.root, 'failed');
    await expect(prepareAppearance({ input: p.input, out, assumeSrgb: true, allowHeld: false })).rejects.toThrow();
    expect(await readFile(join(out, 'failure.json'), 'utf8')).not.toContain('private-path');
    await expect(readFile(join(out, 'COMPLETE.json'))).rejects.toThrow();
  });
  it('preserves folder refusal for unsafe non-image names even in partial mode', async () => {
    const p = await prepared(); await writeFile(join(p.input, 'unsafe#name.txt'), 'inert');
    const options = { input: p.input, out: join(p.root, 'refused'), assumeSrgb: true, allowHeld: true };
    await expect(normalize(options)).rejects.toThrow('unsafe-or-ambiguous-name');
    await expect(prepareAppearance(options)).rejects.toThrow('unsafe-or-ambiguous-name');
    await expect(readdir(options.out)).rejects.toThrow();
  });
  it('reports an untested held source baseline as unknown rather than claiming a decoder refusal', async () => {
    const p = await prepared(); await writeFile(join(p.input, 'held.jpg'), Buffer.from([255, 216, 255, 217]));
    const report = await prepareAppearance({ input: p.input, out: join(p.root, 'partial'), assumeSrgb: true, allowHeld: true });
    expect(report.rows.find(r => r.status === 'held')?.actualStrictConsumer).toBeNull();
    expect(report.rows.filter(r => r.status === 'candidate').every(r => r.actualStrictConsumer === true)).toBe(true);
    expect(report.newlyAccepted).toBe(0);
  });
});
