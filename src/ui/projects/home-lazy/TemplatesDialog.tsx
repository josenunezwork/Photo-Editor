import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Copy, LayoutGrid } from 'lucide-react';

import { Trash2 } from '@/ui/icons/startupIcons';
import { Pencil } from '@/ui/icons/toolIcons';
import { ConfirmDialog, Dialog, Tooltip } from '@/ui/primitives';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_WIDTH_LG } from '@/ui/primitives/dialogLayout';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { GHOST, ICON_GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import type { ProjectCreationStart } from '@/ui/projects/useProjectCreationWorkflow';
import { TEMPLATES_COPY as COPY } from './homeCopy';
import { readSetupLookStates, setupProblems, setupSummary, type SetupLookState } from './projectSetup';
import {
  addProjectTemplate, deleteProjectTemplate, PROJECT_TEMPLATE_LIMITS, readProjectTemplates, renameProjectTemplate, templateName,
  type ProjectTemplateV1, type TemplateWrite,
} from './projectTemplateStore';
import { creationStart } from './StartFromPicker';

/** The first free "Name copy", "Name copy 2", …, within the name limit. */
function copyName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map(entry => entry.toLowerCase()));
  for (let turn = 1; ; turn += 1) {
    const suffix = turn === 1 ? ' copy' : ` copy ${turn.toString()}`;
    const next = name.slice(0, PROJECT_TEMPLATE_LIMITS.maxNameChars - suffix.length).trimEnd() + suffix;
    if (!used.has(next.toLowerCase())) return next;
  }
}

