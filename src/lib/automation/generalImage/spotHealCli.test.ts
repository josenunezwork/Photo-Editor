import { describe, expect, it } from 'vitest';
import { parseAutomationCommand } from '@/lib/automation/recipe/commands';
import { parseRunLayerProgramRequest, type AutomationLayerProgramSource } from '@/lib/automation/recipe/layerProgramCommand';
import { isSpotHealRequest } from '@/lib/command/spotHealRequest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { assertSpotExterior, makeSpotFixture, SPOT_FIXTURE_INK, SPOT_FIXTURE_POINTS, SPOT_FIXTURE_RGB } from '@/test/markedSpotHealFixture';
import { blendHealChannel, healRegion } from '@/tools/paint/heal';
import { spotHealDabRect } from '@/tools/paint/spotHeal';
import { runAutomationLayerProgram } from './layerProgramAutomation';
import type { MarkedHealPoint, SpotHealRect } from './markedSpotHealContract';

function cliSource(raster: ReturnType<typeof makeSpotFixture>): AutomationLayerProgramSource {
  return {
    width: raster.width, height: raster.height, rgbaBase64: Buffer.from(raster.data).toString('base64'),
    identity: 'explicit-spots', revision: '1', decoder: 'rgba8', orientation: 1, profile: 'srgb',
  };
}

function orderedReference(input: ReturnType<typeof makeSpotFixture>, points: readonly MarkedHealPoint[], excluded: readonly SpotHealRect[]) {
  const output = input.data.slice();
  for (const point of points) {
    const r = spotHealDabRect({ ...input, center: point }, point.radius * 2)!;
    const target = new Uint8Array(r.w * r.h * 4);
    const source = new Uint8Array(target.length);
    const mask = new Uint8Array(r.w * r.h);
    const weights = new Float32Array(mask.length);
    for (let row = 0; row < r.h; row += 1) {
      for (let col = 0; col < r.w; col += 1) {
        const x = r.x + col;
        const y = r.y + row;
        const sample = (y * input.width + x) * 4;
        const i = row * r.w + col;
        target.set(output.subarray(sample, sample + 4), i * 4);
        source.set([...SPOT_FIXTURE_RGB, 255], i * 4);
        const distance = Math.hypot(x - point.x, y - point.y);
        if (distance < point.radius && !excluded.some(gap => x >= gap.x && x < gap.x + gap.w && y >= gap.y && y < gap.y + gap.h)) {
          mask[i] = 1;
          weights[i] = Math.min(1, (point.radius - distance) / (0.2 * point.radius));
        }
      }
    }
    const result = healRegion(source, target, mask, r.w, r.h, { linearLight: true });
    for (let i = 0; i < mask.length; i += 1) {
      if (!mask[i]) continue;
      const offset = ((r.y + Math.floor(i / r.w)) * input.width + r.x + i % r.w) * 4;
      for (let c = 0; c < 3; c += 1) output[offset + c] = blendHealChannel(target[i * 4 + c]!, result[i * 4 + c]!, weights[i]!);
    }
  }
  return output;
}

