import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import type { DocumentTabTransitionObserver, DocumentTabTransitionOutcome, DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore, type DocumentTabsState } from '@/state/documentTabsStore';
import { documentsSharePublishedLineage, useEditorStore } from '@/state/editorStore';
import { ownsEffectDraft } from '@/state/effectDraft';
import { ownsLayerOpacityDraft } from '@/state/layerOpacityDraft';

import { DOCUMENT_TAB_RECOVERY_COPY } from './documentTabRecoveryCopy';

type EditorState = ReturnType<typeof useEditorStore.getState>;
type Action = 'switch' | 'close';

interface Attempt {
  readonly action: Action;
  readonly targetId: string;
  readonly name: string;
  target: WeakRef<Document> | null;
  draftBefore: WeakRef<Document> | null;
  owner: DocumentTabTransitionOwner;
  publication: DocumentTabTransitionOwner | null;
  outcome: DocumentTabTransitionOutcome | null;
  running: boolean;
}

export interface DocumentTabRecoveryView {
  readonly attempt: object;
  readonly action: Action;
  readonly targetId: string;
  readonly heading: string;
  readonly reason: string;
  readonly disposition: DocumentTabTransitionOutcome['disposition'];
  readonly pending: boolean;
  readonly blocked: boolean;
}

function sameDocument(witness: WeakRef<Document> | null, document: Document | null): boolean {
  return witness === null ? document === null : witness.deref() === document;
}

function followsDocument(witness: WeakRef<Document> | null, document: Document | null): boolean {
  const original = witness?.deref();
  return sameDocument(witness, document) || Boolean(original && document
    && (documentsSharePublishedLineage(original, document) || documentsSharePublishedLineage(document, original)));
}

function captureAttempt(action: Action, targetId: string): Attempt | null {
  const editor = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  const target = tabs.tabs.find((tab) => tab.id === targetId);
  if (!target || !tabs.activeTabId || editor.hubOpen || editor.zenMode || useCreativeStudioLayoutStore.getState().open) return null;
  const document = targetId === tabs.activeTabId ? editor.document : target.session?.document ?? null;
  const draftBefore = editor.effectDraft?.phase === 'active' && ownsEffectDraft(editor.effectDraft, editor)
    ? editor.effectDraft.before : editor.opacityDraft?.phase === 'active' && ownsLayerOpacityDraft(editor.opacityDraft, editor)
      ? editor.opacityDraft.before : null;
  return {
    action, targetId, name: target.title.slice(0, 1024), target: document ? new WeakRef(document) : null,
    draftBefore: draftBefore ? new WeakRef(draftBefore) : null,
    owner: { tabId: tabs.activeTabId, document: editor.document ? new WeakRef(editor.document) : null, epoch: editor.documentReplacementEpoch },
    publication: null, outcome: null, running: true,
  };
}

function sourceDocumentMatches(attempt: Attempt, editor: EditorState): boolean {
  if (followsDocument(attempt.owner.document, editor.document)) return true;
  const before = attempt.draftBefore?.deref();
  if (!before) return false;
  if (followsDocument(attempt.draftBefore, editor.document)) return true;
  const draft = editor.effectDraft;
  // Effect previews have no committed lineage. The native draft witness is
  // the only extra bridge; a same-id preview clone is not an owned draft.
  return draft?.phase === 'active' && draft.before === before && ownsEffectDraft(draft, editor);
}

function ownerMatches(owner: DocumentTabTransitionOwner, editor: EditorState, tabs: DocumentTabsState): boolean {
  return tabs.activeTabId === owner.tabId && tabs.tabs.some((tab) => tab.id === owner.tabId)
    && editor.documentReplacementEpoch === owner.epoch
    && followsDocument(owner.document, editor.document);
}

