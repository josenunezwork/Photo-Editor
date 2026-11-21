import { useLibraryStore } from '@/state/libraryStore';
import { projectAskPhotoStorageKey } from '@/ui/projects/projectAskPhotoMemory';
import { useEffectiveAskProjectScopeId } from './askProjectContext';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { openNextAskPhoto, planMatchPhotoToOthers } from '@/ui/automation/agentRun/creative/partner/askSetProject';
import {
  AskDocumentConversations,
  bindActiveAskDocumentConversations,
  collapseAskPhotoRequests,
  readAskEarlierKeep,
  type AskDocumentConversation,
} from './askDocumentConversations';
import { ASK_DOCUMENT_COPY as COPY } from './askDocumentCopy';

export interface AskDocumentPrepareOptions {
  readonly fallbackOperations?: readonly CreativeAssignmentOperationValueV1[];
  readonly replyOverride?: string | null;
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
  readonly previousRequests: () => readonly string[];
  readonly previousOperations: () => readonly CreativeAssignmentOperationValueV1[];
  readonly recordOperations: (operations: readonly CreativeAssignmentOperationValueV1[]) => void;
  readonly onAllPhotos: (requestText?: string) => void;
  readonly onNextPhoto: (requestText?: string) => void;
  readonly onMatchToOthers: (requestText: string) => Promise<AskDocumentMatchOutcome>;
  readonly register: (port: AskDocumentPort) => () => void;
  readonly batchControls: ReactNode;
}

