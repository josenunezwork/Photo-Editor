/**
 * The web route for a recording's Ask-a-model turns (rec-webmodel). In the web app there is no desktop shell, so the
 * recorded compile and the steering ask reach the person's own model through the key they stored for the browser
 * providers (`providerKeyStore`), sent by the existing browser responder (`createAgentBrowserProviderResponderV1`).
 *
 * The adapter has the shape of the desktop `ai.run` / `ai.cancel` calls, so the recorded code keeps one consent and
 * turn path: its click-minted grant, spent before each turn, decides whether this adapter is ever called. This module
 * adds no consent of its own and never sends on its own: it reads the key once per call, never keeps or returns it,
 * and fails closed (no fetch) without the browser provider capability, a stored key, or a known source.
 */

import { getProviderKey, listStoredProviders, type BrowserProviderId } from '@/lib/library/providerKeyStore';
import type { DesktopReply } from '@/lib/platform/host/desktopBridgeContract';
import {
  AGENT_BROWSER_PROVIDER_MODELS_V1,
  agentBrowserProviderTurnAvailable,
  createAgentBrowserProviderResponderV1,
} from './agentBrowserProviderTurn';
import { parseOpenAiAutomationResponse, type OpenAiResponsesRequest } from './responsesProtocol';

import { RECORDED_WEB_SOURCE_PREFIX_V1, type DesktopCliSourceV1 } from '@/lib/automation/recorded/recordedModelCompile';

export { RECORDED_WEB_SOURCE_PREFIX_V1 };
const MAX_OUTPUT_TOKENS = 2048;
/** The default and the longest turn deadline (the desktop route's 120 s default and 600 s cap). */
const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;

/** A turn's deadline as a timer delay: the default for a value that is not a usable number, never above the cap. */
function webDeadlineMs(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(1, timeoutMs));
}

const LABELS: Readonly<Record<BrowserProviderId, string>> = Object.freeze({
  openai: 'OpenAI (your own key, sent from this browser)',
  gemini: 'Gemini (your own key, sent from this browser)',
});

function providerOf(id: string): BrowserProviderId | null {
  if (!id.startsWith(RECORDED_WEB_SOURCE_PREFIX_V1)) return null;
  const provider = id.slice(RECORDED_WEB_SOURCE_PREFIX_V1.length);
  return provider === 'openai' || provider === 'gemini' ? provider : null;
}

/** One source per provider with a stored key; none when this build has no browser provider capability. */
export async function recordedWebSourcesV1(): Promise<readonly DesktopCliSourceV1[]> {
  if (!agentBrowserProviderTurnAvailable()) return Object.freeze([]);
  const stored = await listStoredProviders().catch(() => [] as BrowserProviderId[]);
  return Object.freeze(stored.filter((provider) => provider in LABELS).map((provider) => Object.freeze({
    id: RECORDED_WEB_SOURCE_PREFIX_V1 + provider, kind: 'cli' as const, label: LABELS[provider],
    billing: 'own-account' as const, availability: 'offered' as const,
  })));
}

export interface RecordedWebRunRequestV1 {
  readonly runId: string;
  readonly id: string;
  readonly prompt: string;
  readonly timeoutMs: number;
  readonly model?: string;
  readonly images?: readonly Uint8Array[];
}

export interface RecordedWebAiV1 {
  readonly run: (request: RecordedWebRunRequestV1) => Promise<DesktopReply<{ readonly text: string }>>;
  readonly cancel: (request: { readonly runId: string }) => Promise<DesktopReply<null>>;
}

function jpegDataUrl(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return 'data:image/jpeg;base64,' + btoa(binary);
}

/** The `ai.run`-shaped adapter. `fetcher` is a test seam; production uses the page's `fetch`. */
export function recordedWebAiV1(deps: Readonly<{ fetcher?: typeof fetch }> = {}): RecordedWebAiV1 {
  const inFlight = new Map<string, AbortController>();
  const run = async (request: RecordedWebRunRequestV1): Promise<DesktopReply<{ readonly text: string }>> => {
    const provider = providerOf(request.id);
    if (provider === null || !agentBrowserProviderTurnAvailable()) return { ok: false, code: 'unavailable' };
    const images = request.images ?? [];
    if (images.length > 1) return { ok: false, code: 'bad-request' };
    // One run per id: a second would replace the first's controller and leave it uncancellable.
    if (inFlight.has(request.runId)) return { ok: false, code: 'exists' };
    const controller = new AbortController();
    inFlight.set(request.runId, controller);
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), webDeadlineMs(request.timeoutMs));
    let handle = null as ReturnType<typeof createAgentBrowserProviderResponderV1> | null;
    // Cancel and the deadline end the wait at once, even when a key read or the provider's reply never settles
    // (a stalled body read does not see the signal); whatever arrives later is dropped unread.
    const boundary = new Promise<typeof ABORTED>((resolve) => {
      controller.signal.addEventListener('abort', () => resolve(ABORTED), { once: true });
    });
    const work = async (): Promise<DesktopReply<{ readonly text: string }>> => {
      const apiKey = await getProviderKey(provider).catch(() => null);
      if (apiKey === null || apiKey === '') return { ok: false, code: 'not-configured' };
      if (controller.signal.aborted) return abortedReply(controller);
      handle = createAgentBrowserProviderResponderV1({ apiKey, provider, signal: controller.signal, ...(deps.fetcher ? { fetcher: deps.fetcher } : {}) });
      const wire: OpenAiResponsesRequest = {
        model: AGENT_BROWSER_PROVIDER_MODELS_V1[provider],
        instructions: 'Reply with exactly one JSON object and nothing else.',
        input: [{ role: 'user', content: [
          { type: 'input_text', text: request.prompt },
          ...images.map((bytes) => ({ type: 'input_image' as const, image_url: jpegDataUrl(bytes) })),
        ] }],
        max_output_tokens: MAX_OUTPUT_TOKENS,
        parallel_tool_calls: false,
        store: false,
        tool_choice: 'auto',
        tools: [],
      };
      const raw = await handle.respond(wire);
      if (controller.signal.aborted) return abortedReply(controller);
      const parsed = parseOpenAiAutomationResponse(raw);
      if (parsed.errors.length > 0) return { ok: false, code: 'failed' };
      return { ok: true, value: { text: parsed.outputText } };
    };
    try {
      const reply = work().catch((): DesktopReply<{ readonly text: string }> =>
        controller.signal.aborted ? abortedReply(controller) : { ok: false, code: 'failed' });
      const outcome = await Promise.race([reply, boundary]);
      return outcome === ABORTED ? abortedReply(controller) : outcome;
    } finally {
      clearTimeout(timer);
      if (inFlight.get(request.runId) === controller) inFlight.delete(request.runId);
      handle?.dispose();
    }
  };
  const cancel = async (request: { readonly runId: string }): Promise<DesktopReply<null>> => {
    inFlight.get(request.runId)?.abort();
    return { ok: true, value: null };
  };
  return Object.freeze({ run, cancel });
}

const ABORTED: unique symbol = Symbol('aborted');

function abortedReply(controller: AbortController): DesktopReply<{ readonly text: string }> {
  return { ok: false, code: timedOut(controller) ? 'timeout' : 'cancelled' };
}

function timedOut(controller: AbortController): boolean {
  const reason: unknown = controller.signal.reason;
  return reason instanceof DOMException && reason.name === 'TimeoutError';
}
