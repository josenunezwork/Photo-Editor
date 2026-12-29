import { useLibraryStore } from '@/state/libraryStore';
import { projectAskPhotoStorageKey } from '@/ui/projects/projectAskPhotoMemory';
import { useEffectiveAskProjectScopeId } from './askProjectContext';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_CONTROL_CLASS, ASK_COPY, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { describeMatchPhotoToOthers, openNextAskPhoto, planMatchPhotoToOthers } from '@/ui/automation/agentRun/creative/partner/askSetProject';
import {
  AskDocumentConversations,
  bindActiveAskDocumentConversations,
  type AskDocumentConversation,
  type AskReusablePhotoLook,
} from './askDocumentConversations';
import { ASK_DOCUMENT_COPY as COPY } from './askDocumentCopy';
import { useAskPhotoConversationRow, type AskPhotoConversationRow } from './useAskPhotoConversationStore';
import { AskReferenceDrop } from '@/ui/automation/agentRun/creative/partner/AskReferenceDrop';

export interface AskDocumentPrepareOptions {
  readonly fallbackOperations?: readonly CreativeAssignmentOperationValueV1[];
  readonly replyOverride?: string | null;
  readonly reuseLook?: AskReusablePhotoLook;
}

export interface AskDocumentPort {
  prepare(requests: readonly string[], reuseText?: string, options?: AskDocumentPrepareOptions): Promise<boolean>;
  canKeep(): boolean;
  keep(): Promise<boolean>;
}
export interface AskDocumentMatchOutcome {
  readonly handled: boolean;
  readonly drafted: boolean;
  readonly reply: string | null;
}
export interface AskDocumentWorkspaceBinding {
  readonly conversation: AskDocumentConversation;
  readonly storageKey: string | null;
  readonly conversationRow: AskPhotoConversationRow;
  readonly currentLook: () => AskReusablePhotoLook | null;
  readonly previousLook: () => AskReusablePhotoLook | null;
  readonly onAllPhotos: (requestText?: string, othersOnly?: boolean) => void;
  readonly onNextPhoto: (requestText?: string) => void;
  readonly onMatchToOthers: (requestText: string) => Promise<AskDocumentMatchOutcome>;
  readonly register: (port: AskDocumentPort) => () => void;
  readonly batchControls: ReactNode;
}

function tabDocumentIdsKey(tabs: ReturnType<typeof useDocumentTabsStore.getState>['tabs']): string {
  return tabs.flatMap(tab => tab.session?.document ? [tab.session.document.id] : []).join('\n');
}

