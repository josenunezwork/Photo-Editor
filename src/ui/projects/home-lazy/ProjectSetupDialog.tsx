import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Copy, LayoutGrid } from 'lucide-react';
import { brandKitLook, readBrandKits } from '@/lib/library/brandKitStore';
import { MAX_PROJECT_NAME_CHARS, projectNameLimitNote } from '@/lib/library/projectNames';
import type { LibraryProject } from '@/lib/library/types';
import { Dialog, Select } from '@/ui/primitives';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { TextField } from '@/ui/primitives/TextField';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { projectBriefPreview } from '@/ui/projects/detailModel';
import { SETUP_COPY, TEMPLATES_COPY as COPY } from './homeCopy';
import { captureProjectSetup, createProjectFromSetup, gridSummary, setupIsEmpty } from './projectSetup';
import { addProjectTemplate, PROJECT_TEMPLATE_LIMITS, readProjectTemplates, templateName, type ProjectSetupV1 } from './projectTemplateStore';

type Part = 'looks' | 'instructions' | 'grid' | 'colorTag' | 'exportPresets';
interface SetupRow { readonly part: Part; readonly label: string; readonly detail: string }
const NO_KIT = 'none';

/** One dialog for the two ways to use a project again: keep its setup as a template, or start the next project from it now. */
export function ProjectSetupDialog({ mode, project, onClose, onSaved, onCreated }: {
  readonly mode: 'template' | 'project';
  readonly project: LibraryProject;
  readonly onClose: () => void;
  readonly onSaved: (message: string) => void;
  readonly onCreated: (project: LibraryProject) => void;
}) {
  const [captured, setCaptured] = useState<ProjectSetupV1 | null>(null);
  const [left, setLeft] = useState<ReadonlySet<Part>>(new Set());
  const [kitId, setKitId] = useState(NO_KIT);
  const [name, setName] = useState(mode === 'template' ? project.name.slice(0, PROJECT_TEMPLATE_LIMITS.maxNameChars) : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  const formId = useId();
  const [allKits] = useState(() => { const read = readBrandKits(); return read.status === 'ok' ? read.kits : []; });
  // A setup takes a kit for its look; one without a look would start nothing.
  const kits = allKits.filter(kit => brandKitLook(kit) !== null);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  // The setup as it was when the dialog opened: an import finishing behind it must not change what is ticked.
  const opened = useRef(project);
  useEffect(() => {
    void captureProjectSetup(opened.current).then(setup => {
      if (!live.current) return;
      setCaptured(setup);
      setKitId(setup.brandKit?.id ?? NO_KIT);
    }, () => { if (live.current) setError(COPY.refusals.unreadable); });
  }, []);

  const rows = useMemo((): readonly SetupRow[] => captured ? [
    captured.looks.length > 0 ? { part: 'looks', label: captured.looks.length === 1 ? 'Look' : 'Looks', detail: captured.looks.map(look => look.name).join(', ') } : null,
    captured.instructions ? { part: 'instructions', label: SETUP_COPY.instructions, detail: projectBriefPreview(captured.instructions) ?? '' } : null,
    captured.grid ? { part: 'grid', label: 'Photo grid', detail: gridSummary(captured.grid) } : null,
    captured.colorTag ? { part: 'colorTag', label: 'Color label', detail: SETUP_COPY.color(captured.colorTag).replace(' label', '') } : null,
    captured.exportPresets.length > 0 ? { part: 'exportPresets', label: 'Export presets', detail: captured.exportPresets.map(preset => preset.name).join(', ') } : null,
  ].filter((row): row is SetupRow => row !== null) : [], [captured]);

  const kitOptions = [
    { value: NO_KIT, label: COPY.noBrandKit },
    ...kits.map(kit => ({ value: kit.id, label: kit.name })),
    ...(captured?.brandKit && !kits.some(kit => kit.id === captured.brandKit!.id) ? [{ value: captured.brandKit.id, label: (allKits.some(kit => kit.id === captured.brandKit!.id) ? COPY.brandKitWithoutLook : COPY.brandKitGone)(captured.brandKit.name) }] : []),
  ];

  const submit = async () => {
    if (busy || !captured) return;
    const kit = kits.find(entry => entry.id === kitId);
    const setup: ProjectSetupV1 = {
      looks: left.has('looks') ? [] : captured.looks,
      brandKit: kitId === NO_KIT ? null : kit ? { id: kit.id, name: kit.name } : captured.brandKit,
      instructions: left.has('instructions') ? null : captured.instructions,
      grid: left.has('grid') ? null : captured.grid,
      colorTag: left.has('colorTag') ? null : captured.colorTag,
      exportPresets: left.has('exportPresets') ? [] : captured.exportPresets,
    };
    const typed = mode === 'template' ? templateName(name) : name.trim();
    if (!typed) { setError(mode === 'template' ? COPY.refusals.name : null); input.current?.focus(); return; }
    if (mode === 'template') {
      if (setupIsEmpty(setup)) { setError(COPY.noneChosen); return; }
      if (readProjectTemplates().templates.some(template => template.name.toLowerCase() === typed.toLowerCase())) {
        setError(COPY.templateNameTaken(typed)); input.current?.focus(); return;
      }
      const result = addProjectTemplate(typed, setup);
      if (!result.ok) { setError(COPY.refusals[result.reason]); return; }
      onSaved(COPY.saved(typed));
      return;
    }
    setBusy(true);
    setError(null);
    try { onCreated(await createProjectFromSetup(typed, project.name, setup)); }
    catch { if (live.current) { setError(COPY.createFailed); setBusy(false); } }
  };

  const empty = captured !== null && rows.length === 0 && kits.length === 0 && !captured.brandKit;
  // A template of nothing would only be a name; an empty project is still worth making.
  const refused = !captured || !name.trim() || (mode === 'template' && empty);
  return <Dialog dismissable={!busy} icon={mode === 'template' ? LayoutGrid : Copy} initialFocusRef={input} onOpenChange={open => { if (!open) onClose(); }} open
    showCloseButton={!busy} subtitle={mode === 'template' ? COPY.saveSubtitle : COPY.duplicateSubtitle} surfaceWidthClass={DIALOG_WIDTH_MD}
    title={mode === 'template' ? COPY.saveTitle : COPY.duplicateTitle}
    footer={<>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} {...busyRefusal(busy, onClose)} type="button">{COPY.cancel}</button>
      <button aria-busy={busy || undefined} className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${BUSY_REFUSED_CLASS}`} {...busyRefusal(refused || busy)} form={formId} type="submit">
        <SteadyLabel busy={busy} rest={mode === 'template' ? COPY.save : COPY.create} working={COPY.creating} /></button>
    </>}>
    <form className="space-y-4" data-project-setup-dialog={mode} id={formId} onSubmit={event => { event.preventDefault(); void submit(); }}>
      <TextField data-project-setup-name="true" inputRef={input} label={COPY.name} maxLength={mode === 'template' ? PROJECT_TEMPLATE_LIMITS.maxNameChars : MAX_PROJECT_NAME_CHARS}
        note={mode === 'template' ? undefined : projectNameLimitNote(name)}
        onChange={event => { setName(event.currentTarget.value); setError(null); }} placeholder={mode === 'template' ? undefined : 'Name the new project'} readOnly={busy} value={name} />
      <section className="space-y-1">
        <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.includes}</h3>
        {captured === null && !error ? <p className="min-h-8 text-[12px] leading-8 text-secondary" role="status">{COPY.reading}</p> : null}
        {empty ? <p className="text-[12px] leading-5 text-secondary">{COPY.nothing}</p> : null}
        {rows.map(row => <div className="grid grid-cols-[168px_minmax(0,1fr)] items-center gap-x-3 pl-1.5" data-project-setup-part={row.part} key={row.part}>
          <Checkbox checked={!left.has(row.part)} disabled={busy} label={row.label} onChange={event => {
            const next = new Set(left);
            if (event.currentTarget.checked) next.delete(row.part); else next.add(row.part);
            setLeft(next); setError(null);
          }} />
          <span className={`truncate text-[12px] ${left.has(row.part) ? 'text-muted' : 'text-secondary'}`} title={row.detail}>{row.detail}</span>
        </div>)}
        {captured && kitOptions.length > 1 ? <div className="grid grid-cols-[168px_minmax(0,1fr)] items-center gap-x-3 pl-1.5 pt-1">
          <span className="text-[12px] text-primary">{COPY.brandKit}</span>
          <Select className="w-full" disabled={busy} label={COPY.brandKit} onChange={next => { setKitId(next); setError(null); }} options={kitOptions} value={kitId} />
        </div> : null}
      </section>
      <p className="text-[11px] leading-4 text-muted">{COPY.leftOut}</p>
      {error ? <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary" role="alert">{error}</p> : null}
    </form>
  </Dialog>;
}
