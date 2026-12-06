/**
 * The one strict reader of a closed Antigravity ACP transcript, shared by the method and capability authors.
 */
import { isRecord } from '@/lib/guards';
import {
  AGY_ACP_ID_INITIALIZE, AGY_ACP_ID_PROMPT, AGY_ACP_ID_SESSION_NEW, AGY_ACP_ID_SET_EFFORT, AGY_ACP_ID_SET_MODEL,
  agyCliModelUsage, extractAgyJsonText, type AgyAcpExpectedIds,
} from './agyCliProtocol';

export interface AgyAcpAnswerUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens?: number;
  readonly cacheWriteTokens?: number;
}

/**
 * Reads one closed ACP transcript. It returns the answer text only when the turn ran to `end_turn` without a tool
 * call, a permission request, a protocol error or an unexpected reply; anything else is not a proposal.
 */
export function readAgyAcpAnswer(stdout: Uint8Array, expectedIds?: AgyAcpExpectedIds): { readonly text: string | null; readonly usage?: AgyAcpAnswerUsage } {
  const ids = expectedIds ?? { initializeId: AGY_ACP_ID_INITIALIZE, sessionNewId: AGY_ACP_ID_SESSION_NEW, setModelId: AGY_ACP_ID_SET_MODEL, setEffortId: AGY_ACP_ID_SET_EFFORT, promptId: AGY_ACP_ID_PROMPT };
  const required = [ids.initializeId, ids.sessionNewId, ids.setModelId, ids.promptId];
  const allowed = new Set<number>(ids.setEffortId === undefined || ids.setEffortId === null ? required : [...required, ids.setEffortId]);
  const replies = new Set<number>();
  const parts: string[] = [];
  let session = null as string | null;
  let usage = undefined as AgyAcpAnswerUsage | undefined;
  const refused = { text: null };
  let transcript: string;
  try { transcript = new TextDecoder('utf-8', { fatal: true }).decode(stdout); } catch { return refused; }
  for (const line of transcript.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let frame: unknown;
    try { frame = JSON.parse(line); } catch { return refused; }
    if (!isRecord(frame) || frame.jsonrpc !== '2.0' || frame.error !== undefined || replies.has(ids.promptId)) return refused;
    if (frame.method === 'session/update') {
      const update = isRecord(frame.params) && isRecord(frame.params.update) ? frame.params.update : null;
      const sessionId = isRecord(frame.params) ? frame.params.sessionId : undefined;
      // A chunk before the session/new reply, or for any session but ours, is never part of the answer.
      if (!update || typeof update.sessionUpdate !== 'string' || update.sessionUpdate.startsWith('tool_')
        || session === null || sessionId !== session) return refused;
      if (update.sessionUpdate === 'agent_message_chunk') {
        if (!isRecord(update.content) || update.content.type !== 'text' || typeof update.content.text !== 'string') return refused;
        parts.push(update.content.text);
      }
      continue;
    }
    // Any other server-to-client method, a permission request included, is an attempt to do more than answer.
    if (frame.method !== undefined || typeof frame.id !== 'number' || !allowed.has(frame.id) || replies.has(frame.id) || !isRecord(frame.result)) return refused;
    if (frame.id === ids.sessionNewId) {
      if (typeof frame.result.sessionId !== 'string' || !frame.result.sessionId) return refused;
      session = frame.result.sessionId;
    }
    if (frame.id === ids.promptId) {
      if (frame.result.stopReason !== 'end_turn') return refused;
      const reported = agyCliModelUsage(frame.result.usage);
      if (reported) {
        usage = { inputTokens: reported.inputTokens, outputTokens: reported.outputTokens,
          ...(reported.cachedInputTokens === undefined ? {} : { cachedInputTokens: reported.cachedInputTokens }),
          ...(reported.cacheWriteTokens === undefined ? {} : { cacheWriteTokens: reported.cacheWriteTokens }) };
      }
    }
    replies.add(frame.id);
  }
  if (session === null || !required.every(id => replies.has(id))) return refused;
  return { text: extractAgyJsonText(parts.join('')), ...(usage ? { usage } : {}) };
}

/** Method-author name for the shared reader. */
export const readAgyMethodAuthorAnswer = readAgyAcpAnswer;
