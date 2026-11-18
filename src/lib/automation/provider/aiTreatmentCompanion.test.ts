import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AiTreatmentCapabilityGapError,
  AiTreatmentCompanionFailureError,
  getAiTreatmentCompanionStatus,
  isAiTreatmentCapabilityGapError,
  LOCAL_AI_COMPANION_NONCE_HEADER,
  parseAiTreatmentCompanionPlanRequest,
  requestAiTreatmentCompanionPlan,
  parseAiTreatmentNdjsonPlan,
  prepareAiTreatmentCompanionImage,
  type AiTreatmentCompanionPlanRequest,
} from './aiTreatmentCompanion';
import {
  AI_TREATMENT_MAX_PROJECT_REF_CHARS,
  AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS,
  AI_TREATMENT_MAX_SELECTED_PROJECT_REFS,
  createAiTreatmentPlanArtifact,
} from '@/lib/automation/project/aiTreatmentPlan';
import { resolveGeminiPlanningProfile } from './providerDefaults';

const image = 'data:image/png;base64,AA==';
const request: AiTreatmentCompanionPlanRequest = {
  allowRemoteContent: true, goal: 'Keep the series tactile and reduce haze.', images: [{ dataUrl: image, gridApplied: true, height: 1, role: 'before', width: 1 }, { dataUrl: image, gridApplied: true, height: 1, role: 'desired-after', width: 1 }], mode: 'teach-by-example',
  project: { id: 'project-1', updatedAt: 42 }, selectedProjectRefIds: ['document-a'], version: 1,
};

function ndjsonResponse(chunks: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({ start(controller) { chunks.forEach((chunk) => controller.enqueue(new TextEncoder().encode(chunk))); controller.close(); } });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } });
}

function imagePreparationDocument(width = 1600, height = 1000, canvasSizes: Array<{ height: number; width: number }> = []): Document {
  return {
    createElement(tag: string) {
      if (tag === 'img') {
        const element: { naturalHeight: number; naturalWidth: number; onerror: (() => void) | null; onload: (() => void) | null; src: string } = {
          naturalHeight: height, naturalWidth: width, onerror: null, onload: null,
          set src(_value: string) { queueMicrotask(() => this.onload?.()); },
        };
        return element;
      }
      const canvas = {
        getContext: () => ({ drawImage: () => undefined }),
        height: 0,
        toDataURL: () => image,
        width: 0,
      };
      canvasSizes.push(canvas);
      return canvas;
    },
  } as unknown as Document;
}

