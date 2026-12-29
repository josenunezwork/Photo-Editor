import type { BrandKitField } from '@/lib/library/brandKitMerge';
import { brandKitLook, type BrandKitV1 } from '@/lib/library/brandKitStore';
import type { BrandKitLogoStore } from '@/lib/library/brandKitLogoStore';
import { GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { logoDraftOf, LogoPicture, useLogoUrl } from './BrandKitLogo';
import { BRAND_KITS_COPY as COPY } from './brandKitsCopy';

/** What another window had saved in a kit when this window saved the same fields over it. */
export interface OvertakenChanges {
  readonly kitId: string;
  readonly before: BrandKitV1;
  readonly fields: readonly BrandKitField[];
}

function OtherLogo({ kit, field, logos }: { readonly kit: BrandKitV1; readonly field: 'logo' | 'logoDark'; readonly logos: BrandKitLogoStore }) {
  const { url } = useLogoUrl(logoDraftOf(kit[field]), logos);
  return kit[field] ? <LogoPicture className="h-8 w-16 rounded p-1 ring-1 ring-inset ring-hairline" ground={field === 'logo' ? 'light' : 'dark'} url={url} /> : <>{COPY.noLogo}</>;
}

function OtherValue({ kit, field, logos, fontName }: { readonly kit: BrandKitV1; readonly field: BrandKitField; readonly logos: BrandKitLogoStore; readonly fontName: (value: string) => string }) {
  switch (field) {
    case 'name': return <>{kit.name}</>;
    case 'look': return <>{brandKitLook(kit)?.lookName ?? COPY.noLook}</>;
    case 'swatches': return kit.swatches.length ? <span aria-label={COPY.kitColors(kit.swatches)} className="flex h-5 w-24 overflow-hidden rounded ring-1 ring-inset ring-hairline" role="img">
      {kit.swatches.map(color => <span className="h-full flex-1" key={color} style={{ backgroundColor: color }} />)}
    </span> : <>{COPY.noColors}</>;
    case 'heading':
    case 'body': return <>{kit.fonts?.[field] === undefined ? COPY.noFont : fontName(kit.fonts[field])}</>;
    default: return <OtherLogo field={field} kit={kit} logos={logos} />;
  }
}

/** Names each change of another window that this window's save took the place of, with a button that takes it instead. */
export function BrandKitOvertaken({ changes, logos, fontName, busy, onTake, onKeepMine }: {
  readonly changes: OvertakenChanges;
  readonly logos: BrandKitLogoStore;
  readonly fontName: (value: string) => string;
  readonly busy: boolean;
  readonly onTake: (field: BrandKitField) => void;
  readonly onKeepMine: () => void;
}) {
  return <section aria-label={COPY.overtakenTitle} className="grid gap-2 rounded-floating bg-control-fill p-3 text-[12px]" data-brand-kit-overtaken="true">
    <p className="text-primary" role="status">{COPY.overtaken}</p>
    <ul className="grid gap-1.5">
      {changes.fields.map(field => <li className="grid grid-cols-[8rem_minmax(0,1fr)_auto] items-center gap-3" key={field}>
        <span className="text-secondary">{COPY.fieldNames[field]}</span>
        <span className="min-w-0 truncate text-primary"><OtherValue field={field} fontName={fontName} kit={changes.before} logos={logos} /></span>
        <button aria-disabled={busy || undefined} aria-label={COPY.takeOtherFor(COPY.fieldNames[field])} className={SECONDARY} onClick={() => { if (!busy) onTake(field); }} type="button">{COPY.takeOther}</button>
      </li>)}
    </ul>
    <button aria-disabled={busy || undefined} className={`${GHOST} justify-self-end`} onClick={() => { if (!busy) onKeepMine(); }} type="button">{COPY.keepMine}</button>
  </section>;
}
