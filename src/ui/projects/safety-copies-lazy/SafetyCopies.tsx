import { useEffect, useMemo, useState } from 'react';

import { pickDirectory, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink, linkedProjectPhoto, useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { showSafetyCopies, useSafetyCopiesView } from '@/lib/shell/safetyCopiesOpen';
import { SAFETY_COPIES_COPY as COPY, copiedText, copyingText, lookingText, problemText } from './safetyCopiesCopy';
import { SafetyCopiesDialog } from './SafetyCopiesDialog';
import { allowFolderAgain, copyNowForPerson, keepCopiesIn, loadSafetyCopies, useSafetyCopies } from './safetyCopiesStore';

const OFFER_KEY = 'gimpshop.safetyCopies.offerClosedAt';
const REMIND_AGAIN_MS = 30 * 24 * 60 * 60 * 1000;

function offerClosed(supported: boolean): boolean {
  try {
    const at = Number(localStorage.getItem(OFFER_KEY));
    // The folder is offered once. A browser that cannot do it reminds once a month.
    return at > 0 && (supported || Date.now() - at < REMIND_AGAIN_MS);
  } catch { return true; }
}

export async function chooseCopiesFolder(): Promise<void> {
  const handle = await pickDirectory(undefined, 'readwrite');
  if (handle) await keepCopiesIn(handle);
}

/** Counts open tabs with unsaved edits that belong to active projects (so the copied line never hides unsaved work). */
function useUnsavedProjectPhotosCount(): number {
  const tabs = useDocumentTabsStore(state => state.tabs);
  const activeTabId = useDocumentTabsStore(state => state.activeTabId);
  const activeDocument = useEditorStore(state => state.document);
  const activeDirty = useEditorStore(state => state.dirty);
  const linkEpoch = useProjectDocumentLinkStore(state => state.epoch);
  const projects = useLibraryStore(state => state.projects);
  return useMemo(() => {
    void linkEpoch;
    const byId = new Map(projects.map(project => [project.id, project]));
    const unsaved = new Set<string>();
    const check = (documentId: string | undefined, dirty: boolean) => {
      if (!documentId || !dirty) return;
      const link = getProjectDocumentLink(documentId);
      if (!link) return;
      const project = byId.get(link.projectId);
      if (linkedProjectPhoto(project, link)) unsaved.add(`${link.projectId}:${link.refId}`);
    };
    check(activeDocument?.id, activeDirty);
    for (const tab of tabs) {
      if (tab.id === activeTabId) continue;
      check(tab.session?.document?.id, tab.dirty || tab.session?.dirty === true);
    }
    return unsaved.size;
  }, [tabs, activeTabId, activeDocument, activeDirty, linkEpoch, projects]);
}

/** The state in one line, with the one thing to do about it. */
export function useSafetyCopiesLine(): { text: string; action: { label: string; run: () => Promise<void> } | null; problem: boolean } | null {
  const { folder, folderLost, copying, looking, problem, uncopied } = useSafetyCopies();
  const unsavedOpenPhotos = useUnsavedProjectPhotosCount();
  const [, setMinute] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setMinute(minute => minute + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (folderLost) return { text: COPY.folderLost, action: { label: COPY.chooseFolder, run: chooseCopiesFolder }, problem: true };
  if (!folder?.on) return null;
  const { name } = folder.handle;
  if (copying) return { text: copyingText(name, copying.name, copying.done, copying.total), action: null, problem: false };
  if (looking) return { text: lookingText(name), action: null, problem: false };
  if (problem === null) return { text: copiedText(name, folder.copiedAt, uncopied, unsavedOpenPhotos), action: null, problem: false };
  const action = problem === 'permission' ? { label: COPY.allow, run: allowFolderAgain }
    : problem === 'unreachable' ? { label: COPY.changeFolder, run: chooseCopiesFolder } : { label: COPY.tryAgain, run: copyNowForPerson };
  return { text: problemText(problem, name), action, problem: true };
}

/** On the Projects page: one quiet line, and the window behind it. */
export function SafetyCopies() {
  const view = useSafetyCopiesView();
  const folder = useSafetyCopies(state => state.folder);
  const line = useSafetyCopiesLine();
  const hasPhotos = useLibraryStore(state => state.projects.some(project => project.deletedAt === undefined && project.documents.length > 0));
  const supported = supportsDirectoryPicker();
  const [closed, setClosed] = useState(() => offerClosed(supported));
  useEffect(() => { void loadSafetyCopies().catch(() => undefined); }, []);
  const close = () => {
    setClosed(true);
    try { localStorage.setItem(OFFER_KEY, Date.now().toString()); } catch { /* It is asked again on the next visit. */ }
  };
  const offered = !line && !closed && hasPhotos && (!supported || folder === null);

  return <>
    {line ? <div className="flex flex-wrap items-center gap-x-2 px-4 pb-1 text-[12px] text-secondary" data-safety-copies-line={line.problem ? 'problem' : 'quiet'}>
      <button className="focus-ring min-h-6 rounded-inner text-left tabular-nums hover:text-primary" onClick={() => showSafetyCopies('folder')} type="button">{line.text}</button>
      {line.action ? <button className={BUTTON_GHOST} onClick={() => { void line.action?.run().catch(() => undefined); }} type="button">{line.action.label}</button> : null}
    </div> : null}
    {offered ? <div className="flex flex-wrap items-center gap-2 px-4 pb-2 text-[12px] text-secondary" data-safety-copies-offer="true">
      <p className="min-w-0">{supported ? COPY.offer : COPY.reminder}</p>
      {supported ? <button className={BUTTON_SECONDARY} onClick={() => showSafetyCopies('folder')} type="button">{COPY.chooseFolder}</button> : null}
      <button className={BUTTON_GHOST} onClick={close} type="button">{supported ? COPY.notNow : COPY.gotIt}</button>
    </div> : null}
    {view ? <SafetyCopiesDialog key={view} onClose={() => showSafetyCopies(null)} view={view} /> : null}
  </>;
}