/** One strip visit retains intent, never a Close decision or native capability. */
export function useDocumentTabRecovery() {
  const [view, setView] = useState<DocumentTabRecoveryView | null>(null);
  const attemptRef = useRef<Attempt | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(false);

  const retire = useCallback((expected?: object): boolean => {
    if (expected && attemptRef.current !== expected) return false;
    attemptRef.current = null;
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    if (mountedRef.current) setView(null);
    return true;
  }, []);

  const publish = useCallback((attempt: Attempt) => {
    if (attemptRef.current !== attempt || !mountedRef.current || !attempt.outcome) return;
    const editor = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    const outcome = attempt.outcome;
    const blocked = tabs.busy || tabs.transitioning || !!editor.studioPublicationTransitionQuarantine
      || !!editor.automationIsolationQuarantine;
    setView((current) => {
      if (current?.attempt === attempt && current.pending === attempt.running && current.blocked === blocked
        && current.reason === DOCUMENT_TAB_RECOVERY_COPY.reason(outcome) && current.disposition === outcome.disposition) return current;
      return { attempt, action: attempt.action, targetId: attempt.targetId,
        heading: DOCUMENT_TAB_RECOVERY_COPY.heading(attempt.action, attempt.name, outcome.disposition),
        reason: DOCUMENT_TAB_RECOVERY_COPY.reason(outcome), disposition: outcome.disposition,
        pending: attempt.running, blocked };
    });
  }, []);

  const reconcile = useCallback((attempt: Attempt, editor: EditorState, tabs: DocumentTabsState): boolean => {
    if (attemptRef.current !== attempt) return false;
    if (editor.hubOpen || editor.zenMode || useCreativeStudioLayoutStore.getState().open) {
      retire();
      return false;
    }
    const publication = attempt.publication;
    // Native publication is synchronous but editor and tab notifications are
    // separate. Only its announced exact destination may bridge those two stores.
    const ownerHolds = publication
      ? (tabs.activeTabId === attempt.owner.tabId || tabs.activeTabId === publication.tabId)
        && ((editor.documentReplacementEpoch === attempt.owner.epoch && sourceDocumentMatches(attempt, editor))
          || (editor.documentReplacementEpoch === publication.epoch && sameDocument(publication.document, editor.document)))
      : tabs.activeTabId === attempt.owner.tabId && tabs.tabs.some((tab) => tab.id === attempt.owner.tabId)
        && editor.documentReplacementEpoch === attempt.owner.epoch && sourceDocumentMatches(attempt, editor);
    const target = tabs.tabs.find((tab) => tab.id === attempt.targetId);
    const completedClose = attempt.action === 'close' && attempt.outcome?.disposition === 'completed-with-cleanup';
    const targetDocument = target?.id === attempt.owner.tabId && target.id === tabs.activeTabId
      && editor.documentReplacementEpoch === attempt.owner.epoch
      ? editor.document : target?.session?.document ?? null;
    const targetHolds = completedClose || (!target
      ? !!publication && attempt.action === 'close'
      : target.id === attempt.owner.tabId && editor.documentReplacementEpoch === attempt.owner.epoch
        ? sourceDocumentMatches(attempt, editor)
        // Active Close installs the destination before removing the source tab.
        // Its cached session cannot prove lineage once the source is no longer live.
        : publication && attempt.action === 'close' && target.id === attempt.owner.tabId
          ? sameDocument(attempt.target, attempt.owner.document?.deref() ?? null)
          : followsDocument(attempt.target, targetDocument));
    if (!ownerHolds || !targetHolds) {
      retire();
      return false;
    }
    return true;
  }, [retire]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; retire(); };
  }, [retire]);

  const run = useCallback(async (
    action: Action,
    targetId: string,
    operation: (observer?: DocumentTabTransitionObserver) => Promise<void>,
    retry?: object,
  ) => {
    if (!mountedRef.current) return;
    const previous = attemptRef.current;
    if (retry && (!previous || previous !== retry || previous.running || previous.outcome?.disposition !== 'refused'
      || !reconcile(previous, useEditorStore.getState(), useDocumentTabsStore.getState())
      || useDocumentTabsStore.getState().busy || useDocumentTabsStore.getState().transitioning
      || useEditorStore.getState().studioPublicationTransitionQuarantine || useEditorStore.getState().automationIsolationQuarantine)) return;
    const attempt = captureAttempt(action, targetId);
    retire();
    if (!attempt || !mountedRef.current) {
      if (!retry) await operation();
      return;
    }
    attemptRef.current = attempt;
    if (retry && previous?.outcome) { attempt.outcome = previous.outcome; publish(attempt); }

    const refresh = () => {
      const editor = useEditorStore.getState();
      const tabs = useDocumentTabsStore.getState();
      if (reconcile(attempt, editor, tabs)) {
        if (!attempt.publication) {
          if (!sameDocument(attempt.owner.document, editor.document)) {
            attempt.owner = { ...attempt.owner, document: editor.document ? new WeakRef(editor.document) : null };
          }
          if (attempt.targetId === attempt.owner.tabId) attempt.target = attempt.owner.document;
        }
        publish(attempt);
      }
    };
    const stopEditor = useEditorStore.subscribe((next, previousEditor) => {
      if (reconcile(attempt, previousEditor, useDocumentTabsStore.getState())
        && reconcile(attempt, next, useDocumentTabsStore.getState())) refresh();
    });
    const stopTabs = useDocumentTabsStore.subscribe((next, previousTabs) => {
      if (reconcile(attempt, useEditorStore.getState(), previousTabs)
        && reconcile(attempt, useEditorStore.getState(), next)) refresh();
    });
    const stopStudio = useCreativeStudioLayoutStore.subscribe((next, previousStudio) => {
      if (next.open || previousStudio.open) retire(attempt);
    });
    unsubscribeRef.current = () => { stopEditor(); stopTabs(); stopStudio(); };

    const observe: DocumentTabTransitionObserver = (observation) => {
      if (attemptRef.current !== attempt) return;
      if (observation.phase === 'publication') {
        const editor = useEditorStore.getState();
        if (!reconcile(attempt, editor, useDocumentTabsStore.getState())) return;
        if (attempt.action === 'close' && attempt.targetId === attempt.owner.tabId) {
          if (!sameDocument(attempt.owner.document, editor.document)) {
            attempt.owner = { ...attempt.owner, document: editor.document ? new WeakRef(editor.document) : null };
          }
          attempt.target = attempt.owner.document;
        }
        attempt.publication = observation.owner;
        return;
      }
      const outcome = observation.outcome;
      if (observation.phase === 'switch-to-save') {
        const owner = outcome.owner;
        if ((outcome.disposition === 'completed' || outcome.disposition === 'completed-with-cleanup')
          && owner && owner.tabId === attempt.targetId && sameDocument(attempt.target, owner.document?.deref() ?? null)
          && attempt.publication?.epoch === owner.epoch && ownerMatches(owner, useEditorStore.getState(), useDocumentTabsStore.getState())) {
          attempt.owner = owner;
          attempt.draftBefore = null;
        }
        attempt.publication = null;
        refresh();
        return;
      }
      if (outcome.disposition === 'completed' || outcome.disposition === 'cancelled') { retire(); return; }
      if (outcome.disposition === 'completed-with-cleanup') {
        const owner = outcome.owner;
        if (!owner || !attempt.publication || owner.tabId !== attempt.publication.tabId
          || owner.epoch !== attempt.publication.epoch || !sameDocument(attempt.publication.document, owner.document?.deref() ?? null)
          || !ownerMatches(owner, useEditorStore.getState(), useDocumentTabsStore.getState())) { retire(); return; }
        attempt.owner = owner;
        attempt.draftBefore = null;
      }
      attempt.outcome = { ...outcome, reason: outcome.reason?.slice(0, 2048), owner: undefined };
      attempt.publication = null;
      refresh();
    };
    try {
      await operation(observe);
    } finally {
      if (attemptRef.current === attempt) {
        attempt.running = false;
        if (!attempt.outcome || (retry && attempt.outcome === previous?.outcome)) {
          attempt.outcome = { disposition: 'unconfirmed', code: 'failure', reason: DOCUMENT_TAB_RECOVERY_COPY.uncertain };
        }
        attempt.publication = null;
        refresh();
      }
    }
  }, [publish, reconcile, retire]);

  return { view, run, dismiss: retire };
}
