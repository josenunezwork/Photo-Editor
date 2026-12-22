import { WaitRows } from '@/ui/primitives/Waiting';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Palette, Trash2 } from 'lucide-react';
import {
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
import { ConfirmDialog, Dialog, Select } from '@/ui/primitives';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
// Type only: the Look reader pulls the engine and method code, so it is loaded at first use below.
import type { OtherProjectSavedLook } from '@/ui/projects/project-methods-lazy/projectMethodShare';
import { GHOST, PRIMARY } from '@/ui/projects/projectButtonStyles';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

// Cards sit on the dialog surface with a hairline ring; fields are filled, not recessed (docs/design/dialog-language.md).
const SECTION = 'grid gap-3 rounded-floating bg-control-fill p-3';
const INPUT = 'focus-ring min-h-8 w-full rounded bg-control-fill px-2.5 text-[13px] text-primary transition-colors duration-150 ease-pro placeholder:text-muted hover:bg-control-fill-hover';
/** Secondary on the dialog surface: the field fill, which stays visible on white (the lifted fill is white in light). */
const BUTTON = 'btn btn-quiet focus-ring mo-press inline-flex min-h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';
const CHOOSE_LOOK = '__choose__';
const KEEP_CURRENT = '__keep__';
/** Where focus goes once the form or a delete leaves the list: a kit's Edit button, or New Brand Kit…. */
type FocusReturn = { readonly kitId: string } | 'new';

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
    case 'too-many': return COPY.errors.tooMany;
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

function SwatchRow({ swatches }: { readonly swatches: readonly string[] }) {
  if (!swatches.length) return null;
  return <span className="flex items-center gap-1" data-brand-kit-swatches="true">
    {swatches.map(swatch => <span aria-label={swatch} className="h-4 w-4 rounded-full ring-1 ring-inset ring-hairline" key={swatch}
      role="img" style={{ backgroundColor: swatch }} />)}
  </span>;
}

/** Hub dialog that creates, edits, saves to file, opens from file and deletes device-local brand kits. */
export function BrandKitsDialog({ open, onOpenChange, storage, readLooks }: BrandKitsDialogProps) {
  const store = storage === undefined ? undefined : storage;
  const [state, setState] = useState<BrandKitsRead>(() => readBrandKits(store));
  const [form, setForm] = useState<FormState | null>(null);
  const [looks, setLooks] = useState<readonly OtherProjectSavedLook[] | null>(null);
  const [looksFailed, setLooksFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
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
  const saveButton = useRef<HTMLButtonElement>(null);
  const lookSelect = useRef<HTMLButtonElement>(null);
  // Try Again leaves the page when pressed; focus moves to the look list once it can take it.
  const focusLooksOnLoad = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const focusReturn = useRef<FocusReturn | null>(null);
  // Read by the dialog once its content has mounted: the name field when the form is open, else the
  // first kit's Edit button, else New Brand Kit…, so focus never starts on the close button.
  const initialFocus = useRef({
    get current(): HTMLElement | null {
      return nameInput.current ?? list.current?.querySelector<HTMLElement>('[data-brand-kit-edit]') ?? newKitButton.current;
    },
  }).current;
  const unreadableId = useId();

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

  const closeForm = () => {
    formToken.current += 1;
    focusReturn.current = form?.editing ? { kitId: form.editing.id } : 'new';
    setForm(null);
    setError(null);
  };

  const startForm = (editing: BrandKitV1 | null) => {
    if (!writable) return;
    setError(null);
    setMessage(null);
    formToken.current += 1;
    setForm({ editing, name: editing?.name ?? '', lookKey: editing ? KEEP_CURRENT : '', swatches: editing?.swatches.join(', ') ?? '' });
    if (looks === null && !looksRequest.current) loadLooks();
  };

  const submit = async () => {
    if (!form || busy) return;
    const name = form.name.trim();
    if (!name) { setError(COPY.errors.name); return; }
    const swatches = normalizeBrandKitSwatches(form.swatches.split(','));
    if (!swatches) { setError(COPY.errors.swatches); return; }
    let lookName: string;
    let lookText: string;
    if (form.lookKey === KEEP_CURRENT && form.editing) {
      lookName = form.editing.lookName;
      lookText = form.editing.lookText;
    } else {
      const look = looks?.find(entry => lookKeyOf(entry) === form.lookKey);
      if (!look) { setError(COPY.errors.look); return; }
      setBusy(true);
      const token = formToken.current;
      try {
        const { serializeProjectLookFile } = await loadLookShare();
        lookText = await serializeProjectLookFile({ name: look.name }, { version: look.version, proof: look.proof });
      } catch {
        if (live.current) {
          setBusy(false);
          setError(COPY.errors.lookUnreadable);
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
    if (result.status !== 'saved') { setError(result.status === 'invalid' ? COPY.errors.lookUnreadable : writeError(result)); return; }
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
    if (file.size > MAX_BRAND_KIT_FILE_BYTES) { setError(COPY.errors.fileTooLarge); return; }
    let text: string;
    try { text = await readFileText(file); } catch { if (live.current) setError(COPY.errors.fileInvalid); return; }
    if (!live.current) return;
    const parsed = parseBrandKitFile(text);
    if (!parsed || !(await lookTextReadable(parsed.lookText))) { if (live.current) setError(COPY.errors.fileInvalid); return; }
    if (!live.current) return;
    const current = readBrandKits(store);
    const name = parsed.name.replace(/\s+/g, ' ').trim();
    if (current.status === 'ok' && current.kits.some(kit => kit.name === name && kit.lookText === parsed.lookText)) {
      setError(COPY.errors.duplicate(name));
      return;
    }
    const result = saveBrandKit(parsed, store);
    if (result.status !== 'saved') { setError(writeError(result)); return; }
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
  const editForm = (patch: Partial<FormState>) => { if (form && !busy) setForm({ ...form, ...patch }); };

  // Looks loaded and there are none to pick: the list would hold only its prompt, so the instruction takes its place.
  const noLooksToPick = form !== null && !form.editing && !looksFailed && looks !== null && looks.length === 0;
  const formView = form ? <form aria-labelledby="brand-kit-form-title" className="grid gap-3" data-brand-kit-form="true"
    onSubmit={event => { event.preventDefault(); void submit(); }}>
    <h3 className="text-[13px] font-semibold text-primary" id="brand-kit-form-title">{form.editing ? COPY.formEditTitle : COPY.formNewTitle}</h3>
    <label className="grid gap-1 text-[12px] text-secondary">
      {COPY.nameLabel}
      <input className={INPUT} maxLength={60} readOnly={busy} ref={nameInput} onChange={event => editForm({ name: event.currentTarget.value })} value={form.name} />
    </label>
    <div className="grid gap-1 text-[12px] text-secondary">
      <span>{COPY.lookFieldLabel}</span>
      {noLooksToPick ? <p className="text-[13px] text-primary" role="status">{COPY.noLooks}</p> : <Select
        className="h-auto min-h-8 w-full bg-control-fill px-2.5 text-[13px] hover:bg-control-fill-hover"
        disabled={busy || (looks === null && !form.editing)}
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
    </div>
    {looksFailed ? <div className="flex flex-wrap items-center gap-2">
      <p className="text-[12px] text-primary" role="status">{COPY.looksFailed}</p>
      <button className={BUTTON} onClick={() => { focusLooksOnLoad.current = true; loadLooks(); }} type="button">{COPY.looksRetry}</button>
    </div>
      : looks === null ? <WaitRows local className="" name="your saved Looks" rows={2} status={COPY.looksLoading} /> : null}
    <label className="grid gap-1 text-[12px] text-secondary">
      {COPY.swatchesLabel}
      <input className={INPUT} onChange={event => editForm({ swatches: event.currentTarget.value })} readOnly={busy}
        placeholder="#ffffff, #f4f3ef" value={form.swatches} />
      <span className="text-[11px] text-muted">{COPY.swatchesHint}</span>
    </label>
    {/* Outside the label: the preview's swatch names must not join the field's accessible name. */}
    <SwatchRow swatches={normalizeBrandKitSwatches(form.swatches.split(',')) ?? []} />
    <div className="flex flex-wrap justify-end gap-2">
      {/* Refused, not disabled, while the save is in flight: the save has already read the form and lands either way. */}
      <button aria-disabled={busy || undefined} className={GHOST} onClick={() => { if (!busy) closeForm(); }} type="button">{COPY.cancel}</button>
      <button aria-disabled={busy || noLooksToPick || undefined} className={noLooksToPick ? `${PRIMARY} opacity-50` : PRIMARY} ref={saveButton} type="submit">{busy ? COPY.saving : COPY.save}</button>
    </div>
  </form> : null;

  return <>
    <Dialog description={COPY.description} dismissable={!busy} icon={Palette} initialFocusRef={initialFocus} onOpenChange={onOpenChange} open={open} surfaceWidthClass="w-[min(560px,calc(100vw-2rem))]" title={COPY.title}>
      <div className="grid gap-3" data-brand-kits-dialog="true">
        {state.status === 'unreadable' ? <p className="text-[12px] text-primary" id={unreadableId} role="alert">{COPY.unreadable}</p> : null}
        {state.status === 'ok' && state.unreadableCount ? <p className="text-[12px] text-secondary">{COPY.skipped(state.unreadableCount)}</p> : null}
        {error ? <p className="rounded-floating bg-danger-surface px-3 py-2 text-[12px] text-primary ring-1 ring-inset ring-danger" role="alert">{error}</p> : null}
        {message ? <p className="text-[12px] text-secondary" role="status">{message}</p> : null}
        {formView ?? <div className="grid gap-3" ref={list}>
          {state.status === 'ok' && !kits.length ? <DialogEmptyState icon={Palette} message={COPY.empty} /> : null}
          {kits.length ? <ul aria-label={COPY.title} className="grid gap-2">
            {kits.map(kit => <li className={`${SECTION} grid-cols-[1fr_auto] items-center`} data-brand-kit-id={kit.id} key={kit.id}>
              <div className="grid min-w-0 gap-1">
                <span className="truncate text-[13px] font-medium text-primary">{kit.name}</span>
                <span className="flex min-w-0 items-center gap-2 text-[12px] text-secondary">
                  <SwatchRow swatches={kit.swatches} />
                  <span className="truncate">{COPY.lookLabel(kit.lookName)}</span>
                </span>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button aria-label={`${COPY.edit} ${kit.name}`} className={BUTTON} data-brand-kit-edit="true" {...refused} onClick={() => startForm(kit)} type="button">{COPY.edit}</button>
                <button aria-label={`${COPY.saveToFile} ${kit.name}`} className={GHOST} onClick={() => saveToFile(kit)} type="button">{COPY.saveToFile}</button>
                <button aria-label={`${COPY.delete} ${kit.name}`} className={GHOST} {...refused} onClick={() => { if (writable) setDeleting(kit); }} type="button">{COPY.delete}</button>
              </div>
            </li>)}
          </ul> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button className={BUTTON} {...refused} onClick={() => { if (writable && fileInput.current) { fileInput.current.value = ''; fileInput.current.click(); } }} type="button">{COPY.openFile}</button>
            <button className={PRIMARY} {...refused} onClick={() => startForm(null)} ref={newKitButton} type="button">{COPY.newKit}</button>
          </div>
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
