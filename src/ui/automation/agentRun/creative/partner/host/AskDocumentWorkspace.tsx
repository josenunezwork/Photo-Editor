import { askPhotoConversationKey } from '@/lib/library/askPhotoConversations';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { AskDocumentConversations, collapseAskPhotoRequests, type AskDocumentConversation } from './askDocumentConversations';
import { ASK_DOCUMENT_COPY as COPY } from './askDocumentCopy';

export interface AskDocumentPort {
  prepare(requests: readonly string[], reuseText?: string): Promise<boolean>;
  keep(): Promise<boolean>;
}
export interface AskDocumentWorkspaceBinding {
  readonly conversation: AskDocumentConversation;
  readonly storageKey: string | null;
  readonly previousRequests: () => readonly string[];
  readonly onAllPhotos: (requestText?: string) => void;
  readonly register: (port: AskDocumentPort) => () => void;
  readonly batchControls: ReactNode;
}

/** Inactive photos retain only conversation data. A keyed host owns the sole live native session. */
export function AskDocumentWorkspace({ children }: Readonly<{ children: (binding: AskDocumentWorkspaceBinding) => ReactNode }>) {
  const projectScopeId = useAgentWorkspaceStore(state => state.projectScopeId);
  const id = useEditorStore(state => projectScopeId ? '' : state.document?.id ?? '');
  const tabs = useDocumentTabsStore(state => state.tabs);
  const actions = useCanvasActions();
  const conversations = useRef(new AskDocumentConversations()).current;
  const projects = useLibraryStore(state => state.projects);
  const link = id ? getProjectDocumentLink(id) : undefined;
  const project = link ? projects.find(project => project.id === link.projectId && project.documents.some(photo => photo.id === link.refId)) : undefined;
  const storageKey = project && link ? askPhotoConversationKey(project.id, project.createdAt, link.refId) : null;
  const conversation = conversations.visit(id, storageKey);
  const port = useRef<{ id: string; value: AskDocumentPort } | null>(null);
  const tickets = useRef(new Map<string, { source: WeakRef<Document>; generation: number }>());
  const running = useRef(false);
  const lifetime = useRef(true);
  const [batch, setBatch] = useState<{ ids: readonly string[]; message: string; ready: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  useLayoutEffect(() => {
    lifetime.current = true;
    return () => {
      lifetime.current = false;
      // Strict Mode replays this effect at once; only a workspace still unmounted afterwards forgets its photos and
      // their Keep Undo receipts, so a replayed mount keeps them.
      queueMicrotask(() => { if (!lifetime.current) conversations.closeExcept(new Set()); });
    };
  }, [conversations]);
  useLayoutEffect(() => {
    conversations.closeExcept(new Set([id, ...tabs.flatMap(tab => tab.session?.document ? [tab.session.document.id] : [])]));
  }, [conversations, id, tabs]);

  const visit = async (tabId: string): Promise<AskDocumentPort | null> => {
    const tab = useDocumentTabsStore.getState().tabs.find(candidate => candidate.id === tabId);
    const documentId = tab?.session?.document?.id;
    if (!documentId || !actions || !lifetime.current) return null;
    try { await actions.switchDocumentTab(tabId); } catch { return null; }
    // The keyed host registers only after its source and restored draft have settled.
    const deadline = performance.now() + 120_000;
    while (lifetime.current && performance.now() < deadline && useEditorStore.getState().document?.id === documentId) {
      if (port.current?.id === documentId) return port.current.value;
      await new Promise<void>(resolve => setTimeout(resolve, 25));
    }
    return null;
  };
  const run = async (keep: boolean, requestText?: string) => {
    if (running.current || !actions) return;
    const requests = conversation.sequence.length ? collapseAskPhotoRequests(conversation.sequence) : conversations.previousSequence();
    if (!keep && !requests.length) { setBatch({ ids: [], message: COPY.noPrevious, ready: false }); return; }
    const targets = keep ? [...(batch?.ids ?? [])] : useDocumentTabsStore.getState().tabs.filter(tab => tab.session?.document).map(tab => tab.id);
    const origin = useDocumentTabsStore.getState().activeTabId;
    running.current = true; setWorking(true);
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
        if (live && authorized && (keep ? await live.keep() : await live.prepare(requests, target !== origin ? requestText : undefined))) {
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
  const reviewIndex = useRef(0);
  const controls = batch ? <section data-ask-open-photo-drafts="true" className="grid gap-2 border-b border-border p-3 text-[12px]">
    <p role="status">{batch.message}</p>
    {batch.ready ? <div className="flex flex-wrap gap-2">
      <button type="button" className={ASK_PRIMARY_CLASS} disabled={working} onClick={() => { void run(true); }}>{COPY.keepAll}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={working} onClick={() => {
        const target = batch.ids[reviewIndex.current++ % batch.ids.length];
        if (target) void visit(target);
      }}>{COPY.reviewEach}</button>
    </div> : null}
  </section> : null;
  return <>{children({ conversation, storageKey, previousRequests: () => conversations.previousSequence(), onAllPhotos: text => { void run(false, text); },
    register: value => { const held = { id, value }; port.current = held; return () => { if (port.current === held) port.current = null; }; }, batchControls: controls })}</>;
}