/** Inactive photos retain only conversation data. A keyed host owns the sole live native session. */
export function AskDocumentWorkspace({ children }: Readonly<{ children: (binding: AskDocumentWorkspaceBinding) => ReactNode }>) {
  const projectScopeId = useEffectiveAskProjectScopeId();
  const id = useEditorStore(state => projectScopeId ? '' : state.document?.id ?? '');
  // Only the open photos' ids: the tabs array is republished on every edit, slider ticks included.
  const tabDocumentIds = useDocumentTabsStore(state => tabDocumentIdsKey(state.tabs));
  const actions = useCanvasActions();
  const conversations = useRef(new AskDocumentConversations()).current;
  const projects = useLibraryStore(state => state.projects);
  const storageKey = id ? projectAskPhotoStorageKey(id, projects) : null;
  const batchVisiting = useRef(false);
  const conversationRow = useAskPhotoConversationRow(storageKey);
  const conversation = conversations.visit(id, conversationRow.key, !batchVisiting.current);
  const port = useRef<{ id: string; value: AskDocumentPort } | null>(null);
  const tickets = useRef(new Map<string, { source: WeakRef<Document>; generation: number }>());
  const running = useRef(false);
  const lifetime = useRef(true);
  // ids: the photos Review Each walks; keepable: Keep All is offered over them.
  const [batch, setBatch] = useState<{ ids: readonly string[]; message: string; keepable: boolean } | null>(null);
  const [notice, setNotice] = useState<{ documentId: string | null; message: string } | null>(null);
  const [working, setWorking] = useState(false);
  // A request that arrived while another run held the photos; cleared when that run ends.
  const [refused, setRefused] = useState(false);
  useLayoutEffect(() => {
    lifetime.current = true;
    bindActiveAskDocumentConversations(conversations);
    return () => {
      lifetime.current = false;
      // Strict Mode replays this effect at once; only a workspace still unmounted afterwards forgets its photos and
      // their Keep Undo receipts, so a replayed mount keeps them.
      queueMicrotask(() => {
        if (!lifetime.current) {
          bindActiveAskDocumentConversations(null);
          conversations.closeExcept(new Set());
        }
      });
    };
  }, [conversations]);
  useLayoutEffect(() => {
    conversations.closeExcept(new Set([id, ...(tabDocumentIds ? tabDocumentIds.split('\n') : [])]));
  }, [conversations, id, tabDocumentIds]);

  const waitForPort = async (documentId: string): Promise<AskDocumentPort | null> => {
    // The keyed host registers only after its source and restored draft have settled.
    const deadline = performance.now() + 120_000;
    while (lifetime.current && performance.now() < deadline && useEditorStore.getState().document?.id === documentId) {
      if (port.current?.id === documentId) return port.current.value;
      await new Promise<void>(resolve => setTimeout(resolve, 25));
    }
    return null;
  };
  const visit = async (tabId: string): Promise<AskDocumentPort | null> => {
    const tab = useDocumentTabsStore.getState().tabs.find(candidate => candidate.id === tabId);
    const documentId = tab?.session?.document?.id;
    if (!documentId || !actions || !lifetime.current) return null;
    try { await actions.switchDocumentTab(tabId); } catch { return null; }
    return waitForPort(documentId);
  };
  const currentReusableLook = () => {
    const editor = useEditorStore.getState();
    return editor.document?.id === id
      ? conversations.reusableLook(editor.document, editor.history.undoStack, storageKey) : null;
  };
  const previousReusableLook = () => {
    const previous = conversations.previousPhotoId();
    const session = useDocumentTabsStore.getState().tabs.find(tab => tab.session?.document?.id === previous)?.session;
    if (!session?.document) return null;
    return conversations.reusableLook(session.document, session.history.undoStack, projectAskPhotoStorageKey(session.document.id, projects));
  };
  const run = async (keep: boolean, requestText?: string, othersOnly = false) => {
    if (running.current) { setRefused(true); return; }
    if (!actions) return;
    const reusable = currentReusableLook();
    if (!keep && !reusable) {
      setBatch({ ids: [], message: COPY.noEditToRepeat, keepable: false });
      return;
    }
    if (!keep && reusable?.requiresMarkedArea) {
      setBatch({ ids: [], message: COPY.repeatMarkedArea, keepable: false });
      return;
    }
    const origin = useDocumentTabsStore.getState().activeTabId;
    const targets = keep ? [...(batch?.ids ?? [])] : useDocumentTabsStore.getState().tabs
      .filter(tab => tab.session?.document && (!othersOnly || tab.id !== origin)).map(tab => tab.id);
    if (targets.length === 0) {
      if (!keep) setBatch({ ids: [], message: COPY.noOtherOpenPhotos, keepable: false });
      return;
    }
    running.current = true; batchVisiting.current = true; setWorking(true);
    setNotice(null);
    if (!keep) tickets.current.clear();
    // Keep All and Review Each stay mounted (and busy) through a keep, so focus is not dropped.
    setBatch({ ids: keep ? targets : [], message: keep ? COPY.keeping : COPY.batchWorking, keepable: keep });
    const completed: string[] = [];
    const finish = () => {
      const failed = completed.length !== targets.length;
      const message = completed.length === 0 ? COPY.batchNoneReady(keep)
        : failed ? COPY.batchSomeFailed(completed.length, targets.length, keep)
          : keep ? COPY.batchKept(completed.length) : COPY.batchReady(completed.length, reusable?.sourceName);
      // After a keep, Review Each walks the photos that were not kept; after drafting, the ones that are ready.
      const ids = keep ? targets.filter(target => !completed.includes(target)) : completed;
      reviewIndex.current = 0;
      setBatch({ ids, message, keepable: !keep && ids.length > 0 });
    };
    try {
      for (const target of targets) {
        const live = await visit(target);
        if (!lifetime.current) return;
        const source = useEditorStore.getState().document;
        const entry = source ? conversations.visit(source.id, null, false) : null;
        const ticket = tickets.current.get(target);
        const authorized = !keep || source === ticket?.source.deref() && entry?.generation === ticket?.generation;
        const retainSourceDraft = reusable?.kind === 'draft' && target === origin;
        if (!live || !authorized) continue;
        const prepared = keep || retainSourceDraft || !!reusable
          && await live.prepare(reusable.requests, requestText, { reuseLook: reusable });
        if (prepared && live.canKeep() && (!keep || await live.keep())) {
          completed.push(target);
          if (!keep && source && entry) tickets.current.set(target, { source: new WeakRef(source), generation: entry.generation });
        }
      }
      if (origin && lifetime.current) await visit(origin);
      if (lifetime.current) finish();
    } catch {
      if (lifetime.current) finish();
    } finally {
      running.current = false; batchVisiting.current = false;
      if (lifetime.current) { setWorking(false); setRefused(false); }
    }
  };
  const runNextPhoto = async (requestText?: string) => {
    if (running.current) { setRefused(true); return; }
    if (!actions) return;
    const reusable = currentReusableLook();
    if (!reusable || reusable.requiresMarkedArea) {
      setBatch(null);
      setNotice({ documentId: id || null, message: reusable ? COPY.repeatMarkedArea : COPY.noEditToRepeat });
      return;
    }
    running.current = true; setWorking(true);
    setBatch(null);
    setNotice({ documentId: null, message: COPY.nextPhotoWorking });
    try {
      const opened = await openNextAskPhoto(actions);
      if (!lifetime.current) return;
      if (opened.status === 'last') {
        setNotice({ documentId: useEditorStore.getState().document?.id ?? null, message: COPY.noNextPhoto(opened.projectName) });
        return;
      }
      if (opened.status === 'failed') {
        setNotice({ documentId: useEditorStore.getState().document?.id ?? null, message: COPY.restoreFailed });
        return;
      }
      const live = await waitForPort(opened.documentId);
      if (!lifetime.current) return;
      if (!live) {
        setNotice({ documentId: opened.documentId, message: COPY.restoreFailed });
        return;
      }
      const prepared = await live.prepare(
        reusable.requests,
        requestText,
        { reuseLook: reusable },
      );
      if (!lifetime.current) return;
      setNotice({
        documentId: opened.documentId,
        message: prepared ? COPY.nextPhotoDrafted(opened.title, reusable.sourceName) : COPY.restoreFailed,
      });
    } catch {
      if (lifetime.current) setNotice({ documentId: useEditorStore.getState().document?.id ?? null, message: COPY.restoreFailed });
    } finally {
      running.current = false;
      if (lifetime.current) { setWorking(false); setRefused(false); }
    }
  };
  const runMatchToOthers = async (requestText: string): Promise<AskDocumentMatchOutcome> => {
    const currentDoc = useEditorStore.getState().document;
    if (running.current) return { handled: true, drafted: false, reply: COPY.stillWorking };
    if (!actions || !currentDoc) {
      return { handled: true, drafted: false, reply: ASK_COPY.matchNoPeers(null) };
    }
    running.current = true; setWorking(true);
    setBatch(null);
    setNotice({ documentId: currentDoc.id, message: COPY.matchingToOthers });
    try {
      const plan = await planMatchPhotoToOthers(currentDoc, actions);
      if (!lifetime.current || useEditorStore.getState().document?.id !== currentDoc.id) {
        return { handled: true, drafted: false, reply: null };
      }
      setNotice(null);
      const replyText = describeMatchPhotoToOthers(plan);
      if (plan.status !== 'ready') {
        return { handled: true, drafted: false, reply: replyText };
      }
      const live = await waitForPort(currentDoc.id);
      if (!lifetime.current || !live || useEditorStore.getState().document?.id !== currentDoc.id) {
        return { handled: true, drafted: false, reply: COPY.restoreFailed };
      }
      const prepared = await live.prepare([], requestText, {
        fallbackOperations: plan.operations,
        replyOverride: replyText,
      });
      return { handled: true, drafted: prepared, reply: prepared ? replyText : COPY.restoreFailed };
    } catch {
      if (lifetime.current) setNotice(null);
      return { handled: true, drafted: false, reply: COPY.restoreFailed };
    } finally {
      running.current = false;
      if (lifetime.current) { setWorking(false); setRefused(false); }
    }
  };
  const reviewIndex = useRef(0);
  const visibleNotice = notice && (notice.documentId === null || notice.documentId === id) ? notice : null;
  const refusedLine = refused ? <p role="status">{COPY.stillWorking}</p> : null;
  const controls = batch ? <section data-ask-open-photo-drafts="true" className="grid gap-2 border-b border-border p-3 text-[12px]">
    <p role="status">{batch.message}</p>
    {refusedLine}
    <div className="flex flex-wrap gap-2">
      {batch.keepable ? <button type="button" className={ASK_PRIMARY_CLASS} aria-disabled={working || undefined}
        onClick={() => { if (!working) void run(true); }}>{COPY.keepAll}</button> : null}
      {batch.ids.length > 0 ? <button type="button" className={ASK_CONTROL_CLASS} aria-disabled={working || undefined} onClick={() => {
        if (working) return;
        const target = batch.ids[reviewIndex.current++ % batch.ids.length];
        if (target) void visit(target);
      }}>{COPY.reviewEach}</button> : null}
      {!working ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => setBatch(null)}>{COPY.dismissNotice}</button> : null}
    </div>
  </section> : visibleNotice || refused ? <section data-ask-open-photo-drafts="true" className="flex items-center justify-between gap-2 border-b border-border p-3 text-[12px]">
    <div className="grid gap-1">
      {visibleNotice ? <p role="status">{visibleNotice.message}</p> : null}
      {refusedLine}
    </div>
    {!working && visibleNotice ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => setNotice(null)}>{COPY.dismissNotice}</button> : null}
  </section> : null;
  return <AskReferenceDrop documentId={id || null} className="relative h-full min-h-0 min-w-0">{children({
    conversation,
    storageKey,
    currentLook: currentReusableLook,
    previousLook: previousReusableLook,
    onAllPhotos: (text, othersOnly) => { void run(false, text, othersOnly); },
    onNextPhoto: text => { void runNextPhoto(text); },
    conversationRow,
    onMatchToOthers: text => runMatchToOthers(text),
    register: value => { const held = { id, value }; port.current = held; return () => { if (port.current === held) port.current = null; }; },
    batchControls: controls,
  })}</AskReferenceDrop>;
}
