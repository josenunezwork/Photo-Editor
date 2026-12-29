import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { clsx } from 'clsx';
import { ImagePlus, X } from 'lucide-react';
import type { BrandKitLogoStore } from '@/lib/library/brandKitLogoStore';
import type { BrandKitLogoRef } from '@/lib/library/brandKitStore';
import type { BrandLogoImport, BrandLogoImportError } from '@/lib/library/brandKitLogoImport';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

/** A logo in the form: none, the one the kit has, or a new one held in memory until the kit is saved. */
export type LogoDraft =
  | { readonly kind: 'none' }
  | { readonly kind: 'kept'; readonly logo: BrandKitLogoRef }
  | { readonly kind: 'new'; readonly png: Uint8Array<ArrayBuffer> };

export const logoDraftOf = (logo: BrandKitLogoRef | undefined): LogoDraft => (logo ? { kind: 'kept', logo } : { kind: 'none' });

/** Paper for the logo and ink for the one made for dark backgrounds: the grounds they are for, in both appearances. */
const GROUND = { light: 'bg-white', dark: 'bg-black/90' } as const;
export type LogoGround = keyof typeof GROUND;

/** An object URL for the draft's pixels; `missing` when the kit's logo is no longer on this device. */
export function useLogoUrl(draft: LogoDraft, store: BrandKitLogoStore): { readonly url: string | null; readonly missing: boolean } {
  const [state, setState] = useState<{ readonly url: string | null; readonly missing: boolean }>({ url: null, missing: false });
  const key = draft.kind === 'kept' ? draft.logo.id : draft.kind === 'new' ? draft.png : null;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    const current = draftRef.current;
    if (current.kind === 'none') { setState({ url: null, missing: false }); return; }
    let live = true;
    let url: string | null = null;
    const show = (png: Uint8Array<ArrayBuffer> | null) => {
      if (!live) return;
      url = png && URL.createObjectURL(new Blob([png], { type: 'image/png' }));
      setState({ url, missing: png === null });
    };
    if (current.kind === 'new') show(current.png);
    else void store.read(current.logo).then(show);
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [key, store]);
  return state;
}

/** The logo on its ground, whole, whatever its shape. Named by the row or field around it. */
export function LogoPicture({ url, ground, className }: { readonly url: string | null; readonly ground: LogoGround; readonly className: string }) {
  return <span aria-hidden="true" className={clsx('grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center overflow-hidden', GROUND[ground], className)}>
    {url ? <img alt="" className="block max-h-full max-w-full object-contain" draggable={false} src={url} /> : null}
  </span>;
}

const carriesFile = (event: DragEvent) => event.dataTransfer.types.includes('Files');

/** One logo field: drop a file on it or press it to choose one, × to take the logo out. */
export function BrandKitLogoField({ label, ground, draft, store, disabled, onChange, onReading }: {
  readonly label: string;
  readonly ground: LogoGround;
  readonly draft: LogoDraft;
  readonly store: BrandKitLogoStore;
  readonly disabled: boolean;
  readonly onChange: (draft: LogoDraft) => void;
  /** While a file is read the kit cannot be saved: it would be saved without that logo. */
  readonly onReading: (reading: boolean) => void;
}): ReactNode {
  const [over, setOver] = useState(false);
  const [reading, setReadingState] = useState(false);
  const setReading = (next: boolean) => { setReadingState(next); onReading(next); };
  const [error, setError] = useState<BrandLogoImportError | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** Bumped by every choice, so a slow file never lands over a later one. */
  const turn = useRef(0);
  const labelId = useId();
  const noteId = useId();
  const { url, missing } = useLogoUrl(draft, store);
  const filled = draft.kind !== 'none' && !missing;
  useEffect(() => () => { turn.current += 1; }, []);

  const take = async (file: File | undefined) => {
    if (!file || disabled) return;
    const mine = turn.current += 1;
    setReading(true);
    setError(null);
    let result: BrandLogoImport;
    try {
      result = await (await import('@/lib/library/brandKitLogoImport')).importBrandLogoFile(file);
    } catch {
      result = { ok: false, error: 'unreadable' };
    }
    if (mine !== turn.current) return;
    setReading(false);
    if (result.ok) onChange({ kind: 'new', png: result.png });
    else setError(result.error);
  };
  const remove = () => {
    turn.current += 1;
    setReading(false);
    setError(null);
    onChange({ kind: 'none' });
    button.current?.focus();
  };
  const drag = {
    onDragOver: (event: DragEvent) => {
      if (!carriesFile(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
      setOver(!disabled);
    },
    onDragLeave: (event: DragEvent) => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver(false);
    },
    onDrop: (event: DragEvent) => {
      if (!carriesFile(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(false);
      void take(event.dataTransfer.files[0]);
    },
  };

  const note = error ? COPY.logoErrors[error] : missing ? COPY.logoMissing : null;
  return <div className="grid min-w-0 content-start gap-1.5" data-brand-kit-logo-field={ground}>
    <span className="text-[12px] text-secondary" id={labelId}>{label}</span>
    <div className="group relative" {...drag}>
      <button aria-describedby={note ? noteId : undefined} aria-disabled={disabled || undefined}
        aria-label={`${label}: ${filled ? COPY.replaceLogo : COPY.chooseLogo}`}
        className={clsx('focus-ring relative block h-20 w-full overflow-hidden rounded-floating transition-colors duration-150 ease-pro',
          // The edge is drawn over the ground, so white paper shows on a white dialog.
          filled ? 'after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_var(--control-edge)]' : 'bg-control-fill hover:bg-control-fill-hover', over && 'outline outline-2 -outline-offset-2 outline-accent')}
        onClick={() => { if (!disabled && input.current) { input.current.value = ''; input.current.click(); } }} ref={button} type="button">
        {filled ? <LogoPicture className="h-20 w-full px-9 py-2.5" ground={ground} url={url} />
          : <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-[12px] text-secondary">
            {reading ? null : <ImagePlus aria-hidden="true" className="h-4 w-4 text-muted" />}
            {reading ? null : over ? COPY.dropLogo : COPY.chooseLogo}
          </span>}
      </button>
      {reading ? <span className="pointer-events-none absolute inset-0 grid place-items-center rounded-floating bg-elevated ring-1 ring-inset ring-hairline"><BusyMark size={16} /></span> : null}
      {filled && !disabled ? <button aria-label={COPY.removeLogo(label)}
        className="focus-ring absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full border border-strong bg-panel-raised text-secondary transition-colors duration-150 ease-pro hover:bg-danger-action hover:text-white"
        onClick={remove} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button> : null}
    </div>
    <p className={clsx('text-[12px] leading-4', error ? 'text-ai-error-raised' : 'text-secondary', !note && 'sr-only')} id={noteId} role={error ? 'alert' : 'status'}>
      {note ?? (reading ? COPY.logoReading : '')}
    </p>
    <input accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" data-brand-kit-logo-input={ground}
      onChange={event => void take(event.currentTarget.files?.[0])} ref={input} tabIndex={-1} type="file" />
  </div>;
}
