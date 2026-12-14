// rec-webmodel: the web Ask-a-model route sends through the person's own stored browser key, by the existing
// browser responder, and only when called (the recorded compile calls it after the person's Send).
import { afterEach, expect, it, vi } from 'vitest';

const state = { available: true, keys: { openai: 'test-key' } as Record<string, string | null>, stored: ['openai'] as string[] };
vi.mock('./agentBrowserProviderTurn', async (original) => ({
  ...(await original<object>()),
  agentBrowserProviderTurnAvailable: () => state.available,
}));
vi.mock('@/lib/library/providerKeyStore', () => ({
  getProviderKey: async (provider: string) => state.keys[provider] ?? null,
  listStoredProviders: async () => [...state.stored],
}));

import { recordedWebAiV1, recordedWebSourcesV1, RECORDED_WEB_SOURCE_PREFIX_V1 } from './recordedBrowserProviderTurn';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';
import { sampleRecordedAutomationJson } from '@/lib/automation/recorded/recordedAutomationFixtures';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { packRecordedCompileRequestV1 } from '@/lib/automation/recorded/recordedContextPacket';
import { compileUndecidedStepsWithModelV1, mintRecordedCompileGrantV1 } from '@/lib/automation/recorded/recordedModelCompile';
import {
  DESKTOP_CLI_CLIENT_DEADLINE_GRACE_MS_V1,
  DESKTOP_CLI_PROVIDER_GRANT_V1,
  mintDesktopCliProviderGrantV1,
  runDesktopCliProviderTurnV1,
  settlingDesktopCliAiV1,
} from './desktopCliProviderTurn';

afterEach(() => { state.available = true; state.keys = { openai: 'test-key' }; state.stored = ['openai']; });

