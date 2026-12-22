import { WaitRows } from '@/ui/primitives/Waiting';
import { ListMotion } from '@/ui/primitives/layoutMotion';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Download, Palette } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';
import {
  BRAND_KIT_LIMITS,
  brandKitFileName,
  deleteBrandKit,
  MAX_BRAND_KIT_FILE_BYTES,
  normalizeBrandKitSwatches,
  parseBrandKitFile,
  readBrandKits,
  saveBrandKit,
  serializeBrandKitFile,
  type BrandKitInput,
  type BrandKitsRead,
  type BrandKitV1,
  type BrandKitWriteResult,
} from '@/lib/library/brandKitStore';
import { saveTextFile } from '@/lib/export/encode';
import { useLibraryStore } from '@/state/libraryStore';
import { ColorSwatch, ConfirmDialog, Dialog, Select, Tooltip } from '@/ui/primitives';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';
import { BUTTON_SECONDARY_LARGE } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
// Type only: the Look reader pulls the engine and method code, so it is loaded at first use below.
import type { OtherProjectSavedLook } from '@/ui/projects/project-methods-lazy/projectMethodShare';
import { ICON_GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

// Cards sit on the dialog surface with a hairline ring; fields are filled, not recessed (docs/design/dialog-language.md).
const ROW = 'grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-floating bg-control-fill p-3';
const INPUT = 'focus-ring min-h-8 w-full rounded bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-inset aria-[invalid=true]:ring-danger';
const CHOOSE_LOOK = '__choose__';
const KEEP_CURRENT = '__keep__';
/** The form value each field edits. */
const FIELD_KEY = { name: 'name', look: 'lookKey', swatches: 'swatches' } as const;
/** Where focus goes once the form or a delete leaves the list: a kit's Edit button, or New Brand Kit…. */
type FocusReturn = { readonly kitId: string } | 'new';
/** A refusal: under the form field it is about, or above the list when it is about no field. */
interface DialogError { readonly text: string; readonly field?: 'name' | 'look' | 'swatches' }

interface BrandKitsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Test seam; the browser's localStorage otherwise. */
  readonly storage?: Storage | null;
  /** Test seam for reading saved looks from every project on this device. */
  readonly readLooks?: (signal: AbortSignal) => Promise<readonly OtherProjectSavedLook[]>;
}

interface FormState {
  readonly editing: BrandKitV1 | null;
  readonly name: string;
  readonly lookKey: string;
  readonly swatches: string;
}

const loadLookShare = () => import('@/ui/projects/project-methods-lazy/projectMethodShare');

/**
 * The full method parse for a Look brought in from a file. Loaded at first use because it pulls the
 * engine's method graph; if it cannot load (offline before first use), the store's shape check
 * stands and starting a set from the kit parses the Look in full anyway.
 */
async function lookTextReadable(lookText: string): Promise<boolean> {
  let parse: typeof import('@/lib/automation/generalImage/methodProtocol').parseStoredGeneralImageMethodDefinition;
  try {
    ({ parseStoredGeneralImageMethodDefinition: parse } = await import('@/lib/automation/generalImage/methodProtocol'));
  } catch {
    return true;
  }
  return parse(JSON.parse(lookText))?.schema === 'general-image-method-v6';
}

const lookKeyOf = (look: OtherProjectSavedLook) => `${look.projectId}\u0000${look.methodId}`;

function writeError(result: BrandKitWriteResult): string {
  switch (result.status) {
    case 'too-many': return COPY.errors.tooMany(BRAND_KIT_LIMITS.maxKits);
    case 'full': return COPY.errors.full;
    case 'unreadable': return COPY.errors.unreadable;
    case 'write-failed':
    case 'unavailable': return COPY.errors.writeFailed;
    default: return COPY.errors.invalid;
  }
}

function readFileText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsText(file, 'utf-8');
  });
}

/** Where the picker starts when the kit has no color yet. */
const FIRST_PICK = '#808080';

/** Colors as people write them: commas or spaces between, `#` optional, `#fff` for `#ffffff`. */
function readTypedColors(text: string): { readonly colors: readonly string[]; readonly unread: string | null } {
  const colors: string[] = [];
  let unread: string | null = null;
  for (const word of text.split(/[\s,;]+/u).filter(Boolean)) {
    const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/iu.exec(word);
    const color = normalizeBrandKitSwatches([short ? `#${short.slice(1).map(digit => digit + digit).join('')}` : word])?.[0];
    if (!color) unread ??= word;
    else if (!colors.includes(color)) colors.push(color);
  }
  return { colors, unread };
}

