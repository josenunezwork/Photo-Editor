import { readAskPhotoConversation } from '@/lib/library/askPhotoConversations';
import type { CreativeAssignmentRestorableKeepV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { readBackgroundReplacementRequestV1 } from '@/lib/automation/agent/creativePartner/regions/backgroundReplacement';
import { isBackgroundBlurOnlyRequestV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import type { GeneralImageKeptUndoMemory } from '@/ui/automation/agentRun/generalImage/useGeneralImageKeptUndo';
import type { AskMessage } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import type { Command } from '@/state/history';

/** Bound to the Keep's own Undo offer so paging retains it and offer retirement or tab close releases it. */
export interface AskKeptUndoReceipt {
  /** Null when the Keep cannot come back as a draft exactly, for example because an earlier Keep sits beneath it. */
  readonly restorable: CreativeAssignmentRestorableKeepV1 | null;
  readonly requests: readonly string[];
}

export type AskDocumentKeptUndoMemory = GeneralImageKeptUndoMemory<AskKeptUndoReceipt>;

/**
 * Every History command an Ask Keep added. Whether a Keep is the first over the photo is read from the History
 * stack itself, so Undo and Redo from anywhere (Ask, Cmd+Z, the History panel) can never leave a stale count.
 */
const askKeepCommands = new WeakSet<Command>();

/** Remembers the commands a Keep added on top of `before`. */
export function recordAskKeepCommands(before: readonly Command[], after: readonly Command[]): void {
  for (const command of after) if (!before.includes(command)) askKeepCommands.add(command);
}

/** True when an Ask Keep stands in this Undo stack, so the photo already carries a kept Ask edit. */
export function askKeepInHistory(undoStack: readonly Command[]): boolean {
  return undoStack.some(command => askKeepCommands.has(command));
}

export interface AskDocumentConversation {
  strength: number | null;
  generation: number;
  readonly keptUndo: AskDocumentKeptUndoMemory;
  text: string;
  messages: readonly AskMessage[];
  sequence: readonly string[];
  candidate: readonly string[];
  pending: readonly string[];
}

/** Drops steps later undone, reset, or completely covered by an opaque background replacement. */
export function collapseAskPhotoRequests(requests: readonly string[]): readonly string[] {
  const effective: string[] = [];
  for (const text of requests) {
    const follow = creativeAssignmentFollowUpV1(text);
    if (follow?.kind === 'undo') {
      effective.pop();
      continue;
    }
    if (follow?.kind === 'reset') {
      effective.length = 0;
      continue;
    }
    if (follow?.kind === 'first') {
      effective.splice(1);
      continue;
    }
    const bgReplacement = readBackgroundReplacementRequestV1(text);
    if (bgReplacement) {
      for (let index = effective.length - 1; index >= 0; index -= 1) {
        const earlier = effective[index]!;
        if (isBackgroundBlurOnlyRequestV1(earlier, 'local') || readBackgroundReplacementRequestV1(earlier) !== null) {
          effective.splice(index, 1);
        }
      }
    }
    effective.push(text);
  }
  return effective;
}

/** Only words and control values survive paging. Native frames, reviews and provider grants belong to the active photo. */
export class AskDocumentConversations {
  private readonly documents = new Map<string, AskDocumentConversation>();
  private readonly restoredKeys = new Map<string, string>();
  private active: string | null = null;
  private previous: string | null = null;

  visit(id: string, storageKey: string | null = null): AskDocumentConversation {
    if (this.active === '' && id && !this.documents.has(id)) {
      const unbound = this.documents.get('');
      if (unbound) this.documents.set(id, unbound);
      this.documents.delete('');
    }
    if (id !== this.active) { this.previous = this.active; this.active = id; }
    let conversation = this.documents.get(id);
    if (!conversation) {
      conversation = { strength: null, generation: 0, keptUndo: { offer: null }, text: '', messages: [], sequence: [], candidate: [], pending: [] };
      this.documents.set(id, conversation);
    }
    if (storageKey && this.restoredKeys.get(id) !== storageKey) {
      if (!conversation.messages.length) conversation.messages = readAskPhotoConversation(storageKey);
      this.restoredKeys.set(id, storageKey);
    }
    return conversation;
  }

  previousSequence(): readonly string[] {
    return this.previous ? collapseAskPhotoRequests(this.documents.get(this.previous)?.sequence ?? []) : [];
  }

  closeExcept(ids: ReadonlySet<string>): void {
    for (const [id, conversation] of this.documents) if (!ids.has(id)) {
      conversation.keptUndo.offer = null;
      this.documents.delete(id);
      this.restoredKeys.delete(id);
    }
    if (this.previous && !ids.has(this.previous)) this.previous = null;
  }
}

export function askPhotoReuseRequest(text: string): 'previous' | 'all' | null {
  const words = text.toLowerCase().trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ');
  if (/^apply (?:this|that|the same(?: edit)?) to all (?:the )?open photos$/u.test(words)) return 'all';
  return /^(?:same for (?:the other photo|this one)|do the same here|apply that to this one|same edit|same as before|copy the look from the last photo)$/u.test(words) ? 'previous' : null;
}

function waitForAskPhotoDraft(session: CreativePartnerCanvasSessionV1, signal: AbortSignal, current: () => boolean): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    let unsubscribe = () => {};
    const timeout: { id?: ReturnType<typeof setTimeout> } = {};
    const finish = (success: boolean) => { unsubscribe(); clearTimeout(timeout.id); signal.removeEventListener('abort', cancel); resolve(success); };
    const cancel = () => finish(false);
    const inspect = () => {
      if (!current()) { finish(false); return; }
      const next = session.client.getView();
      if (next.sourceStatus !== 'current' || next.refusal || next.execution === 'stopped') finish(false);
      else if (next.execution === 'idle' || next.execution === 'awaiting-choice') finish(next.currentDraft !== null);
    };
    unsubscribe = session.client.subscribe(inspect);
    signal.addEventListener('abort', cancel, { once: true });
    timeout.id = setTimeout(cancel, 120_000);
    inspect();
  });
}

/** Every step enters the ordinary planner again; no graph or photo measurements transfer. */
export async function replayAskPhotoRequests(
  session: CreativePartnerCanvasSessionV1,
  requests: readonly string[],
  signal: AbortSignal,
  isCurrent: () => boolean,
  onRequest?: (text: string) => void,
  strength: number | null = null,
): Promise<boolean> {
  const current = () => !signal.aborted && isCurrent();
  for (const text of requests) {
    if (!current()) return false;
    const view = session.client.getView();
    if (!view.source || view.sourceStatus !== 'current') return false;
    const result = session.client.dispatch(view.brief && view.inputContext
      ? { type: 'steer', text, context: view.inputContext } : { type: 'submit', text, context: view.inputContext });
    if (result.code === 'refused') return false;
    onRequest?.(text);
    const settled = await waitForAskPhotoDraft(session, signal, current);
    if (!settled) return false;
  }
  if (strength !== null && current()) {
    const view = session.client.getView();
    if (!view.inputContext) return false;
    const result = session.client.dispatch({ type: 'set-strength', percent: strength, context: view.inputContext });
    if (result.code === 'refused' || !await waitForAskPhotoDraft(session, signal, current)) return false;
  }
  return current();
}
