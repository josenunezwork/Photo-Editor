import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { localMethodFixture } from '@/test/localMethodFixture';
import { encodeLocalMethodOutputs } from './methodOutputs';
import { runLocalMethod, type LocalMethodResult, type LocalMethodSource } from './methodLocalRunner';

/** A shaded product on white, so framing, fill and the preservation check all have work at every size. */
function product(width: number, height: number): LocalMethodSource {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  const left = Math.round(width * 0.3), right = Math.round(width * 0.7), top = Math.round(height * 0.2), bottom = Math.round(height * 0.8);
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const shade = 0.6 + 0.4 * (x - left) / (right - left), grain = ((x * 7919 + y * 104729) % 23) - 11;
    rgba.set([150 * shade + grain, 90 * shade + grain, 60 * shade + grain, 255], (y * width + x) * 4);
  }
  return { width, height, rgba, identity: `source-${width}x${height}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' };
}

async function method(size: number) {
  const fixture = await localMethodFixture();
  return { ...fixture, artifact: { ...fixture.artifact, targetProfile: { ...fixture.artifact.targetProfile, width: size, height: size } } };
}

async function outputs(result: LocalMethodResult, look: Awaited<ReturnType<typeof method>>) {
  if (result.status !== 'checks-passed') throw new Error(JSON.stringify(result.receipt.failures));
  const files = await encodeLocalMethodOutputs(result.candidate, look, result.receipt);
  return {
    files: files.map(file => ({ name: file.name, sha256: file.sha256 })),
    preview: await sha256Bytes(result.candidate.preview.rgba),
    source: await sha256Bytes(result.candidate.source.rgba),
    mask: await sha256Bytes(result.candidate.mask),
  };
}

const SIZES = [[200, 160, 120], [320, 480, 200], [640, 360, 256]] as const;

describe('runLocalMethod with sourceOwned', () => {
  for (const [width, height, target] of SIZES) {
    it(`gives byte-identical outputs and leaves the owned buffer unchanged at ${width}x${height}`, async () => {
      const look = await method(target);
      const copied = await outputs(await runLocalMethod(look, product(width, height)), look);
      const owned = product(width, height);
      const before = await sha256Bytes(owned.rgba);
      const inPlace = await outputs(await runLocalMethod(look, owned, {}, undefined, { sourceOwned: true }), look);
      expect(copied.files.map(file => file.name)).toEqual(['result.png', 'result.gimpshop']);
      expect(inPlace).toEqual(copied);
      // The run never writes the caller's buffer, so skipping the snapshot cannot corrupt it (or a retry on it).
      expect(await sha256Bytes(owned.rgba)).toBe(before);
    });
  }

  it('snapshots by default: a caller write after the call starts does not reach the result', async () => {
    const look = await method(120);
    const clean = await outputs(await runLocalMethod(look, product(200, 160)), look);
    const shared = product(200, 160);
    const pending = runLocalMethod(look, shared);
    shared.rgba.fill(0);
    expect(await outputs(await pending, look)).toEqual(clean);
  });

  it('reads an owned buffer in place (the option reaches the snapshot)', async () => {
    const look = await method(120);
    const clean = await runLocalMethod(look, product(200, 160));
    const owned = product(200, 160);
    const pending = runLocalMethod(look, owned, {}, undefined, { sourceOwned: true });
    // Only a misbehaving caller would do this; it proves the run used this buffer rather than a copy.
    owned.rgba.fill(0);
    const result = await pending;
    expect(result.status === 'checks-passed' && clean.status === 'checks-passed'
      && await sha256Bytes(result.candidate.preview.rgba) === await sha256Bytes(clean.candidate.preview.rgba)).toBe(false);
  });
});
