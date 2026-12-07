import { useEffect, useRef, useState } from 'react';
import { readBrandKits, type BrandKitV1 } from '@/lib/library/brandKitStore';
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
  const [failed, setFailed] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  if (!kits.length) return null;

  const start = async (kit: BrandKitV1) => {
    if (starting) return;
    setStarting(kit.id);
    setFailed(false);
    try {
      const result = await parseProjectLookFileText(kit.lookText);
      if (!live.current) return;
      if (result.status === 'ready') onStart(result.look);
      else setFailed(true);
    } catch {
      if (live.current) setFailed(true);
    } finally {
      if (live.current) setStarting(null);
    }
  };

  return <div aria-labelledby="project-methods-brand-kits" className="grid gap-1.5" data-project-method-brand-kits="true" role="group">
    <span className="text-[12px] font-medium text-primary" id="project-methods-brand-kits">{COPY.startTitle}</span>
    <div className="flex flex-wrap gap-2">
      {kits.map(kit => <button aria-label={COPY.startKit(kit.name)} className={`${BUTTON} gap-1.5`} data-brand-kit-start={kit.id}
        disabled={disabled || starting !== null} key={kit.id} onClick={() => void start(kit)} title={COPY.lookLabel(kit.lookName)} type="button">
        {kit.swatches.slice(0, 3).map(swatch => <span aria-hidden="true" className="h-3 w-3 rounded-full border border-border" key={swatch}
          style={{ backgroundColor: swatch }} />)}
        {kit.name}
      </button>)}
    </div>
    <span className="text-[11px] text-secondary">{COPY.startHelp}</span>
    {failed ? <p className="text-[12px] text-primary" role="status">{COPY.startFailed}</p> : null}
  </div>;
}
