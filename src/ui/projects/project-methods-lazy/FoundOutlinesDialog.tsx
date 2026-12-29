import { useEffect, useRef, useState } from 'react';
import { GHOST, PRIMARY } from '@/ui/projects/projectButtonStyles';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUSY_REFUSED_CLASS, busyRefusal } from '@/ui/primitives/busyRefusal';
import { Dialog } from '@/ui/primitives/Dialog';
import { OUTLINES_PER_PAGE, type FoundOutline } from './foundOutlines';
import { FOUND_OUTLINES_COPY as COPY } from './foundOutlinesCopy';

const ACROSS = 5;
/** A window lower than this shows two rows, so that no picture waits unseen under the button. */
const THREE_ROWS = 860;

function Tile({ outline, wrong, onPress }: { readonly outline: FoundOutline; readonly wrong: boolean; readonly onPress: () => void }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => { const made = URL.createObjectURL(outline.blob); setUrl(made); return () => URL.revokeObjectURL(made); }, [outline.blob]);
  return <li>
    <button aria-label={COPY.tile(outline.title)} aria-pressed={wrong} className="focus-ring relative block w-full overflow-hidden rounded bg-canvas" data-found-outline={outline.id} onClick={onPress} type="button">
      <span className={`relative block aspect-square transition-opacity duration-150 motion-reduce:transition-none ${wrong ? 'opacity-40' : ''}`}>
        {url ? <img alt="" className="absolute inset-0 h-full w-full" draggable={false} src={url} /> : null}
        {outline.places.map(({ left, top, right, bottom }, i) => <span aria-hidden="true" className="absolute border border-[var(--door)]" key={i}
          style={{ left: `${left * 100}%`, top: `${top * 100}%`, width: `${(right - left) * 100}%`, height: `${(bottom - top) * 100}%` }} />)}
      </span>
      {wrong ? <span className="absolute inset-0 rounded border-2 border-[var(--door)]" /> : null}
      {wrong || outline.torn ? <span className="absolute left-1.5 top-1.5 rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-medium text-white">{outline.torn ? COPY.torn : COPY.wrong}</span> : null}
    </button>
    <p className="mt-0.5 truncate text-[11px] text-secondary">{outline.title}</p>
  </li>;
}

export interface FoundOutlinesDialogProps {
  /** Outlines not looked at yet, in the page's order. */
  readonly found: readonly FoundOutline[];
  readonly finding: boolean;
  /** The outlines are for a new look's samples: one page, and this many at least. */
  readonly samples?: number;
  /** The person looked at a page. `last`: there is no other. */
  readonly onLooked: (right: readonly FoundOutline[], wrong: readonly FoundOutline[], last: boolean) => void;
  readonly onClose: () => void;
}

/** Found outlines as pages of small pictures on the look's background. The person presses the wrong ones; one button takes the rest. */
export function FoundOutlinesDialog({ found, finding, samples = 0, onLooked, onClose }: FoundOutlinesDialogProps) {
  // Only whole pages are shown, so no picture comes under the button after the person has looked.
  const [size] = useState(() => window.innerHeight < THREE_ROWS ? OUTLINES_PER_PAGE - ACROSS : OUTLINES_PER_PAGE);
  const whole = found.length >= size || !finding, page = whole ? found.slice(0, size) : [];
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const isWrong = ({ id, torn }: FoundOutline) => torn !== turned.has(id);
  const right = page.filter(one => !isWrong(one)), wrong = page.filter(isWrong), tooFew = right.length < samples;
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => { if (whole && !page.length) closing.current(); }, [whole, page.length]);
  const press = (id: string) => setTurned(before => { const next = new Set(before); if (!next.delete(id)) next.add(id); return next; });
  return <Dialog onOpenChange={open => { if (!open) onClose(); }} open subtitle={samples ? COPY.samples : COPY.held} surfaceWidthClass="w-[min(1120px,calc(100vw-48px))]" title={COPY.title}
    footer={<div className="flex w-full items-center gap-2">
      <p className="min-w-0 flex-1 text-[12px] text-secondary" role="status">{[tooFew && whole ? COPY.needThree : COPY.marked(wrong.length), page.some(({ places }) => places.length) ? COPY.coral : ''].filter(Boolean).join(' ')}</p>
      <button className={GHOST} onClick={onClose} type="button">{COPY.close}</button>
      <button className={`${PRIMARY} ${BUSY_REFUSED_CLASS}`} data-found-outlines-use="true" type="button"
        {...busyRefusal(!page.length || tooFew, () => onLooked(right, wrong, !finding && found.length <= page.length), tooFew ? COPY.needThree : COPY.finding)}>
        {COPY.take(right.length, wrong.length === 0)}</button>
    </div>}>
    {page.length ? <ul className="grid grid-cols-5 gap-2.5">{page.map(one => <Tile key={one.id} onPress={() => press(one.id)} outline={one} wrong={isWrong(one)} />)}</ul>
      : <p className="flex h-64 items-center justify-center gap-2 text-[12px] text-secondary" role="status"><BusyMark size={14} />{COPY.finding}</p>}
  </Dialog>;
}

export default FoundOutlinesDialog;
