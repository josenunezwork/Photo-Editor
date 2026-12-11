import { describe, expect, it } from 'vitest';
import { acceptMethodSampleTrial, admitWorkerMethodSampleTrial, methodSampleTrialView, methodSampleWitness, runMethodSampleTrial,
  type MethodSampleTrial } from './methodSampleProof';
import { sampleTestSources, sampleTestVersion } from './methodSampleTestFixtures';
import type { LocalMethodSource } from './methodLocalRunner';

type Mutable = { -readonly [K in string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

async function setup() {
  const version = await sampleTestVersion();
  const [source] = await sampleTestSources(1);
  const witness = (await methodSampleWitness('sample-0', source!))!;
  const trial = (await runMethodSampleTrial(version, witness, source!))!;
  expect(trial.result.status).toBe('checks-passed');
  return { version, source: source!, witness, trial };
}
/** What a worker posts back: a structured clone, so a different object with the same data. */
const reply = (trial: MethodSampleTrial) => structuredClone(trial) as unknown as Mutable;

describe('admitWorkerMethodSampleTrial', () => {
  it('admits an unchanged worker reply that equals the in-thread trial and can then be accepted', async () => {
    const { version, source, witness, trial } = await setup();
    const cloned = reply(trial);
    expect(await acceptMethodSampleTrial(cloned as unknown as MethodSampleTrial)).toBe(false);
    const admitted = await admitWorkerMethodSampleTrial(version, witness, source, {}, cloned);
    expect(admitted).not.toBeNull();
    expect(admitted).toEqual(trial);
    if (admitted!.result.status !== 'checks-passed' || trial.result.status !== 'checks-passed') throw new Error('status');
    expect(Buffer.from(admitted!.result.candidate.preview.rgba).equals(Buffer.from(trial.result.candidate.preview.rgba))).toBe(true);
    expect(methodSampleTrialView(admitted!).canAccept).toBe(true);
    expect(await acceptMethodSampleTrial(admitted!)).toBe(true);
    expect(await acceptMethodSampleTrial(trial)).toBe(true);
  });

  const forgeries: [string, (r: Mutable) => void][] = [
    ['candidate preview bytes', r => { r.result.candidate.preview.rgba[0] ^= 1; }],
    ['candidate source bytes', r => { r.result.candidate.source.rgba[0] ^= 1; }],
    ['mask bytes', r => { r.result.candidate.mask[0] ^= 255; }],
    ['mask digest', r => { r.result.receipt.maskDigest = 'a'.repeat(64); }],
    ['output pixel digest', r => { r.result.receipt.outputPixelDigest = 'a'.repeat(64); }],
    ['plan digest', r => { r.result.receipt.planDigest = 'a'.repeat(64); }],
    ['plan input (background)', r => { r.result.candidate.background = [1, 2, 3]; }],
    ['plan input (transform)', r => { r.result.candidate.transform = { ...r.result.candidate.transform, scale: 9 }; }],
    ['method digest', r => { r.result.receipt.methodDigest = 'a'.repeat(64); }],
    ['invocation digest', r => { r.result.receipt.invocationDigest = 'a'.repeat(64); }],
    ['catalog digest', r => { r.result.receipt.catalogDigest = 'a'.repeat(64); }],
    ['receipt pixel digest', r => { r.result.receipt.pixelDigest = 'a'.repeat(64); }],
    ['receipt source fields', r => { r.result.receipt.source = { ...r.result.receipt.source, identity: 'other' }; }],
    ['status the runner never returns', r => { r.result.status = 'review-draft'; }],
    ['passed with failures', r => { r.result.receipt = { ...r.result.receipt, failures: ['x'] }; }],
    ['sample id', r => { r.sample = { ...r.sample, id: 'sample-9' }; }],
    ['sample pixel digest', r => { r.sample = { ...r.sample, pixelDigest: 'a'.repeat(64) }; }],
    ['logo without digest', r => { r.result.candidate.logo = { width: 1, height: 1, rgba: new Uint8Array(4), box: { x: 0, y: 0, width: 1, height: 1 } }; }],
    ['not a trial', r => { delete r.result; }],
  ];
  it.each(forgeries)('refuses a reply with altered %s and it stays unacceptable', async (_name, alter) => {
    const { version, source, witness, trial } = await setup();
    const forged = reply(trial);
    alter(forged);
    expect(await admitWorkerMethodSampleTrial(version, witness, source, {}, forged)).toBeNull();
    expect(await acceptMethodSampleTrial(forged as unknown as MethodSampleTrial)).toBe(false);
  });

  it('refuses a trial produced for another Look, other parameters or another photo', async () => {
    const { version, source, witness, trial } = await setup();
    const other = await sampleTestVersion(48);
    expect(await admitWorkerMethodSampleTrial(other, witness, source, {}, reply(trial))).toBeNull();
    expect(await admitWorkerMethodSampleTrial(version, witness, source, { margin: 0.15 }, reply(trial))).toBeNull();
    const [, second] = await sampleTestSources(2);
    const otherWitness = (await methodSampleWitness('sample-0', second!))!;
    expect(await admitWorkerMethodSampleTrial(version, otherWitness, second!, {}, reply(trial))).toBeNull();
    const otherVersionTrial = (await runMethodSampleTrial(other, witness, source))!;
    expect(await admitWorkerMethodSampleTrial(version, witness, source, {}, reply(otherVersionTrial))).toBeNull();
  });

  it('admits a needs-check reply only as a trial that cannot be accepted', async () => {
    const version = await sampleTestVersion();
    const width = 40, height = 40, rgba = new Uint8Array(width * height * 4).fill(255);
    const { sha256Bytes } = await import('@/lib/automation/core/digest');
    const source: LocalMethodSource = { width, height, rgba, identity: 'blank', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      originalByteDigest: await sha256Bytes(rgba) };
    const witness = (await methodSampleWitness('blank', source))!;
    const trial = (await runMethodSampleTrial(version, witness, source))!;
    expect(trial.result.status).toBe('needs-check');
    const admitted = await admitWorkerMethodSampleTrial(version, witness, source, {}, reply(trial));
    expect(admitted).toEqual(trial);
    expect(methodSampleTrialView(admitted!).canAccept).toBe(false);
    expect(await acceptMethodSampleTrial(admitted!)).toBe(false);
    const silent = reply(trial);
    silent.result.receipt = { ...silent.result.receipt, failures: [] };
    expect(await admitWorkerMethodSampleTrial(version, witness, source, {}, silent)).toBeNull();
  });
});
