import { CircleMinus } from 'lucide-react';
import { RgbaView, type RgbaPixels } from './RgbaView';
import { ProjectMethodGuideLines, type ProjectMethodGuides } from './projectMethodGuides';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECTOR_COPY } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { GHOST } from './projectMethodsStyles';

const TILE_TOGGLE = `${GHOST} aria-pressed:bg-accent-surface-strong aria-pressed:text-primary`;

/**
 * One finished photo as it would sit in a shop grid: the After only, on the Look's backdrop, at the output's shape.
 * Presentation only. Hold and Inspect call the same Review handlers as the Before/After card.
 */
export function ProjectMethodStorefrontTile({ title, after, fallback, backdrop, guides, held, difference = null, holdDisabled = false, onHold, onInspect, tabIndex, pinned = false, onPin }: {
  readonly title: string;
  readonly after: RgbaPixels | null;
  readonly fallback: string;
  readonly backdrop: string | null;
  readonly guides: ProjectMethodGuides | null;
  readonly held: boolean;
  /** Set by Most Different First: how this result differs from the rest of its section. */
  readonly difference?: string | null;
  readonly holdDisabled?: boolean;
  readonly onHold?: () => void;
  readonly onInspect?: (opener: HTMLButtonElement) => void;
  /** Set to -1 by a results section for every tile but its active one, so a section is one tab stop. */
  readonly tabIndex?: number;
  /** This tile is the review's Reference: it carries the badge and its Pin button unpins. */
  readonly pinned?: boolean;
  /** Pin as Reference (or unpin when pinned); absent where a result cannot be pinned. */
  readonly onPin?: () => void;
}) {
  return <div className="grid min-w-0 gap-1" data-project-method-storefront-tile="true">
    <div className="relative w-full overflow-hidden rounded bg-inset"
      style={{ aspectRatio: after ? `${after.width} / ${after.height}` : '1 / 1', ...(backdrop ? { background: backdrop } : {}) }}>
      {after ? <RgbaView className="absolute inset-0 block h-full w-full" label={`${title} ${COPY.after}`} pixels={after} />
        : <p className="flex h-full items-center justify-center px-1 text-center text-[11px] text-secondary">{fallback}</p>}
      {guides ? <ProjectMethodGuideLines guides={guides} /> : null}
      {pinned ? <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[11px] font-medium text-white" data-project-method-reference-badge="true">{REVIEW_COPY.referenceBadge}</span> : null}
      {held ? <span className="absolute right-1 top-1 rounded bg-black/70 px-1 text-[11px] font-medium text-white">{REVIEW_COPY.heldBadge}</span> : null}
    </div>
    <p className="truncate text-[11px] text-secondary" title={title}>{title}</p>
    {difference ? <p className="text-[11px] font-medium text-primary" data-project-method-difference="true">{difference}</p> : null}
    {onInspect || onHold || onPin ? <div className="flex flex-wrap gap-1">
      {onInspect ? <button className={GHOST} onClick={event => onInspect(event.currentTarget)} tabIndex={tabIndex} type="button">{INSPECTOR_COPY.inspect}</button> : null}
      {onHold ? <button aria-pressed={held} className={TILE_TOGGLE} disabled={holdDisabled} onClick={onHold} tabIndex={tabIndex} type="button">{held ? <CircleMinus aria-hidden="true" className="h-3.5 w-3.5" /> : null}{held ? REVIEW_COPY.held : REVIEW_COPY.hold}</button> : null}
      {onPin ? <button aria-pressed={pinned} className={TILE_TOGGLE} onClick={onPin} tabIndex={tabIndex} title={REVIEW_COPY.pinReferenceTip} type="button">{pinned ? REVIEW_COPY.unpinReference : REVIEW_COPY.pinReference}</button> : null}
    </div> : null}
  </div>;
}
