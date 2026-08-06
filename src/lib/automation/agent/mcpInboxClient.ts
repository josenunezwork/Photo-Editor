/**
 * MCP external-command inbox client (dev companion only).
 *
 * Two browser-initiated calls behind `__LOCAL_MCP_INBOX__`: poll the parked
 * commands an external agent submitted, and report what the operator did with
 * one. Both fail closed to “nothing arrived” — an unreachable, slow, or
 * malformed companion must never invent an arrival or lose an operator's
 * gesture into a retry loop. Neither call sends document content, provider
 * text, or any identifier: the poll body is empty and the report carries only
 * the opaque request id, a closed outcome, and the result text already visible
 * to the operator in the Agent Command result pane.
 *
 * This module lives beside the rest of the MCP inbox surface rather than in
 * `provider/`, so nothing this lane adds sits in the directory that holds the
 * provider request builders. The wire shapes and every bound come from
 * `mcpInboxProtocol`; nothing is maintained twice.
 */

import {
  LOCAL_AI_COMPANION_NONCE_HEADER,
  localAiCompanionNonce,
} from '../provider/aiTreatmentCompanion';
import { readBoundedJsonResponseText } from '../provider/boundedJsonResponse';
import {
  MCP_INBOX_MAX_RESULT_BYTES,
  MCP_INBOX_MAX_SNAPSHOT_BYTES,
  parseMcpInboxSnapshotV1,
  type McpInboxResultReportV1,
  type McpInboxSnapshotV1,
} from './mcpInboxProtocol';

/**
 * The MCP external-command inbox routes. Reachable only behind
 * `__LOCAL_MCP_INBOX__`, so these strings tree-shake out of every build exactly
 * like the Agent Run companion routes. Both are browser-initiated: the
 * companion never pushes.
 */
export const LOCAL_AGENT_COMPANION_INBOX_PATH = '/__gimpshop/local-ai/agent/inbox';
export const LOCAL_AGENT_COMPANION_INBOX_RESULT_PATH = '/__gimpshop/local-ai/agent/inbox/result';

const INBOX_TIMEOUT_MS = 4_000;

export interface AgentCompanionInboxOptions {
  readonly documentRef?: Pick<Document, 'querySelector'>;
  readonly fetcher?: typeof fetch;
  readonly locationRef?: Pick<Location, 'origin'>;
  readonly signal?: AbortSignal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) return false;
  if (Object.getOwnPropertySymbols(value).length !== 0) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value))
    .every((descriptor) => 'value' in descriptor && descriptor.enumerable);
}

function localUrl(path: string, locationRef: Pick<Location, 'origin'>): URL {
  return new URL(path, locationRef.origin);
}

function browserDocument(options: AgentCompanionInboxOptions): Pick<Document, 'querySelector'> | null {
  if (options.documentRef) return options.documentRef;
  return typeof document === 'undefined' ? null : document;
}

function browserLocation(options: AgentCompanionInboxOptions): Pick<Location, 'origin'> | null {
  if (options.locationRef) return options.locationRef;
  return typeof window === 'undefined' ? null : window.location;
}

function inboxRequestContext(
  options: AgentCompanionInboxOptions,
): { nonce: string; origin: Pick<Location, 'origin'> } | null {
  const locationRef = browserLocation(options);
  const documentRef = browserDocument(options);
  if (!locationRef || !documentRef) return null;
  const nonce = localAiCompanionNonce(documentRef);
  return nonce === null ? null : { nonce, origin: locationRef };
}

async function inboxFetch(
  path: string,
  init: RequestInit,
  options: AgentCompanionInboxOptions,
  maxBytes: number,
): Promise<{ ok: boolean; text: string } | null> {
  const context = inboxRequestContext(options);
  if (!context) return null;

  const fetcher = options.fetcher ?? (typeof fetch === 'undefined' ? null : fetch);
  if (!fetcher) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, INBOX_TIMEOUT_MS);
  const cancel = () => { controller.abort(); };
  options.signal?.addEventListener('abort', cancel, { once: true });

  try {
    const response = await fetcher(localUrl(path, context.origin), {
      ...init,
      credentials: 'same-origin',
      headers: { ...init.headers, [LOCAL_AI_COMPANION_NONCE_HEADER]: context.nonce },
      signal: controller.signal,
    });
    const text = await readBoundedJsonResponseText(response, { maxBytes, signal: controller.signal });
    return { ok: response.ok, text };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);
  }
}

/**
 * Poll the parked external commands. Returns `null` for every failure — no
 * companion, no nonce, transport error, oversize body, or a snapshot the
 * fail-closed parser refuses. The caller treats `null` as “no change”.
 */
export async function fetchAgentCompanionInbox(
  options: AgentCompanionInboxOptions = {},
): Promise<McpInboxSnapshotV1 | null> {
  const wire = await inboxFetch(
    LOCAL_AGENT_COMPANION_INBOX_PATH,
    { headers: { Accept: 'application/json' }, method: 'GET' },
    options,
    MCP_INBOX_MAX_SNAPSHOT_BYTES,
  );
  if (!wire || !wire.ok) return null;

  let value: unknown = null;
  try { value = JSON.parse(wire.text); } catch { return null; }
  if (!isRecord(value)) return null;

  const parsed = parseMcpInboxSnapshotV1(value.snapshot);
  return parsed.code === null ? parsed.value : null;
}

/**
 * Report what the operator did with one arrival. Returns `false` on any
 * refusal; the panel drops the arrival locally either way, so a companion that
 * has already expired the request never strands a card on screen.
 */
export async function reportAgentCompanionInboxResult(
  report: McpInboxResultReportV1,
  options: AgentCompanionInboxOptions = {},
): Promise<boolean> {
  const wire = await inboxFetch(
    LOCAL_AGENT_COMPANION_INBOX_RESULT_PATH,
    {
      body: JSON.stringify({
        id: report.id,
        outcome: report.outcome,
        ...(report.resultText === undefined ? {} : { resultText: report.resultText }),
      }),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      method: 'POST',
    },
    options,
    MCP_INBOX_MAX_RESULT_BYTES,
  );

  return wire !== null && wire.ok;
}
