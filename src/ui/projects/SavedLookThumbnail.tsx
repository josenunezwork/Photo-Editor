import { useEffect, useState } from 'react';

import type { GeneralImageMethodScalar, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailBudget';
import { WaitBlock } from '@/ui/primitives/Waiting';
import { useLibraryThumbnailVisibility } from './LibraryThumbnailImage';

type Rendered = Readonly<{ version: GeneralImageMethodVersion; url: string | null }>;

/**
 * A saved look's 48 px picture: the sample result stored with it, or, for a look saved without one, a built-in sample
 * drawn with the look on this device once the row is near the screen. If even that fails it shows the look's own
 * background color rather than an empty box.
 */
export function SavedLookThumbnail({ src, version, parameters, alt = '' }: {
  readonly src: string | null | undefined;
  readonly version: GeneralImageMethodVersion;
  readonly parameters?: Readonly<Record<string, GeneralImageMethodScalar>>;
  readonly alt?: string;
}) {
  const stored = src && isBoundedLocalLibraryThumbnail(src) ? src : null;
  const { host, near } = useLibraryThumbnailVisibility<HTMLSpanElement>();
  const [rendered, setRendered] = useState<Rendered | null>(null);
  const current = rendered?.version === version ? rendered : null;
  const wanted = !stored && near && !current;
  useEffect(() => {
    if (!wanted) return;
    let active = true;
    const settle = (url: string | null) => { if (active) setRendered({ version, url }); };
    // The steps load only for a look that needs them.
    void import('./project-methods-lazy/projectMethodLookThumbnail')
      .then(({ renderLookThumbnail }) => renderLookThumbnail(version, parameters)).then(settle, () => settle(null));
    return () => { active = false; };
  }, [parameters, version, wanted]);
  const url = stored ?? current?.url ?? null;
  const background = version.definition.schema === 'general-image-method-v6' ? version.definition.artifact.targetProfile.background : undefined;
  return <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded bg-input" data-saved-look-thumbnail={stored ? 'stored' : url ? 'drawn' : current ? 'color' : 'waiting'} ref={host}>
    {url ? <img alt={alt} className="max-h-full max-w-full object-contain" decoding="async" draggable={false} src={url} />
      : current ? <span aria-hidden="true" className="h-full w-full" style={{ backgroundColor: background }} />
        : <span className="wait-quiet block h-full w-full"><WaitBlock className="h-full" /></span>}
  </span>;
}
