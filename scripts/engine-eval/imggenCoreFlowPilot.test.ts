import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyCoreFlowReturnPipeline,
  buildAiKeysCommand,
  buildOfflineSmokeCases,
  buildPilotPrompt,
  createPathGuard,
  parsePilotCliArgs,
  PILOT_CASE_IDS,
  PilotSpendLedger,
  preparePilotCarrier,
  PROMPT_MAX_CHARS,
  runPilot,
  sanitizedOrchestratorEnv,
  SINGLE_CALL_ABORT_MICROS,
  type PilotCase,
} from './imggenCoreFlowPilot';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('imggenCoreFlowPilot safety, budget, privacy and offline dry-run', () => {
  it('refuses to run without a valid explicit --spend-cap', () => {
    expect(() => parsePilotCliArgs(['--dry-run', '--smoke-offline'])).toThrow(/--spend-cap/u);
    expect(() => parsePilotCliArgs(['--dry-run', '--smoke-offline', '--spend-cap', '0'])).toThrow(/--spend-cap/u);
    expect(() => parsePilotCliArgs(['--dry-run', '--smoke-offline', '--spend-cap', '-1'])).toThrow(/--spend-cap/u);
    expect(() => parsePilotCliArgs(['--dry-run', '--smoke-offline', '--spend-cap', 'abc'])).toThrow(/--spend-cap/u);
    expect(() => parsePilotCliArgs(['--dry-run', '--smoke-offline', '--spend-cap', '500'])).toThrow(/--spend-cap/u);
    expect(() => parsePilotCliArgs(['--live', '--smoke-offline', '--spend-cap', '2.00'])).toThrow(/--smoke-offline/u);

    const ok = parsePilotCliArgs(['--dry-run', '--smoke-offline', '--spend-cap', '2.00', '--provider', 'gemini']);
    expect(ok.mode).toBe('dry-run');
    expect(ok.spendCapMicros).toBe(2_000_000);
    expect(ok.model).toBe('gemini-nano-banana-2.1');
  });

  it('registers exactly 20 unique pilot cases across red-artwork, insertion, and damage-repair banks', () => {
    const all = [
      ...PILOT_CASE_IDS.redArtwork,
      ...PILOT_CASE_IDS.insertion,
      ...PILOT_CASE_IDS.damageRepair,
    ];
    expect(PILOT_CASE_IDS.redArtwork).toHaveLength(8);
    expect(PILOT_CASE_IDS.insertion).toHaveLength(6);
    expect(PILOT_CASE_IDS.damageRepair).toHaveLength(6);
    expect(all).toHaveLength(20);
    expect(new Set(all).size).toBe(20);
    expect(PILOT_CASE_IDS.damageRepair).toContain('test-native-04-clean-sham');
  });

  it('routes live calls exclusively through the local ai-keys wrapper and strips ambient keys', () => {
    const gem = buildAiKeysCommand('gemini', '/repo/scripts/engine-eval/imggenCoreFlowPilot.ts', '/Users/dev');
    expect(gem.executable).toBe('/Users/dev/.config/ai-keys/session-node');
    expect(gem.args.slice(0, 8)).toEqual([
      '/Users/dev/.config/ai-keys/session/cli.mjs',
      'run',
      '--profile',
      'photo-editor',
      '--aliases',
      'gemini',
      '--',
      'npx',
    ]);
    expect(gem.args.at(-1)).toBe('--internal-single-call');

    const oai = buildAiKeysCommand('openai', '/repo/scripts/engine-eval/imggenCoreFlowPilot.ts', '/Users/dev');
    expect(oai.args[5]).toBe('openai');

    const env = sanitizedOrchestratorEnv({
      PATH: '/usr/bin',
      GEMINI_API_KEY: 'secret-g',
      GOOGLE_API_KEY: 'secret-go',
      OPENAI_API_KEY: 'secret-o',
    });
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.GOOGLE_API_KEY).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.IMGGEN_PILOT_AI_KEYS_WRAPPED).toBe('1');
  });

  it('rejects holdout, heldout, and engine-baselines paths directly and across symlinks', async () => {
    const guard = createPathGuard();
    await expect(guard.resolveDevPath('/tmp/tests/fixtures/photos/smb/holdout-fixtures/a.jpg')).rejects.toThrow(/held-out/u);
    await expect(guard.resolveDevPath('/tmp/heldout/manifest.json')).rejects.toThrow(/held-out/u);
    await expect(guard.resolveDevPath('/Users/dev/.gimpshop-tools/engine-baselines/main')).rejects.toThrow(/held-out/u);

    const dir = await mkdtemp(join(tmpdir(), 'imggen-pilot-guard-'));
    tempDirs.push(dir);
    const hiddenLink = join(dir, 'benign-bank');
    await symlink('/tmp/nonexistent-holdout-target', hiddenLink);
    await expect(guard.resolveDevPath(hiddenLink)).rejects.toThrow(/held-out/u);

    const admitted = await guard.resolveDevPath(dir);
    expect(admitted).toBeTruthy();
    expect(guard.counters.reached).toBe(5);
    expect(guard.counters.rejected).toBe(4);
    expect(guard.counters.admitted).toBe(1);
  });

  it('enforces spend cap, $0.50 single-call overage abort, zero-collateral stop, and 6-case futility stop', () => {
    const budgetLedger = new PilotSpendLedger(150_000);
    const r1 = budgetLedger.reserve(100_000);
    expect(r1.ok).toBe(true);
    const r2 = budgetLedger.reserve(60_000);
    expect(r2).toEqual({ ok: false, reason: 'spend-cap-reached' });
    if (r1.ok) budgetLedger.settle(r1.id, 40_000);
    expect(budgetLedger.snapshot().settledMicros).toBe(40_000);

    const overageLedger = new PilotSpendLedger(2_000_000);
    const o1 = overageLedger.reserve(100_000);
    expect(o1.ok).toBe(true);
    if (o1.ok) overageLedger.settle(o1.id, SINGLE_CALL_ABORT_MICROS + 1);
    expect(overageLedger.snapshot().overCapStopped).toBe(true);
    expect(overageLedger.reserve(10_000)).toEqual({ ok: false, reason: 'single-call-overage-stop' });

    const collateralLedger = new PilotSpendLedger(2_000_000);
    collateralLedger.recordEscalationOutcome({
      collateralViolation: true,
      transportOrGuardFailed: true,
      improvedOverIncumbent: false,
    });
    expect(collateralLedger.stopReason).toBe('zero-collateral-violation');

    const futilityLedger = new PilotSpendLedger(2_000_000);
    for (let i = 0; i < 6; i += 1) {
      futilityLedger.recordEscalationOutcome({
        collateralViolation: false,
        transportOrGuardFailed: false,
        improvedOverIncumbent: false,
      });
    }
    expect(futilityLedger.stopReason).toBe('futility-checkpoint-6-cases');
  });

  it('builds positive finished-region prompts within the 400-character limit for every task kind', () => {
    for (const kind of ['remove', 'replace', 'add', 'repair'] as const) {
      const prompt = buildPilotPrompt(kind, 'Preserve brushed aluminum panel seam and lock bezel. '.repeat(20));
      expect(prompt.length).toBeLessThanOrEqual(PROMPT_MAX_CHARS);
      expect(prompt).toContain('Magnified crop');
      expect(prompt).toContain('white mask');
    }
  });

  it('runs the offline dry-run end-to-end with zero exterior writes, zero spend, and clean-sham skip', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'imggen-pilot-out-'));
    tempDirs.push(dir);
    const outDir = join(dir, 'receipt');

    const options = parsePilotCliArgs([
      '--dry-run',
      '--smoke-offline',
      '--spend-cap',
      '2.00',
      '--provider',
      'gemini',
      '--out',
      outDir,
    ]);
    const receipt = await runPilot(options);

    expect(receipt.mode).toBe('dry-run');
    expect(receipt.spend.settledMicros).toBe(0);
    expect(receipt.spend.openReservedMicros).toBe(0);
    expect(receipt.spend.earlyStopReason).toBeNull();
    expect(receipt.executionCounters.totalCases).toBe(5);
    expect(receipt.executionCounters.cleanShamSkipped).toBe(1);
    expect(receipt.executionCounters.escalatedCases).toBe(4);
    expect(receipt.executionCounters.footprintCompleted).toBe(4);
    expect(receipt.executionCounters.b13Blended).toBe(4);
    expect(receipt.executionCounters.pixelLockVerified).toBe(4);

    const sham = receipt.cases.find(item => item.isCleanSham);
    expect(sham?.status).toBe('skipped-clean');
    expect(sham?.callsMade).toBe(0);

    for (const item of receipt.cases.filter(entry => !entry.isCleanSham)) {
      expect(item.status).toBe('dry-run-ok');
      expect(item.metrics).not.toBeNull();
      expect(item.metrics!.outsideAuthorizedMaxDelta).toBe(0);
      expect(item.metrics!.alphaDeltaMax).toBe(0);
      expect(item.metrics!.b13BoundarySamples).toBeGreaterThan(0);
      expect(item.metrics!.paidFinalMae!).toBeLessThan(item.metrics!.localMae!);
    }
  });

  it('crops a 1000x1000 photograph strictly to a focus window and keeps exterior pixels byte-identical', () => {
    const width = 1000;
    const height = 1000;
    const truthData = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        const stripe = ((x >> 4) + (y >> 4)) % 2 === 0 ? 12 : -12;
        truthData[p] = 135 + stripe;
        truthData[p + 1] = 140 + stripe;
        truthData[p + 2] = 148 + stripe;
        truthData[p + 3] = 255;
      }
    }
    const sourceData = truthData.slice();
    const authorized = new Uint8Array(width * height);
    const protectedMask = new Uint8Array(width * height);
    const defectMask = new Uint8Array(width * height);
    for (let y = 420; y < 520; y += 1) {
      for (let x = 420; x < 540; x += 1) {
        const idx = y * width + x;
        authorized[idx] = 255;
        defectMask[idx] = 255;
        const p = idx * 4;
        sourceData[p] = 220;
        sourceData[p + 1] = 28;
        sourceData[p + 2] = 28;
      }
    }
    const largeCase: PilotCase = {
      id: 'synthetic-1000-red',
      bank: 'red-artwork',
      family: 'custom-diagonal',
      taskKind: 'remove',
      isCleanSham: false,
      promptDetail: 'Remove synthetic red block.',
      source: { width, height, data: sourceData },
      incumbent: { width, height, data: sourceData.slice() },
      truth: { width, height, data: truthData },
      authorized,
      protectedMask,
      defectMask,
      nativeSourceSize: [width, height],
      landmarks: [],
    };
    const prompt = buildPilotPrompt('remove', largeCase.promptDetail);
    const plan = preparePilotCarrier(largeCase, authorized, 'gemini', 'gemini-nano-banana-2.1', prompt);
    expect(plan).not.toBeNull();
    expect(plan!.focus).not.toBeNull();
    expect(plan!.cropWidth).toBeLessThan(width);
    expect(plan!.cropHeight).toBeLessThan(height);

    // Build a clean carrier matching the truth crop and verify zero exterior changes.
    const smokeCases = buildOfflineSmokeCases();
    const smokePlan = preparePilotCarrier(smokeCases[0]!, smokeCases[0]!.defectMask, 'gemini', 'gemini-nano-banana-2.1', prompt)!;
    const carrier = new Uint8Array(smokePlan.carrierWidth * smokePlan.carrierHeight * 4);
    for (let y = 0; y < smokePlan.carrierHeight; y += 1) {
      const sy = Math.min(255, Math.floor((y + 0.5) * 256 / smokePlan.carrierHeight));
      for (let x = 0; x < smokePlan.carrierWidth; x += 1) {
        const sx = Math.min(255, Math.floor((x + 0.5) * 256 / smokePlan.carrierWidth));
        const src = (sy * 256 + sx) * 4;
        const dst = (y * smokePlan.carrierWidth + x) * 4;
        carrier[dst] = smokeCases[0]!.truth!.data[src]!;
        carrier[dst + 1] = smokeCases[0]!.truth!.data[src + 1]!;
        carrier[dst + 2] = smokeCases[0]!.truth!.data[src + 2]!;
        carrier[dst + 3] = 255;
      }
    }
    const result = applyCoreFlowReturnPipeline({
      pilotCase: smokeCases[0]!,
      completedAlpha: smokeCases[0]!.defectMask,
      plan: smokePlan,
      carrierCandidateRgba: carrier,
      prompt,
    });
    expect(result.outsideAuthorizedMaxDelta).toBe(0);
    expect(result.alphaDeltaMax).toBe(0);
    expect(result.paidFinalMae!).toBeLessThan(result.localMae!);
  });
});
