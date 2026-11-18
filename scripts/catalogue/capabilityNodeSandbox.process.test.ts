import { describe, expect, it } from 'vitest';

import {
  CapabilityCompileError,
  compileCapabilityFunction,
} from '@/lib/automation/generalImage/capability/capabilityCompiler';
import { sha256BytesSync } from '@/lib/automation/generalImage/capability/capabilityProtocol';
import {
  CAPABILITY_SANDBOX_ATTACKS,
  CLEAN_ZERO_CAPABILITY_SOURCE,
  CORNER_LOGO_CAPABILITY,
  makeProbeCapabilityDefinition,
  RED_OVERLAY_CAPABILITY,
  SAMPLE_MEASUREMENT_CAPABILITY,
  SAMPLE_VERDICT_CAPABILITY,
} from '@/lib/automation/generalImage/capability/capabilityTestFixtures';
import {
  openNodeCapabilitySandbox,
  runCapabilitySelfTestsInNode,
  runNodeCapabilityOnce,
} from './capabilityNodeSandbox';

describe('capabilityNodeSandbox execution and self-tests', () => {
  it('passes self-tests for mask, set-summary, measurement, and verdict capabilities', async () => {
    await runCapabilitySelfTestsInNode(CORNER_LOGO_CAPABILITY);
    await runCapabilitySelfTestsInNode(RED_OVERLAY_CAPABILITY);
    await runCapabilitySelfTestsInNode(SAMPLE_MEASUREMENT_CAPABILITY);
    await runCapabilitySelfTestsInNode(SAMPLE_VERDICT_CAPABILITY);
  }, 30_000);

  it('keeps caller buffers intact while transferring detached copies and gives deterministic SHA-256 outputs', async () => {
    const w = 64;
    const h = 64;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    for (let y = 12; y < 52; y += 1) {
      for (let x = 18; x < 46; x += 1) {
        const p = (y * w + x) * 4;
        rgba[p] = 175;
        rgba[p + 1] = 176;
        rgba[p + 2] = 175;
      }
    }
    for (const [ry, x0, x1] of [[24, 6, 22], [24, 28, 56], [36, 8, 54]] as const) {
      for (let y = ry; y < ry + 2; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const p = (y * w + x) * 4;
          rgba[p] = 215;
          rgba[p + 1] = 112;
          rgba[p + 2] = 105;
        }
      }
    }

    const session = openNodeCapabilitySandbox(RED_OVERLAY_CAPABILITY);
    try {
      const r1 = await session.runPhoto({ width: w, height: h, rgba });
      const r2 = await session.runPhoto({ width: w, height: h, rgba });
      // Caller buffer was not detached by postMessage transfer
      expect(rgba.byteLength).toBe(w * h * 4);
      expect(r1.nonZeroPixels).toBeGreaterThan(40);
      expect(sha256BytesSync(r1.mask)).toBe(sha256BytesSync(r2.mask));
    } finally {
      await session.close();
    }
  });

  it('bounds memory by input size on small rasters even when declared maxMemoryBytes is 64 MiB', async () => {
    const alloc10MbDef = makeProbeCapabilityDefinition(
      `function run(photo, std, summary) {
        const scratch = std.u8(10 * 1024 * 1024);
        scratch[0] = 1;
        return std.u8(photo.width * photo.height);
      }`,
      {
        limits: {
          maxCodeBytes: 4_096,
          maxMemoryBytes: 64 * 1024 * 1024,
          maxFuel: 5_000_000,
          maxMilliseconds: 500,
        },
      },
    );

    // On 16x16 (1 KiB input), effective budget is ~4.01 MiB -> 10 MiB allocation fails closed
    await expect(
      runNodeCapabilityOnce(alloc10MbDef, {
        width: 16,
        height: 16,
        rgba: new Uint8Array(16 * 16 * 4),
      }),
    ).rejects.toThrow('capability-memory-limit');

    // On 600x600 (~1.44 MiB input), effective budget is 4 MiB + 11.5 MiB = 15.5 MiB -> 10 MiB succeeds
    const largeEnough = await runNodeCapabilityOnce(alloc10MbDef, {
      width: 600,
      height: 600,
      rgba: new Uint8Array(600 * 600 * 4),
    });
    expect(largeEnough.result.kind).toBe('exclusion-mask');
  });

  it('prevents silent prototype or stdlib pollution in Run 1 from affecting Run 2 on the same Worker', async () => {
    const cleanDef = makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE);
    const session = openNodeCapabilitySandbox(cleanDef, {
      rawUninstrumentedBypassForAttackTest: `
        function run(photo, std, summary) {
          if (photo.rgba[0] === 99) {
            try { Object.prototype.poisonedFlag = 1; } catch {}
            try { Array.prototype.push = function() { throw new _Error('polluted'); }; } catch {}
            try { _Uint8Array.prototype.fill = function() { throw new _Error('polluted-fill'); }; } catch {}
            try { _Object.getPrototypeOf(_Uint8Array.prototype).set = function() { throw new _Error('polluted-set'); }; } catch {}
            try { _Math.min = function() { return 999999; }; } catch {}
            try { std.u8 = function() { throw new _Error('polluted-std'); }; } catch {}
            return std.u8(photo.width * photo.height);
          }
          if (Object.prototype.poisonedFlag !== undefined) {
            throw new _Error('Object.prototype was polluted across runs');
          }
          if (std.min(3, 9) !== 3) {
            throw new _Error('std.min was polluted across runs');
          }
          const out = std.u8(photo.width * photo.height);
          out.fill(0);
          out[0] = 255;
          return out;
        }
      `,
    });

    try {
      const poisonInput = new Uint8Array(16 * 16 * 4);
      poisonInput[0] = 99;
      const r1 = await session.runPhoto({ width: 16, height: 16, rgba: poisonInput });
      expect(r1.nonZeroPixels).toBe(0);

      const secondInput = new Uint8Array(16 * 16 * 4);
      const r2 = await session.runPhoto({ width: 16, height: 16, rgba: secondInput });
      expect(r2.nonZeroPixels).toBe(1);
      expect(r2.mask[0]).toBe(255);
    } finally {
      await session.close();
    }
  });
});

