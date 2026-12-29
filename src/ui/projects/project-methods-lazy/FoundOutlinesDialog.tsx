import { useEffect, useRef, useState } from 'react';
import { GHOST, PRIMARY, TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { Dialog } from '@/ui/primitives/Dialog';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { OUTLINES_PER_PAGE, type FoundOutline } from './foundOutlines';
import { FOUND_OUTLINES_COPY as COPY } from './foundOutlinesCopy';

const ACROSS = 5;
/** A window lower than this shows two rows, so that no picture waits unseen under the button. */
const THREE_ROWS = 860;

/** A press on the picture only ever says "wrong", or takes that back; a torn one is let through by its own words below. */
function Tile({ outline, wrong, onTurn }: { readonly outline: FoundOutline; readonly wrong: boolean; readonly onTurn: () => void }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => { const made = URL.createObjectURL(outline.blob); setUrl(made); return () => URL.revokeObjectURL(made); }, [outline.blob]);
  return <li>
    <button aria-label={COPY.tile(outline.title)} aria-pressed={wrong} className="focus-ring relative block w-full overflow-hidden rounded bg-canvas" data-found-outline={outline.id} onClick={() => { if (!wrong || !outline.torn) onTurn(); }} type="button">
      <span className="relative block aspect-square">
        {url ? <img alt="" className="absolute inset-0 h-full w-full" draggable={false} src={url} /> : null}
        {outline.places.map(({ left, top, right, bottom }, i) => <span aria-hidden="true" className="absolute border border-[var(--door)]" key={i}
          style={{ left: `${left * 100}%`, top: `${top * 100}%`, width: `${(right - left) * 100}%`, height: `${(bottom - top) * 100}%` }} />)}
      </span>
      {wrong ? <span className="absolute inset-0 rounded border-2 border-[var(--door)]" /> : null}
      {wrong || outline.torn ? <span className="absolute left-1.5 top-1.5 rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-medium text-white">{!outline.torn ? COPY.wrong : wrong ? COPY.tornOut : COPY.torn}</span> : null}
    </button>
    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-secondary">
      <p className="min-w-0 flex-1 truncate">{outline.title}</p>
      {outline.torn ? <button aria-label={COPY.takeInTitle(outline.title)} aria-pressed={!wrong} className={`${TEXT_LINK} shrink-0`} onClick={onTurn} type="button">{wrong ? COPY.takeIn : COPY.takenIn}</button> : null}
    </div>
  </li>;
}

export interface FoundOutlinesDialogProps {
  /** Outlines not looked at yet, in the page's order. */
  readonly found: readonly FoundOutline[];
  readonly finding: boolean;
  /** The ones whose mark the person changed, kept by the page behind this window: closing it loses none. */
  readonly turned: ReadonlySet<string>;
  readonly onTurn: (id: string) => void;
  /** The outlines are for a new look's samples: one page, and this many at least. */
  readonly samples?: number;
  /** The person looked at a page. `last`: there is no other. */
  readonly onLooked: (right: readonly FoundOutline[], wrong: readonly FoundOutline[], last: boolean) => void;
  readonly onClose: () => void;
}

/** Found outlines as pages of small pictures on the look's background. The person presses the wrong ones; one button takes the rest. */
export function FoundOutlinesDialog({ found, finding, turned, onTurn, samples = 0, onLooked, onClose }: FoundOutlinesDialogProps) {
  // Only whole pages are shown, so no picture comes under the button after the person has looked.
  const [size] = useState(() => window.innerHeight < THREE_ROWS ? OUTLINES_PER_PAGE - ACROSS : OUTLINES_PER_PAGE);
  // The page stays the photos it came with: one that goes meanwhile is not replaced under the button, which takes only what was on screen.
  const [ids, setIds] = useState<readonly string[]>([]), [passed, setPassed] = useState<readonly string[]>();
  const whole = found.length >= size || !finding, page = ids.flatMap(id => found.find(one => one.id === id) ?? []);
  if (whole && !page.length && found.length) setIds(found.slice(0, size).map(({ id }) => id));
  // The second press of a double-click falls into the hold; a key held down longer than that is refused as a repeat.
  const held = useHeldAfterSwap(page.length ? ids.join('\n') : 'finding', true);
  const isWrong = ({ id, torn }: FoundOutline) => torn !== turned.has(id);
  const right = page.filter(one => !isWrong(one)), wrong = page.filter(isWrong), tooFew = right.length < samples;
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => { if (whole && !found.length) closing.current(); }, [whole, found.length]);
  return <Dialog onOpenChange={open => { if (!open) onClose(); }} open subtitle={samples ? COPY.samples : COPY.held} surfaceWidthClass="w-[min(1120px,calc(100vw-48px))]" title={COPY.title}
    footer={<div className="flex w-full items-center gap-2">
      <p className="min-w-0 flex-1 text-[12px] text-secondary" role="status">{[tooFew && whole ? COPY.needThree : COPY.marked(wrong.length), page.some(({ places }) => places.length) ? COPY.coral : ''].filter(Boolean).join(' ')}</p>
      <button className={GHOST} onClick={onClose} type="button">{COPY.close}</button>
      <button className={`${PRIMARY} ${BUSY_REFUSED_CLASS}`} data-found-outlines-use="true" onKeyDown={event => { if (event.repeat) event.preventDefault(); }} type="button"
        {...busyRefusal(!page.length || tooFew || passed === ids || held, () => { setPassed(ids); onLooked(right, wrong, !finding && found.length <= page.length); }, tooFew ? COPY.needThree : page.length ? undefined : COPY.finding)}>
        {COPY.take(right.length, wrong.length === 0)}</button>
    </div>}>
    {page.length ? <ul className="grid grid-cols-5 gap-2.5">{page.map(one => <Tile key={one.id} onTurn={() => onTurn(one.id)} outline={one} wrong={isWrong(one)} />)}</ul>
      : <p className="flex h-64 items-center justify-center gap-2 text-[12px] text-secondary" role="status"><BusyMark size={14} />{COPY.finding}</p>}
  </Dialog>;
}

export default FoundOutlinesDialog;