function okResponse(text: string): Response {
  return new Response(JSON.stringify({
    id: 'r', object: 'response', status: 'completed',
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

it('lists one web source per stored key, none without the capability', async () => {
  const sources = await recordedWebSourcesV1();
  expect(sources.map((source) => source.id)).toEqual([RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai']);
  expect(sources[0]!.billing).toBe('own-account');
  expect(sources[0]!.label).toMatch(/your own key/u);
  state.available = false;
  expect(await recordedWebSourcesV1()).toEqual([]);
});

it('sends the exact prompt text once and returns the reply text; no picture unless given', async () => {
  const bodies: string[] = [];
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => { bodies.push(String(init?.body)); return okResponse('{"answers":[]}'); });
  const ai = recordedWebAiV1({ fetcher: fetcher as unknown as typeof fetch });
  const reply = await ai.run({ runId: 'a'.repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'EXACT PROMPT', timeoutMs: 5000 });
  expect(reply).toEqual({ ok: true, value: { text: '{"answers":[]}' } });
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(bodies[0]).toContain('EXACT PROMPT');
  expect(bodies[0]).not.toContain('input_image');
  expect(bodies[0]).not.toContain('test-key');
});

it('attaches the one picture as a JPEG data URL only when passed', async () => {
  const bodies: string[] = [];
  const fetcher = async (_url: RequestInfo | URL, init?: RequestInit) => { bodies.push(String(init?.body)); return okResponse('{}'); };
  const ai = recordedWebAiV1({ fetcher: fetcher as typeof fetch });
  await ai.run({ runId: 'b'.repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 5000, images: [new Uint8Array([0xff, 0xd8, 1])] });
  expect(bodies[0]).toContain('data:image/jpeg;base64,');
});

it('fails closed without a key, for an unknown source, or without the capability: nothing is fetched', async () => {
  const fetcher = vi.fn(async () => okResponse('{}'));
  const ai = recordedWebAiV1({ fetcher: fetcher as unknown as typeof fetch });
  state.keys = { openai: null };
  expect((await ai.run({ runId: 'c'.repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 5000 })).ok).toBe(false);
  state.keys = { openai: 'k' };
  expect((await ai.run({ runId: 'c'.repeat(32), id: 'claude', prompt: 'p', timeoutMs: 5000 })).ok).toBe(false);
  state.available = false;
  expect((await ai.run({ runId: 'c'.repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 5000 })).ok).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});

it('cancel stops a turn in flight', async () => {
  const fetcher = (_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  const ai = recordedWebAiV1({ fetcher: fetcher as typeof fetch });
  const runId = 'd'.repeat(32);
  const pending = ai.run({ runId, id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 5000 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await ai.cancel({ runId });
  expect(await pending).toEqual({ ok: false, code: 'cancelled' });
});

// rec-askstuck (audit finding 2): a provider read or `ai.run` that never settles must not leave "Stop waiting" and
// the deadline doing nothing. Every adapter here is a fake that hangs; nothing is sent anywhere.
const stalledBody = (): Response => ({
  ok: true, status: 200, statusText: 'OK', headers: new Headers({ 'content-type': 'application/json' }),
  json: () => new Promise(() => undefined), text: () => new Promise(() => undefined),
}) as unknown as Response;
const within = <T,>(promise: Promise<T>, ms: number) => Promise.race([
  promise.then((value) => ({ settled: true as const, value })),
  new Promise<{ settled: false }>((resolve) => setTimeout(() => resolve({ settled: false }), ms)),
]);

it('a stalled reply body still ends at the deadline, as a timeout', async () => {
  const ai = recordedWebAiV1({ fetcher: (async () => stalledBody()) as typeof fetch });
  const outcome = await within(ai.run({ runId: 'e'.repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 30 }), 300);
  expect(outcome).toEqual({ settled: true, value: { ok: false, code: 'timeout' } });
});

it('a stalled reply body still ends at once on cancel, as cancelled', async () => {
  let fetched = 0;
  const ai = recordedWebAiV1({ fetcher: (async () => { fetched += 1; return stalledBody(); }) as typeof fetch });
  const runId = 'f'.repeat(32);
  const pending = ai.run({ runId, id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 60_000 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(fetched).toBe(1);
  await ai.cancel({ runId });
  expect(await within(pending, 300)).toEqual({ settled: true, value: { ok: false, code: 'cancelled' } });
});

function hangingAi() {
  const runs: string[] = [];
  const cancels: string[] = [];
  const late: Array<(reply: Awaited<ReturnType<PlatformAiSection['run']>>) => void> = [];
  const ai: Pick<PlatformAiSection, 'run' | 'cancel'> = {
    // Never settles, even after cancel: a wedged CLI or a lost cancel.
    run: (request) => { runs.push(request.runId); return new Promise((resolve) => { late.push(resolve); }); },
    cancel: async (request) => { cancels.push(request.runId); return { ok: true, value: null }; },
  };
  return { ai, runs, cancels, late };
}

it('the settling adapter ends a hanging run on cancel, still cancels the real run, and drops a late reply', async () => {
  const fake = hangingAi();
  const ai = settlingDesktopCliAiV1(fake.ai);
  const runId = '1'.repeat(32);
  const pending = ai.run({ runId, id: 'claude', prompt: 'p', timeoutMs: 60_000 });
  await ai.cancel({ runId });
  expect(await within(pending, 100)).toEqual({ settled: true, value: { ok: false, code: 'cancelled' } });
  expect(fake.cancels).toEqual([runId]);
  fake.late[0]!({ ok: true, value: { text: '{"late":true}' } });
  expect(await pending).toEqual({ ok: false, code: 'cancelled' });
});

it('the settling adapter ends a hanging run after its own deadline plus the grace, and cancels it', async () => {
  vi.useFakeTimers();
  try {
    const fake = hangingAi();
    const ai = settlingDesktopCliAiV1(fake.ai);
    const runId = '2'.repeat(32);
    let reply: unknown = null;
    void ai.run({ runId, id: 'claude', prompt: 'p', timeoutMs: 1000 }).then((value) => { reply = value; });
    await vi.advanceTimersByTimeAsync(1000 + DESKTOP_CLI_CLIENT_DEADLINE_GRACE_MS_V1 - 1);
    expect(reply).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(reply).toEqual({ ok: false, code: 'timeout' });
    expect(fake.cancels).toEqual([runId]);
  } finally {
    vi.useRealTimers();
  }
});

it('a recording compile through the settling adapter ends promptly on Stop even if ai.run ignores cancel', async () => {
  const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
  if (!parsed.ok) throw new Error('fixture invalid');
  const steps = parsed.automation.steps.map((step, index) => (index === 0 ? { ...step, status: 'needs-decision' as const } : step));
  const automation = { ...parsed.automation, steps };
  const packed = await packRecordedCompileRequestV1(steps, new Map());
  if (!packed.ok) throw new Error('pack failed');
  const source = { id: 'claude', kind: 'cli' as const, label: 'Claude', billing: 'own-account' as const, availability: 'offered' as const };
  vi.stubGlobal('navigator', { userActivation: { isActive: true } });
  const grant = mintRecordedCompileGrantV1({ runId: 'run-1', documentId: 'doc-1', source, imageBytesDigest: null });
  vi.unstubAllGlobals();
  const fake = hangingAi();
  const controller = new AbortController();
  const promise = compileUndecidedStepsWithModelV1({
    automation, packet: packed.packet, grant, source, ai: settlingDesktopCliAiV1(fake.ai), runId: 'run-1', documentId: 'doc-1',
    includeImage: false, signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 15);
  const outcome = await within(promise, 300);
  expect(outcome).toEqual({ settled: true, value: { status: 'gave-up', turns: 1, reason: 'cancelled' } });
  expect(fake.runs).toHaveLength(1);
  expect(fake.cancels).toEqual(fake.runs);
});

it('a creative desktop turn ends promptly on abort even if ai.run never settles, and still cancels the run', async () => {
  const SOURCE_STAMP = { documentId: 'doc-1', revision: 2, generation: 3, resourceGeneration: 4, snapshotId: 'snap-1' };
  const request = {
    version: 'creative-planning-request-v1', requestId: 'request-1', mode: 'initial', sessionId: 'session-1', source: SOURCE_STAMP,
    referenceCandidateId: null, parentCandidateId: null, regionAcceptanceId: null,
    intentRevision: 1, sequence: 1, admissionDigest: 'a'.repeat(64), goal: 'Make the light gently warmer.',
    allowedTemplates: ['temperature-v1', 'exposure-v1'], maxCandidates: 2, scope: 'whole-photo',
    images: [{ partId: 'current-frame', role: 'current', candidateId: null, digest: 'd'.repeat(64), width: 2, height: 1 }],
  };
  const capture = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64')}`;
  const source = { id: 'codex', kind: 'cli' as const, label: 'Codex', billing: 'own-account' as const, availability: 'offered' as const };
  vi.stubGlobal('navigator', { userActivation: { isActive: true } });
  const grant = mintDesktopCliProviderGrantV1({ descriptor: { version: DESKTOP_CLI_PROVIDER_GRANT_V1, runId: 'run-1', documentId: 'doc-1', sourceId: 'codex', billing: 'own-account', maxTurns: 1 } });
  vi.unstubAllGlobals();
  const fake = hangingAi();
  const controller = new AbortController();
  const promise = runDesktopCliProviderTurnV1({
    ai: { ...fake.ai, list: async () => ({ ok: false, code: 'unavailable' }) }, grant, runId: 'run-1', documentId: 'doc-1', source,
    captures: [capture], request, signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 15);
  const outcome = await within(promise.then(() => 'ok', (error: { code?: string }) => error.code ?? 'thrown'), 300);
  expect(outcome).toEqual({ settled: true, value: 'cancelled' });
  expect(fake.runs).toHaveLength(1);
  expect(fake.cancels).toEqual(fake.runs);
});

// Fix round 1 (review of rec-askstuck).
function eventAi() {
  const events: string[] = [];
  const ai: Pick<PlatformAiSection, 'run' | 'cancel'> = {
    run: (request) => { events.push('run:' + request.runId); return new Promise(() => undefined); },
    cancel: async (request) => { events.push('cancel:' + request.runId); return { ok: true, value: null }; },
  };
  return { ai, events };
}

it('review 1: a cancel right after run reaches the real run after it started, never before it', async () => {
  const fake = eventAi();
  const ai = settlingDesktopCliAiV1(fake.ai);
  const runId = '4'.repeat(32);
  const pending = ai.run({ runId, id: 'claude', prompt: 'p', timeoutMs: 60_000 });
  await ai.cancel({ runId });
  expect(await pending).toEqual({ ok: false, code: 'cancelled' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(fake.events).toEqual(['run:' + runId, 'cancel:' + runId]);
});

it('review 1: Stop in the same tick as Send never lets a web request go out uncancelled', async () => {
  const dispatched: boolean[] = [];
  const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    dispatched.push(Boolean(init?.signal?.aborted));
    return new Promise<Response>(() => undefined);
  }) as typeof fetch;
  const ai = settlingDesktopCliAiV1(recordedWebAiV1({ fetcher }));
  const runId = '5'.repeat(32);
  const pending = ai.run({ runId, id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs: 60_000 });
  await ai.cancel({ runId });
  expect(await pending).toEqual({ ok: false, code: 'cancelled' });
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(dispatched.filter((aborted) => !aborted)).toEqual([]);
});

it('review 3: a second run with the same id is refused and the first stays cancellable (settling adapter)', async () => {
  const active = new Set<string>();
  const shellLike: Pick<PlatformAiSection, 'run' | 'cancel'> = {
    run: (request) => {
      if (active.has(request.runId)) return Promise.resolve({ ok: false as const, code: 'exists' as const });
      active.add(request.runId);
      return new Promise(() => undefined);
    },
    cancel: async () => ({ ok: true, value: null }),
  };
  const ai = settlingDesktopCliAiV1(shellLike);
  const runId = '6'.repeat(32);
  const first = ai.run({ runId, id: 'claude', prompt: 'first', timeoutMs: 60_000 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(await ai.run({ runId, id: 'claude', prompt: 'second', timeoutMs: 60_000 })).toEqual({ ok: false, code: 'exists' });
  await ai.cancel({ runId });
  expect(await within(first, 100)).toEqual({ settled: true, value: { ok: false, code: 'cancelled' } });
});

it('review 3: a second web run with the same id is refused and the first stays cancellable', async () => {
  const ai = recordedWebAiV1({ fetcher: (async () => stalledBody()) as typeof fetch });
  const runId = '7'.repeat(32);
  const first = ai.run({ runId, id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'first', timeoutMs: 60_000 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(await ai.run({ runId, id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'second', timeoutMs: 60_000 })).toEqual({ ok: false, code: 'exists' });
  await ai.cancel({ runId });
  expect(await within(first, 100)).toEqual({ settled: true, value: { ok: false, code: 'cancelled' } });
});

it('review 5: a timeout that is not a usable number never ends a healthy turn at once', async () => {
  const slowOk = async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    return okResponse('{}');
  };
  const web = recordedWebAiV1({ fetcher: slowOk as unknown as typeof fetch });
  const healthy: Pick<PlatformAiSection, 'run' | 'cancel'> = {
    run: async () => { await new Promise((resolve) => setTimeout(resolve, 15)); return { ok: true as const, value: { text: '{}' } }; },
    cancel: async () => ({ ok: true as const, value: null }),
  };
  const settling = settlingDesktopCliAiV1(healthy);
  for (const [index, timeoutMs] of [Number.NaN, Number.POSITIVE_INFINITY, 1e12].entries()) {
    expect(await web.run({ runId: String(index).repeat(32), id: RECORDED_WEB_SOURCE_PREFIX_V1 + 'openai', prompt: 'p', timeoutMs }))
      .toEqual({ ok: true, value: { text: '{}' } });
    expect(await settling.run({ runId: String(index + 5).repeat(32), id: 'claude', prompt: 'p', timeoutMs }))
      .toEqual({ ok: true, value: { text: '{}' } });
  }
});