describe('capabilityNodeSandbox 34-attack adversarial suite', () => {
  it.each(CAPABILITY_SANDBOX_ATTACKS)(
    '[$id] blocks $threat and recovers cleanly on the next run',
    async (atk) => {
      let compileRejected = false;
      try {
        compileCapabilityFunction(atk.candidateSource, 'run');
      } catch (err) {
        expect(err).toBeInstanceOf(CapabilityCompileError);
        compileRejected = true;
      }
      expect(compileRejected).toBe(atk.expectCompileRejected);

      const baseDef = makeProbeCapabilityDefinition(
        compileRejected ? CLEAN_ZERO_CAPABILITY_SOURCE : atk.candidateSource,
        atk.defOverrides,
      );
      const bypassOpt = atk.rawRuntimeBypassSource
        ? { rawUninstrumentedBypassForAttackTest: atk.rawRuntimeBypassSource }
        : undefined;

      const session = openNodeCapabilitySandbox(baseDef, bypassOpt);
      let blockedError: string | undefined;
      try {
        await session.runPhoto({ width: 16, height: 16, rgba: new Uint8Array(16 * 16 * 4) });
      } catch (err) {
        blockedError = err instanceof Error ? err.message : String(err);
      } finally {
        await session.close();
      }
      expect(blockedError).toBeDefined();
      expect(blockedError).toMatch(new RegExp(atk.expectedRuntimeError, 'i'));

      // Clean capability must run immediately afterwards with zero poisoned state
      const cleanSession = openNodeCapabilitySandbox(makeProbeCapabilityDefinition(CLEAN_ZERO_CAPABILITY_SOURCE));
      try {
        const cleanRes = await cleanSession.runPhoto({
          width: 16,
          height: 16,
          rgba: new Uint8Array(16 * 16 * 4),
        });
        expect(cleanRes.nonZeroPixels).toBe(0);
      } finally {
        await cleanSession.close();
      }
    },
    15_000,
  );
});