describe('explicit spot heal admission and detached execution', () => {
  it('routes the saved S09 request to a person-marked draft', () => {
    expect(isSpotHealRequest('Clean pale mold, dust spots & scuffs off leather')).toBe(true);
    expect(isSpotHealRequest('Clean the dust spots on the shoe and brighten it')).toBe(false);
  });

  it.each([1, 4, 5, 12])('heals %i native spots through the closed run-layer-program command', async count => {
    const points = SPOT_FIXTURE_POINTS.slice(0, count);
    const input = makeSpotFixture(points);
    const request = { source: cliSource(input), spotHeal: { kind: 'heal-spots' as const, points } };
    const parsed = parseAutomationCommand({ command: 'run-layer-program', payload: request }).command;
    expect(parsed).toMatchObject({ command: 'run-layer-program', request });
    if (parsed?.command !== 'run-layer-program' || !parsed.request.spotHeal) throw new Error('expected spot heal command');
    const started = performance.now();
    const preview = await runAutomationLayerProgram({ ...parsed.request, target: 'preview' });
    const native = await runAutomationLayerProgram({ ...parsed.request, target: 'native-keep' });
    expect(preview.components).toHaveLength(count);
    expect(native.components).toEqual(preview.components);
    expect(native.output?.sha256).toEqual(preview.output?.sha256);
    expect(native.output).not.toBeNull();
    expect(native).toMatchObject({ providerCalls: 0, tokensUsed: 0, spendMicros: 0, verdict: { state: 'clean' } });
    expect(native.components.every(row => row.status === 'changed' && row.changedPixels === 9
      && row.solvePixels === 225 && row.sourceCandidates === 128)).toBe(true);
    const bytes = (await decodePngPixels(Buffer.from(native.output!.pngBase64, 'base64'))).data;
    expect(Buffer.from(bytes)).toEqual(Buffer.from(orderedReference(input, points, [])));
    expect(assertSpotExterior(input.data, bytes, points)).toEqual({ exterior: 0, alpha: 0, changes: count * 9 });
    console.log(`solveMarkedSpotHeal preview + native: ${count * 2} solves, ${(performance.now() - started).toFixed(1)} ms`);
  });

  it('keeps ordered overlaps, duplicates and an excluded gap pixel-exact on an odd grid', async () => {
    const first = SPOT_FIXTURE_POINTS[0]!;
    const second = { x: first.x + 5, y: first.y, radius: first.radius };
    const points = [first, first, second];
    const exclude = [{ x: first.x + 1, y: first.y - 1, w: 1, h: 3 }];
    const input = makeSpotFixture(points);
    const neighbour = (first.y * input.width + first.x - first.radius) * 4;
    for (let i = 0; i < first.radius - 1; i += 1) input.data.set(SPOT_FIXTURE_INK, neighbour + i * 4);
    const request = { source: cliSource(input), spotHeal: { kind: 'heal-spots' as const, points, exclude } };
    const [preview, native] = await Promise.all([
      runAutomationLayerProgram({ ...request, target: 'preview' }),
      runAutomationLayerProgram({ ...request, target: 'native-keep' }),
    ]);
    expect(native.components.map(row => row.status)).toEqual(['changed', 'duplicate', 'changed']);
    expect(native.components[1]).toMatchObject({ readPixels: 0, solvePixels: 0, sourceCandidates: 0 });
    for (const result of [preview, native]) {
      const bytes = (await decodePngPixels(Buffer.from(result.output!.pngBase64, 'base64'))).data;
      expect(Buffer.from(bytes)).toEqual(Buffer.from(orderedReference(input, [first, second], exclude)));
      expect(assertSpotExterior(input.data, bytes, points, exclude)).toMatchObject({ exterior: 0, alpha: 0 });
      expect(bytes.slice(neighbour, neighbour + 3)).toEqual(Uint8Array.from(SPOT_FIXTURE_INK));
    }
  });

  it('reports a refused component and withholds all output', async () => {
    const points = SPOT_FIXTURE_POINTS.slice(0, 1);
    const source = cliSource(makeSpotFixture(points));
    const result = await runAutomationLayerProgram({
      source,
      spotHeal: { kind: 'heal-spots', points: [...points, { x: 0, y: 0, radius: 5 }] },
    });
    expect(result.output).toBeNull();
    expect(result.verdict.state).toBe('partial');
    expect(result.components.map(row => row.status)).toEqual(['changed', 'refused']);
    expect(result.components[1]?.reason).toBe('edge');
  });

  it('refuses a partly transparent repair and one wholly outside write permission', async () => {
    const points = SPOT_FIXTURE_POINTS.slice(0, 2);
    const input = makeSpotFixture(points);
    const [first, second] = points;
    input.data[(first!.y * input.width + first!.x) * 4 + 3] = 128;
    const result = await runAutomationLayerProgram({
      source: cliSource(input),
      spotHeal: { kind: 'heal-spots', points, exclude: [{ x: second!.x - 5, y: second!.y - 5, w: 11, h: 11 }] },
    });
    expect(result.components.map(row => row.reason)).toEqual(['transparency', 'outside-permission']);
    expect(result.output).toBeNull();
  });

  it('refuses oversized, malformed and ambiguous operations at the closed boundary', () => {
    const points = SPOT_FIXTURE_POINTS;
    const source = cliSource(makeSpotFixture(points));
    for (const invalid of [
      { kind: 'heal-spots', points: [...points, points[0]] },
      { kind: 'heal-spots', points: [{ x: 0.5, y: 0, radius: 5 }] },
      { kind: 'heal-spots', points: [{ x: 0, y: 0, radius: 49 }] },
      { kind: 'heal-spots', points, exclude: [{ x: source.width - 1, y: 3, w: 2, h: 2 }] },
      { kind: 'heal-spots', points, provider: true },
    ]) expect(() => parseRunLayerProgramRequest({ source, spotHeal: invalid })).toThrow('invalid-spot-heal-operation');
    expect(() => parseRunLayerProgramRequest({ source, roleProgramJson: '{}', spotHeal: { kind: 'heal-spots', points } })).toThrow('invalid-layer-program-request');
  });
});