/** The person's own templates: use, rename, duplicate, delete. */
export function TemplatesDialog({ onClose, onUse }: { readonly onClose: () => void; readonly onUse: (start: ProjectCreationStart) => void }) {
  const [{ templates, unreadable }, setRead] = useState(readProjectTemplates);
  const [lookStates, setLookStates] = useState<ReadonlyMap<string, SetupLookState> | null>(null);
  const [renaming, setRenaming] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const [deleting, setDeleting] = useState<ProjectTemplateV1 | null>(null);
  const [message, setMessage] = useState<{ readonly text: string; readonly refused: boolean } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const focusRow = useRef<string | null>(null);
  const formId = useId();

  useEffect(() => {
    let live = true;
    void readSetupLookStates(templates.flatMap(template => template.setup.looks)).then(states => { if (live) setLookStates(states); });
    return () => { live = false; };
  }, [templates]);
  useLayoutEffect(() => {
    const id = focusRow.current;
    if (id === null || renaming || deleting) return;
    focusRow.current = null;
    const row = [...(list.current?.querySelectorAll<HTMLElement>('[data-project-template]') ?? [])].find(item => item.dataset.projectTemplate === id);
    (row?.querySelector<HTMLButtonElement>('button') ?? closeButton.current)?.focus();
  });

  const refresh = () => setRead(readProjectTemplates());
  /** True when it was saved. */
  const settle = (result: TemplateWrite): boolean => {
    setMessage(result.ok ? null : { text: COPY.refusals[result.reason], refused: true });
    if (result.ok) refresh();
    return result.ok;
  };
  const saveName = () => {
    if (!renaming) return;
    const next = templateName(renaming.name);
    if (templates.some(template => template.id !== renaming.id && template.name.toLowerCase() === next.toLowerCase())) {
      setMessage({ text: COPY.templateNameTaken(next), refused: true });
      return;
    }
    if (settle(renameProjectTemplate(renaming.id, next))) { focusRow.current = renaming.id; setRenaming(null); }
  };
  const confirmDelete = () => {
    if (!deleting) return;
    const index = templates.findIndex(template => template.id === deleting.id);
    const result = deleteProjectTemplate(deleting.id);
    if (!result.ok && result.reason !== 'missing') throw new ConfirmDialogRefusal(COPY.refusals[result.reason]);
    focusRow.current = (templates[index + 1] ?? templates[index - 1])?.id ?? '';
    setMessage({ text: COPY.deleted(deleting.name), refused: false });
    refresh();
  };

  return <>
    <Dialog description={COPY.description} escapeDismissable={renaming === null} icon={LayoutGrid} onOpenChange={open => { if (!open) onClose(); }} open scrollHint surfaceWidthClass={DIALOG_WIDTH_LG} title={COPY.title}
      footer={<>
        <p className={`mr-auto min-w-0 truncate text-[12px] ${message?.refused ? 'text-primary' : 'text-secondary'}`} role="status">{message?.text}</p>
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} ref={closeButton} type="button">{COPY.close}</button>
      </>}>
      <div className="mt-4 grid gap-2" data-project-templates="true">
        {unreadable > 0 ? <p className="text-[12px] text-secondary">{COPY.skipped(unreadable)}</p> : null}
        {templates.length === 0 ? <DialogEmptyState message={COPY.emptyHelp} spot="looks" title={COPY.empty} /> : null}
        <ul className="grid gap-1" ref={list}>
          {templates.map(template => {
            const problems = setupProblems(template.setup, lookStates);
            return <li className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded px-2 py-2 hover:bg-hover" data-project-template={template.id} key={template.id}>
              {renaming?.id === template.id ? <form className="col-span-2 flex items-center gap-2" id={formId} onSubmit={event => { event.preventDefault(); saveName(); }}>
                <input aria-label={COPY.renameName(template.name)} autoFocus className={TEXT_FIELD_CLASS.panel} maxLength={PROJECT_TEMPLATE_LIMITS.maxNameChars}
                  onChange={event => setRenaming({ id: template.id, name: event.currentTarget.value })} onFocus={event => event.currentTarget.select()}
                  onKeyDown={event => {
                    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
                    event.preventDefault(); event.stopPropagation(); focusRow.current = template.id; setMessage(null); setRenaming(null);
                  }} value={renaming.name} />
                <button className={GHOST} onClick={() => { focusRow.current = template.id; setMessage(null); setRenaming(null); }} type="button">{COPY.cancel}</button>
                <button className={SECONDARY} type="submit">{COPY.renameSave}</button>
              </form> : <>
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-primary" title={template.name}>{template.name}</p>
                  <p className="text-[12px] text-secondary" data-project-template-summary="true">{setupSummary(template.setup)}</p>
                  {problems.map(problem => <p className="text-[12px] text-primary" data-project-template-problem="true" key={problem}>{problem}</p>)}
                </div>
                <div className="flex items-center gap-1">
                  <button aria-label={COPY.newFromName(template.name)} className={SECONDARY} data-project-template-use="true" onClick={() => onUse(creationStart(template))} type="button">{COPY.use}</button>
                  <Tooltip content={COPY.rename} side="top"><button aria-label={COPY.renameName(template.name)} className={ICON_GHOST}
                    onClick={() => { setMessage(null); setRenaming({ id: template.id, name: template.name }); }} type="button"><Pencil aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip>
                  <Tooltip content={COPY.duplicate} side="top"><button aria-label={COPY.duplicateName(template.name)} className={ICON_GHOST}
                    onClick={() => settle(addProjectTemplate(copyName(template.name, templates.map(item => item.name)), template.setup))} type="button"><Copy aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip>
                  <Tooltip content={COPY.delete} side="top"><button aria-label={COPY.deleteName(template.name)} className={ICON_GHOST}
                    onClick={() => setDeleting(template)} type="button"><Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip>
                </div>
              </>}
            </li>;
          })}
        </ul>
      </div>
    </Dialog>
    <ConfirmDialog body={deleting ? COPY.deleteBody(deleting.name) : ''} confirmLabel={COPY.deleteConfirm} icon={Trash2} onConfirm={confirmDelete}
      onOpenChange={open => { if (!open) setDeleting(null); }} open={deleting !== null} title={COPY.deleteTitle} tone="danger" />
  </>;
}
