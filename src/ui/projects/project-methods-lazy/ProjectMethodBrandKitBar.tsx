import { useEffect, useRef, useState } from 'react';
import { brandKitLook, readBrandKits, type BrandKitV1 } from '@/lib/library/brandKitStore';
import { readProjectBrandKitOrStart } from '@/lib/library/projectBrandKit';
import { Tooltip } from '@/ui/primitives';
import { BRAND_KITS_COPY as COPY } from '@/ui/hub/brandKitsCopy';
import { parseProjectLookFileText, type ImportedProjectLook } from './projectMethodShare';
import { BUTTON, GHOST } from './projectMethodsStyles';

/** Kits shown at once: about one row at 1280 px. The most recently saved come first. */
const SHOWN_KITS = 6;

/**
 * One-click "start from a brand kit" row for Make a Consistent Set. A kit's look goes through the
 * same import path as a look file: it fills the look's settings and opens sample trials, so the
 * look is still proved on this project's samples before it can run. Renders nothing without kits that have a look.
 */
export function ProjectMethodBrandKitBar({
  disabled = false,
  onStart,
  projectId,
  projectCreatedAt,
  storage,
}: {
  readonly disabled?: boolean;
  readonly onStart: (look: ImportedProjectLook) => void;
  readonly projectId?: string;
  readonly projectCreatedAt?: number;
  /** Test seam; the browser's localStorage otherwise. */
  readonly storage?: Storage | null;
}) {
  const [kits] = useState<readonly BrandKitV1[]>(() => {
    const read = readBrandKits(storage);
    const withLook = read.status === 'ok' ? read.kits.filter(kit => brandKitLook(kit) !== null) : [];
    const usedId = projectId ? readProjectBrandKitOrStart({ id: projectId, createdAt: projectCreatedAt }, storage) : null;
    const match = usedId ? withLook.find(kit => kit.id === usedId) : undefined;
    return match ? [match, ...withLook.filter(kit => kit.id !== match.id)] : withLook;
  });
  /** The name of the kit whose look could not be read. */
  const [failed, setFailed] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  // Show All leaves the page when pressed, so focus moves to the first kit it uncovered.
  useEffect(() => {
    if (showAll) row.current?.querySelectorAll<HTMLElement>('[data-brand-kit-start]')[SHOWN_KITS]?.focus();
  }, [showAll]);
  useEffect(() => () => { live.current = false; }, []);
  if (!kits.length) return null;

  // One more kit than fits is shown rather than hidden behind a button of the same size.
  const shown = showAll || kits.length <= SHOWN_KITS + 1 ? kits : kits.slice(0, SHOWN_KITS);

  const start = async (kit: BrandKitV1) => {
    if (disabled || starting) return;
    setStarting(kit.id);
    setFailed(null);
    try {
      const result = await parseProjectLookFileText(kit.lookText!);
      if (!live.current) return;
      if (result.status === 'ready') onStart(result.look);
      else setFailed(kit.name);
    } catch {
      if (live.current) setFailed(kit.name);
    } finally {
      if (live.current) setStarting(null);
    }
  };

  return <div aria-labelledby="project-methods-brand-kits" className="grid gap-1.5" data-project-method-brand-kits="true" role="group">
    <p className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
      <span className="font-medium text-primary" id="project-methods-brand-kits">{COPY.startTitle}</span>
      <span className="text-secondary">{COPY.startHelp}</span>
    </p>
    <div className="flex flex-wrap gap-2" ref={row}>
      {/* Held with `aria-disabled` while a kit is read, so a refusal finds focus still on the button that was pressed. */}
      {shown.map(kit => <Tooltip content={COPY.lookLabel(kit.lookName!)} key={kit.id} side="top"><button aria-busy={starting === kit.id || undefined}
        aria-disabled={starting !== null || undefined} aria-label={COPY.startKit(kit.name)} className={`${BUTTON} max-w-[240px]`} data-brand-kit-start={kit.id}
        disabled={disabled} onClick={() => void start(kit)} type="button">
        {kit.swatches.length ? <span aria-hidden="true" className="flex shrink-0 -space-x-1">
          {kit.swatches.slice(0, 3).map(swatch => <span className="h-3.5 w-3.5 rounded-full ring-1 ring-inset ring-hairline" key={swatch} style={{ backgroundColor: swatch }} />)}
        </span> : null}
        <span className="min-w-0 truncate">{kit.name}</span>
      </button></Tooltip>)}
      {shown.length < kits.length ? <button className={GHOST} disabled={disabled} onClick={() => setShowAll(true)} type="button">{COPY.startShowAll(kits.length)}</button> : null}
    </div>
    {failed ? <p className="text-[12px] text-primary" role="status">{COPY.startFailed(failed)}</p> : null}
  </div>;
}
