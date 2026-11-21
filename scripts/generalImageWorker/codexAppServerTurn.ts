import { isRecord } from '@/lib/guards';

const MAX_MESSAGE_BYTES = 262_144;

export function codexWireId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

export function codexObject(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('Invalid Codex app-server response.');
  return value;
}

export class CodexAppServerTurnViolation extends Error {
  constructor(readonly category: 'turn-identity' | 'tool-item') {
    super('The Codex app-server turn violated its wire contract.');
  }
}

/** Binds one ephemeral fork's events before passing them to the shared Codex proposal admission. */
export class CodexAppServerTurn {
  private turnId: string | null = null;
  private agentId: string | null = null;
  private message: string | null = null;
  private deltas: string[] = [];
  private deltaBytes = 0;
  private reasoningItems = 0;
  private usage: Record<string, unknown> | null = null;
  private completed = false;

  constructor(readonly threadId: string) {}

  bindTurn(id: unknown): void {
    if (!codexWireId(id) || (this.turnId !== null && this.turnId !== id)) {
      throw new CodexAppServerTurnViolation('turn-identity');
    }
    this.turnId = id;
  }

  receive(method: string, params: Record<string, unknown>): boolean {
    if (params.threadId !== this.threadId) throw new CodexAppServerTurnViolation('turn-identity');
    if (this.completed) throw new Error('Unexpected Codex app-server turn event.');
    const lifecycle = method === 'turn/started' || method === 'turn/completed';
    const turn = lifecycle ? codexObject(params.turn) : null;
    this.bindTurn(turn ? turn.id : params.turnId);
    switch (method) {
      case 'turn/started':
      case 'turn/moderationMetadata':
      case 'error':
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/summaryPartAdded':
      case 'item/reasoning/textDelta':
        return false;
      case 'item/started':
      case 'item/completed': {
        const item = codexObject(params.item);
        if (item.type === 'userMessage') return false;
        if (item.type === 'reasoning') {
          if (method === 'item/completed') this.reasoningItems += 1;
          return false;
        }
        if (item.type !== 'agentMessage') throw new CodexAppServerTurnViolation('tool-item');
        if (!codexWireId(item.id)) throw new Error('Invalid Codex app-server item identity.');
        if (method === 'item/started') {
          if (this.agentId !== null) throw new Error('Multiple Codex app-server messages.');
          this.agentId = item.id;
        } else {
          if (this.agentId !== item.id || this.message !== null || typeof item.text !== 'string'
            || Buffer.byteLength(item.text) > MAX_MESSAGE_BYTES) throw new Error('Invalid Codex app-server message.');
          this.message = item.text;
        }
        return false;
      }
      case 'item/agentMessage/delta':
        if (this.agentId === null || params.itemId !== this.agentId || this.message !== null || typeof params.delta !== 'string') {
          throw new Error('Unbound Codex app-server message delta.');
        }
        this.deltaBytes += Buffer.byteLength(params.delta);
        if (this.deltaBytes > MAX_MESSAGE_BYTES) throw new Error('Oversized Codex app-server message.');
        this.deltas.push(params.delta);
        return false;
      case 'thread/tokenUsage/updated': {
        if (this.usage !== null) throw new Error('Multiple Codex app-server usage reports.');
        const usage = codexObject(codexObject(params.tokenUsage).last);
        this.usage = {
          input_tokens: usage.inputTokens, cached_input_tokens: usage.cachedInputTokens,
          output_tokens: usage.outputTokens, reasoning_output_tokens: usage.reasoningOutputTokens,
        };
        return false;
      }
      case 'turn/completed':
        if (turn?.status !== 'completed') throw new Error('Unsuccessful Codex app-server turn.');
        this.completed = true;
        return true;
      default:
        throw new Error('Unexpected Codex app-server turn event.');
    }
  }

  output(): { stdout: Uint8Array; lastMessage: Uint8Array } {
    if (!this.completed || this.message === null || this.usage === null) throw new Error('Incomplete Codex app-server turn.');
    // The streamed text independently binds the completed item, like exec's last-message file binds its JSONL.
    const events = [
      { type: 'turn.started' },
      ...Array.from({ length: this.reasoningItems }, () => ({ type: 'item.completed', item: { type: 'reasoning' } })),
      { type: 'item.completed', item: { type: 'agent_message', text: this.message } },
      { type: 'turn.completed', usage: this.usage },
    ];
    return { stdout: Buffer.from(events.map(event => JSON.stringify(event)).join('\n')), lastMessage: Buffer.from(this.deltas.join('')) };
  }
}
