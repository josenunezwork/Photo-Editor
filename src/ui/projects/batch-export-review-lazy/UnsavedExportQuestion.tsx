import { useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { Dialog } from '@/ui/primitives';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogChecklist, type DialogFact } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';

const COPY = {
  title: (count: number) => `${countNoun(count, 'photo')} ${count === 1 ? 'has' : 'have'} unsaved changes`,
  meaning: 'Export as Saved leaves these changes out of the files.',
  list: 'Photos with unsaved changes',
  leftTitle: (count: number) => `${countNoun(count, 'photo')} could not be saved`,
  cancel: 'Cancel',
  asSaved: 'Export as Saved',
  saveAll: 'Save All and Export',
  saving: 'Saving…',
  failed: 'The photos could not be saved. Save them in the editor, then export again.',
} as const;

interface UnsavedExportQuestionProps {
  readonly projectId: string;
  readonly photos: readonly LibraryDocumentRef[];
  readonly onCancel: () => void;
  /** The export goes on; what is unsaved by then goes out as it was last saved. */
  readonly onContinue: () => void;
}

/** Asked before an export's settings: whether edits that are only in the open photos go out too. */
export function UnsavedExportQuestion({ projectId, photos, onCancel, onContinue }: UnsavedExportQuestionProps) {
  const [saving, setSaving] = useState(false);
  const [left, setLeft] = useState<readonly DialogFact[] | null>(null);
  const [failed, setFailed] = useState(false);
  const saveAllRef = useRef<HTMLButtonElement>(null);
  const saveAll = async () => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const { saveAllPhotos } = await import('@/ui/projects/saveAllPhotos');
      const { tabs, activeTabId } = useDocumentTabsStore.getState();
      const live = useEditorStore.getState().document;
      const open = photos.flatMap(({ id }) => projectEditorSession(projectId, id, tabs, activeTabId, live)?.document.id ?? []);
      const outcome = await saveAllPhotos(new Set(open));
      if (outcome.left.length === 0) { onContinue(); return; }
      setLeft(outcome.left.map(({ title, reason }) => ({ label: `“${title}”: ${reason}`, tone: 'warn' })));
    } catch { setFailed(true); }
    setSaving(false);
  };
  const facts = left ?? photos.map(({ title }): DialogFact => ({ label: title, tone: 'muted' }));
  return (
    <Dialog
      dismissable={!saving}
      footer={<>
        <button aria-disabled={saving || undefined} className={DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} onClick={() => { if (!saving) onCancel(); }} type="button">{COPY.cancel}</button>
        <button aria-disabled={saving || undefined} className={BUTTON_SECONDARY_LARGE} onClick={() => { if (!saving) onContinue(); }} type="button">{COPY.asSaved}</button>
        <button aria-disabled={saving || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={() => { void saveAll(); }} ref={saveAllRef} type="button">
          <SteadyLabel busy={saving} rest={COPY.saveAll} working={COPY.saving} />
        </button>
      </>}
      icon={TriangleAlert}
      initialFocusRef={saveAllRef}
      onOpenChange={(open) => { if (!open && !saving) onCancel(); }}
      open
      title={left ? COPY.leftTitle(left.length) : COPY.title(photos.length)}
      tone="warn"
    >
      <div className="mt-3 grid gap-3 text-[12px] leading-5 text-secondary">
        <p role={failed ? 'alert' : undefined}>{failed ? COPY.failed : COPY.meaning}</p>
        <DialogChecklist facts={facts} label={COPY.list} />
      </div>
    </Dialog>
  );
}
