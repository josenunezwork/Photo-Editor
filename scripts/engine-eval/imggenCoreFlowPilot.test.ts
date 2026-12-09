import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { encodePngBytes } from './imageIo';
import { detectPaidPatchKind, paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyCoreFlowReturnPipeline,
  buildAiKeysCommand,
  ADMITTED_MODELS,
  buildGeminiInteractionsRequestBody,
  buildOfflineSmokeCases,
  classifyProviderFailure,
  createPathGuard,
  hasExplicitSurfaceAsset,
  isG07CompositeFamily,
  parseGeminiPilotResponse,
  parsePilotCliArgs,
  PILOT_CASE_IDS,
  PILOT_RECEIPT_FILENAME,
  PilotSpendLedger,
  preparePilotCarrier,
  RAW_RESPONSES_DIRNAME,
  resolvePilotRegistrationTaskClass,
  runPilot,
  sanitizedOrchestratorEnv,
  shouldKeepCaseLocal,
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
    expect(gem.executable).toBe(['/Users/dev', '.config', 'ai-keys', 'session-node'].join('/'));
    expect(gem.args.slice(0, 8)).toEqual([
      ['/Users/dev', '.config', 'ai-keys', 'session', 'cli.mjs'].join('/'),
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

  it('routes saved failure shapes to the appropriate brief at carrier dimensions', () => {
    const smoke = buildOfflineSmokeCases()[0]!;
    for (const [family, taskKind, expected] of [
      ['knockout-shadow-cloud', 'repair', 'surgical-repair'],
      ['layer-paste-harmonize', 'repair', 'paste-harmonize'],
      ['surface-graphic-add', 'add', 'add-integrate'],
      ['mark-replace', 'replace', 'add-integrate'],
    ] as const) {
      const item = { ...smoke, family, taskKind, promptDetail: 'a brushed brass nameplate' };
      const plan = preparePilotCarrier(item, item.authorized, 'gemini', 'gemini-nano-banana-2.1')!;
      expect(plan.prompt.startsWith(`Edit Image 1 in place to return the ${plan.carrierWidth}x${plan.carrierHeight} px`)).toBe(true);
      expect(detectPaidPatchKind(plan.prompt)).toBe(expected);
      expect(plan.prompt).not.toContain(family);
      expect(plan.prompt).not.toContain(`${item.source.width}x${item.source.height}`);
    }
  });

  it('isolates vague additions and unplaced assets before any reservation', async () => {
    const smoke = buildOfflineSmokeCases()[0]!;
    const cases = ['the requested surface graphic', 'the added subject or graphic', 'the requested subject'].map(
      (promptDetail, i) => ({ ...smoke, id: `vague-add-${i}`, family: 'surface-graphic-add', taskKind: 'add' as const, promptDetail }),
    );
    const options = parsePilotCliArgs(['--dry-run', '--smoke-offline', '--spend-cap', '1']);
    const withoutPlacement = {
      ...smoke, id: 'asset-without-placement', family: 'surface-graphic-add', taskKind: 'add' as const,
      promptDetail: 'Add a brushed brass plaque.', asset: { width: 1, height: 1, data: Uint8Array.of(8, 16, 32, 255) },
    };
    const receipt = await runPilot(options, [...cases, withoutPlacement]);
    expect(receipt.cases).toHaveLength(4);
    for (const entry of receipt.cases.slice(0, 3)) {
      expect(entry).toMatchObject({ status: 'guard-rejected', failureReason: 'missing-concrete-subject', callsMade: 0, quotedMicros: 0 });
    }
    expect(receipt.cases[3]).toMatchObject({ status: 'skipped-local', failureReason: 'g06-missing-asset-placement', callsMade: 0, quotedMicros: 0 });
    expect(receipt.spend.reservedCount).toBe(0);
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
    const plan = preparePilotCarrier(largeCase, authorized, 'gemini', 'gemini-nano-banana-2.1');
    expect(plan).not.toBeNull();
    expect(plan!.focus).not.toBeNull();
    expect(plan!.cropWidth).toBeLessThan(width);
    expect(plan!.cropHeight).toBeLessThan(height);

    // Build a clean carrier matching the truth crop and verify zero exterior changes.
    const smokeCases = buildOfflineSmokeCases();
    const smokePlan = preparePilotCarrier(smokeCases[0]!, smokeCases[0]!.defectMask, 'gemini', 'gemini-nano-banana-2.1')!;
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
      prompt: smokePlan.prompt,
    });
    expect(result.outsideAuthorizedMaxDelta).toBe(0);
    expect(result.alphaDeltaMax).toBe(0);
    expect(result.paidFinalMae!).toBeLessThan(result.localMae!);
  });

  it('admits Nano Banana 3: no max_output_tokens on any body, and the tagged hard-mask body only for that model without a reference', () => {
    expect(ADMITTED_MODELS.gemini).toContain('gemini-nano-banana-3');
    const base = { provider: 'gemini' as const, prompt: paidPatchPrompt({ kind: 'remove', width: 640, height: 512 }), patchKind: 'remove' as const,
      sourcePngBase64: 'AAAA', maskPngBase64: 'BBBB', carrierWidth: 640, carrierHeight: 512, ratio: '5:4', imageSize: '1K' as const, quality: 'low' as const };
    type Body = { input: { type: string; annotations?: { reference_type: string }[] }[]; generation_config: Record<string, unknown>; response_format: Record<string, unknown> };
    const envelope = JSON.parse(buildGeminiInteractionsRequestBody({ ...base, model: 'gemini-nano-banana-3' })) as Body;
    expect(envelope.generation_config).toEqual({ thinking_level: 'minimal', tool_choice: 'none' });
    expect(envelope.response_format).toMatchObject({ mime_type: 'image/jpeg', aspect_ratio: '5:4' });
    const earlier = JSON.parse(buildGeminiInteractionsRequestBody({ ...base, model: 'gemini-nano-banana-2.1' })) as Body;
    expect(earlier.generation_config).toEqual({ max_output_tokens: 3072, thinking_level: 'minimal', tool_choice: 'none' });
    const png = (width: number, height: number) => Buffer.from(encodePngBytes({ width, height, data: new Uint8Array(width * height * 4).fill(255) })).toString('base64');
    const sized = { ...base, model: 'gemini-nano-banana-3', hardMask: true as const, sourcePngBase64: png(640, 512), maskPngBase64: png(640, 512) };
    const hard = JSON.parse(buildGeminiInteractionsRequestBody(sized)) as Body;
    // The builder does not trust its caller: both pictures are the carrier's size, at most one megapixel, priced as 1K.
    expect(() => buildGeminiInteractionsRequestBody({ ...base, model: 'gemini-nano-banana-3', hardMask: true })).toThrow('not admitted');
    expect(() => buildGeminiInteractionsRequestBody({ ...sized, maskPngBase64: png(512, 512) })).toThrow('not admitted');
    expect(() => buildGeminiInteractionsRequestBody({ ...sized, imageSize: '2K' })).toThrow('not admitted');
    expect(() => buildGeminiInteractionsRequestBody({ ...sized, carrierWidth: 1280, carrierHeight: 1024, sourcePngBase64: png(1280, 1024), maskPngBase64: png(1280, 1024) })).toThrow('not admitted');
    expect(hard.generation_config).toEqual({ thinking_level: 'minimal', tool_choice: 'none' });
    expect(hard.response_format).toEqual({ type: 'image', mime_type: 'image/png', image_size: '1K', background: 'opaque' });
    expect(hard.input.filter(part => part.type === 'image').map(part => part.annotations?.[0]?.reference_type)).toEqual(['base_image', 'mask']);
    expect(() => buildGeminiInteractionsRequestBody({ ...sized, model: 'gemini-nano-banana-2.1' })).toThrow('not admitted');
    const hex = 'a'.repeat(64);
    expect(() => buildGeminiInteractionsRequestBody({ ...sized,
      samePhotoReference: { rect: { x: 0, y: 0, width: 64, height: 64 }, width: 64, height: 64, sourcePixelSha256: hex, pixelSha256: hex, pngBase64: 'UkVG' } })).toThrow('not admitted');
  });

  it('requests exact carrier pixel dimensions, aspect ratio, token headroom and task-aware thinking_level in the Gemini Interactions wire payload', () => {
    const raw = buildGeminiInteractionsRequestBody({
      provider: 'gemini',
      model: 'gemini-nano-banana-2.1',
      prompt: paidPatchPrompt('Continue the brushed steel seam.', { width: 1200, height: 896 }),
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
      generation_config: { max_output_tokens: number; thinking_level: string; tool_choice: string };
      response_format: { aspect_ratio: string; image_size: string; mime_type: string };
    };
    expect(parsed.model).toBe('gemini-nano-banana-2.1');
    expect(parsed.store).toBe(false);
    expect(parsed.tools).toEqual([]);
    expect(parsed.generation_config).toEqual({
      max_output_tokens: 3072,
      thinking_level: 'minimal',
      tool_choice: 'none',
    });
    expect(parsed.response_format).toEqual({
      type: 'image',
      mime_type: 'image/jpeg',
      aspect_ratio: '4:3',
      image_size: '1K',
    });
    expect(parsed.input.map(part => part.type)).toEqual(['text', 'text', 'image', 'text', 'image']);
    expect(parsed.input[0]?.text).toMatch(/^Edit Image 1 in place to return the 1200x896 px photograph/u);
    expect(parsed.input[1]?.text).toBe('Image 1: source photograph crop (1200x896 px).');
    expect(parsed.input[3]?.text).toMatch(/^Image 2: edit mask/u);
    expect(raw.match(/Edit Image 1 in place to return the/gu)).toHaveLength(1);
    expect(raw.match(/\d+x\d+/gu)).toEqual(['1200x896', '1200x896']);

    const expectedByKind = [
      ['remove', 'minimal', 'text-first'],
      ['clean-plate', 'minimal', 'text-first'],
      ['surgical-repair', 'medium', 'image-first'],
      ['add-integrate', 'medium', 'image-first'],
      ['outpaint-frame', 'medium', 'image-first'],
      ['composite-relight', 'minimal', 'image-first'],
      ['paste-harmonize', 'minimal', 'image-first'],
    ] as const;
    for (const [kind, expectedThinking, expectedOrder] of expectedByKind) {
      const prompt = kind === 'add-integrate'
        ? paidPatchPrompt({ kind, width: 1024, height: 1024, detail: 'a matte black recessed door handle' })
        : paidPatchPrompt({ kind, width: 1024, height: 1024 });
      const body = JSON.parse(buildGeminiInteractionsRequestBody({
        provider: 'gemini',
        model: 'gemini-nano-banana-2.1',
        prompt,
        patchKind: kind,
        sourcePngBase64: 'AAAA',
        maskPngBase64: 'BBBB',
        carrierWidth: 1024,
        carrierHeight: 1024,
        ratio: '1:1',
        imageSize: '1K',
        quality: 'low',
      })) as {
        input: Array<{ type: string; text?: string }>;
        generation_config: { max_output_tokens: number; thinking_level: string; tool_choice: string };
      };
      expect(body.generation_config).toEqual({
        max_output_tokens: 3072,
        thinking_level: expectedThinking,
        tool_choice: 'none',
      });
      expect(body.input.map(part => part.type)).toEqual(expectedOrder === 'text-first'
        ? ['text', 'text', 'image', 'text', 'image']
        : ['text', 'image', 'text', 'image', 'text']);
    }

    const nonImageReply = parseGeminiPilotResponse({
      provider: 'gemini',
      model: 'gemini-nano-banana-2.1',
      prompt: paidPatchPrompt({ kind: 'remove', width: 1024, height: 1024 }),
      patchKind: 'remove',
      sourcePngBase64: 'AAAA',
      maskPngBase64: 'BBBB',
      carrierWidth: 1024,
      carrierHeight: 1024,
      ratio: '1:1',
      imageSize: '1K',
      quality: 'low',
    }, {
      status: 'completed',
      model: 'gemini-nano-banana-2.1',
      finish_reason: 'NO_IMAGE',
      steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: 'Private text reply' }] }],
      usage: { total_output_tokens: 583, total_thought_tokens: 120 },
    });
    expect(nonImageReply).toMatchObject({
      ok: false,
      costStatus: 'upper-bound',
      errorReason: 'gemini-missing-image',
      finishReason: 'NO_IMAGE',
      stepSummary: 'status=completed;model=match;steps=2(thought:1,model_output:1[text:1]);out=583;thought_tok=120',
    });
    expect(JSON.stringify(nonImageReply)).not.toContain('Private text reply');

    // Saved 0534 HTTP 200 no-image replies settle at reported usage (12,140 with text breakdown; 32,547 without)
    // and keep the upper-bound quote on malformed/missing usage or when an image part was present.
    const cleanPlatePayload: SingleCallPayload = {
      provider: 'gemini',
      model: 'gemini-nano-banana-2.1',
      prompt: paidPatchPrompt({ kind: 'remove', width: 1024, height: 1024 }),
      patchKind: 'remove',
      sourcePngBase64: 'AAAA',
      maskPngBase64: 'BBBB',
      carrierWidth: 1024,
      carrierHeight: 1024,
      ratio: '1:1',
      imageSize: '1K',
      quality: 'low',
    };
    const withTextBreakdownReply = parseGeminiPilotResponse(cleanPlatePayload, {
      status: 'completed',
      model: 'gemini-nano-banana-2.1',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Cannot edit' }] }],
      usage: {
        total_tokens: 4465,
        total_input_tokens: 3558,
        initial_input_tokens: 3558,
        total_output_tokens: 907,
        total_thought_tokens: 0,
        total_cached_tokens: 0,
        total_tool_use_tokens: 0,
        output_tokens_by_modality: [{ modality: 'text', tokens: 907 }],
      },
    });
    expect(withTextBreakdownReply).toMatchObject({
      ok: false,
      costStatus: 'actual',
      chargedMicros: 12_140,
      errorReason: 'gemini-missing-image',
    });

    const invalidEnvelope0534 = parseGeminiPilotResponse(cleanPlatePayload, {
      status: 'completed',
      model: 'gemini-nano-banana-2.1',
      usage: {
        total_tokens: 4465,
        total_input_tokens: 3558,
        initial_input_tokens: 3558,
        total_output_tokens: 907,
        total_thought_tokens: 0,
        total_cached_tokens: 0,
        total_tool_use_tokens: 0,
      },
    });
    expect(invalidEnvelope0534).toMatchObject({
      ok: false,
      costStatus: 'actual',
      chargedMicros: 32_547,
      errorReason: 'gemini-invalid-envelope',
    });

    const malformedNoImage = parseGeminiPilotResponse(cleanPlatePayload, {
      status: 'completed',
      model: 'gemini-nano-banana-2.1',
      steps: [],
      usage: { total_input_tokens: 3558, total_output_tokens: 907, total_tool_use_tokens: 1 },
    });
    expect(malformedNoImage.ok).toBe(false);
    expect(malformedNoImage.costStatus).toBe('upper-bound');
    expect(malformedNoImage.chargedMicros).toBeGreaterThan(100_000);

    const wrongMimeImageReply = parseGeminiPilotResponse(cleanPlatePayload, {
      status: 'completed',
      model: 'gemini-nano-banana-2.1',
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/webp', data: 'AAAA' }] }],
      usage: { total_input_tokens: 3558, total_output_tokens: 907, output_tokens_by_modality: [{ modality: 'text', tokens: 907 }] },
    });
    expect(wrongMimeImageReply.ok).toBe(false);
    expect(wrongMimeImageReply.costStatus).toBe('upper-bound');
    expect(wrongMimeImageReply.chargedMicros).toBe(malformedNoImage.chargedMicros);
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
      if (callNum === 2 || callNum === 3) {
        // Case 2: subprocess/transport exception on initial call and its single bounded retry -> settle both and continue.
        throw new Error('simulated-subprocess-crash');
      }
      if (callNum === 4) {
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
      if (callNum === 5) {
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
      if (callNum === 6) {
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
    const receipt = await runPilot(options, simCases, { invokeProvider, retryBackoffMs: 0 });

    // All 6 escalated cases executed despite 3 consecutive failures on cases 1-3 (with 1 bounded retry on case-2 transport error).
    expect(reservedSeenOnDiskBeforeCall).toEqual([
      'case-1-misaligned',
      'case-2-provider-throw',
      'case-2-provider-throw',
      'case-3-corrupt-jpeg',
      'case-4-shifted',
      'case-5-rescaled',
      'case-6-cropped',
    ]);
    expect(receipt.spend.earlyStopReason).toBeNull();
    expect(receipt.spend.openReservedMicros).toBe(0);
    expect(receipt.spend.settledCount).toBe(7);
    expect(receipt.executionCounters.providerRetries).toBe(1);
    expect(receipt.cases.map(c => ({ id: c.id, status: c.status, reason: c.failureReason }))).toEqual([
      { id: 'case-1-misaligned', status: 'guard-rejected', reason: 'misaligned-candidate' },
      { id: 'case-2-provider-throw', status: 'provider-failed', reason: 'provider-exception:simulated-subprocess-crash' },
      { id: 'case-3-corrupt-jpeg', status: 'guard-rejected', reason: expect.stringMatching(/^decode-failed:/u) },
      { id: 'case-4-shifted', status: 'live-ok', reason: null },
      { id: 'case-5-rescaled', status: 'live-ok', reason: null },
      { id: 'case-6-cropped', status: 'live-ok', reason: null },
      { id: 'case-7-clean-sham', status: 'skipped-clean', reason: null },
    ]);
    expect(receipt.cases[1]!.errorClass).toBe('transport');
    expect(receipt.cases[1]!.callsMade).toBe(2);
    expect(receipt.cases[1]!.retriesAttempted).toBe(1);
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

    // Verify flushed spend-ledger.jsonl on disk has reserved + settled per attempt (7 attempts with 1 retry) + 6 case outcomes = 20 lines.
    const diskLedger = (await readFile(ledgerPath, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as PilotSpendLedgerEntry);
    expect(diskLedger).toHaveLength(20);
    expect(diskLedger.filter(e => e.event === 'call-reserved')).toHaveLength(7);
    expect(diskLedger.filter(e => e.event === 'call-settled')).toHaveLength(7);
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

    // Spend cap stop: cap $0.16 allows only 1 Gemini 1K regional reservation (~$0.146), then refuses remaining.
    const capOut = join(dir, 'cap');
    let capCalls = 0;
    const capReceipt = await runPilot(
      parsePilotCliArgs(['--live', '--spend-cap', '0.16', '--provider', 'gemini', '--insertion-bank', dir, '--out', capOut]),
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

  it('routes cutout-composite-blend and surface-graphic-add through G07, saves raw provider responses, and keeps broken-rail local', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'imggen-pilot-g07-'));
    tempDirs.push(dir);
    const outDir = join(dir, 'run');

    const w = 320;
    const h = 256;

    // 1. Studio-white cutout-composite-blend case (subject + floor cover >90%, backdrop is flat white).
    const compTruth = new Uint8Array(w * h * 4);
    const compSource = new Uint8Array(w * h * 4);
    const compAuthorized = new Uint8Array(w * h);
    const compProtected = new Uint8Array(w * h);
    const compSubject = new Uint8Array(w * h);
    const compFloor = new Uint8Array(w * h);
    const compDefect = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = y * w + x;
        const p = idx * 4;
        const inSubject = x >= 60 && x < 260 && y >= 24 && y < 176;
        const inFloor = y >= 176 && y < 246;
        if (inSubject) {
          const panel = 128 + Math.round(0.14 * (x - 60) + 0.12 * (y - 24));
          const stripe = Math.abs(x - 118) <= 2 || Math.abs(x - 202) <= 2 ? -48 : 0;
          const badge = (x - 160) ** 2 + (y - 96) ** 2 <= 440 ? 52 : 0;
          const tr = Math.max(15, Math.min(245, panel + stripe + badge));
          const tg = Math.max(15, Math.min(245, panel + 8 + stripe - Math.round(badge * 0.4)));
          const tb = Math.max(15, Math.min(245, panel + 16 + stripe));
          compTruth[p] = tr;
          compTruth[p + 1] = tg;
          compTruth[p + 2] = tb;
          compTruth[p + 3] = 255;
          // Source has un-relit warm/bright EV shift (+0.35 EV).
          compSource[p] = Math.min(255, Math.round(tr * 1.24));
          compSource[p + 1] = Math.min(255, Math.round(tg * 1.16));
          compSource[p + 2] = Math.min(255, Math.round(tb * 1.05));
          compSource[p + 3] = 255;
          compSubject[idx] = 255;
          compAuthorized[idx] = 255;
          compDefect[idx] = 255;
        } else {
          compSource[p] = 248;
          compSource[p + 1] = 248;
          compSource[p + 2] = 248;
          compSource[p + 3] = 255;
          const shadow = inFloor && x >= 52 && x < 268 && y < 208
            ? Math.round(42 * Math.exp(-((y - 176) / 14)))
            : 0;
          compTruth[p] = 248 - shadow;
          compTruth[p + 1] = 248 - shadow;
          compTruth[p + 2] = 248 - shadow;
          compTruth[p + 3] = 255;
          if (inFloor) {
            compFloor[idx] = 255;
            compAuthorized[idx] = 255;
            if (shadow > 0) compDefect[idx] = 255;
          }
        }
      }
    }
    const compositeCase: PilotCase = {
      id: 'sim-cutout-composite-blend-0',
      bank: 'insertion',
      family: 'cutout-composite-blend',
      taskKind: 'add',
      isCleanSham: false,
      promptDetail: 'Ground cutout onto studio floor.',
      source: { width: w, height: h, data: compSource },
      incumbent: { width: w, height: h, data: compSource.slice() },
      truth: { width: w, height: h, data: compTruth },
      authorized: compAuthorized,
      protectedMask: compProtected,
      defectMask: compDefect,
      subjectMask: compSubject,
      floorMask: compFloor,
      nativeSourceSize: [4000, 3000],
      landmarks: [],
    };

    // 2. surface-graphic-add case with a touching protected corner and textured metal surround.
    const sgaSource = new Uint8Array(w * h * 4);
    const sgaTruth = new Uint8Array(w * h * 4);
    const sgaAuthorized = new Uint8Array(w * h);
    const sgaProtected = new Uint8Array(w * h);
    const sgaSubject = new Uint8Array(w * h);
    const sgaDefect = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = y * w + x;
        const p = idx * 4;
        const seam = Math.abs(x - 24) <= 2 || Math.abs(x - 294) <= 2 || Math.abs(y - 22) <= 2 || Math.abs(y - 236) <= 2 ? -55 : 0;
        const rivet = (x - 18) ** 2 + (y - 128) ** 2 <= 64 || (x - 302) ** 2 + (y - 128) ** 2 <= 64 ? 50 : 0;
        const r = Math.max(20, Math.min(240, 142 + Math.round(0.08 * x + 0.06 * y) + seam + rivet));
        const g = Math.max(20, Math.min(240, 146 + Math.round(0.05 * x + 0.07 * y) + seam + rivet));
        const b = Math.max(20, Math.min(240, 152 + Math.round(0.04 * x + 0.05 * y) + seam - Math.round(rivet * 0.4)));
        sgaSource[p] = sgaTruth[p] = r;
        sgaSource[p + 1] = sgaTruth[p + 1] = g;
        sgaSource[p + 2] = sgaTruth[p + 2] = b;
        sgaSource[p + 3] = sgaTruth[p + 3] = 255;

        const inBox = x >= 34 && x < 286 && y >= 34 && y < 222;
        const inProt = inBox && x < 54 && y < 64;
        if (inProt) {
          sgaProtected[idx] = 255;
          sgaSource[p] = sgaTruth[p] = 215;
          sgaSource[p + 1] = sgaTruth[p + 1] = 45;
          sgaSource[p + 2] = sgaTruth[p + 2] = 40;
          continue;
        }
        if (inBox) sgaAuthorized[idx] = 255;
        const inGraphic = x >= 110 && x < 210 && y >= 92 && y < 164;
        if (inGraphic) {
          sgaSubject[idx] = 232;
          sgaDefect[idx] = 255;
          sgaTruth[p] = 48;
          sgaTruth[p + 1] = 88;
          sgaTruth[p + 2] = 165;
        }
      }
    }
    const sgaCase: PilotCase = {
      id: 'sim-surface-graphic-add-0',
      bank: 'insertion',
      family: 'surface-graphic-add',
      taskKind: 'add',
      isCleanSham: false,
      promptDetail: 'Add a thin dark enamel plate.',
      source: { width: w, height: h, data: sgaSource },
      incumbent: { width: w, height: h, data: sgaSource.slice() },
      truth: { width: w, height: h, data: sgaTruth },
      authorized: sgaAuthorized,
      protectedMask: sgaProtected,
      defectMask: sgaDefect,
      subjectMask: sgaSubject,
      nativeSourceSize: [4000, 3000],
      landmarks: [],
    };

    // 3. broken-rail-and-junction case: must be kept local (0 paid calls, incumbent untouched).
    const brokenRailCase: PilotCase = {
      ...buildOfflineSmokeCases()[3]!,
      id: 'test-vendor-04-broken-rail-and-junction',
      bank: 'damage-repair',
      family: 'broken-rail-and-junction',
      taskKind: 'repair',
      isCleanSham: false,
    };

    expect(isG07CompositeFamily(compositeCase)).toBe(true);
    expect(isG07CompositeFamily(sgaCase)).toBe(true);
    expect(resolvePilotRegistrationTaskClass(compositeCase)).toBe('composite');
    expect(resolvePilotRegistrationTaskClass(sgaCase)).toBe('add');
    expect(shouldKeepCaseLocal(brokenRailCase)).toBe(true);

    const warpJpeg = (
      rgba: Uint8Array,
      outW: number,
      outH: number,
      shiftX: number,
      shiftY: number,
      gain: readonly [number, number, number],
    ): Buffer => {
      const out = new Uint8Array(outW * outH * 4);
      const cx = (w - 1) / 2;
      const cy = (h - 1) / 2;
      for (let ky = 0; ky < outH; ky += 1) {
        const my = ((ky + 0.5) * h) / outH - 0.5;
        for (let kx = 0; kx < outW; kx += 1) {
          const mx = ((kx + 0.5) * w) / outW - 0.5;
          const sx = Math.max(0, Math.min(w - 1, Math.round(cx + (mx - cx - shiftX))));
          const sy = Math.max(0, Math.min(h - 1, Math.round(cy + (my - cy - shiftY))));
          const src = (sy * w + sx) * 4;
          const dst = (ky * outW + kx) * 4;
          out[dst] = Math.max(0, Math.min(255, Math.round(rgba[src]! * gain[0])));
          out[dst + 1] = Math.max(0, Math.min(255, Math.round(rgba[src + 1]! * gain[1])));
          out[dst + 2] = Math.max(0, Math.min(255, Math.round(rgba[src + 2]! * gain[2])));
          out[dst + 3] = 255;
        }
      }
      return jpeg.encode({ width: outW, height: outH, data: Buffer.from(out) }, 90).data;
    };

    const providerPrompts: string[] = [];
    const sentBuffers = new Map<string, Buffer>();
    let callIdx = 0;
    const invokeProvider = async (_provider: 'gemini' | 'openai', payload: SingleCallPayload): Promise<SingleCallReply> => {
      providerPrompts.push(payload.prompt);
      callIdx += 1;
      if (callIdx === 1) {
        const buf = warpJpeg(compTruth, payload.carrierWidth, payload.carrierHeight, 7, -5, [1, 1, 1]);
        sentBuffers.set(compositeCase.id, buf);
        return { ok: true, mimeType: 'image/jpeg', imageBase64: buf.toString('base64'), chargedMicros: 45_000, costStatus: 'actual' };
      }
      const buf = warpJpeg(sgaTruth, payload.carrierWidth, payload.carrierHeight, -5, 4, [1.20, 1.16, 1.12]);
      sentBuffers.set(sgaCase.id, buf);
      return { ok: true, mimeType: 'image/jpeg', imageBase64: buf.toString('base64'), chargedMicros: 45_000, costStatus: 'actual' };
    };

    const receipt = await runPilot(
      parsePilotCliArgs(['--live', '--spend-cap', '2.00', '--provider', 'gemini', '--insertion-bank', dir, '--out', outDir]),
      [compositeCase, sgaCase, brokenRailCase],
      { invokeProvider },
    );

    // broken-rail made 0 calls; only composite + surface-graphic-add escalated.
    expect(callIdx).toBe(2);
    expect(receipt.executionCounters.escalatedCases).toBe(2);
    expect(receipt.executionCounters.localPreferredSkipped).toBe(1);
    expect(receipt.executionCounters.subjectAnchoredRegistrations).toBe(1);
    expect(receipt.executionCounters.g07Grounded).toBe(2);
    expect(receipt.executionCounters.rawResponsesSaved).toBe(2);
    expect(receipt.executionCounters.registrationRejected).toBe(0);
    expect(providerPrompts[0]).toContain('subject position, shape, and all unmasked pixels identical');

    const compRec = receipt.cases[0]!;
    expect(compRec.status).toBe('live-ok');
    expect(compRec.metrics!.g07Grounded).toBe(true);
    expect(compRec.metrics!.registration.subjectAnchored).toBe(true);
    expect(compRec.metrics!.registration.anchorCount).toBeGreaterThan(1000);
    expect(compRec.metrics!.g07Diagnostics!.interiorHfNcc).toBeGreaterThan(0.99);
    expect(compRec.metrics!.outsideAuthorizedMaxDelta).toBe(0);
    expect(compRec.metrics!.alphaDeltaMax).toBe(0);
    expect(compRec.metrics!.paidFinalMae!).toBeLessThan(compRec.metrics!.localMae!);
    expect(compRec.rawResponseFile).toBe(join(RAW_RESPONSES_DIRNAME, `${compositeCase.id}.jpg`));

    const sgaRec = receipt.cases[1]!;
    expect(sgaRec.status).toBe('live-ok');
    expect(sgaRec.metrics!.g07Grounded).toBe(true);
    expect(sgaRec.metrics!.outsideAuthorizedMaxDelta).toBe(0);
    expect(sgaRec.metrics!.alphaDeltaMax).toBe(0);
    expect(sgaRec.metrics!.paidFinalMae!).toBeLessThan(sgaRec.metrics!.localMae!);
    expect(sgaRec.rawResponseFile).toBe(join(RAW_RESPONSES_DIRNAME, `${sgaCase.id}.jpg`));

    // Verify raw provider bytes were persisted verbatim on disk with matching SHA-256 digests.
    for (const item of [compRec, sgaRec]) {
      const diskBytes = await readFile(join(outDir, item.rawResponseFile!));
      expect(diskBytes.equals(sentBuffers.get(item.id)!)).toBe(true);
      expect(createHash('sha256').update(diskBytes).digest('hex')).toBe(item.rawResponseSha256);
    }

    const railRec = receipt.cases[2]!;
    expect(railRec.status).toBe('skipped-local');
    expect(railRec.failureReason).toBe('local-preferred-family');
    expect(railRec.callsMade).toBe(0);
    expect(railRec.settledMicros).toBe(0);
    expect(railRec.outputSha256).toBe(createHash('sha256').update(brokenRailCase.incumbent.data).digest('hex'));
  });

  it('rejects worse generated candidates via truth-free selection and keeps local G06 asset routing at $0', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'imggen-pilot-sel-'));
    tempDirs.push(dir);
    const outDir = join(dir, 'out');
    const w = 256;
    const h = 256;

    const makeStripedPlate = (withPlaque: boolean, plaqueRgb: readonly [number, number, number]): Uint8Array => {
      const data = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const p = (y * w + x) * 4;
          // High-contrast vertical bars crossing top/bottom boundaries with a semi-opaque old mark so flat fill breaks flux.
          const stripe = x % 14 < 7 ? 62 : 194;
          const grain = ((x * 31 + y * 67) % 5) - 2;
          const base = stripe + grain;
          const inPlaque = withPlaque && x >= 76 && x < 180 && y >= 88 && y < 168;
          data[p] = inPlaque ? Math.round(base * 0.65 + plaqueRgb[0] * 0.35) : base;
          data[p + 1] = inPlaque ? Math.round(base * 0.65 + plaqueRgb[1] * 0.35) : base;
          data[p + 2] = inPlaque ? Math.round(base * 0.65 + plaqueRgb[2] * 0.35) : base;
          data[p + 3] = 255;
        }
      }
      return data;
    };

    // Build a simple transparent RGBA replacement graphic asset.
    const assetW = 64;
    const assetH = 32;
    const assetData = new Uint8Array(assetW * assetH * 4);
    for (let y = 4; y < assetH - 4; y += 1) {
      for (let x = 4; x < assetW - 4; x += 1) {
        const p = (y * assetW + x) * 4;
        assetData[p] = 165;
        assetData[p + 1] = 140;
        assetData[p + 2] = 64;
        assetData[p + 3] = 200;
      }
    }
    const asset = { width: assetW, height: assetH, data: assetData };
    const placementCorners = [
      { x: 84, y: 96 },
      { x: 172, y: 96 },
      { x: 172, y: 160 },
      { x: 84, y: 160 },
    ] as const;

    const authorized = new Uint8Array(w * h);
    const protectedMask = new Uint8Array(w * h);
    const defectMask = new Uint8Array(w * h);
    for (let y = 68; y < 188; y += 1) {
      for (let x = 60; x < 196; x += 1) {
        const idx = y * w + x;
        if (x < 72 && y < 80) {
          protectedMask[idx] = 255;
          continue;
        }
        authorized[idx] = 255;
        if (x >= 76 && x < 180 && y >= 88 && y < 168) defectMask[idx] = 255;
      }
    }

    // 1. Explicit-asset surface-graphic-add -> routed local via G06 at $0 (0 paid calls).
    const cleanSurface = makeStripedPlate(false, [0, 0, 0]);
    const sgaExplicit: PilotCase = {
      id: 'explicit-surface-graphic-add-0',
      bank: 'insertion',
      family: 'surface-graphic-add',
      taskKind: 'add',
      isCleanSham: false,
      promptDetail: 'Add explicit graphic locally.',
      source: { width: w, height: h, data: cleanSurface.slice() },
      incumbent: { width: w, height: h, data: cleanSurface.slice() },
      truth: null,
      authorized,
      protectedMask,
      defectMask,
      subjectMask: defectMask,
      asset,
      placementCorners,
      nativeSourceSize: [3600, 3600],
      landmarks: [],
    };
    expect(hasExplicitSurfaceAsset(sgaExplicit)).toBe(true);
    expect(isG07CompositeFamily(sgaExplicit)).toBe(false);

    // 2. Explicit-asset mark-replace on striped substrate -> escalates ONLY clean-plate prompt,
    //    rejects a live repainted blue plaque via truth-free selection, and pastes exact asset onto local plate.
    const pinkPlaqueSource = makeStripedPlate(true, [216, 158, 186]);
    const repaintedBluePlaque = makeStripedPlate(true, [74, 98, 128]);
    const markReplaceBadPlate: PilotCase = {
      id: 'explicit-mark-replace-bad-plate',
      bank: 'insertion',
      family: 'mark-replace',
      taskKind: 'replace',
      isCleanSham: false,
      promptDetail: 'Replace old mark.',
      source: { width: w, height: h, data: pinkPlaqueSource.slice() },
      incumbent: { width: w, height: h, data: pinkPlaqueSource.slice() },
      truth: null,
      authorized,
      protectedMask,
      defectMask,
      asset,
      placementCorners,
      nativeSourceSize: [3525, 3525],
      landmarks: [],
    };

    // 3. Repair case returning a genuine clean substrate -> accepted by truth-free selection.
    const repairCase = buildOfflineSmokeCases()[3]!;

    const encodeCarrier = (rgba: Uint8Array, outW: number, outH: number): string => {
      const scaled = new Uint8Array(outW * outH * 4);
      for (let ky = 0; ky < outH; ky += 1) {
        const sy = Math.min(h - 1, Math.floor(((ky + 0.5) * h) / outH));
        for (let kx = 0; kx < outW; kx += 1) {
          const sx = Math.min(w - 1, Math.floor(((kx + 0.5) * w) / outW));
          scaled.set(rgba.subarray((sy * w + sx) * 4, (sy * w + sx) * 4 + 4), (ky * outW + kx) * 4);
        }
      }
      return Buffer.from(jpeg.encode({ width: outW, height: outH, data: Buffer.from(scaled) }, 90).data).toString('base64');
    };

    const promptsSeen: string[] = [];
    const invokeProvider = async (_provider: 'gemini' | 'openai', payload: SingleCallPayload): Promise<SingleCallReply> => {
      promptsSeen.push(payload.prompt);
      const imageBase64 = promptsSeen.length === 1
        ? encodeCarrier(repaintedBluePlaque, payload.carrierWidth, payload.carrierHeight)
        : encodeCarrier(repairCase.truth!.data, payload.carrierWidth, payload.carrierHeight);
      return { ok: true, mimeType: 'image/jpeg', imageBase64, chargedMicros: 45_000, costStatus: 'actual' };
    };

    const receipt = await runPilot(
      parsePilotCliArgs(['--live', '--spend-cap', '2.00', '--provider', 'gemini', '--insertion-bank', dir, '--out', outDir]),
      [sgaExplicit, markReplaceBadPlate, repairCase],
      { invokeProvider, retryBackoffMs: 0 },
    );

    // Explicit surface-graphic-add made 0 paid calls; mark-replace requested clean-plate only.
    expect(promptsSeen).toHaveLength(2);
    expect(promptsSeen[0]).toContain('leaving the reconstructed surface blank');
    expect(receipt.executionCounters.g06LocalProjected).toBe(2);
    expect(receipt.executionCounters.selectionChecked).toBe(2);
    expect(receipt.executionCounters.selectionKeptLocal).toBe(1);
    expect(receipt.executionCounters.selectionKeptPaid).toBe(1);

    expect(receipt.cases[0]!.status).toBe('skipped-local');
    expect(receipt.cases[0]!.failureReason).toBe('g06-local-surface-graphic-add');
    expect(receipt.cases[0]!.callsMade).toBe(0);

    expect(receipt.cases[1]!.status).toBe('guard-rejected');
    expect(receipt.cases[1]!.metrics!.selectionWinner).toBe('local');
    expect(receipt.cases[1]!.metrics!.outsideAuthorizedMaxDelta).toBe(0);

    expect(receipt.cases[2]!.status).toBe('live-ok');
    expect(receipt.cases[2]!.metrics!.selectionWinner).toBe('paid');
    expect(receipt.cases[2]!.metrics!.selectionReason).toBe('paid-measurably-better');
    expect(receipt.cases[2]!.metrics!.paidFinalMae!).toBeLessThan(receipt.cases[2]!.metrics!.localMae!);
  });

  it('retries retryable provider failures once with backoff inside the spend cap and records errorClass', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'imggen-pilot-retry-'));
    tempDirs.push(dir);
    const smoke = buildOfflineSmokeCases();

    // Verify error-class classification and Gemini safety envelope parsing.
    expect(classifyProviderFailure('gemini-invalid-envelope')).toEqual({ errorClass: 'invalid-envelope', retryable: true });
    expect(classifyProviderFailure('gemini-http-503')).toEqual({ errorClass: 'server-error', retryable: true });
    expect(classifyProviderFailure('gemini-http-429', false)).toEqual({ errorClass: 'rate-limit', retryable: true });
    expect(classifyProviderFailure('gemini-http-429-quota', true)).toEqual({ errorClass: 'billing', retryable: false });
    expect(classifyProviderFailure('gemini-http-401', true)).toEqual({ errorClass: 'auth', retryable: false });
    expect(classifyProviderFailure('gemini-safety-blocked:SAFETY', false)).toEqual({ errorClass: 'content-policy', retryable: false });
    expect(classifyProviderFailure('gemini-http-400:image_safety', false)).toEqual({ errorClass: 'content-policy', retryable: false });
    const safetyReply = parseGeminiPilotResponse(
      {
        provider: 'gemini',
        model: 'gemini-nano-banana-2.1',
        prompt: 'test',
        sourcePngBase64: '',
        maskPngBase64: '',
        carrierWidth: 1024,
        carrierHeight: 1024,
        ratio: '1:1',
        imageSize: '1K',
        quality: 'high',
      },
      { promptFeedback: { blockReason: 'SAFETY' } },
    );
    expect(safetyReply.ok).toBe(false);
    expect(safetyReply.errorClass).toBe('content-policy');

    const encodeTruth = (c: PilotCase, outW: number, outH: number): string => {
      const scaled = new Uint8Array(outW * outH * 4);
      const src = c.truth!.data;
      for (let ky = 0; ky < outH; ky += 1) {
        const sy = Math.min(c.source.height - 1, Math.floor(((ky + 0.5) * c.source.height) / outH));
        for (let kx = 0; kx < outW; kx += 1) {
          const sx = Math.min(c.source.width - 1, Math.floor(((kx + 0.5) * c.source.width) / outW));
          scaled.set(src.subarray((sy * c.source.width + sx) * 4, (sy * c.source.width + sx) * 4 + 4), (ky * outW + kx) * 4);
        }
      }
      return Buffer.from(jpeg.encode({ width: outW, height: outH, data: Buffer.from(scaled) }, 90).data).toString('base64');
    };

    // Case 1: invalid-envelope on attempt 1 -> retries once after backoff -> recovers on attempt 2.
    // Case 2: auth error (401) -> non-retryable -> 1 call only, errorClass='auth'.
    const sleepCalls: number[] = [];
    let callCount = 0;
    const receipt = await runPilot(
      parsePilotCliArgs(['--live', '--spend-cap', '1.00', '--provider', 'gemini', '--insertion-bank', dir, '--out', join(dir, 'out1')]),
      [smoke[0]!, smoke[1]!],
      {
        retryBackoffMs: 250,
        sleep: async (ms: number) => { sleepCalls.push(ms); },
        invokeProvider: async (_provider, payload): Promise<SingleCallReply> => {
          callCount += 1;
          if (callCount === 1) {
            return {
              ok: false,
              chargedMicros: 45_000,
              costStatus: 'upper-bound',
              errorReason: 'gemini-invalid-envelope',
              errorClass: 'invalid-envelope',
            };
          }
          if (callCount === 2) {
            return {
              ok: true,
              mimeType: 'image/jpeg',
              imageBase64: encodeTruth(smoke[0]!, payload.carrierWidth, payload.carrierHeight),
              chargedMicros: 46_000,
              costStatus: 'actual',
            };
          }
          return {
            ok: false,
            chargedMicros: 0,
            costStatus: 'no-charge-reported',
            fatalBillingOrAuth: true,
            errorReason: 'gemini-http-401',
            errorClass: 'auth',
          };
        },
      },
    );

    expect(callCount).toBe(3);
    expect(sleepCalls).toEqual([250]);
    expect(receipt.executionCounters.providerRetries).toBe(1);
    expect(receipt.cases[0]!.status).toBe('live-ok');
    expect(receipt.cases[0]!.callsMade).toBe(2);
    expect(receipt.cases[0]!.retriesAttempted).toBe(1);
    expect(receipt.cases[0]!.attemptErrorClasses).toEqual(['invalid-envelope']);
    expect(receipt.cases[0]!.settledMicros).toBe(91_000);
    expect(receipt.cases[1]!.status).toBe('provider-failed');
    expect(receipt.cases[1]!.callsMade).toBe(1);
    expect(receipt.cases[1]!.retriesAttempted).toBe(0);
    expect(receipt.cases[1]!.errorClass).toBe('auth');

    // Tight spend cap ($0.16 -> fits 1 quote of ~$0.146, NOT a retry after $0.045 settled): retry MUST be blocked inside cap!
    let tightCalls = 0;
    const tightReceipt = await runPilot(
      parsePilotCliArgs(['--live', '--spend-cap', '0.16', '--provider', 'gemini', '--insertion-bank', dir, '--out', join(dir, 'out2')]),
      [smoke[0]!],
      {
        retryBackoffMs: 250,
        sleep: async () => {},
        invokeProvider: async (): Promise<SingleCallReply> => {
          tightCalls += 1;
          return {
            ok: false,
            chargedMicros: 45_000,
            costStatus: 'upper-bound',
            errorReason: 'gemini-invalid-envelope',
            errorClass: 'invalid-envelope',
          };
        },
      },
    );
    expect(tightCalls).toBe(1);
    expect(tightReceipt.executionCounters.providerRetries).toBe(0);
    expect(tightReceipt.cases[0]!.status).toBe('provider-failed');
    expect(tightReceipt.cases[0]!.callsMade).toBe(1);
    expect(tightReceipt.cases[0]!.retriesAttempted).toBe(0);
    expect(tightReceipt.cases[0]!.errorClass).toBe('invalid-envelope');
    expect(tightReceipt.spend.settledMicros).toBeLessThanOrEqual(tightReceipt.spend.spendCapMicros);
  });
});