function SwatchRow({ swatches }: { readonly swatches: readonly string[] }) {
  return <span className="flex flex-wrap items-center gap-1.5">
    {swatches.map(swatch => <span aria-label={swatch} className="h-5 w-5 rounded-full ring-1 ring-inset ring-hairline" key={swatch}
      role="img" style={{ backgroundColor: swatch }} />)}
  </span>;
}

/** The kit's colors as bands on one tile, so a row is recognised before its name is read. */
function KitTile({ swatches }: { readonly swatches: readonly string[] }) {
  if (!swatches.length) return <span aria-hidden="true" className="flex h-9 w-14 items-center justify-center rounded bg-inset text-muted ring-1 ring-inset ring-hairline">
    <Palette className="h-4 w-4" />
  </span>;
  return <span aria-label={COPY.kitColors(swatches)} className="relative flex h-9 w-14 overflow-hidden rounded after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-hairline"
    data-brand-kit-swatches="true" role="img">
    {swatches.map(swatch => <span className="h-full flex-1" key={swatch} style={{ backgroundColor: swatch }} />)}
  </span>;
}

/** Hub dialog that creates, edits, saves to file, opens from file and deletes device-local brand kits. */
export function BrandKitsDialog({ open, onOpenChange, storage, readLooks }: BrandKitsDialogProps) {
  const store = storage === undefined ? undefined : storage;
  const [state, setState] = useState<BrandKitsRead>(() => readBrandKits(store));
  const [form, setForm] = useState<FormState | null>(null);
  const [looks, setLooks] = useState<readonly OtherProjectSavedLook[] | null>(null);
  const [looksFailed, setLooksFailed] = useState(false);
  const [error, setError] = useState<DialogError | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** The color in the open picker, before it joins the field. */
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<BrandKitV1 | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const looksRequest = useRef<AbortController | null>(null);
  const readLooksRef = useRef(readLooks);
  const formOpenRef = useRef(false);
  const live = useRef(true);
  // Bumped whenever the form opens or closes: a save that lands after that belongs to a form no longer shown.
  const formToken = useRef(0);
  const nameInput = useRef<HTMLInputElement>(null);
  const newKitButton = useRef<HTMLButtonElement>(null);
  const swatchInput = useRef<HTMLInputElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const lookSelect = useRef<HTMLButtonElement>(null);
  // Try Again leaves the page when pressed; focus moves to the look list once it can take it.
  const focusLooksOnLoad = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const kitList = useRef<HTMLUListElement>(null);
  const focusReturn = useRef<FocusReturn | null>(null);
  // Read by the dialog once its content has mounted: the name field when the form is open, else the
  // first kit's Edit button, else New Brand Kit…, so focus never starts on the close button.
  const initialFocus = useRef({
    get current(): HTMLElement | null {
      return nameInput.current ?? list.current?.querySelector<HTMLElement>('[data-brand-kit-edit]') ?? newKitButton.current;
    },
  }).current;
  const unreadableId = useId();
  const formId = useId();
  const errorId = useId();
  const limitId = useId();
  const noLooksId = useId();

  const formOpen = form !== null;
  useLayoutEffect(() => {
    readLooksRef.current = readLooks;
    formOpenRef.current = formOpen;
  });

  const loadLooks = useCallback(() => {
    looksRequest.current?.abort();
    const controller = new AbortController();
    looksRequest.current = controller;
    setLooks(null);
    setLooksFailed(false);
    const read = readLooksRef.current ?? (async (signal: AbortSignal) => {
      const library = useLibraryStore.getState();
      const projects = library.hydrated ? library.projects : undefined;
      return (await loadLookShare()).readOtherProjectMethods('', projects, signal);
    });
    void read(controller.signal).then(items => {
      if (live.current && !controller.signal.aborted) {
        if (looksRequest.current === controller) looksRequest.current = null;
        setLooks(items);
      }
    }).catch(() => {
      if (live.current && !controller.signal.aborted) {
        if (looksRequest.current === controller) looksRequest.current = null;
        setLooksFailed(true);
      }
    });
  }, []);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; looksRequest.current?.abort(); looksRequest.current = null; };
  }, []);
  useEffect(() => {
    if (open) setState(readBrandKits(store));
  }, [open, store]);
  // A status line and cached look list belong to the visit that made them: closing resets both.
  useEffect(() => {
    if (!open) {
      looksRequest.current?.abort();
      looksRequest.current = null;
      setLooks(null);
      setLooksFailed(false);
      return;
    }
    setMessage(null);
    setError(null);
    if (formOpenRef.current) loadLooks();
  }, [open, loadLooks]);

  const refresh = () => setState(readBrandKits(store));
  const kits = state.status === 'ok' ? state.kits : [];
  const writable = state.status === 'ok';
  // Refused, not disabled: the buttons stay in the tab order and read out why from the alert above.
  const refused = writable ? {} : { 'aria-disabled': true, 'aria-describedby': unreadableId };
  // Kits kept but not shown count too: the store refuses the next one either way, so say so before the form is filled in.
  const atLimit = state.status === 'ok' && state.kits.length + state.unreadableCount >= BRAND_KIT_LIMITS.maxKits;
  const addRefused = atLimit ? { 'aria-disabled': true, 'aria-describedby': limitId } : refused;

  useEffect(() => {
    if (!focusLooksOnLoad.current || (looks === null && !looksFailed)) return;
    focusLooksOnLoad.current = false;
    (looks === null ? saveButton.current : lookSelect.current ?? saveButton.current)?.focus();
  }, [looks, looksFailed]);
  useEffect(() => {
    if (formOpen) nameInput.current?.focus();
  }, [formOpen]);
  // After every commit: a pending return lands once the form has closed and the list shows again.
  useEffect(() => {
    const target = focusReturn.current;
    if (!target || formOpen || deleting) return;
    focusReturn.current = null;
    const row = target === 'new' ? null
      : [...(list.current?.querySelectorAll<HTMLElement>('[data-brand-kit-id]') ?? [])].find(item => item.dataset.brandKitId === target.kitId);
    const edit = row?.querySelector<HTMLButtonElement>('[data-brand-kit-edit]');
    (edit ?? newKitButton.current)?.focus();
  });

  // Looks loaded and there are none to pick: the list would hold only its prompt, so the instruction takes its place.
  const noLooksToPick = form !== null && !form.editing && !looksFailed && looks !== null && looks.length === 0;

  const closeForm = () => {
    formToken.current += 1;
    focusReturn.current = form?.editing ? { kitId: form.editing.id } : 'new';
    setForm(null);
    setError(null);
  };

  const startForm = (editing: BrandKitV1 | null) => {
    if (!writable || (atLimit && !editing)) return;
    setError(null);
    setMessage(null);
    formToken.current += 1;
    setForm({ editing, name: editing?.name ?? '', lookKey: editing ? KEEP_CURRENT : '', swatches: editing?.swatches.join(', ') ?? '' });
    if (looks === null && !looksRequest.current) loadLooks();
  };

  /** Says what is wrong under its field and puts the person there. */
  const refuse = (field: NonNullable<DialogError['field']>, text: string) => {
    setError({ field, text });
    ({ name: nameInput, look: lookSelect, swatches: swatchInput })[field].current?.focus();
  };

  const submit = async () => {
    if (!form || busy || noLooksToPick) return;
    const name = form.name.trim();
    if (!name) { refuse('name', COPY.errors.name); return; }
    const { colors: swatches, unread } = readTypedColors(form.swatches);
    if (unread) { refuse('swatches', COPY.errors.swatches(unread)); return; }
    if (swatches.length > BRAND_KIT_LIMITS.maxSwatches) { refuse('swatches', COPY.errors.tooManySwatches); return; }
    let lookName: string;
    let lookText: string;
    if (form.lookKey === KEEP_CURRENT && form.editing) {
      lookName = form.editing.lookName;
      lookText = form.editing.lookText;
    } else {
      const look = looks?.find(entry => lookKeyOf(entry) === form.lookKey);
      if (!look) { refuse('look', COPY.errors.look); return; }
      setBusy(true);
      const token = formToken.current;
      try {
        const { serializeProjectLookFile } = await loadLookShare();
        lookText = await serializeProjectLookFile({ name: look.name }, { version: look.version, proof: look.proof });
      } catch {
        if (live.current) {
          setBusy(false);
          setError({ field: 'look', text: COPY.errors.lookUnreadable });
          // Save stays focusable while busy; if focus still left it, put it back beside the reason.
          const active = document.activeElement;
          if (!active || active === document.body) saveButton.current?.focus();
        }
        return;
      }
      if (!live.current) return;
      setBusy(false);
      if (token !== formToken.current) return;
      lookName = look.name;
    }
    const input: BrandKitInput = { ...(form.editing ? { id: form.editing.id } : {}), name, swatches, lookName, lookText };
    const result = saveBrandKit(input, store);
    if (result.status !== 'saved') {
      setError(result.status === 'invalid' ? { field: 'look', text: COPY.errors.lookUnreadable } : { text: writeError(result) });
      return;
    }
    closeForm();
    setMessage(COPY.saved(result.kit.name));
    refresh();
  };

  const saveToFile = (kit: BrandKitV1) => {
    const fileName = brandKitFileName(kit.name);
    saveTextFile(fileName, serializeBrandKitFile(kit), 'application/json;charset=utf-8');
    setMessage(COPY.fileSaved(fileName));
  };

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setMessage(null);
    if (file.size > MAX_BRAND_KIT_FILE_BYTES) { setError({ text: COPY.errors.fileTooLarge }); return; }
    let text: string;
    try { text = await readFileText(file); } catch { if (live.current) setError({ text: COPY.errors.fileInvalid }); return; }
    if (!live.current) return;
    const parsed = parseBrandKitFile(text);
    if (!parsed || !(await lookTextReadable(parsed.lookText))) { if (live.current) setError({ text: COPY.errors.fileInvalid }); return; }
    if (!live.current) return;
    const current = readBrandKits(store);
    const name = parsed.name.replace(/\s+/g, ' ').trim();
    if (current.status === 'ok' && current.kits.some(kit => kit.name === name && kit.lookText === parsed.lookText)) {
      setError({ text: COPY.errors.duplicate(name) });
      return;
    }
    const result = saveBrandKit(parsed, store);
    if (result.status !== 'saved') { setError({ text: writeError(result) }); return; }
    setMessage(COPY.imported(result.kit.name));
    refresh();
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const result = deleteBrandKit(deleting.id, store);
    if (result.status !== 'deleted' && result.status !== 'missing') throw new ConfirmDialogRefusal(writeError(result));
    const index = kits.findIndex(kit => kit.id === deleting.id);
    const left = kits.filter(kit => kit.id !== deleting.id);
    const next = left[Math.min(Math.max(index, 0), left.length - 1)];
    focusReturn.current = next ? { kitId: next.id } : 'new';
    setMessage(COPY.deleted(deleting.name));
    refresh();
  };

  // While the look is prepared the save has already read the form, so the fields hold still until it lands.
  const editForm = (patch: Partial<FormState>) => {
    if (!form || busy) return;
    setForm({ ...form, ...patch });
    // Changing the field answers its refusal; one about another field stays.
    if (error && (!error.field || FIELD_KEY[error.field] in patch)) setError(null);
  };
  /** What marks a field refused and ties it to the sentence under it. */
  const refusal = (field: NonNullable<DialogError['field']>) =>
    error?.field === field ? { 'aria-describedby': errorId, 'aria-invalid': true } : {};
  const fieldError = (field: NonNullable<DialogError['field']>) =>
    error?.field === field ? <p className="text-[12px] text-ai-error-raised" id={errorId} role="alert">{error.text}</p> : null;

  // The dialog takes the form's title, so the one heading on screen names what is being done.
  const typedColors = readTypedColors(form?.swatches ?? '').colors;
  const addPickedColor = (color: string) => {
    setPicked(null);
    if (!form || typedColors.includes(color)) return;
    const typed = form.swatches.trim().replace(/[\s,;]+$/u, '');
    editForm({ swatches: typed ? `${typed}, ${color}` : color });
  };
  const chosenLook = form ? looks?.find(look => lookKeyOf(look) === form.lookKey) : undefined;
  const formTitle = form ? form.editing ? COPY.formEditTitle : COPY.formNewTitle : undefined;
  const formView = form ? <form aria-label={formTitle} className="grid gap-4" data-brand-kit-form="true" id={formId}
    onSubmit={event => { event.preventDefault(); void submit(); }}>
    <div className="grid gap-1.5">
      <label className="grid gap-1 text-[12px] text-secondary">
        {COPY.nameLabel}
        <input {...refusal('name')} className={INPUT} maxLength={60} readOnly={busy} ref={nameInput} onChange={event => editForm({ name: event.currentTarget.value })} value={form.name} />
      </label>
      {fieldError('name')}
    </div>
    <div className="grid gap-1 text-[12px] text-secondary">
      <span>{COPY.lookFieldLabel}</span>
      {noLooksToPick ? <p className="text-[13px] text-primary" id={noLooksId} role="status">{COPY.noLooks}</p> : <Select
        className="h-auto min-h-8 w-full bg-control-fill px-2.5 text-[13px] hover:bg-control-fill-hover"
        describedBy={error?.field === 'look' ? errorId : undefined}
        disabled={busy || (looks === null && !form.editing)}
        invalid={error?.field === 'look'}
        label={COPY.lookFieldLabel}
        onChange={next => editForm({ lookKey: next === CHOOSE_LOOK ? '' : next })}
        options={[
          form.editing
            ? { value: KEEP_CURRENT, label: COPY.keepCurrentLook(form.editing.lookName) }
            : { value: CHOOSE_LOOK, label: COPY.chooseLook },
          ...(looks ?? []).map(look => ({ value: lookKeyOf(look), label: COPY.lookOption(look.name, look.projectName) })),
        ]}
        triggerRef={lookSelect}
        value={form.lookKey === '' ? CHOOSE_LOOK : form.lookKey}
      />}
      {chosenLook && (chosenLook.samplePreviewDataUrl || chosenLook.settingsSummary) ? <div className="mt-1 flex min-w-0 items-center gap-2" data-brand-kit-look-preview="true">
        {chosenLook.samplePreviewDataUrl ? <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-inset ring-1 ring-inset ring-hairline">
          <img alt="" className="max-h-full max-w-full object-contain" draggable={false} src={chosenLook.samplePreviewDataUrl} />
        </span> : null}
        <span className="min-w-0 text-[12px] leading-4 text-secondary">{chosenLook.settingsSummary}</span>
      </div> : null}
      {fieldError('look')}
    </div>
    {looksFailed ? <div className="flex flex-wrap items-center gap-2">
      <p className="text-[12px] text-primary" role="status">{COPY.looksFailed}</p>
      <button className={SECONDARY} onClick={() => { focusLooksOnLoad.current = true; loadLooks(); }} type="button">{COPY.looksRetry}</button>
    </div>
      : looks === null ? <WaitRows local className="" name="your saved Looks" rows={2} status={COPY.looksLoading} /> : null}
    <div className="grid gap-1.5">
      <label className="grid gap-1 text-[12px] text-secondary">
        {COPY.swatchesLabel}
        <input {...refusal('swatches')} className={INPUT} onChange={event => editForm({ swatches: event.currentTarget.value })} readOnly={busy}
          placeholder="#ffffff, #f4f3ef" ref={swatchInput} value={form.swatches} />
        <span className="text-[11px] text-muted">{COPY.swatchesHint}</span>
      </label>
      {fieldError('swatches')}
      {/* Outside the label: the preview's swatch names must not join the field's accessible name. */}
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        <SwatchRow swatches={typedColors} />
        {/* The picker reports every tick; the color joins the field once, when it closes. */}
        <ColorSwatch disabled={busy || typedColors.length >= BRAND_KIT_LIMITS.maxSwatches} disabledReason={busy ? undefined : COPY.errors.tooManySwatches}
          label={COPY.addColor} onChange={setPicked} onClose={addPickedColor} value={picked ?? typedColors.at(-1) ?? FIRST_PICK} />
      </div>
    </div>
  </form> : null;

  // Pinned below the scrolling body: a long list of kits never pushes the one main action out of view.
  const footer = form ? <>
    {/* Refused, not disabled, while the save is in flight: the save has already read the form and lands either way. */}
    <button aria-disabled={busy || undefined} className={DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} onClick={() => { if (!busy) closeForm(); }} type="button">{COPY.cancel}</button>
    <button aria-describedby={noLooksToPick ? noLooksId : undefined} aria-disabled={busy || noLooksToPick || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} form={formId} ref={saveButton} type="submit">{busy ? COPY.saving : COPY.save}</button>
  </> : <>
    {/* In the footer, so an outcome never pushes the rows down under the pointer. */}
    {message ? <p className="mr-auto min-w-0 truncate text-[12px] text-secondary" role="status" title={message}>{message}</p> : null}
    <button className={BUTTON_SECONDARY_LARGE} {...addRefused} onClick={() => { if (writable && !atLimit && fileInput.current) { fileInput.current.value = ''; fileInput.current.click(); } }} type="button">{COPY.openFile}</button>
    <button className={`${DIALOG_SUBMIT_BUTTON_CLASS} shrink-0 whitespace-nowrap`} {...addRefused} onClick={() => startForm(null)} ref={newKitButton} type="button">{COPY.newKit}</button>
  </>;

  return <>
    <Dialog description={form ? COPY.formDescription : COPY.description} dismissable={!busy} footer={footer} icon={Palette} initialFocusRef={initialFocus} onOpenChange={onOpenChange} open={open} scrollHint surfaceWidthClass={DIALOG_WIDTH_MD} title={formTitle ?? COPY.title}>
      <div className="mt-4 grid gap-3" data-brand-kits-dialog="true">
        {state.status === 'unreadable' ? <p className="text-[12px] text-primary" id={unreadableId} role="alert">{COPY.unreadable}</p> : null}
        {state.status === 'ok' && state.unreadableCount ? <p className="text-[12px] text-secondary">{COPY.skipped(state.unreadableCount)}</p> : null}
        {atLimit && !form ? <p className="text-[12px] text-secondary" id={limitId}>{COPY.errors.tooMany(BRAND_KIT_LIMITS.maxKits)}</p> : null}
        {error && !error.field ? <p className="rounded-floating bg-danger-surface px-3 py-2 text-[12px] text-primary ring-1 ring-inset ring-danger" role="alert">{error.text}</p> : null}
        {formView ?? <div className="grid gap-3" ref={list}>
          {state.status === 'ok' && !kits.length ? <DialogEmptyState icon={Palette} message={COPY.emptyHelp} title={COPY.empty} /> : null}
          {kits.length ? <ul aria-label={COPY.title} className="grid gap-2" ref={kitList}>
            <ListMotion of={kitList} order={kits.map(kit => kit.id)} />
            {kits.map(kit => <li className={ROW} data-brand-kit-id={kit.id} key={kit.id}>
              <KitTile swatches={kit.swatches} />
              <div className="grid min-w-0 gap-0.5">
                <span className="truncate text-[13px] font-medium text-primary" title={kit.name}>{kit.name}</span>
                <span className="truncate text-[12px] text-secondary" title={kit.lookName}>{COPY.lookLabel(kit.lookName)}</span>
              </div>
              <div className="flex items-center gap-1">
                <button aria-label={`${COPY.edit} ${kit.name}`} className={SECONDARY} data-brand-kit-edit="true" onClick={() => startForm(kit)} type="button">{COPY.edit}</button>
                <Tooltip content={COPY.saveToFile} side="top"><button aria-label={`${COPY.saveToFile} ${kit.name}`} className={ICON_GHOST} onClick={() => saveToFile(kit)} type="button">
                  <Download aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip>
                <Tooltip content={COPY.delete} side="top"><button aria-label={`${COPY.delete} ${kit.name}`} className={ICON_GHOST} onClick={() => setDeleting(kit)} type="button">
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip>
              </div>
            </li>)}
          </ul> : null}
        </div>}
        <input accept=".json,application/json" className="sr-only" data-brand-kit-file-input="true"
          onChange={event => void openFile(event.currentTarget.files?.[0])} ref={fileInput} tabIndex={-1} type="file" />
      </div>
    </Dialog>
    <ConfirmDialog body={deleting ? COPY.deleteBody(deleting.name) : ''} confirmLabel={COPY.deleteConfirm} icon={Trash2} tone="danger"
      onConfirm={confirmDelete} onOpenChange={next => { if (!next) setDeleting(null); }} open={deleting !== null} title={COPY.deleteTitle} />
  </>;
}

export default BrandKitsDialog;