/** Inactive photos retain only conversation data. A keyed host owns the sole live native session. */
export function AskDocumentWorkspace({ children }: Readonly<{ children: (binding: AskDocumentWorkspaceBinding) => ReactNode }>) {
  const projectScopeId = useEffectiveAskProjectScopeId();
  const id = useEditorStore(state => projectScopeId ? '' : state.document?.id ?? '');
  const tabs = useDocumentTabsStore(state => state.tabs);
  const actions = useCanvasActions();
  const conversations = useRef(new AskDocumentConversations()).current;
  const projects = useLibraryStore(state => state.projects);
  const storageKey = id ? projectAskPhotoStorageKey(id, projects) : null;
  const conversation = conversations.visit(id, storageKey);
  const port = useRef<{ id: string; value: AskDocumentPort } | null>(null);
  const tickets = useRef(new Map<string, { source: WeakRef<Document>; generation: number }>());
  const running = useRef(false);
  const lifetime = useRef(true);
  const [batch, setBatch] = useState<{ ids: readonly string[]; message: string; ready: boolean } | null>(null);
  const [notice, setNotice] = useState<{ documentId: string | null; message: string } | null>(null);
  const [working, setWorking] = useState(false);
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
    conversations.closeExcept(new Set([id, ...tabs.flatMap(tab => tab.session?.document ? [tab.session.document.id] : [])]));
  }, [conversations, id, tabs]);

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
    const live = conversations.reusableLook(id);
    if (live) return live;
    const earlier = readAskEarlierKeep(storageKey, useEditorStore.getState().document);
    if (earlier && (earlier.wordings.length > 0 || earlier.operations.length > 0)) {
      return { requests: collapseAskPhotoRequests(earlier.wordings), operations: earlier.operations };
    }
    return null;
  };
  const run = async (keep: boolean, requestText?: string) => {
    if (running.current || !actions) return;
    const reusable = currentReusableLook();
    const requests = reusable?.requests ?? [];
    const fallbackOperations = reusable?.operations ?? [];
    if (!keep && !requests.length && !fallbackOperations.length) {
      setBatch({ ids: [], message: COPY.noPrevious, ready: false });
      return;
    }
    const targets = keep ? [...(batch?.ids ?? [])] : useDocumentTabsStore.getState().tabs.filter(tab => tab.session?.document).map(tab => tab.id);
    const origin = useDocumentTabsStore.getState().activeTabId;
    running.current = true; setWorking(true);
    setNotice(null);
    if (!keep) tickets.current.clear();
    setBatch({ ids: targets, message: keep ? COPY.keeping : COPY.batchWorking, ready: false });
    const completed: string[] = [];
    try {
      for (const target of targets) {
        const live = await visit(target);
        if (!lifetime.current) return;
        const source = useEditorStore.getState().document;
        const entry = source ? conversations.visit(source.id) : null;
        const ticket = tickets.current.get(target);
        const authorized = !keep || source === ticket?.source.deref() && entry?.generation === ticket?.generation;
        const prepareOptions = fallbackOperations.length > 0 ? { fallbackOperations } : undefined;
        if (live && authorized && (keep ? live.canKeep() && await live.keep()
          : await live.prepare(requests, target !== origin ? requestText : undefined, prepareOptions) && live.canKeep())) {
          completed.push(target);
          if (!keep && source && entry) tickets.current.set(target, { source: new WeakRef(source), generation: entry.generation });
        }
      }
      if (origin && lifetime.current) await visit(origin);
      if (lifetime.current) setBatch({ ids: completed, message: completed.length !== targets.length ? COPY.batchFailed
        : keep ? COPY.batchKept(completed.length) : COPY.batchReady(completed.length), ready: !keep && completed.length > 0 });
    } catch {
      if (lifetime.current) setBatch({ ids: completed, message: COPY.batchFailed, ready: !keep && completed.length > 0 });
    } finally { running.current = false; if (lifetime.current) setWorking(false); }
  };
  const runNextPhoto = async (requestText?: string) => {
    if (running.current || !actions) return;
    const reusable = currentReusableLook();
    if (!reusable || (reusable.requests.length === 0 && reusable.operations.length === 0)) {
      setBatch(null);
      setNotice({ documentId: id || null, message: COPY.noEditToRepeat });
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
        reusable.operations.length > 0 ? { fallbackOperations: reusable.operations } : undefined,
      );
      if (!lifetime.current) return;
      setNotice({
        documentId: opened.documentId,
        message: prepared ? COPY.nextPhotoDrafted(opened.title) : COPY.restoreFailed,
      });
    } catch {
      if (lifetime.current) setNotice({ documentId: useEditorStore.getState().document?.id ?? null, message: COPY.restoreFailed });
    } finally {
      running.current = false;
      if (lifetime.current) setWorking(false);
    }
  };
  const runMatchToOthers = async (requestText: string): Promise<AskDocumentMatchOutcome> => {
    const currentDoc = useEditorStore.getState().document;
    if (running.current || !actions || !currentDoc) {
      return { handled: true, drafted: false, reply: COPY.noOtherPhotosToMatch };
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
      if (plan.status === 'no-peers') {
        return { handled: true, drafted: false, reply: COPY.noOtherPhotosToMatch };
      }
      if (plan.status === 'already-matched') {
        return {
          handled: true,
          drafted: false,
          reply: plan.sourceName ? COPY.alreadyMatchedToOthers(plan.sourceName) : COPY.alreadyMatchedToOpenPhotos,
        };
      }
      const live = await waitForPort(currentDoc.id);
      if (!lifetime.current || !live || useEditorStore.getState().document?.id !== currentDoc.id) {
        return { handled: true, drafted: false, reply: COPY.restoreFailed };
      }
      const replyText = plan.sourceName ? COPY.matchedToOthers(plan.sourceName) : COPY.matchedToOpenPhotos;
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
      if (lifetime.current) setWorking(false);
    }
  };
  const reviewIndex = useRef(0);
  const visibleNotice = notice && (notice.documentId === null || notice.documentId === id) ? notice : null;
  const controls = batch ? <section data-ask-open-photo-drafts="true" className="grid gap-2 border-b border-border p-3 text-[12px]">
    <p role="status">{batch.message}</p>
    {batch.ready ? <div className="flex flex-wrap gap-2">
      <button type="button" className={ASK_PRIMARY_CLASS} disabled={working} onClick={() => { void run(true); }}>{COPY.keepAll}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={working} onClick={() => {
        const target = batch.ids[reviewIndex.current++ % batch.ids.length];
        if (target) void visit(target);
      }}>{COPY.reviewEach}</button>
    </div> : null}
  </section> : visibleNotice ? <section data-ask-open-photo-drafts="true" className="flex items-center justify-between gap-2 border-b border-border p-3 text-[12px]">
    <p role="status">{visibleNotice.message}</p>
    {!working ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => setNotice(null)}>{COPY.dismissNotice}</button> : null}
  </section> : null;
  return <>{children({
    conversation,
    storageKey,
    previousRequests: () => conversations.previousSequence(),
    previousOperations: () => conversations.previousOperations(),
    recordOperations: ops => { conversations.recordOperations(id, ops); },
    onAllPhotos: text => { void run(false, text); },
    onNextPhoto: text => { void runNextPhoto(text); },
    onMatchToOthers: text => runMatchToOthers(text),
    register: value => { const held = { id, value }; port.current = held; return () => { if (port.current === held) port.current = null; }; },
    batchControls: controls,
  })}</>;
}
