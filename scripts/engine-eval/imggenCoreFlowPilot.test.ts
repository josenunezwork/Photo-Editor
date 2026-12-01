import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyCoreFlowReturnPipeline,
  buildAiKeysCommand,
  buildGeminiInteractionsRequestBody,
  buildOfflineSmokeCases,
  buildPilotPrompt,
  createPathGuard,
  parsePilotCliArgs,
  PILOT_CASE_IDS,
  PILOT_RECEIPT_FILENAME,
  PilotSpendLedger,
  preparePilotCarrier,
  PROMPT_MAX_CHARS,
  runPilot,
  sanitizedOrchestratorEnv,
  SINGLE_CALL_ABORT_MICROS,
  SPEND_LEDGER_FILENAME,
  type PilotCase,
  type PilotSpendLedgerEntry,
  type SingleCallPayload,
  type SingleCallReply,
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

  it('enforces spend cap and $0.50 single-call overage abort while isolating per-case rejections', () => {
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

    // Consecutive guard/alignment rejections must NOT stop the run; only spend cap or single-call overage stops it.
    const isolationLedger = new PilotSpendLedger(2_000_000);
    for (let i = 0; i < 8; i += 1) {
      isolationLedger.recordEscalationOutcome({
        collateralViolation: false,
        transportOrGuardFailed: true,
        improvedOverIncumbent: false,
      });
    }
    expect(isolationLedger.stopReason).toBeNull();
    expect(isolationLedger.snapshot().guardRejectedEscalations).toBe(8);
    expect(isolationLedger.reserve(50_000).ok).toBe(true);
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

  it('requests exact carrier pixel dimensions and aspect ratio in the Gemini Interactions wire payload', () => {
    const raw = buildGeminiInteractionsRequestBody({
      provider: 'gemini',
      model: 'gemini-nano-banana-2.1',
      prompt: buildPilotPrompt('remove', 'Keep brushed steel seam.'),
      sourcePngBase64: 'AAAA',
      maskPngBase64: 'BBBB',
      carrierWidth: 1200,
      carrierHeight: 896,
      ratio: '4:3',
      imageSize: '1K',
      quality: 'high',
    });
    const parsed = JSON.parse(raw) as {
      model: string;
      store: boolean;
      tools: unknown[];
      input: Array<{ type: string; text?: string }>;
      response_format: { aspect_ratio: string; image_size: string; mime_type: string };
    };
    expect(parsed.model).toBe('gemini-nano-banana-2.1');
    expect(parsed.store).toBe(false);
    expect(parsed.tools).toEqual([]);
    expect(parsed.response_format).toEqual({
      type: 'image',
      mime_type: 'image/jpeg',
      aspect_ratio: '4:3',
      image_size: '1K',
    });
    expect(parsed.input[0]?.text).toContain('Return exactly 1200 by 896 pixels');
  });

  it('isolates misaligned/failed cases, flushes spend-ledger.jsonl before & after every call, and registers shifted/rescaled/cropped JPEG responses', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'imggen-pilot-live-sim-'));
    tempDirs.push(dir);
    const outDir = join(dir, 'run');

    // Build deterministic textured cases with a protected touching rivet so both registration and pixel-lock are exercised.
    const makeLandmarkCase = (id: string, taskKind: 'remove' | 'replace' | 'add' | 'repair', isCleanSham = false): PilotCase => {
      const w = 256;
      const h = 256;
      const truthData = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const p = (y * w + x) * 4;
          const vRail = Math.abs(x - 56) <= 2 || Math.abs(x - 200) <= 2 ? -55 : 0;
          const hRail = Math.abs(y - 58) <= 2 || Math.abs(y - 204) <= 2 ? -48 : 0;
          const rivet = (x - 46) ** 2 + (y - 170) ** 2 <= 100 ? 60 : 0;
          const plaque = x >= 170 && x < 224 && y >= 166 && y < 194 ? 42 : 0;
          truthData[p] = Math.max(0, Math.min(255, 125 + Math.round(0.1 * x + 0.08 * y) + vRail + hRail + rivet + plaque));
          truthData[p + 1] = Math.max(0, Math.min(255, 130 + Math.round(0.07 * x + 0.1 * y) + vRail + hRail + rivet));
          truthData[p + 2] = Math.max(0, Math.min(255, 138 + Math.round(0.09 * x - 0.04 * y) + vRail + hRail + plaque));
          truthData[p + 3] = 255;
        }
      }
      const sourceData = truthData.slice();
      const authorized = new Uint8Array(w * h);
      const protectedMask = new Uint8Array(w * h);
      const defectMask = new Uint8Array(w * h);
      for (let y = 96; y < 160; y += 1) {
        for (let x = 96; x < 160; x += 1) {
          const idx = y * w + x;
          // Protected red rivet touching the editable mask edge.
          if ((x - 156) ** 2 + (y - 128) ** 2 <= 25) {
            protectedMask[idx] = 255;
            const p = idx * 4;
            truthData[p] = sourceData[p] = 220;
            truthData[p + 1] = sourceData[p + 1] = 35;
            truthData[p + 2] = sourceData[p + 2] = 30;
            continue;
          }
          authorized[idx] = 255;
          if (!isCleanSham && x >= 104 && x < 148 && y >= 108 && y < 148) {
            defectMask[idx] = 255;
            const p = idx * 4;
            sourceData[p] = 218;
            sourceData[p + 1] = 40;
            sourceData[p + 2] = 36;
          }
        }
      }
      return {
        id,
        bank: 'smoke',
        family: isCleanSham ? 'clean-sham' : `sim-${taskKind}`,
        taskKind,
        isCleanSham,
        promptDetail: `Simulated live ${id}`,
        source: { width: w, height: h, data: sourceData },
        incumbent: { width: w, height: h, data: sourceData.slice() },
        truth: { width: w, height: h, data: truthData },
        authorized,
        protectedMask,
        defectMask,
        nativeSourceSize: [4000, 3000],
        landmarks: [],
      };
    };

    const warpToJpegBase64 = (
      truth: Uint8Array,
      srcW: number,
      srcH: number,
      outW: number,
      outH: number,
      shiftX: number,
      shiftY: number,
      scaleX: number,
      scaleY: number,
    ): string => {
      const out = new Uint8Array(outW * outH * 4);
      const cx = (srcW - 1) / 2;
      const cy = (srcH - 1) / 2;
      for (let ky = 0; ky < outH; ky += 1) {
        const my = ((ky + 0.5) * srcH) / outH - 0.5;
        for (let kx = 0; kx < outW; kx += 1) {
          const mx = ((kx + 0.5) * srcW) / outW - 0.5;
          const tx = Math.max(0, Math.min(srcW - 1, cx + (mx - cx - shiftX) / scaleX));
          const ty = Math.max(0, Math.min(srcH - 1, cy + (my - cy - shiftY) / scaleY));
          const x0 = Math.floor(tx);
          const x1 = Math.min(srcW - 1, x0 + 1);
          const y0 = Math.floor(ty);
          const y1 = Math.min(srcH - 1, y0 + 1);
          const fx = tx - x0;
          const fy = ty - y0;
          const a = (y0 * srcW + x0) * 4;
          const b = (y0 * srcW + x1) * 4;
          const c = (y1 * srcW + x0) * 4;
          const d = (y1 * srcW + x1) * 4;
          const dst = (ky * outW + kx) * 4;
          for (let ch = 0; ch < 3; ch += 1) {
            out[dst + ch] = Math.round(
              (1 - fx) * (1 - fy) * truth[a + ch]!
              + fx * (1 - fy) * truth[b + ch]!
              + (1 - fx) * fy * truth[c + ch]!
              + fx * fy * truth[d + ch]!,
            );
          }
          out[dst + 3] = 255;
        }
      }
      const encoded = jpeg.encode({ width: outW, height: outH, data: Buffer.from(out) }, 90).data;
      return Buffer.from(encoded).toString('base64');
    };

    const simCases: PilotCase[] = [
      makeLandmarkCase('case-1-misaligned', 'remove'),
      makeLandmarkCase('case-2-provider-throw', 'replace'),
      makeLandmarkCase('case-3-corrupt-jpeg', 'add'),
      makeLandmarkCase('case-4-shifted', 'remove'),
      makeLandmarkCase('case-5-rescaled', 'replace'),
      makeLandmarkCase('case-6-cropped', 'repair'),
      makeLandmarkCase('case-7-clean-sham', 'repair', true),
    ];

    const ledgerPath = join(outDir, SPEND_LEDGER_FILENAME);
    const reservedSeenOnDiskBeforeCall: string[] = [];
    let callNum = 0;

    const invokeProvider = async (_provider: 'gemini' | 'openai', _payload: SingleCallPayload): Promise<SingleCallReply> => {
      callNum += 1;
      // Verify the 'call-reserved' line was ALREADY flushed to disk BEFORE this provider call executed!
      const rawLedger = await readFile(ledgerPath, 'utf8');
      const entries = rawLedger.trim().split('\n').map(line => JSON.parse(line) as PilotSpendLedgerEntry);
      const last = entries.at(-1)!;
      expect(last.event).toBe('call-reserved');
      expect(last.settledMicros).toBeNull();
      expect(last.reservedMicros).toBeGreaterThan(0);
      reservedSeenOnDiskBeforeCall.push(last.caseId);

      if (callNum === 1) {
        // Case 1: unrelated checkerboard image -> misaligned-candidate.
        const bad = new Uint8Array(512 * 512 * 4);
        for (let y = 0; y < 512; y += 1) {
          for (let x = 0; x < 512; x += 1) {
            const p = (y * 512 + x) * 4;
            const v = ((x >> 4) + (y >> 4)) % 2 === 0 ? 20 : 235;
            bad[p] = v; bad[p + 1] = 255 - v; bad[p + 2] = v; bad[p + 3] = 255;
          }
        }
        return {
          ok: true,
          mimeType: 'image/jpeg',
          imageBase64: Buffer.from(jpeg.encode({ width: 512, height: 512, data: Buffer.from(bad) }, 85).data).toString('base64'),
          chargedMicros: 38_000,
          costStatus: 'actual',
          reportedUsage: { input_tokens: 1200, output_tokens: 1120 },
        };
      }
      if (callNum === 2) {
        // Case 2: subprocess/transport exception -> must settle at quote and continue!
        throw new Error('simulated-subprocess-crash');
      }
      if (callNum === 3) {
        // Case 3: corrupt JPEG bytes -> decode failure isolated to this case!
        return {
          ok: true,
          mimeType: 'image/jpeg',
          imageBase64: Buffer.from([1, 2, 3, 4]).toString('base64'),
          chargedMicros: 37_000,
          costStatus: 'actual',
          reportedUsage: { input_tokens: 1100, output_tokens: 1120 },
        };
      }
      if (callNum === 4) {
        // Case 4: shifted (+18, -14 px) real JPEG at carrier size 1024x1024.
        return {
          ok: true,
          mimeType: 'image/jpeg',
          imageBase64: warpToJpegBase64(simCases[3]!.truth!.data, 256, 256, 1024, 1024, 18, -14, 1, 1),
          chargedMicros: 39_000,
          costStatus: 'actual',
          reportedUsage: { input_tokens: 1250, output_tokens: 1120 },
        };
      }
      if (callNum === 5) {
        // Case 5: rescaled to unexpected 640x640 size (different from 1024x1024 carrier).
        return {
          ok: true,
          mimeType: 'image/jpeg',
          imageBase64: warpToJpegBase64(simCases[4]!.truth!.data, 256, 256, 640, 640, -6, 8, 1, 1),
          chargedMicros: 36_500,
          costStatus: 'actual',
          reportedUsage: { input_tokens: 1180, output_tokens: 1120 },
        };
      }
      // Case 6: cropped 12% zoom + off-center shift at 512x512.
      const cropScale = 256 / 228;
      const shiftX = (128 - 16) * cropScale - 128;
      const shiftY = (128 - 12) * cropScale - 128;
      return {
        ok: true,
        mimeType: 'image/jpeg',
        imageBase64: warpToJpegBase64(simCases[5]!.truth!.data, 256, 256, 512, 512, shiftX, shiftY, cropScale, cropScale),
        chargedMicros: 38_500,
        costStatus: 'actual',
        reportedUsage: { input_tokens: 1220, output_tokens: 1120 },
      };
    };

    const options = parsePilotCliArgs([
      '--live',
      '--spend-cap',
      '2.00',
      '--provider',
      'gemini',
      '--insertion-bank',
      dir,
      '--out',
      outDir,
    ]);
    const receipt = await runPilot(options, simCases, { invokeProvider });

    // All 6 escalated cases executed despite 3 consecutive failures on cases 1-3!
    expect(reservedSeenOnDiskBeforeCall).toEqual([
      'case-1-misaligned',
      'case-2-provider-throw',
      'case-3-corrupt-jpeg',
      'case-4-shifted',
      'case-5-rescaled',
      'case-6-cropped',
    ]);
    expect(receipt.spend.earlyStopReason).toBeNull();
    expect(receipt.spend.openReservedMicros).toBe(0);
    expect(receipt.spend.settledCount).toBe(6);
    expect(receipt.cases.map(c => ({ id: c.id, status: c.status, reason: c.failureReason }))).toEqual([
      { id: 'case-1-misaligned', status: 'guard-rejected', reason: 'misaligned-candidate' },
      { id: 'case-2-provider-throw', status: 'provider-failed', reason: 'provider-exception:simulated-subprocess-crash' },
      { id: 'case-3-corrupt-jpeg', status: 'guard-rejected', reason: expect.stringMatching(/^decode-failed:/u) },
      { id: 'case-4-shifted', status: 'live-ok', reason: null },
      { id: 'case-5-rescaled', status: 'live-ok', reason: null },
      { id: 'case-6-cropped', status: 'live-ok', reason: null },
      { id: 'case-7-clean-sham', status: 'skipped-clean', reason: null },
    ]);
    expect(receipt.executionCounters.isolatedCaseFailures).toBe(3);
    expect(receipt.executionCounters.registrationChecked).toBe(4);
    expect(receipt.executionCounters.registrationReRegistered).toBeGreaterThanOrEqual(3);
    expect(receipt.executionCounters.registrationRejected).toBe(1);
    expect(receipt.executionCounters.b13Blended).toBe(3);
    expect(receipt.executionCounters.pixelLockVerified).toBe(3);

    expect(receipt.cases[0]!.status).toBe('guard-rejected');
    expect(receipt.cases[0]!.failureReason).toBe('misaligned-candidate');
    expect(receipt.cases[1]!.status).toBe('provider-failed');
    expect(receipt.cases[1]!.failureReason).toContain('simulated-subprocess-crash');
    expect(receipt.cases[1]!.settledMicros).toBe(receipt.cases[1]!.quotedMicros);
    expect(receipt.cases[2]!.status).toBe('guard-rejected');
    expect(receipt.cases[2]!.failureReason).toContain('decode-failed');

    for (const idx of [3, 4, 5]) {
      const c = receipt.cases[idx]!;
      expect(c.status).toBe('live-ok');
      expect(c.failureReason).toBeNull();
      expect(c.metrics!.alignedOk).toBe(true);
      expect(c.metrics!.registration.reRegistered).toBe(true);
      expect(c.metrics!.outsideAuthorizedMaxDelta).toBe(0);
      expect(c.metrics!.alphaDeltaMax).toBe(0);
      expect(c.metrics!.paidFinalMae!).toBeLessThan(c.metrics!.localMae!);
    }
    expect(receipt.cases[4]!.returnedSize).toEqual([640, 640]);
    expect(receipt.cases[5]!.returnedSize).toEqual([512, 512]);
    expect(receipt.cases[6]!.status).toBe('skipped-clean');
    expect(receipt.cases[6]!.callsMade).toBe(0);

    // Verify flushed spend-ledger.jsonl on disk has 3 lines per escalated call (reserved, settled, outcome).
    const diskLedger = (await readFile(ledgerPath, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as PilotSpendLedgerEntry);
    expect(diskLedger).toHaveLength(18);
    expect(diskLedger.filter(e => e.event === 'call-reserved')).toHaveLength(6);
    expect(diskLedger.filter(e => e.event === 'call-settled')).toHaveLength(6);
    expect(diskLedger.filter(e => e.event === 'case-outcome')).toHaveLength(6);
    expect(diskLedger.at(-1)!.cumulativeSettledMicros).toBe(receipt.spend.settledMicros);

    // Verify pilot-receipt.json was also flushed to disk.
    const diskReceipt = JSON.parse(await readFile(join(outDir, PILOT_RECEIPT_FILENAME), 'utf8')) as { spend: { settledMicros: number } };
    expect(diskReceipt.spend.settledMicros).toBe(receipt.spend.settledMicros);
  });

  it('stops remaining calls on $0.50 single-call overage or spend cap after flushing spend to disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'imggen-pilot-stop-'));
    tempDirs.push(dir);
    const overageOut = join(dir, 'overage');
    const smokeCases = buildOfflineSmokeCases().filter(c => !c.isCleanSham);

    let overageCalls = 0;
    const overageReceipt = await runPilot(
      parsePilotCliArgs(['--live', '--spend-cap', '2.00', '--provider', 'gemini', '--insertion-bank', dir, '--out', overageOut]),
      smokeCases,
      {
        invokeProvider: async () => {
          overageCalls += 1;
          return {
            ok: false,
            chargedMicros: SINGLE_CALL_ABORT_MICROS + 10,
            costStatus: 'actual',
            reportedUsage: { output_tokens: 99_999 },
            errorReason: 'overage-sim',
          };
        },
      },
    );
    expect(overageCalls).toBe(1);
    expect(overageReceipt.spend.earlyStopReason).toBe('single-call-overage-stop');
    expect(overageReceipt.spend.settledMicros).toBe(SINGLE_CALL_ABORT_MICROS + 10);
    expect(overageReceipt.cases[1]!.status).toBe('refused-budget-or-stop');
    expect(overageReceipt.cases[1]!.failureReason).toBe('single-call-overage-stop');

    const overageLedger = (await readFile(join(overageOut, SPEND_LEDGER_FILENAME), 'utf8'))
      .trim()
      .split('\n')
      .map(l => JSON.parse(l) as PilotSpendLedgerEntry);
    expect(overageLedger.some(e => e.event === 'call-settled' && e.settledMicros === SINGLE_CALL_ABORT_MICROS + 10)).toBe(true);

    // Spend cap stop: cap $0.12 allows only 1 Gemini 1K regional-low reservation (~$0.097), then refuses remaining.
    const capOut = join(dir, 'cap');
    let capCalls = 0;
    const capReceipt = await runPilot(
      parsePilotCliArgs(['--live', '--spend-cap', '0.12', '--provider', 'gemini', '--insertion-bank', dir, '--out', capOut]),
      smokeCases,
      {
        invokeProvider: async () => {
          capCalls += 1;
          return {
            ok: false,
            chargedMicros: 40_000,
            costStatus: 'actual',
            errorReason: 'cap-sim',
          };
        },
      },
    );
    expect(capCalls).toBe(1);
    expect(capReceipt.spend.earlyStopReason).toBe('spend-cap-reached');
    expect(capReceipt.spend.settledMicros).toBe(40_000);
    expect(capReceipt.cases[1]!.status).toBe('refused-budget-or-stop');
    expect(capReceipt.cases[1]!.failureReason).toBe('spend-cap-reached');
  });
});
