/** Projects the shared model contract and admits only bound, tool-free Codex CLI turns. */
import { Buffer } from 'node:buffer';
import { isRecord } from '@/lib/guards';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { GeneralImageModelRequest, GeneralImageModelUsage, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { compactCodexOutputSchema } from './codexCliOutputSchema';
import { CODEX_CLI_MAX_IMAGES, codexImageName } from './codexCliProcess';
import { generalImageModelInputParts, prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';

export const CODEX_CLI_DEFAULT_MODEL = 'gpt-6.2-sol';
export interface CodexCliProjectedRequest { readonly baseInstructions: string; readonly prompt: string; readonly schemaText: string; readonly images: readonly { name: string; bytes: Uint8Array }[]; readonly imageCount: number }
export function projectCodexRequest(request: GeneralImageModelRequest): CodexCliProjectedRequest {
  const contract = prepareGeneralImageModelContract(request), originalSchema = JSON.stringify(contract.schema);
  if (Buffer.byteLength(originalSchema) > 65_536) throw new GeneralImageModelTurnError('provider-refused');
  // Codex puts every --image before stdin. Only host-authored text belongs in the reusable prefix ahead of those images.
  const { pythonTools, ...taskMetadata } = JSON.parse(contract.metadata) as Record<string, unknown>;
  const baseInstructions = [
    contract.instructions,
    'Answer with exactly one JSON object that matches the output schema, as your final message. Do not run commands, read or write files, browse, search, or call any tool.',
    ...(pythonTools === undefined ? [] : [JSON.stringify({ pythonTools })]),
  ].join('\n\n');
  const parts = generalImageModelInputParts({ ...contract, metadata: JSON.stringify(taskMetadata) });
  const imageCount = parts.filter(part => !('text' in part)).length;
  if (imageCount > CODEX_CLI_MAX_IMAGES) throw new GeneralImageModelTurnError('invalid-proposal', null, 'codex-cli:image-count-limit');
  const images: { name: string; bytes: Uint8Array }[] = [];
  const lines: string[] = [];
  for (const part of parts) {
    if ('text' in part) { lines.push(part.text); continue; }
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(part.image);
    if (!match || part.image.length > 8 * 1024 * 1024) throw new GeneralImageModelTurnError('invalid-proposal', null, 'codex-cli:invalid-image-preview');
    const index = String(images.length + 1).padStart(2, '0'), total = String(imageCount).padStart(2, '0');
    const name = codexImageName(images.length + 1, match[1]!);
    images.push({ name, bytes: Buffer.from(match[2], 'base64') });
    lines.push(`[Attached image ${index} of ${total}: ${name}]`);
  }
  const prompt = lines.join('\n');
  if (Buffer.byteLength(baseInstructions) + Buffer.byteLength(prompt) + Buffer.byteLength(originalSchema) + images.reduce((sum, image) => sum + image.bytes.length, 0) > 12 * 1024 * 1024) throw new GeneralImageModelTurnError('provider-refused', null, 'codex-cli:input-bound', 'request-too-large');
  const schemaText = compactCodexOutputSchema(contract.schema, originalSchema);
  return Object.freeze({ baseInstructions, prompt, schemaText, images, imageCount });
}
export interface CodexCliStreamDiagnostic { version: 1; admission: 'accepted' | 'invalid-utf8' | 'stream-invalid' | 'tool-refused' | 'turn-failed' | 'binding-refused' | 'usage-missing' | 'proposal-refused'; events: number; malformedEvents: number; eventTypes: Record<string, number>; itemTypes: Record<string, number>; agentMessages: number; reasoningItems: number; toolItems: number; reasoningOutputTokens: number | null }
export function codexCliModelUsage(turnCompleted: unknown, inputLimit: number, outputLimit: number): GeneralImageModelUsage | null {
  if (!isRecord(turnCompleted) || !isRecord(turnCompleted.usage)) return null;
  const raw = turnCompleted.usage, input = raw.input_tokens, output = raw.output_tokens, cached = raw.cached_input_tokens ?? 0, reasoning = raw.reasoning_output_tokens ?? 0;
  if (![input, output, cached, reasoning].every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)) return null;
  if ((cached as number) > (input as number) || (reasoning as number) > (output as number) || (input as number) > inputLimit || (output as number) > outputLimit) return null;
  return { inputTokens: input as number, outputTokens: output as number, cachedInputTokens: cached as number, cacheWriteTokens: 0, estimatedCostMicros: 0 };
}
export function admitCodexStream(stdout: Uint8Array, lastMessage: Uint8Array, request: GeneralImageModelRequest, options?: { readonly execReconnectNotices?: boolean }): { proposal: GeneralImageProposal | null; error: GeneralImageModelTurnError | null; diagnostic: CodexCliStreamDiagnostic; usage: GeneralImageModelUsage | null } {
  const diagnostic: CodexCliStreamDiagnostic = { version: 1, admission: 'stream-invalid', events: 0, malformedEvents: 0, eventTypes: {}, itemTypes: {}, agentMessages: 0, reasoningItems: 0, toolItems: 0, reasoningOutputTokens: null };
  let usage: GeneralImageModelUsage | null = null;
  const refuse = (admission: CodexCliStreamDiagnostic['admission'], reason: 'provider-refused' | 'invalid-json' | 'invalid-proposal' = 'provider-refused') => { diagnostic.admission = admission; return { proposal: null, error: new GeneralImageModelTurnError(reason, null, `codex-cli:${admission}`), diagnostic, usage }; };
  let text: string, last: string;
  try { const decoder = new TextDecoder('utf-8', { fatal: true }); text = decoder.decode(stdout); last = decoder.decode(lastMessage); } catch { return refuse('invalid-utf8', 'invalid-json'); }
  const allowed = new Set(['thread.started', 'turn.started', 'item.started', 'item.updated', 'item.completed', 'turn.completed', 'turn.failed', 'error']);
  let completed: Record<string, unknown> | null = null, message: string | null = null;
  let turnStarted = false;
  const lines = text.split('\n'); if (lines.at(-1) === '') lines.pop();
  if (lines.length > 4096 || stdout.length > 4 * 1024 * 1024 || lastMessage.length > 262_144) return refuse('stream-invalid');
  // Retain reported usage for a structurally complete refused turn without trusting malformed streams.
  try {
    const parsedLines: unknown[] = lines.map(line => JSON.parse(line));
    const terminals = parsedLines.filter(event => isRecord(event) && event.type === 'turn.completed');
    const terminal = terminals.length === 1 && parsedLines.at(-1) === terminals[0] ? terminals[0] : null;
    if (terminal && parsedLines.every(event => isRecord(event) && typeof event.type === 'string' && allowed.has(event.type))) {
      usage = codexCliModelUsage(terminal, 64_000, 8192);
      if (isRecord(terminal) && isRecord(terminal.usage) && typeof terminal.usage.reasoning_output_tokens === 'number' && Number.isSafeInteger(terminal.usage.reasoning_output_tokens) && terminal.usage.reasoning_output_tokens >= 0) diagnostic.reasoningOutputTokens = terminal.usage.reasoning_output_tokens;
    }
  } catch { /* The admission loop records malformed lines. */ }
  for (const line of lines) {
    let event: unknown; try { event = JSON.parse(line); } catch { diagnostic.malformedEvents += 1; return refuse('stream-invalid'); }
    if (!isRecord(event) || typeof event.type !== 'string' || !allowed.has(event.type)) { diagnostic.malformedEvents += 1; diagnostic.eventTypes.unknown = (diagnostic.eventTypes.unknown ?? 0) + 1; return refuse('stream-invalid'); }
    diagnostic.events += 1; diagnostic.eventTypes[event.type] = (diagnostic.eventTypes[event.type] ?? 0) + 1;
    if (completed) return refuse('stream-invalid');
    if (event.type === 'turn.started') turnStarted = true;
    const allowReconnect = options?.execReconnectNotices === true && turnStarted;
    if (event.type === 'turn.failed') return refuse('turn-failed');
    if (event.type === 'error') {
      // Codex exec flattens the retry flag into its local reconnect message. Still require a completed, bound output.
      if (!allowReconnect || typeof event.message !== 'string'
        || !/^Reconnecting\.\.\. (?:[1-9]\d*\/[1-9]\d*|waiting for network)(?=$| \()/u.test(event.message)) return refuse('turn-failed');
      continue;
    }
    if (event.type.startsWith('item.')) {
      if (!isRecord(event.item) || typeof event.item.type !== 'string') { diagnostic.malformedEvents += 1; return refuse('stream-invalid'); }
      const kind = event.item.type;
      if (allowReconnect && event.type === 'item.completed' && kind === 'error' && typeof event.item.message === 'string'
        && event.item.message.startsWith('Falling back from WebSockets to HTTPS transport. ')) {
        diagnostic.itemTypes['transport-warning'] = (diagnostic.itemTypes['transport-warning'] ?? 0) + 1;
        continue;
      }
      const label = kind === 'agent_message' || kind === 'reasoning' ? kind : 'unknown';
      diagnostic.itemTypes[label] = (diagnostic.itemTypes[label] ?? 0) + 1;
      if (kind !== 'agent_message' && kind !== 'reasoning') { diagnostic.toolItems += 1; return refuse('tool-refused'); }
      if (event.type === 'item.completed' && kind === 'reasoning') diagnostic.reasoningItems += 1;
      if (event.type === 'item.completed' && kind === 'agent_message') {
        diagnostic.agentMessages += 1;
        if (typeof event.item.text !== 'string') return refuse('stream-invalid');
        message = event.item.text;
      }
    }
    if (event.type === 'turn.completed') completed = event;
  }
  if (!completed || diagnostic.agentMessages !== 1 || message === null) return refuse('stream-invalid');
  usage = codexCliModelUsage(completed, 64_000, 8192);
  if (isRecord(completed.usage) && typeof completed.usage.reasoning_output_tokens === 'number' && Number.isSafeInteger(completed.usage.reasoning_output_tokens) && completed.usage.reasoning_output_tokens >= 0) diagnostic.reasoningOutputTokens = completed.usage.reasoning_output_tokens;
  if (message.replace(/\n$/, '') !== last.replace(/\n$/, '')) return refuse('binding-refused', 'invalid-json');
  let parsed: unknown; try { parsed = JSON.parse(message); } catch { return refuse('binding-refused', 'invalid-json'); }
  if (!usage) return refuse('usage-missing');
  try { const proposal = validateGeneralImageModelProposal(parsed, request); diagnostic.admission = 'accepted'; return { proposal, error: null, diagnostic, usage }; }
  catch (error) { if (!(error instanceof GeneralImageModelTurnError)) throw error; diagnostic.admission = 'proposal-refused'; return { proposal: null, error, diagnostic, usage }; }
}
