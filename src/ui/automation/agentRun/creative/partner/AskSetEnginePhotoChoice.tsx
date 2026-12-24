import { useEffect, useRef, useState } from 'react';
import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { shortenName } from '@/lib/shell/copyFormat';
import { Select } from '@/ui/primitives/Select';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';

export interface AskSetEnginePhoto {
  readonly refId: string;
  readonly name: string;
  /** The photo's number in the review's grid, said when two photos would read the same here. */
  readonly ordinal: number;
}

/**
 * The first send of a session goes with one photo, whose send card asks for the sharing and the limits a set then
 * reuses. This picks that photo from the set. It only opens the photo with its send card; it sends nothing.
 */
export function AskSetEnginePhotoChoice({ photos, onChoose, onCancel }: Readonly<{
  photos: readonly AskSetEnginePhoto[]; onChoose: (refId: string) => void; onCancel: () => void;
}>) {
  const root = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(photos[0]?.refId ?? '');
  // A photo can leave the set while this is open. No other photo stands in for it: the person picks again.
  const refId = photos.some(photo => photo.refId === picked) ? picked : '';
  const labels = photos.map(photo => shortenName(photo.name));
  useEffect(() => { focusUnlessTyping(root.current?.querySelector<HTMLElement>('button')); }, []);
  return <div ref={root} role="group" aria-label={COPY.enginePhotoLabel} data-ask-set-engine-photo="true" className="grid w-full gap-2">
    <p className="text-primary">{COPY.enginePhotoFirst}</p>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Select className="min-w-0 max-w-[280px] flex-1" contentClassName="!z-over-dialog" label={COPY.enginePhotoLabel} value={refId} onChange={setPicked}
        options={photos.map((photo, index) => { const short = labels[index]!; const label = labels.indexOf(short) === labels.lastIndexOf(short) ? short : `#${photo.ordinal} ${short}`;
          return { value: photo.refId, label, ...(short === photo.name ? {} : { title: photo.name }) }; })} />
      <button type="button" className={ASK_PRIMARY_CLASS} disabled={refId === ''} onClick={() => onChoose(refId)}>{COPY.enginePhotoOpen}</button>
      <button type="button" className={ASK_CONTROL_CLASS} onClick={onCancel}>{COPY.cancelEngine}</button>
    </div>
  </div>;
}
