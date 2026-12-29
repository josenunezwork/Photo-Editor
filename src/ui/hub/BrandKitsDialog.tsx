import { WaitRows } from '@/ui/primitives/Waiting';
import { ListMotion } from '@/ui/primitives/layoutMotion';
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Download, X } from 'lucide-react';
import { BrandKit } from '@/ui/icons/glyphs/file';
import { Trash2 } from '@/ui/icons/startupIcons';
import {
  BRAND_KIT_LIMITS,
  brandKitLogoIds,
  brandKitLook,
  brandKitFileName,
  deleteBrandKit,
  MAX_BRAND_KIT_FILE_BYTES,
  normalizeBrandKitSwatches,
  parseBrandKitFile,
  readBrandKits,
  saveBrandKit,
  saveBrandKitChange,
  serializeBrandKitFile,
  type BrandKitChangeResult,
  type BrandKitLogoRef,
  type BrandKitsRead,
  type BrandKitV1,
  type BrandKitWriteResult,
} from '@/lib/library/brandKitStore';
import { subscribeBrandKits } from '@/lib/library/brandKitColors';
import { withBrandKitField, type BrandKitContent, type BrandKitField } from '@/lib/library/brandKitMerge';
import { createBrandKitLogoStore, type BrandKitLogoStore } from '@/lib/library/brandKitLogoStore';
import { readProjectBrandKitOrStart, writeProjectBrandKit } from '@/lib/library/projectBrandKit';
import { primaryFontFamily } from '@/lib/shell/fontCatalog';
import { buildFontCatalog } from '@/lib/shell/fontCatalogList';
import { saveTextFile } from '@/lib/export/exportFormats';
import { photoProject } from '@/lib/export/photoProject';
import { FileOpenRefusal } from '@/ui/canvas/hooks/fileOpenRefusal';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { FontBrowser } from '@/ui/panels/FontBrowser';
import { ConfirmDialog, Dialog, Dropdown, Select, Tooltip } from '@/ui/primitives';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { ConfirmDialogRefusal } from '@/ui/primitives/confirmDialogCopy';
import { BUTTON_GHOST_LARGE } from '@/ui/primitives/buttonStyles';
import { DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_MD } from '@/ui/primitives/dialogLayout';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
// Type only: the Look reader pulls the engine and method code, so it is loaded at first use below.
import type { OtherProjectSavedLook } from '@/ui/projects/project-methods-lazy/projectMethodShare';
import { GHOST, ICON_GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { SavedLookThumbnail } from '@/ui/projects/SavedLookThumbnail';
import { BrandKitColors } from './BrandKitColors';
import { followKit, formChanged, formOfKit, KEEP_CURRENT, NO_LOOK, type FormState } from './brandKitForm';
import { BrandKitLogoField, logoDraftOf, LogoPicture, useLogoUrl } from './BrandKitLogo';
import { BrandKitOvertaken, type OvertakenChanges } from './BrandKitOvertaken';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

// Cards sit on the dialog surface with a hairline ring; fields are filled, not recessed (docs/design/dialog-language.md).
const ROW = 'grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-floating bg-control-fill p-3';
const INPUT = TEXT_FIELD_CLASS.dialog;
/** The form value each field edits. */
const FIELD_KEY = { name: 'name', look: 'lookKey', swatches: 'swatches' } as const;
/** Where focus goes once the form or a delete leaves the list: a kit's Edit button, or New Brand Kit…. */
type FocusReturn = { readonly kitId: string } | 'new';
/** A refusal: under the form field it is about, or above the list when it is about no field. */
interface DialogError { readonly text: string; readonly field?: 'name' | 'look' | 'swatches' }

export interface BrandKitsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Test seam; the browser's localStorage otherwise. */
  readonly storage?: Storage | null;
  /** Test seam for reading saved looks from every project on this device. */
  readonly readLooks?: (signal: AbortSignal) => Promise<readonly OtherProjectSavedLook[]>;
  /** Test seam; this browser's logo database otherwise. */
  readonly logos?: BrandKitLogoStore;
  /** Places a kit's logo on the open photo. Left out where no photo is open to place it on. */
  readonly onPlaceLogo?: (file: File) => Promise<boolean>;
  /** The project the open photo or page belongs to: its last-used kit stands first and is marked. */
  readonly projectId?: string;
  readonly projectCreatedAt?: number;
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

function writeError(result: BrandKitWriteResult | BrandKitChangeResult): string {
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

/** Colors as people write them: commas or spaces between, `#` optional, `#fff` for `#ffffff`. */
function readTypedColors(text: string): { readonly colors: readonly string[]; readonly unread: readonly string[] } {
  const colors: string[] = [];
  const unread: string[] = [];
  for (const word of text.split(/[\s,;]+/u).filter(Boolean)) {
    const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/iu.exec(word);
    const color = normalizeBrandKitSwatches([short ? `#${short.slice(1).map(digit => digit + digit).join('')}` : word])?.[0];
    if (!color) unread.push(word);
    else if (!colors.includes(color)) colors.push(color);
  }
  return { colors, unread };
}

const deviceLogos = createBrandKitLogoStore();
const FONT_NAMES = new Map(buildFontCatalog().map(entry => [entry.value, entry.label]));
const fontName = (value: string) => FONT_NAMES.get(value) ?? primaryFontFamily(value);

/** A kit's fonts by name, each in its own face. */
function KitFonts({ fonts }: { readonly fonts: NonNullable<BrandKitV1['fonts']> }) {
  const values = [...new Set([fonts.heading, fonts.body].filter(value => value !== undefined))];
  const names = values.map(fontName).join(', ');
  return <span aria-label={COPY.kitFonts(names)} className="truncate text-[12px] text-secondary" data-brand-kit-fonts="true" role="img" title={COPY.kitFonts(names)}>
    {values.map((value, index) => <Fragment key={value}>{index ? ' · ' : null}<span style={{ fontFamily: value }}>{fontName(value)}</span></Fragment>)}
  </span>;
}

/** The kit's logo over its colors, or the colors as bands, so a row is recognised before its name is read. */
function KitTile({ kit, logos }: { readonly kit: BrandKitV1; readonly logos: BrandKitLogoStore }) {
  const { swatches } = kit;
  const logo = kit.logo ?? kit.logoDark;
  const { url, missing } = useLogoUrl(logoDraftOf(logo), logos);
  const shown = logo !== undefined && !missing;
  if (!shown && !swatches.length) return <span aria-hidden="true" className="flex h-11 w-16 items-center justify-center rounded bg-inset text-muted ring-1 ring-inset ring-hairline">
    <BrandKit className="h-4 w-4" />
  </span>;
  const label = [shown ? COPY.kitLogo(kit.name) : null, swatches.length ? COPY.kitColors(swatches) : null].filter(Boolean).join('. ');
  return <span aria-label={label} className="relative flex h-11 w-16 flex-col overflow-hidden rounded after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-hairline"
    role="img">
    {shown ? <LogoPicture className="w-full flex-1 p-1" ground={kit.logo ? 'light' : 'dark'} url={url} /> : null}
    {swatches.length ? <span className={`flex w-full ${shown ? 'h-2 shrink-0' : 'flex-1'}`} data-brand-kit-swatches="true">
      {swatches.map(swatch => <span className="h-full flex-1" key={swatch} style={{ backgroundColor: swatch }} />)}
    </span> : null}
  </span>;
}

/** Places the kit's logo; a kit with both versions asks which. */
function PlaceLogo({ kit, onPlace }: { readonly kit: BrandKitV1; readonly onPlace: (kit: BrandKitV1, field: 'logo' | 'logoDark') => void }) {
  const { logo, logoDark } = kit;
  if (!logo && !logoDark) return null;
  if (logo && logoDark) return <Dropdown align="end"
    items={[{ label: COPY.placeLogoMain, onSelect: () => onPlace(kit, 'logo') }, { label: COPY.placeLogoDark, onSelect: () => onPlace(kit, 'logoDark') }]}
    trigger={<button aria-label={COPY.placeLogoFor(kit.name)} className={SECONDARY} data-brand-kit-place-logo="true" type="button">
      {COPY.placeLogo}<ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
    </button>} />;
  return <button aria-label={COPY.placeLogoFor(kit.name)} className={SECONDARY} data-brand-kit-place-logo="true" onClick={() => onPlace(kit, logo ? 'logo' : 'logoDark')} type="button">{COPY.placeLogo}</button>;
}

/** Creates, edits, saves to file, opens from file and deletes device-local brand kits, and places a kit's logo on the open photo. */
export function BrandKitsDialog({ open, onOpenChange, storage, readLooks, logos = deviceLogos, onPlaceLogo, projectId, projectCreatedAt }: BrandKitsDialogProps) {
  const store = storage === undefined ? undefined : storage;
  const activeProjectId = useCallback((): string | undefined => {
    if (projectId !== undefined) return projectId;
    const editor = useEditorStore.getState();
    if (!editor.hubOpen && editor.document) return photoProject.of(editor.document.id);
    if (editor.hubOpen) return useLibraryStore.getState().hubProjectId ?? undefined;
    return undefined;
  }, [projectId]);
  const resolveProjectKit = useCallback(() => {
    const id = activeProjectId();
    if (!id) return null;
    const createdAt = projectCreatedAt ?? useLibraryStore.getState().projects.find(entry => entry.id === id)?.createdAt;
    return readProjectBrandKitOrStart({ id, createdAt }, store);
  }, [activeProjectId, projectCreatedAt, store]);
  const [state, setState] = useState<BrandKitsRead>(() => readBrandKits(store));
  const [usedKitId, setUsedKitId] = useState<string | null>(() => resolveProjectKit());
  const [form, setForm] = useState<FormState | null>(null);
  const [looks, setLooks] = useState<readonly OtherProjectSavedLook[] | null>(null);
  const [looksFailed, setLooksFailed] = useState(false);
  const [error, setError] = useState<DialogError | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState({ logo: false, logoDark: false });
  const readingLogo = reading.logo || reading.logoDark;
  const [deleting, setDeleting] = useState<BrandKitV1 | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [overtaken, setOvertaken] = useState<OvertakenChanges | null>(null);
  const formStart = useRef<FormState | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const looksRequest = useRef<AbortController | null>(null);
  const readLooksRef = useRef(readLooks);
  const formOpenRef = useRef(false);
  const formNow = useRef<FormState | null>(null);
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
  const swatchesId = useId();
  const swatchesHintId = useId();

  const formOpen = form !== null;
  useLayoutEffect(() => {
    readLooksRef.current = readLooks;
    formOpenRef.current = formOpen;
    formNow.current = form;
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
    if (!open) return;
    const read = readBrandKits(store);
    setState(read);
    setUsedKitId(resolveProjectKit());
    // A logo left behind by a save or delete that never finished. An entry this version cannot read may own one, and
    // revision 0 means no kit list was found (or could be), which says nothing about whose the logos are.
    if (read.status === 'ok' && read.revision > 0 && !read.unreadableCount) void logos.sweep(read.kits.flatMap(brandKitLogoIds));
  }, [open, store, logos, resolveProjectKit]);
  // Another window's change shows here at once: in the list, and in the fields of an open form nobody has touched.
  useEffect(() => open ? subscribeBrandKits(() => {
    const read = readBrandKits(store);
    setState(read);
    const [current, start] = [formNow.current, formStart.current];
    const stored = current?.editing && read.status === 'ok' ? read.kits.find(kit => kit.id === current.editing?.id) : undefined;
    if (!current || !start || !stored) return;
    const followed = followKit(current, start, stored);
    formStart.current = followed.start;
    setForm(followed.form);
  }) : undefined, [open, store]);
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
  /** The kit as it is stored at the press; null when it was deleted. The list on screen can be a moment behind. */
  const storedKit = (kit: BrandKitV1): BrandKitV1 | null => {
    const read = readBrandKits(store);
    return read.status === 'ok' ? read.kits.find(entry => entry.id === kit.id) ?? null : kit;
  };
  const sayDeleted = (kit: BrandKitV1) => { refresh(); setError({ text: COPY.errors.kitDeleted(kit.name) }); };
  /** The other window's logo stays on this device for as long as it is offered. */
  const settleOvertaken = () => {
    if (!overtaken) return;
    setOvertaken(null);
    const read = readBrandKits(store);
    if (read.status !== 'ok') return;
    const used = read.kits.flatMap(brandKitLogoIds);
    void logos.remove(brandKitLogoIds(overtaken.before).filter(id => !used.includes(id)));
  };
  // Closing the window is the answer "keep mine".
  useEffect(() => { if (!open) settleOvertaken(); });
  const kits = state.status === 'ok' ? state.kits : [];
  const projectKit = usedKitId ? kits.find(kit => kit.id === usedKitId) ?? null : null;
  const orderedKits = projectKit ? [projectKit, ...kits.filter(kit => kit.id !== projectKit.id)] : kits;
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
    if (!target || formOpen || deleting || discarding) return;
    focusReturn.current = null;
    const row = target === 'new' ? null
      : [...(list.current?.querySelectorAll<HTMLElement>('[data-brand-kit-id]') ?? [])].find(item => item.dataset.brandKitId === target.kitId);
    const edit = row?.querySelector<HTMLButtonElement>('[data-brand-kit-edit]');
    (edit ?? newKitButton.current)?.focus();
  });

  // Looks loaded and there are none to pick: the list would hold only its prompt, so a sentence takes its place.
  const noLooksToPick = form !== null && !(form.editing && brandKitLook(form.editing)) && !looksFailed && looks !== null && looks.length === 0;

  const closeForm = () => {
    formToken.current += 1;
    focusReturn.current = form?.editing ? { kitId: form.editing.id } : 'new';
    setForm(null);
    setError(null);
  };

  const startForm = (kit: BrandKitV1 | null) => {
    if (!writable || (atLimit && !kit)) return;
    setError(null);
    setMessage(null);
    const editing = kit && storedKit(kit);
    if (kit && !editing) { sayDeleted(kit); return; }
    settleOvertaken();
    formToken.current += 1;
    setReading({ logo: false, logoDark: false });
    const start = formOfKit(editing);
    formStart.current = start;
    setForm(start);
    if (looks === null && !looksRequest.current) loadLooks();
  };

  /** Says what is wrong under its field and puts the person there. */
  const refuse = (field: NonNullable<DialogError['field']>, text: string) => {
    setError({ field, text });
    ({ name: nameInput, look: lookSelect, swatches: swatchInput })[field].current?.focus();
  };

  const submit = async () => {
    if (!form || busy || readingLogo) return;
    const name = form.name.trim();
    if (!name) { refuse('name', COPY.errors.name); return; }
    const { colors: swatches, unread } = readTypedColors(form.swatches);
    if (unread.length) { refuse('swatches', COPY.errors.swatches(unread[0]!)); return; }
    if (swatches.length > BRAND_KIT_LIMITS.maxSwatches) { refuse('swatches', COPY.errors.tooManySwatches); return; }
    let kitLook: Pick<BrandKitContent, 'lookName' | 'lookText'> = {};
    if (form.lookKey === KEEP_CURRENT) kitLook = form.editing && brandKitLook(form.editing) || {};
    else if (form.lookKey !== NO_LOOK) {
      let lookText: string;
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
      kitLook = { lookName: look.name, lookText };
    }
    // The pictures are stored first, so a kit never points at a logo that is not there.
    const added: string[] = [];
    const undoLogos = () => { void logos.remove(added); };
    const kitLogos: { logo?: BrandKitLogoRef; logoDark?: BrandKitLogoRef } = {};
    for (const field of ['logo', 'logoDark'] as const) {
      const draft = form[field];
      if (draft.kind === 'kept') kitLogos[field] = draft.logo;
      if (draft.kind !== 'new') continue;
      setBusy(true);
      const token = formToken.current;
      const written = await logos.save(draft.png);
      if (written.status === 'saved') { added.push(written.ref.id); kitLogos[field] = written.ref; }
      if (!live.current) { undoLogos(); return; }
      setBusy(false);
      if (token !== formToken.current) { undoLogos(); return; }
      if (written.status !== 'saved') {
        undoLogos();
        setError({ text: written.status === 'full' ? COPY.errors.logoFull : COPY.errors.logoFailed });
        return;
      }
    }
    const fonts = { ...(form.heading ? { heading: form.heading } : {}), ...(form.body ? { body: form.body } : {}) };
    const content: BrandKitContent = { name, swatches, ...kitLook, ...kitLogos, fonts };
    const { editing } = form;
    const result = editing ? saveBrandKitChange(editing, content, store, { bringBack: form.deletedElsewhere }) : saveBrandKit(content, store);
    if (result.status !== 'saved') {
      undoLogos();
      if (result.status === 'missing' && editing) await offerToBringBack(form, editing);
      else setError(result.status === 'invalid' && form.lookKey !== KEEP_CURRENT && kitLook.lookText ? { field: 'look', text: COPY.errors.lookUnreadable } : { text: writeError(result) });
      return;
    }
    closeForm();
    if (!result.before) { setMessage(COPY.saved(result.kit.name)); refresh(); return; }
    const { before, kept, replaced } = result;
    // The logo this save took the place of is still offered below when another window chose it.
    const offered = replaced.flatMap(field => field === 'logo' || field === 'logoDark' ? before[field]?.id ?? [] : []);
    void logos.remove(result.released.filter(id => !offered.includes(id)));
    setOvertaken(replaced.length ? { kitId: result.kit.id, before, fields: replaced } : null);
    setMessage(kept.length ? COPY.savedWithOthers(result.kit.name, kept) : COPY.saved(result.kit.name));
    refresh();
  };

  /** The kit was deleted while the form was open. Its logo went with it, so the form lets go of that too. */
  const offerToBringBack = async (current: FormState, kit: BrandKitV1) => {
    const token = formToken.current;
    const gone: { logo?: FormState['logo']; logoDark?: FormState['logo'] } = {};
    setBusy(true);
    for (const field of ['logo', 'logoDark'] as const) {
      const draft = current[field];
      if (draft.kind === 'kept' && !(await logos.read(draft.logo))) gone[field] = { kind: 'none' };
    }
    if (!live.current) return;
    setBusy(false);
    if (token !== formToken.current) return;
    setForm(shown => shown && { ...shown, ...gone, deletedElsewhere: true });
    setError({ text: COPY.errors.deletedWhileEditing(kit.name, Object.keys(gone).length > 0) });
  };

  /** Puts the other window's change of one field into the kit, as a change of its own. */
  const takeOvertaken = async (field: BrandKitField) => {
    if (!overtaken || busy) return;
    const { before, fields, kitId } = overtaken;
    setError(null);
    setMessage(null);
    const logo = field === 'logo' || field === 'logoDark' ? before[field] : undefined;
    if (logo) {
      setBusy(true);
      const there = await logos.read(logo);
      if (!live.current) return;
      setBusy(false);
      if (!there) { setError({ text: COPY.errors.logoGone(before.name) }); return; }
    }
    const current = storedKit({ ...before, id: kitId });
    if (!current) { setOvertaken(null); sayDeleted(before); return; }
    const result = saveBrandKitChange(current, withBrandKitField(current, field, before), store);
    if (result.status !== 'saved') { setError({ text: writeError(result) }); return; }
    void logos.remove(result.released);
    const left = fields.filter(entry => entry !== field);
    if (left.length) setOvertaken({ ...overtaken, fields: left });
    else {
      setOvertaken(null);
      focusReturn.current = { kitId };
    }
    setMessage(COPY.saved(result.kit.name));
    refresh();
  };

  const saveToFile = (shown: BrandKitV1) => {
    setError(null);
    setMessage(null);
    const kit = storedKit(shown);
    if (!kit) { sayDeleted(shown); return; }
    const fileName = brandKitFileName(kit.name);
    saveTextFile(fileName, serializeBrandKitFile(kit), 'application/json;charset=utf-8');
    setMessage(brandKitLogoIds(kit).length ? COPY.fileSavedWithoutLogo(fileName) : COPY.fileSaved(fileName));
  };

  const placeLogo = async (shown: BrandKitV1, field: 'logo' | 'logoDark') => {
    if (!onPlaceLogo || busy) return;
    setError(null);
    setMessage(null);
    const kit = storedKit(shown);
    if (!kit) { sayDeleted(shown); return; }
    const logo = kit[field];
    if (!logo) { refresh(); setError({ text: COPY.errors.logoTakenOut(kit.name) }); return; }
    setBusy(true);
    const png = await logos.read(logo);
    let placed = false;
    let reason = png ? COPY.errors.placeFailed : COPY.errors.logoGone(kit.name);
    try {
      placed = png !== null && await onPlaceLogo(new File([png], COPY.logoFileName(kit.name), { type: 'image/png' }));
    } catch (failure) {
      if (failure instanceof FileOpenRefusal) reason = failure.message;
    }
    if (!live.current) return;
    setBusy(false);
    if (placed) {
      const targetProjectId = activeProjectId();
      if (targetProjectId) {
        writeProjectBrandKit(targetProjectId, kit.id, store);
        setUsedKitId(kit.id);
      }
      onOpenChange(false);
    } else setError({ text: reason });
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
    if (!parsed || (parsed.lookText != null && !(await lookTextReadable(parsed.lookText)))) { if (live.current) setError({ text: COPY.errors.fileInvalid }); return; }
    if (!live.current) return;
    const current = readBrandKits(store);
    const name = parsed.name.replace(/\s+/g, ' ').trim();
    if (current.status === 'ok' && current.kits.some(kit => kit.name === name && kit.lookText === parsed.lookText
      // Without a look to tell two kits apart, their colors and fonts do.
      && (kit.lookText !== undefined || JSON.stringify([kit.swatches, kit.fonts]) === JSON.stringify([parsed.swatches, parsed.fonts])))) {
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
    const stored = storedKit(deleting);
    if (stored && JSON.stringify(stored) !== JSON.stringify(deleting)) {
      setDeleting(stored);
      throw new ConfirmDialogRefusal(COPY.errors.changedBeforeDelete(stored.name));
    }
    const result = deleteBrandKit(deleting.id, store);
    if (result.status !== 'deleted' && result.status !== 'missing') throw new ConfirmDialogRefusal(writeError(result));
    if (result.status === 'deleted') void logos.remove(result.released);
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
  /** A file is read while the form goes on being edited, so its logo lands on the form as it is by then. */
  const changeLogo = (patch: Partial<Pick<FormState, 'logo' | 'logoDark'>>) => {
    setForm(current => current && { ...current, ...patch });
    if (error && !error.field) setError(null);
  };
  /** What marks a field refused and ties it to the sentence under it. */
  const refusal = (field: NonNullable<DialogError['field']>) =>
    error?.field === field ? { 'aria-describedby': errorId, 'aria-invalid': true } : {};
  const fieldError = (field: NonNullable<DialogError['field']>) =>
    error?.field === field ? <p className="text-[12px] text-ai-error-raised" id={errorId} role="alert">{error.text}</p> : null;

  // The dialog takes the form's title, so the one heading on screen names what is being done.
  const typed = readTypedColors(form?.swatches ?? '');
  /** The tiles and the field are one list: a change to a tile rewrites the field, and keeps a word not yet a color. */
  const setColors = (colors: readonly string[]) => editForm({ swatches: [...colors, ...typed.unread].join(', ') });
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
    <div className="grid gap-1.5" data-brand-kit-logos="true">
      <div className="grid grid-cols-2 gap-3">
        <BrandKitLogoField disabled={busy} draft={form.logo} ground="light" label={COPY.logoLabel} onChange={logo => changeLogo({ logo })} onReading={logo => setReading(now => ({ ...now, logo }))} store={logos} />
        <BrandKitLogoField disabled={busy} draft={form.logoDark} ground="dark" label={COPY.logoDarkLabel} onChange={logoDark => changeLogo({ logoDark })} onReading={logoDark => setReading(now => ({ ...now, logoDark }))} store={logos} />
      </div>
      <p className="text-[11px] leading-4 text-muted">{COPY.logoHint}</p>
    </div>
    <div className="grid gap-1 text-[12px] text-secondary">
      <span>{COPY.lookFieldLabel}</span>
      {noLooksToPick ? <p className="text-secondary" role="status">{COPY.noLooks}</p> : <Select
        className="h-auto min-h-8 w-full bg-control-fill text-[13px] hover:bg-control-fill-hover"
        describedBy={error?.field === 'look' ? errorId : undefined}
        disabled={busy || (looks === null && !form.editing)}
        invalid={error?.field === 'look'}
        label={COPY.lookFieldLabel}
        onChange={lookKey => editForm({ lookKey })}
        options={[
          ...(form.editing?.lookName !== undefined ? [{ value: KEEP_CURRENT, label: COPY.keepCurrentLook(form.editing.lookName) }] : []),
          { value: NO_LOOK, label: COPY.noLook },
          ...(looks ?? []).map(look => ({ value: lookKeyOf(look), label: COPY.lookOption(look.name, look.projectName) })),
        ]}
        triggerRef={lookSelect}
        value={form.lookKey}
      />}
      {chosenLook ? <div className="mt-1 flex min-w-0 items-center gap-2" data-brand-kit-look-preview="true">
        <SavedLookThumbnail parameters={chosenLook.proof.parameters} src={chosenLook.samplePreviewDataUrl} version={chosenLook.version} />
        <span className="min-w-0 text-[12px] leading-4 text-secondary">{chosenLook.settingsSummary}{chosenLook.settings.referenceTone ? ` ${COPY.lookLightingLeftOut}` : ''}</span>
      </div> : null}
      {fieldError('look')}
    </div>
    {looksFailed ? <div className="flex flex-wrap items-center gap-2">
      <p className="text-[12px] text-primary" role="status">{COPY.looksFailed}</p>
      <button className={SECONDARY} onClick={() => { focusLooksOnLoad.current = true; loadLooks(); }} type="button">{COPY.looksRetry}</button>
    </div>
      : looks === null ? <WaitRows local className="" name="your saved Looks" rows={2} status={COPY.looksLoading} /> : null}
    <div className="grid gap-1.5">
      <label className="text-[12px] text-secondary" htmlFor={swatchesId}>{COPY.swatchesLabel}</label>
      <BrandKitColors colors={typed.colors} disabled={busy} max={BRAND_KIT_LIMITS.maxSwatches} onChange={setColors} />
      <input {...refusal('swatches')} aria-describedby={error?.field === 'swatches' ? `${errorId} ${swatchesHintId}` : swatchesHintId} className={INPUT} id={swatchesId}
        onChange={event => editForm({ swatches: event.currentTarget.value })} readOnly={busy} placeholder={COPY.swatchesPlaceholder} ref={swatchInput} value={form.swatches} />
      {fieldError('swatches')}
      <p className="text-[11px] leading-4 text-muted" id={swatchesHintId}>{COPY.swatchesHint}</p>
    </div>
    <div className="grid gap-1.5" data-brand-kit-font-fields="true">
      <div className="grid grid-cols-2 gap-3">
        {([['heading', COPY.headingFont], ['body', COPY.bodyFont]] as const).map(([field, label]) => <div className="grid min-w-0 gap-1.5" key={field}>
          <span className="text-[12px] text-secondary">{label}</span>
          <span className="flex min-w-0 items-center gap-1">
            <FontBrowser align="start" disabled={busy} label={label} onChange={font => editForm({ [field]: font })} placeholder={COPY.chooseFont} triggerClassName="h-8 flex-1" value={form[field]} />
            {form[field] ? <Tooltip content={COPY.clearFont(label)} side="top"><button aria-label={COPY.clearFont(label)} className={ICON_GHOST} onClick={event => {
              // This button leaves with the font; the list it cleared has focus next.
              event.currentTarget.parentElement?.querySelector<HTMLElement>('[data-font-browser-trigger]')?.focus();
              editForm({ [field]: '' });
            }} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip> : null}
          </span>
        </div>)}
      </div>
      <p className="text-[11px] leading-4 text-muted">{COPY.fontsHint}</p>
    </div>
  </form> : null;

  // Pinned below the scrolling body: a long list of kits never pushes the one main action out of view.
  const footer = <>
    {/* In the footer, so an outcome never pushes the rows down under the pointer; mounted while empty, so it is spoken when it lands. */}
    <p className="mr-auto line-clamp-2 min-w-0 text-[12px] leading-4 text-secondary" role="status" title={form ? undefined : message ?? undefined}>{form ? null : message}</p>
    {form ? <Fragment key="form">
    {/* Keyed: without keys New Brand Kit… would become this form's submit button under the click that opened it, and submit it empty. */}
    {/* Refused, not disabled, while the save is in flight: the save has already read the form and lands either way. */}
    <button aria-disabled={busy || undefined} className={DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} onClick={() => { if (!busy && form) { if (formStart.current && formChanged(form, formStart.current)) setDiscarding(true); else closeForm(); } }} type="button">{COPY.cancel}</button>
    <button aria-disabled={busy || readingLogo || undefined} className={DIALOG_SUBMIT_BUTTON_CLASS} form={formId} ref={saveButton} type="submit"><SteadyLabel busy={busy} rest={COPY.save} working={COPY.saving} /></button>
  </Fragment> : <Fragment key="list">
    <button className={BUTTON_GHOST_LARGE} {...addRefused} onClick={() => { if (writable && !atLimit && fileInput.current) { fileInput.current.value = ''; fileInput.current.click(); } }} type="button">{COPY.openFile}</button>
    <button className={`${DIALOG_SUBMIT_BUTTON_CLASS} shrink-0 whitespace-nowrap`} {...addRefused} onClick={() => startForm(null)} ref={newKitButton} type="button">{COPY.newKit}</button>
    </Fragment>}
  </>;

  return <>
    <Dialog description={form ? COPY.formDescription : COPY.description} dismissable={!busy} footer={footer} icon={BrandKit} initialFocusRef={initialFocus} onOpenChange={onOpenChange} open={open} scrollHint surfaceWidthClass={DIALOG_WIDTH_MD} title={formTitle ?? COPY.title}>
      <div className="mt-4 grid gap-3" data-brand-kits-dialog="true">
        {state.status === 'unreadable' ? <p className="text-[12px] text-primary" id={unreadableId} role="alert">{COPY.unreadable}</p> : null}
        {state.status === 'ok' && state.unreadableCount ? <p className="text-[12px] text-secondary">{COPY.skipped(state.unreadableCount)}</p> : null}
        {atLimit && !form ? <p className="text-[12px] text-secondary" id={limitId}>{COPY.errors.tooMany(BRAND_KIT_LIMITS.maxKits)}</p> : null}
        {error && !error.field ? <p className="rounded-floating bg-danger-surface px-3 py-2 text-[12px] text-primary ring-1 ring-inset ring-danger" role="alert">{error.text}</p> : null}
        {overtaken && !form ? <BrandKitOvertaken busy={busy} changes={overtaken} fontName={fontName} logos={logos} onKeepMine={() => { focusReturn.current = { kitId: overtaken.kitId }; settleOvertaken(); }} onTake={field => void takeOvertaken(field)} /> : null}
        {formView ?? <div className="grid gap-3" ref={list}>
          {state.status === 'ok' && !kits.length ? <DialogEmptyState spot="looks" message={COPY.emptyHelp} title={COPY.empty} /> : null}
          {orderedKits.length ? <ul aria-label={COPY.title} className="grid gap-2" ref={kitList}>
            <ListMotion of={kitList} order={orderedKits.map(kit => kit.id)} />
            {orderedKits.map(kit => <li className={ROW} data-brand-kit-id={kit.id} key={kit.id}>
              <KitTile kit={kit} logos={logos} />
              <div className="grid min-w-0 gap-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[13px] font-medium text-primary" title={kit.name}>{kit.name}</span>
                  {kit.id === projectKit?.id ? <span className="shrink-0 rounded-full bg-accent-surface px-2 py-0.5 text-[11px] font-medium text-primary ring-1 ring-inset ring-hairline" data-brand-kit-used-in-project="true">{COPY.usedInProject}</span> : null}
                </div>
                {kit.lookName !== undefined ? <span className="truncate text-[12px] text-secondary" title={kit.lookName}>{COPY.lookLabel(kit.lookName)}</span> : null}
                {kit.fonts ? <KitFonts fonts={kit.fonts} /> : null}
              </div>
              <div className="flex items-center gap-1">
                {onPlaceLogo ? <PlaceLogo kit={kit} onPlace={(from, field) => void placeLogo(from, field)} /> : null}
                <button aria-label={`${COPY.edit} ${kit.name}`} className={GHOST} data-brand-kit-edit="true" onClick={() => startForm(kit)} type="button">{COPY.edit}</button>
                <Tooltip content={COPY.saveToFile} side="top"><button aria-label={`${COPY.saveToFile} ${kit.name}`} className={ICON_GHOST} onClick={() => saveToFile(kit)} type="button">
                  <Download aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip>
                <Tooltip content={COPY.delete} side="top"><button aria-label={`${COPY.delete} ${kit.name}`} className={ICON_GHOST} onClick={() => setDeleting(kit)} type="button">
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip>
              </div>
            </li>)}
          </ul> : null}
        </div>}
        <input accept=".json,application/json" className="hidden" data-brand-kit-file-input="true"
          onChange={event => void openFile(event.currentTarget.files?.[0])} ref={fileInput} tabIndex={-1} type="file" />
      </div>
    </Dialog>
    <ConfirmDialog body={deleting ? (brandKitLogoIds(deleting).length ? COPY.deleteBodyWithLogo : COPY.deleteBody)(deleting.name, brandKitLook(deleting) !== null) : ''} confirmLabel={COPY.deleteConfirm} icon={Trash2} tone="danger"
      onConfirm={confirmDelete} onOpenChange={next => { if (!next) setDeleting(null); }} open={deleting !== null} title={COPY.deleteTitle} />
    <ConfirmDialog body={COPY.discardBody} cancelLabel={COPY.discardCancel} confirmLabel={COPY.discardConfirm} onConfirm={closeForm}
      onOpenChange={setDiscarding} open={discarding} title={form?.editing ? COPY.discardEditTitle : COPY.discardTitle} />
  </>;
}

export default BrandKitsDialog;
