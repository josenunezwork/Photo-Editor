import { useLayoutEffect, useRef, useState } from 'react';
import { CREATIVE_ASSIGNMENT_LIMITS_V1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { AskDraft, AskMessage, AskPresentation } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { ASK_DRAFT_REPLACEMENT_COPY as COPY } from './askDraftReplacementCopy';

interface DraftReplacementSnapshot {
  readonly session: object | null;
  readonly view: CreativeAssignmentViewV1 | null;
  readonly draft: AskDraft;
  readonly generation: number;
  readonly messages: readonly AskMessage[];
  readonly foreground: boolean;
  readonly presentation: AskPresentation;
  readonly composing: boolean;
  readonly checking: boolean;
  readonly pendingIngress: boolean;
  readonly ingressSequence: number;
  readonly composer: HTMLTextAreaElement | null;
}

interface DraftReplacementPorts {
  readonly read: () => DraftReplacementSnapshot;
  readonly change: (draft: AskDraft) => void;
}

export interface AskDraftReplacementReview {
  readonly kind: 'replace' | 'restore';
  readonly currentText: string;
  readonly next: AskDraft;
  readonly requestOrdinal: number | null;
  readonly draft: WeakRef<AskDraft>;
  readonly generation: number;
  readonly ingressSequence: number;
  readonly session: WeakRef<object>;
  readonly sessionId: string;
  readonly assignmentId: string;
  readonly context: AskDraft['context'];
  readonly source: CreativeAssignmentViewV1['source'];
  readonly sourceStatus: CreativeAssignmentViewV1['sourceStatus'];
  readonly presentation: AskPresentation;
  readonly message: WeakRef<AskMessage> | null;
  readonly messageId: string | null;
  readonly opener: WeakRef<HTMLButtonElement>;
}

interface RetainedDraft {
  readonly session: WeakRef<object>;
  readonly sessionId: string;
  readonly draft: AskDraft;
}
interface ReplacementState {
  readonly previous: RetainedDraft | null;
  readonly review: AskDraftReplacementReview | null;
  readonly notice: string | null;
  readonly noticeRevision: number | null;
}
interface ClosingFocus {
  readonly review: AskDraftReplacementReview;
  readonly draft: WeakRef<AskDraft>;
  readonly generation: number;
  readonly applied: boolean;
}
const EMPTY: ReplacementState = { previous: null, review: null, notice: null, noticeRevision: null };

function refusal(snapshot: DraftReplacementSnapshot): string | null {
  if (!snapshot.session || !snapshot.view || !snapshot.foreground) return COPY.unavailable;
  if (snapshot.view.execution === 'stopping' || snapshot.view.execution === 'stopped') return COPY.stopped;
  if (snapshot.composing) return COPY.composing;
  if (snapshot.checking) return COPY.checking;
  if (snapshot.pendingIngress) return COPY.ingress;
  return null;
}

/**
 * Retains words and inert context only. Reviews bind weak identities and a draft
 * generation; every host draft publication must call observeDraft before changing
 * the composer so an edit away and back cannot revive a review. Session observation
 * retires changed context and stopped execution through the host's existing subscription.
 */
export function useAskDraftReplacement(ports: DraftReplacementPorts) {
  const [state, setState] = useState<ReplacementState>(EMPTY);
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const owner = useRef<{ mounted: boolean; state: ReplacementState; closing: ClosingFocus | null }>({
    mounted: true, state: EMPTY, closing: null,
  });
  const publish = (next: Omit<ReplacementState, 'noticeRevision'>) => {
    const settled = { ...next, noticeRevision: next.notice ? portsRef.current.read().view?.viewRevision ?? null : null };
    owner.current.state = settled;
    if (owner.current.mounted) setState(settled);
  };
  const matches = (review: AskDraftReplacementReview, snapshot: DraftReplacementSnapshot): boolean => {
    const view = snapshot.view;
    if (refusal(snapshot) || !view || snapshot.session !== review.session.deref()
      || view.sessionId !== review.sessionId || view.assignmentId !== review.assignmentId
      || snapshot.draft !== review.draft.deref() || snapshot.draft.text !== review.currentText
      || snapshot.generation !== review.generation || snapshot.ingressSequence !== review.ingressSequence
      || view.inputContext !== review.context
      || view.source !== review.source || view.sourceStatus !== review.sourceStatus
      || snapshot.presentation !== review.presentation) return false;
    if (review.kind === 'restore') return owner.current.state.previous?.draft === review.next;
    const message = review.message?.deref();
    return owner.current.state.previous === null && !!message
      && snapshot.messages.some(entry => entry === message && entry.id === review.messageId && entry.role === 'user'
        && entry.text === review.next.text && (entry.requestOrdinal === undefined || entry.requestOrdinal === review.requestOrdinal));
  };
  const observe = () => {
    if (!owner.current.mounted) return;
    const current = owner.current.state;
    if (!current.previous && !current.review && !current.notice) return;
    const snapshot = portsRef.current.read();
    if (current.previous && (snapshot.session !== current.previous.session.deref()
      || snapshot.view?.sessionId !== current.previous.sessionId)
      || current.review && (snapshot.session !== current.review.session.deref()
        || snapshot.view?.sessionId !== current.review.sessionId)) {
      owner.current.closing = null;
      publish(EMPTY);
    } else if (current.review && !matches(current.review, snapshot)) {
      owner.current.closing = null;
      publish({ ...current, review: null, notice: refusal(snapshot) ?? COPY.retired });
    } else if (current.notice && current.noticeRevision !== snapshot.view?.viewRevision) {
      publish({ ...current, notice: null });
    }
  };
  const retireReview = () => {
    owner.current.closing = null;
    const current = owner.current.state;
    if (current.review) publish({ ...current, review: null, notice: COPY.retired });
  };
  const observeDraft = (next: AskDraft) => {
    const current = owner.current.state;
    if (current.review && next !== current.review.draft.deref()) retireReview();
    else if (current.notice) publish({ ...current, notice: null });
    owner.current.closing = null;
  };
  const reset = () => { owner.current.closing = null; publish(EMPTY); };

  useLayoutEffect(() => {
    const lifetime = owner.current;
    lifetime.mounted = true;
    return () => {
      lifetime.mounted = false;
      lifetime.state = EMPTY;
      lifetime.closing = null;
    };
  }, []);

  const begin = (kind: 'replace' | 'restore', opener: HTMLButtonElement, messageId?: string): boolean => {
    observe();
    const snapshot = portsRef.current.read(), current = owner.current.state;
    const blocked = refusal(snapshot);
    if (!owner.current.mounted || blocked || !snapshot.session || !snapshot.view || !opener.isConnected
      || snapshot.composer?.ownerDocument !== opener.ownerDocument
      || opener.closest('[hidden], [inert], [aria-hidden="true"]') || opener.getClientRects().length === 0) {
      if (owner.current.mounted) publish({ ...current, notice: blocked ?? COPY.unavailable });
      return false;
    }
    if (current.review) return false;
    if (kind === 'replace' && current.previous) { publish({ ...current, notice: COPY.slotOccupied }); return false; }
    const message = kind === 'replace' ? snapshot.messages.find(entry => entry.id === messageId && entry.role === 'user') : null;
    const next = kind === 'restore' ? current.previous?.draft : message ? { text: message.text, context: snapshot.view.inputContext } : null;
    if (!next || kind === 'replace' && snapshot.draft.text.length === 0) return false;
    if (snapshot.draft.text.length > CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters
      || next.text.length > CREATIVE_ASSIGNMENT_LIMITS_V1.briefCharacters) {
      publish({ ...current, notice: COPY.oversized }); return false;
    }
    let ordinal = 0;
    if (message) for (const entry of snapshot.messages) {
      if (entry.role === 'user') ordinal = entry.requestOrdinal ?? ordinal + 1;
      if (entry === message) break;
    }
    const review: AskDraftReplacementReview = {
      kind, currentText: snapshot.draft.text, next, requestOrdinal: message ? ordinal : null,
      draft: new WeakRef(snapshot.draft), generation: snapshot.generation, ingressSequence: snapshot.ingressSequence,
      session: new WeakRef(snapshot.session), sessionId: snapshot.view.sessionId,
      assignmentId: snapshot.view.assignmentId, context: snapshot.view.inputContext,
      source: snapshot.view.source, sourceStatus: snapshot.view.sourceStatus, presentation: snapshot.presentation,
      message: message ? new WeakRef(message) : null, messageId: message?.id ?? null, opener: new WeakRef(opener),
    };
    owner.current.closing = null;
    publish({ ...current, review, notice: null });
    return true;
  };
  const cancel = (review: AskDraftReplacementReview) => {
    if (owner.current.state.review !== review) return;
    const snapshot = portsRef.current.read();
    owner.current.closing = matches(review, snapshot)
      ? { review, draft: new WeakRef(snapshot.draft), generation: snapshot.generation, applied: false } : null;
    publish({ ...owner.current.state, review: null });
  };
  const confirm = (review: AskDraftReplacementReview) => {
    const current = owner.current.state, snapshot = portsRef.current.read();
    if (!owner.current.mounted || current.review !== review) return;
    if (!matches(review, snapshot) || !snapshot.session || !snapshot.view) { retireReview(); return; }
    // Consume before synchronous occupation publication can reenter the host.
    publish({ previous: review.kind === 'replace'
      ? { session: new WeakRef(snapshot.session), sessionId: snapshot.view.sessionId, draft: snapshot.draft }
      : null, review: null, notice: null });
    portsRef.current.change(review.next);
    const settled = portsRef.current.read();
    if (settled.draft === review.next && settled.session === snapshot.session
      && settled.generation === snapshot.generation + 1) {
      publish({ ...owner.current.state, notice: review.kind === 'replace' ? COPY.replaced : COPY.restored });
      owner.current.closing = { review, draft: new WeakRef(review.next), generation: settled.generation, applied: true };
    }
  };
  const restoreFocus = (review: AskDraftReplacementReview, layer: HTMLElement | null) => {
    const closing = owner.current.closing;
    if (!owner.current.mounted || closing?.review !== review) return;
    owner.current.closing = null;
    const snapshot = portsRef.current.read(), opener = review.opener.deref();
    const view = snapshot.view;
    if (!view || refusal(snapshot) || snapshot.presentation !== review.presentation
      || snapshot.session !== review.session.deref() || view.sessionId !== review.sessionId
      || view.assignmentId !== review.assignmentId || view.inputContext !== review.context
      || view.source !== review.source || view.sourceStatus !== review.sourceStatus
      || snapshot.ingressSequence !== review.ingressSequence || snapshot.draft !== closing.draft.deref()
      || snapshot.generation !== closing.generation) return;
    const target = closing.applied ? snapshot.composer : opener;
    if (!target?.isConnected) return;
    const document = target.ownerDocument, focused = document.activeElement;
    if (document.hidden || !document.hasFocus() || target.closest('[hidden], [inert]')
      || target.getClientRects().length === 0) return;
    const visibility = document.defaultView?.getComputedStyle(target).visibility;
    if (visibility === 'hidden' || visibility === 'collapse') return;
    if (focused && focused !== document.body && focused !== document.documentElement
      && focused !== opener && focused.isConnected && !layer?.contains(focused)) return;
    target.focus({ preventScroll: true });
  };
  const discard = () => {
    observe();
    const snapshot = portsRef.current.read(), current = owner.current.state;
    if (!owner.current.mounted || !current.previous || !snapshot.foreground || snapshot.composing || current.review) return false;
    publish({ ...current, previous: null, notice: COPY.discarded });
    return true;
  };

  return { state, observe, observeDraft, retireReview, reset, cancel, confirm, restoreFocus, discard,
    beginReplacement: (messageId: string, opener: HTMLButtonElement) => begin('replace', opener, messageId),
    beginRestore: (opener: HTMLButtonElement) => begin('restore', opener),
  };
}
