import { useEffect, useRef, useState } from 'react';
import { readBrandKits, type BrandKitV1 } from '@/lib/library/brandKitStore';
import { Tooltip } from '@/ui/primitives';
import { BRAND_KITS_COPY as COPY } from '@/ui/hub/brandKitsCopy';
import { parseProjectLookFileText, type ImportedProjectLook } from './projectMethodShare';
import { BUTTON } from './projectMethodsStyles';

/**
 * One-click "start from a brand kit" row for Make a Consistent Set. A kit's look goes through the
 * same import path as a look file: it fills the look's settings and opens sample trials, so the
 * look is still proved on this project's samples before it can run. Renders nothing without kits.
 */
export function ProjectMethodBrandKitBar({
  disabled = false,
  onStart,
  storage,
}: {
  readonly disabled?: boolean;
  readonly onStart: (look: ImportedProjectLook) => void;
  /** Test seam; the browser's localStorage otherwise. */
  readonly storage?: Storage | null;
}) {
  const [kits] = useState<readonly BrandKitV1[]>(() => {
    const read = readBrandKits(storage);
    return read.status === 'ok' ? read.kits : [];
  });
  /** The name of the kit whose look could not be read. */
  const [failed, setFailed] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  if (!kits.length) return null;

  const start = async (kit: BrandKitV1) => {
    if (disabled || starting) return;
    setStarting(kit.id);
    setFailed(null);
    try {
      const result = await parseProjectLookFileText(kit.lookText);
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
    <div className="flex flex-wrap gap-2">
      {/* Held with `aria-disabled` while a kit is read, so a refusal finds focus still on the button that was pressed. */}
      {kits.map(kit => <Tooltip content={COPY.lookLabel(kit.lookName)} key={kit.id} side="top"><button aria-busy={starting === kit.id || undefined}
        aria-disabled={starting !== null || undefined} aria-label={COPY.startKit(kit.name)} className={`${BUTTON} max-w-[240px]`} data-brand-kit-start={kit.id}
        disabled={disabled} onClick={() => void start(kit)} type="button">
        {kit.swatches.length ? <span aria-hidden="true" className="flex shrink-0 -space-x-1">
          {kit.swatches.slice(0, 3).map(swatch => <span className="h-3.5 w-3.5 rounded-full ring-1 ring-inset ring-hairline" key={swatch} style={{ backgroundColor: swatch }} />)}
        </span> : null}
        <span className="min-w-0 truncate">{kit.name}</span>
      </button></Tooltip>)}
    </div>
    {failed ? <p className="text-[12px] text-primary" role="status">{COPY.startFailed(failed)}</p> : null}
  </div>;
}