describe('AI treatment local companion contract', () => {
  afterEach(() => vi.useRealTimers());

  it.each([undefined, false])('does not dispatch when consent is %s', async (allowRemoteContent) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(requestAiTreatmentCompanionPlan({ ...request, allowRemoteContent } as never, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher,
      locationRef: { origin: 'http://127.0.0.1:5173' },
    })).rejects.toThrow(/explicit allowRemoteContent consent/u);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not dispatch without a dev-server nonce even with consent', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(requestAiTreatmentCompanionPlan(request, {
      documentRef: { querySelector: () => null } as never,
      fetcher,
      locationRef: { origin: 'http://127.0.0.1:5173' },
    })).rejects.toThrow('Local AI companion is not enabled');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('parses a terminally validated activity and final plan without a trailing newline', async () => {
    const seen: string[] = [];
    const value = await parseAiTreatmentNdjsonPlan(ndjsonResponse(['{"type":"activity","activity":{"stage":"plan-validated","round":1,', '"maxRounds":2}}\n{"type":"plan","plan":{"ok":true}}']), (activity) => seen.push(activity.stage));
    expect(seen).toEqual(['plan-validated']); expect(value).toEqual({ plan: { ok: true }, type: 'plan' });
  });
  it('rejects a plan when validation is not the immediately preceding lifecycle activity', async () => {
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse([
      '{"type":"activity","activity":{"stage":"plan-validated","round":1,"maxRounds":2}}\n',
      '{"type":"activity","activity":{"stage":"correction","round":1,"maxRounds":2}}\n',
      '{"type":"plan","plan":{"ok":true}}\n',
    ]))).resolves.toBeNull();
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse([
      '{"type":"activity","activity":{"stage":"request-sent","round":1,"maxRounds":2}}\n',
      '{"type":"plan","plan":{"ok":true}}\n',
    ]))).resolves.toBeNull();
  });
  it('rejects malformed, unknown, duplicate-terminal, oversized, and over-count NDJSON envelopes', async () => {
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse(['nope\n']))).resolves.toBeNull();
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse(['{"type":"unknown"}\n']))).resolves.toBeNull();
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse(['{"type":"plan","plan":{}}\n{"type":"error"}\n']))).resolves.toBeNull();
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse(['{"type":"activity","activity":{"stage":"request-sent","round":1,"maxRounds":1},"padding":"' + 'x'.repeat(5000) + '"}\n']))).resolves.toBeNull();
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse(['{"type":"plan","plan":"' + 'x'.repeat(1024 * 1024) + '"}\n']))).resolves.toBeNull();
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse(Array.from({ length: 33 }, () => '{"type":"activity","activity":{"stage":"request-sent","round":1,"maxRounds":1}}\n')))).resolves.toBeNull();
  });
  it('preserves safe NDJSON terminal failure codes without accepting raw messages', async () => {
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse(['{"type":"error","code":"rate-limited"}\n']))).resolves.toEqual({ code: 'rate-limited', type: 'error' });
    await expect(parseAiTreatmentNdjsonPlan(ndjsonResponse(['{"type":"error","code":"provider said: image bytes"}\n']))).resolves.toBeNull();
  });
  it('marks no provider transfer only for the exact JSON gate proof', async () => {
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    const failure = async (body: unknown, status = 429, contentType = 'application/json') => {
      try {
        await requestAiTreatmentCompanionPlan(request, {
          documentRef, fetcher: async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': contentType } }), locationRef,
        });
      } catch (error) { return error as AiTreatmentCompanionFailureError; }
      throw new Error('Expected local planning failure.');
    };
    await expect(failure({ code: 'busy', providerDispatch: 'not-started', ready: true })).resolves.toMatchObject({ code: 'busy', phase: 'pre-provider', transfer: 'provider-not-contacted' });
    for (const body of [
      { code: 'busy' }, { code: 'rate-limited' }, { code: 'busy', providerDispatch: 'not-started', ready: false }, { code: 'rate-limited', providerDispatch: 'started', ready: true }, { code: 'provider-unavailable', providerDispatch: 'not-started', ready: true },
      { code: 'rate-limited', providerDispatch: 'not-started ' },
    ]) await expect(failure(body)).resolves.toMatchObject({ phase: 'provider-or-transport', transfer: 'sent-or-may-have-been-sent' });
    await expect(failure({ type: 'error', code: 'busy', providerDispatch: 'not-started' }, 200, 'application/x-ndjson')).resolves.toMatchObject({ phase: 'provider-or-transport', transfer: 'sent-or-may-have-been-sent' });
  });

  it('retains the legacy treatment error API and never carries wire secrets', () => {
    const failure = new AiTreatmentCompanionFailureError('rate-limited');
    expect(failure).toBeInstanceOf(AiTreatmentCompanionFailureError);
    expect(failure).toMatchObject({ code: 'rate-limited', transfer: 'sent-or-may-have-been-sent' });
    expect(JSON.stringify(failure)).not.toMatch(/private goal|data:image|provider body|endpoint/i);
    const ForgedLegacyError = AiTreatmentCompanionFailureError as unknown as new (code: 'timeout', transfer: 'provider-not-contacted') => AiTreatmentCompanionFailureError;
    expect(new ForgedLegacyError('timeout', 'provider-not-contacted')).toMatchObject({
      phase: 'provider-or-transport', transfer: 'sent-or-may-have-been-sent',
    });
  });
  it('accepts a bounded, consented role-tagged planning request', () => {
    expect(parseAiTreatmentCompanionPlanRequest(request)).toMatchObject({ errors: [], request: { images: expect.arrayContaining([expect.objectContaining({ role: 'before' })]), planningProfile: 'fast', project: { id: 'project-1' } } });
  });

  it('fails closed before a treatment request can carry a bearer token goal', async () => {
    const goal = 'Use Bearer abcdefghijklmnopqrstuvwxyz.1234567890 for this campaign';
    const parsed = parseAiTreatmentCompanionPlanRequest({ ...request, goal });
    expect(parsed.request).toBeNull();
    expect(parsed.errors).toEqual(['Planning goals cannot include credentials or access tokens.']);
    expect(parsed.errors.join(' ')).not.toContain(goal);
    const fetcher = vi.fn();
    await expect(requestAiTreatmentCompanionPlan({ ...request, goal }, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' },
    })).rejects.toThrow('Planning goals cannot include credentials or access tokens.');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects accessor/prototype requests and skips payload screening above the goal cap', () => {
    const getter = Object.defineProperty({ ...request }, 'goal', { enumerable: true, get: () => 'Bearer abcdefghijklmnopqrstuvwxyz.1234567890' });
    expect(parseAiTreatmentCompanionPlanRequest(getter).errors).toEqual(['Local AI planner request must be a plain data object.']);
    expect(parseAiTreatmentCompanionPlanRequest(Object.assign(Object.create({ goal: request.goal }), request)).request).toBeNull();
    const oversized = parseAiTreatmentCompanionPlanRequest({ ...request, goal: 'A'.repeat(12_001) + '\u202E' });
    expect(oversized.errors).toEqual(['goal must be at most 12000 characters.']);
  });

  it('never dispatches expanded unsafe credential and payload syntaxes', async () => {
    const fetcher = vi.fn();
    for (const goal of [
      'Bearer\u2028abcdefghijklmnopqrstuvwxyz.1234567890', 'xapp-123456789012345678901234',
      'aws_secret_access_key = abcdefghijklmnopqrstuvwxyz', 'data:;base64,SGVsbG8=', 'base64 = SGVsbG8=', 'base64 = SGVsbG8_', 'base64 = ABCDE FGHIJ KLMNO PQRST UVWXY Z0123 45678 9+/==', 'payload = ' + Array.from({ length: 6 }, () => 'A'.repeat(75)).join('\n'), 'A'.repeat(192) + ' ' + 'A'.repeat(192), 'payload: ABCDE FGHIJ KLMNO PQRST UVWXY Z0123 45678 9+/==', 'iVBO Rw0K GgoA AAAN SUhE UgAA AAE=',
    ]) {
      await expect(requestAiTreatmentCompanionPlan({ ...request, goal }, {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' },
      })).rejects.toThrow(/Planning goals cannot include/);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('accepts normal long URLs and paths without dispatching until a caller requests a plan', () => {
    const goal = 'Use https://example.test/' + 'a'.repeat(512) + ' with /assets/' + 'a'.repeat(512) + '.jpg';
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, goal }).request?.goal).toBe(goal);
  });

  it('canonicalizes selected refs before enforcing bounded uniqueness', () => {
    const normalized = parseAiTreatmentCompanionPlanRequest({
      ...request,
      selectedProjectRefIds: [' document-a ', 'document-b '],
    });
    expect(normalized).toMatchObject({ errors: [], request: { selectedProjectRefIds: ['document-a', 'document-b'] } });
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, selectedProjectRefIds: [' document-a ', 'document-a'] }).request).toBeNull();
  });

  it('bounds project and selected-ref metadata without changing image limits', () => {
    const maxRef = 'ref-'.repeat(AI_TREATMENT_MAX_PROJECT_REF_CHARS / 4);
    const maxRefs = Array.from({ length: AI_TREATMENT_MAX_SELECTED_PROJECT_REFS }, (_, index) => 'ref-' + index.toString());
    const maxBatch = parseAiTreatmentCompanionPlanRequest({ ...request, project: { ...request.project, id: maxRef }, selectedProjectRefIds: maxRefs });
    expect(maxBatch.errors).toEqual([]);
    expect(maxBatch.request?.project.id).toBe(maxRef);
    expect(maxBatch.request?.selectedProjectRefIds).toEqual(maxRefs);
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, project: { ...request.project, id: maxRef + 'x' } }).request).toBeNull();
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, selectedProjectRefIds: [maxRef + 'x'] }).request).toBeNull();
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, selectedProjectRefIds: Array.from({ length: AI_TREATMENT_MAX_SELECTED_PROJECT_REFS + 1 }, (_, index) => 'ref-' + index.toString()) }).request).toBeNull();
    const aggregate = Array.from({ length: 512 }, (_, index) => ('r' + index.toString().padStart(3, '0') + '-').repeat(103).slice(0, 512));
    expect(aggregate.join('').length).toBe(AI_TREATMENT_MAX_SELECTED_PROJECT_REF_CHARS);
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, selectedProjectRefIds: aggregate }).request).toMatchObject({ selectedProjectRefIds: aggregate });
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, selectedProjectRefIds: [...aggregate, 'extra'] }).request).toBeNull();
  });

  it('accepts only closed planning profiles and preserves the fast default', () => {
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, planningProfile: 'reasoning' })).toMatchObject({ errors: [], request: { planningProfile: 'reasoning' } });
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, planningProfile: 'gemini-3.6-flash' }).request).toBeNull();
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, planningProfile: 'creative' }).request).toBeNull();
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, planningProfile: 'auto' }).request).toBeNull();
    expect(resolveGeminiPlanningProfile('fast')).toMatchObject({ maxOutputTokens: 2048, maxRounds: 3, model: 'gemini-4-carbon', thinkingLevel: 'low' });
    expect(resolveGeminiPlanningProfile('reasoning')).toMatchObject({ maxOutputTokens: 8192, maxRounds: 6, model: 'gemini-4-carbon', thinkingLevel: 'medium' });
    expect(resolveGeminiPlanningProfile(undefined)).toMatchObject({ maxOutputTokens: 2048, maxRounds: 3, model: 'gemini-4-carbon', thinkingLevel: 'low' });
  });

  it('fails closed for absent consent, invalid examples, oversized aggregate images, and unsupported data', async () => {
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, allowRemoteContent: false }).request).toBeNull();
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, images: [{ dataUrl: image, role: 'before' }] }).request).toBeNull();
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, mode: 'describe-goal', goal: '   ', images: [] }).request).toBeNull();
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, images: Array.from({ length: 2 }, () => ({ dataUrl: image.repeat(600_000), role: 'before' })) }).request).toBeNull();
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, images: [{ dataUrl: 'https://example.com/image.png', role: 'before' }] }).request).toBeNull();
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, apiKey: 'never' }).request).toBeNull();
    await expect(prepareAiTreatmentCompanionImage({ dataUrl: image, documentRef: undefined, role: 'target' })).resolves.toBeNull();
  });

  it('uses the dev-injected nonce and same-origin endpoint without surfacing a provider response', async () => {
    const calls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      calls.push({ input, init });
      const body = calls.length === 1
        ? {
          model: 'Gemini Flash',
          planningProfiles: {
            fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
            reasoning: { model: 'gemini-3.6-flash', thinkingLevel: 'medium' },
          },
          provider: 'Gemini', ready: true, regionSuggestionsReady: true,
        }
        : { plan: createAiTreatmentPlanArtifact({ createdAt: '2026-07-27T12:00:00.000Z', goal: request.goal, modelLabel: 'Gemini Flash', providerLabel: 'Gemini', projectId: 'project-1', projectUpdatedAt: 42, recipeSnapshot: { id: 'denoise', name: 'Denoise', description: 'Denoise.', loop: 'product-cleanup', tags: [], steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } }] }, selectedProjectRefIds: ['document-a'], toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'gimpshop.apply_recipe' }] }) };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    await expect(getAiTreatmentCompanionStatus({ documentRef, fetcher, locationRef })).resolves.toEqual({
      model: 'Gemini Flash',
      planningProfiles: {
        fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
        reasoning: { model: 'gemini-3.6-flash', thinkingLevel: 'medium' },
      },
      provider: 'Gemini', ready: true, regionSuggestionsReady: true,
    });
    await expect(requestAiTreatmentCompanionPlan(request, { documentRef, fetcher, locationRef })).resolves.toMatchObject({ artifactKind: 'gimpshop-ai-treatment-plan', recipeSnapshot: { id: 'denoise' } });
    expect(String(calls[0]?.input)).toBe('http://127.0.0.1:5173/__gimpshop/local-ai/status');
    expect((calls[1]?.init?.headers as Record<string, string>)[LOCAL_AI_COMPANION_NONCE_HEADER]).toBe('nonce-1');
    expect(calls[1]?.init?.credentials).toBe('same-origin');
    expect(JSON.parse(String(calls[1]?.init?.body))).toMatchObject({
      images: request.images.map((entry) => ({
        dataUrl: entry.dataUrl,
        gridApplied: true,
        height: entry.height,
        role: entry.role,
        width: entry.width,
      })),
    });
  });

  it('drops malformed planning and region-suggestion metadata from the safe browser status', async () => {
    const fetcher: typeof fetch = async () => new Response(JSON.stringify({
      planningProfiles: { fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'high' } }, ready: true, regionSuggestionsReady: 'true',
    }));
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    await expect(getAiTreatmentCompanionStatus({ documentRef, fetcher, locationRef })).resolves.toEqual({ ready: true });
  });

  it('keeps each independently valid closed profile while omitting unavailable or malformed roles', async () => {
    const fetcher: typeof fetch = async () => new Response(JSON.stringify({
      planningProfiles: { fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' }, unknown: { model: 'raw', thinkingLevel: 'minimal' } }, ready: true,
    }));
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    await expect(getAiTreatmentCompanionStatus({ documentRef, fetcher, locationRef })).resolves.toEqual({
      planningProfiles: { fast: { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' } }, ready: true,
    });
  });

  it('maps a local planner capability gap to a structured replay-safety error', async () => {
    const fetcher: typeof fetch = async () => new Response(JSON.stringify({ code: 'capability-gap', ready: true }), { status: 422, headers: { 'Content-Type': 'application/json' } });
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    await expect(requestAiTreatmentCompanionPlan(request, { documentRef, fetcher, locationRef }))
      .rejects.toBeInstanceOf(AiTreatmentCapabilityGapError);
    try {
      await requestAiTreatmentCompanionPlan(request, { documentRef, fetcher, locationRef });
    } catch (error) {
      expect(isAiTreatmentCapabilityGapError(error)).toBe(true);
      expect((error as AiTreatmentCapabilityGapError).code).toBe('capability-gap');
      expect(error).not.toHaveProperty('providerMessage');
    }
  });

  it('bounds stalled browser companion calls and returns only safe failures', async () => {
    vi.useFakeTimers();
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    const stalledFetcher: typeof fetch = async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('request was aborted', 'AbortError')), { once: true });
    });

    const status = getAiTreatmentCompanionStatus({ documentRef, fetcher: stalledFetcher, locationRef, timeoutMs: 10 });
    const plan = requestAiTreatmentCompanionPlan(request, { documentRef, fetcher: stalledFetcher, locationRef, timeoutMs: 10 });
    const planFailure = expect(plan).rejects.toThrow('Local AI planning timed out.');
    await vi.advanceTimersByTimeAsync(10);

    await expect(status).resolves.toEqual({ ready: false });
    await planFailure;
  });

  it('maps a stalled NDJSON body after safe activity to the typed timeout failure', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const activities: string[] = [];
    let activityObserved: () => void = () => undefined;
    const activityReady = new Promise<void>((resolve) => { activityObserved = resolve; });
    const stream = new ReadableStream<Uint8Array>({
      cancel,
      start(controller) {
        controller.enqueue(new TextEncoder().encode(
          '{"type":"activity","activity":{"stage":"request-sent","round":1,"maxRounds":2}}\n',
        ));
      },
    });
    const fetcher: typeof fetch = async () => new Response(stream, {
      headers: { 'Content-Type': 'application/x-ndjson' },
    });
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    const plan = requestAiTreatmentCompanionPlan(request, {
      documentRef,
      fetcher,
      locationRef,
      onActivity: (activity) => { activities.push(activity.stage); activityObserved(); },
      timeoutMs: 10,
    });

    await activityReady;
    const failure = expect(plan).rejects.toMatchObject({
      code: 'timeout',
      message: 'Local AI planning timed out. Try again.',
    });
    await vi.advanceTimersByTimeAsync(10);

    await failure;
    expect(activities).toEqual(['request-sent']);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('maps safe HTTP and NDJSON terminal codes to actionable browser errors', async () => {
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    const rateLimited: typeof fetch = async () => new Response(JSON.stringify({ code: 'rate-limited', providerMessage: 'do not expose' }), { status: 429, headers: { 'Content-Type': 'application/json' } });
    await expect(requestAiTreatmentCompanionPlan(request, { documentRef, fetcher: rateLimited, locationRef }))
      .rejects.toMatchObject({ code: 'rate-limited', message: 'Local AI planning is temporarily rate-limited. Try again shortly.' });
    const invalidStream: typeof fetch = async () => ndjsonResponse(['{"type":"error","code":"invalid-plan"}\n']);
    await expect(requestAiTreatmentCompanionPlan(request, { documentRef, fetcher: invalidStream, locationRef }))
      .rejects.toMatchObject({ code: 'invalid-plan', message: 'Local AI returned a plan that is not safe to replay.' });
    const malformedStream: typeof fetch = async () => ndjsonResponse(['{"type":"error","message":"raw provider body"}\n']);
    await expect(requestAiTreatmentCompanionPlan(request, { documentRef, fetcher: malformedStream, locationRef }))
      .rejects.toBeInstanceOf(AiTreatmentCompanionFailureError);
    try {
      await requestAiTreatmentCompanionPlan(request, { documentRef, fetcher: malformedStream, locationRef });
    } catch (error) {
      expect(error).toMatchObject({ code: 'malformed-ndjson', message: 'Local AI returned an incomplete planning response. Try again.' });
      expect(error).not.toHaveProperty('providerMessage');
    }
  });

  it('stops waiting for a plan when the browser aborts and leaves the transport signal aborted', async () => {
    const controller = new AbortController();
    let transportSignal: AbortSignal | undefined;
    const stalledFetcher: typeof fetch = async (_input, init) => new Promise<Response>((_resolve) => {
      transportSignal = init?.signal ?? undefined;
    });
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    const plan = requestAiTreatmentCompanionPlan(request, { documentRef, fetcher: stalledFetcher, locationRef, signal: controller.signal });

    await Promise.resolve();
    controller.abort(new DOMException('Planning was canceled.', 'AbortError'));

    await expect(plan).rejects.toThrow('Planning was canceled.');
    expect(transportSignal?.aborted).toBe(true);
  });

  it('aborts after NDJSON headers, cancels the reader, and ignores late activity', async () => {
    const controller = new AbortController();
    const activities: string[] = [];
    let enqueueLate: (value: Uint8Array) => void = () => undefined;
    let activityObserved: () => void = () => undefined;
    const activityReady = new Promise<void>((resolve) => { activityObserved = resolve; });
    const stream = new ReadableStream<Uint8Array>({
      cancel: vi.fn(),
      start(innerController) {
        enqueueLate = (value) => innerController.enqueue(value);
        innerController.enqueue(new TextEncoder().encode(
          '{"type":"activity","activity":{"stage":"request-sent","round":1,"maxRounds":2}}\n',
        ));
      },
    });
    const fetcher: typeof fetch = async () => new Response(stream, {
      headers: { 'Content-Type': 'application/x-ndjson' },
    });
    const documentRef = { querySelector: () => ({ getAttribute: () => 'nonce-1' }) } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' } as Location;
    const plan = requestAiTreatmentCompanionPlan(request, {
      documentRef,
      fetcher,
      locationRef,
      onActivity: (activity) => {
        activities.push(activity.stage);
        activityObserved();
      },
      signal: controller.signal,
    });

    await activityReady;
    controller.abort(new DOMException('Planning was canceled.', 'AbortError'));
    try {
      enqueueLate(new TextEncoder().encode(
        '{"type":"activity","activity":{"stage":"provider-response","round":1,"maxRounds":2}}\n',
      ));
    } catch {
      // Reader cancellation closes the stream before a late server chunk can arrive.
    }

    await expect(plan).rejects.toThrow('Planning was canceled.');
    expect(activities).toEqual(['request-sent']);
  });

  it('retries a noisy oversized image at a smaller safe annotated resolution until it fits the six-image budget', async () => {
    const attemptedSizes: Array<{ height: number; width: number }> = [];
    const prepared = await prepareAiTreatmentCompanionImage({
      annotator: async ({ height, width }) => {
        attemptedSizes.push({ height, width });
        const bytes = width > 600 ? 180_000 : 150_000;
        return { dataUrl: 'data:image/jpeg;base64,' + 'a'.repeat(bytes), visionGrid: { cells: [], columns: 6, coordinateSystem: 'normalized-planning-image-v1', height, rows: 6, width } };
      },
      dataUrl: image,
      documentRef: imagePreparationDocument(),
      maxEdge: 768,
      role: 'before',
    });
    expect(attemptedSizes).toContainEqual({ height: 480, width: 768 });
    expect(attemptedSizes.every((size) => Math.min(size.width, size.height) >= 288)).toBe(true);
    expect(prepared).toMatchObject({ gridApplied: true, height: 374, width: 599 });
    expect(prepared?.dataUrl.length).toBeLessThan(166_000);
  });

  it('upscales an intact 160 by 100 preview to a deterministic 461 by 288 grid derivative', async () => {
    const canvasSizes: Array<{ height: number; width: number }> = [];
    const annotatedSizes: Array<{ height: number; width: number }> = [];
    const prepared = await prepareAiTreatmentCompanionImage({
      annotator: async ({ height, width }) => {
        annotatedSizes.push({ height, width });
        return { dataUrl: image, visionGrid: { cells: [], columns: 6, coordinateSystem: 'normalized-planning-image-v1', height, rows: 6, width } };
      },
      dataUrl: image,
      documentRef: imagePreparationDocument(160, 100, canvasSizes),
      role: 'target',
    });

    expect(canvasSizes.map(({ height, width }) => ({ height, width }))).toEqual([{ height: 288, width: 461 }]);
    expect(annotatedSizes).toEqual([{ height: 288, width: 461 }]);
    expect(prepared).toMatchObject({ gridApplied: true, height: 288, width: 461 });
  });

  it('keeps a threshold-size preview at the 48-pixel per-cell floor without upscaling', async () => {
    const canvasSizes: Array<{ height: number; width: number }> = [];
    const prepared = await prepareAiTreatmentCompanionImage({
      annotator: async ({ height, width }) => ({ dataUrl: image, visionGrid: { cells: [], columns: 6, coordinateSystem: 'normalized-planning-image-v1', height, rows: 6, width } }),
      dataUrl: image,
      documentRef: imagePreparationDocument(288, 288, canvasSizes),
      role: 'before',
    });

    expect(canvasSizes.map(({ height, width }) => ({ height, width }))).toEqual([{ height: 288, width: 288 }]);
    expect(prepared).toMatchObject({ height: 288, width: 288 });
  });

  it('fails closed when the required grid resolution exceeds maxEdge or every safe encoding is over budget', async () => {
    const tooSmall = await prepareAiTreatmentCompanionImage({
      dataUrl: image,
      documentRef: imagePreparationDocument(160, 100),
      maxEdge: 460,
      role: 'target',
    });
    const attemptedSizes: Array<{ height: number; width: number }> = [];
    const oversized = await prepareAiTreatmentCompanionImage({
      annotator: async ({ height, width }) => {
        attemptedSizes.push({ height, width });
        return { dataUrl: 'data:image/jpeg;base64,' + 'a'.repeat(170_000), visionGrid: { cells: [], columns: 6, coordinateSystem: 'normalized-planning-image-v1', height, rows: 6, width } };
      },
      dataUrl: image,
      documentRef: imagePreparationDocument(160, 100),
      role: 'target',
    });

    expect(tooSmall).toBeNull();
    expect(oversized).toBeNull();
    expect(attemptedSizes).toEqual([{ height: 288, width: 461 }, { height: 288, width: 461 }, { height: 288, width: 461 }]);
  });

  it('keeps six final grid derivatives within the aggregate request budget and preserves grid boundaries', async () => {
    const prepared = await Promise.all(Array.from({ length: 6 }, (_, index) => prepareAiTreatmentCompanionImage({
      annotator: async ({ height, width }) => ({
        dataUrl: 'data:image/jpeg;base64,' + 'a'.repeat(165_000),
        visionGrid: { cells: [], columns: 6, coordinateSystem: 'normalized-planning-image-v1', height, rows: 6, width },
      }),
      dataUrl: image,
      documentRef: imagePreparationDocument(160, 100),
      role: index === 0 ? 'before' : index === 1 ? 'desired-after' : 'reference',
    })));
    const images = prepared.filter((item): item is NonNullable<typeof item> => item !== null);

    expect(images).toHaveLength(6);
    expect(images.every((item) => item.width === 461 && item.height === 288)).toBe(true);
    expect(images.reduce((total, item) => total + item.dataUrl.length, 0)).toBeLessThanOrEqual(1_000_000);
    expect(parseAiTreatmentCompanionPlanRequest({ ...request, images })).toMatchObject({
      errors: [],
      request: { images: expect.arrayContaining([expect.objectContaining({ gridApplied: true, height: 288, width: 461 })]) },
    });
  });

  it('never returns an image when the grid annotator cannot produce a bounded encoded grid', async () => {
    await expect(prepareAiTreatmentCompanionImage({
      annotator: async () => null,
      dataUrl: image,
      documentRef: imagePreparationDocument(),
      role: 'target',
    })).resolves.toBeNull();
  });
});
