import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { TriangleAlert } from 'lucide-react';

import { RESERVE_LABEL, SECONDARY, TEXT_LINK } from '@/ui/projects/projectButtonStyles';

import { EXPORT_GAP_ORDER, type ExportGap } from './exportGap';
import { EXPORT_RECORD_COPY as COPY, exportLeftOutText } from './exportRecordCopy';

// The export sheet's own note and callout recipes (dialog-language.md), restated here because importing them from the
// dialog would make the dialog and this file import each other.
const NOTE_CLASS = 'grid gap-1.5 rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary';
/** With nothing left behind there is nothing to open: one line under the choice, not a box that looks like a field. */
const PLAIN_CLASS = 'text-[11px] leading-4 text-secondary';
const CALLOUT_CLASS = 'grid gap-1.5 rounded-floating bg-warn-surface px-3 py-2 text-[11px] leading-4 text-primary';
const ROW_CLASS = 'flex flex-wrap items-center gap-x-2 gap-y-1.5';
/** A list taller than this many names scrolls in place (8 rows of 16 px with 2 px between). */
const NAME_ROWS = 8;

/** Names as a plain list, in the order given; past eight rows it scrolls and takes keyboard focus so it can be read. */
export function ExportNameList({ names, label }: { readonly names: readonly string[]; readonly label: string }) {
  const scrolls = names.length > NAME_ROWS;
  return (
    <ul aria-label={label} className={scrolls ? 'focus-ring grid max-h-36 gap-0.5 overflow-y-auto rounded pr-1' : 'grid gap-0.5'}
      role="list" tabIndex={scrolls ? 0 : undefined}>
      {names.map((name, index) => <li className="break-words" key={`${index.toString()}:${name}`}>{name}</li>)}
    </ul>
  );
}

/**
 * The facts an export must not hide: which project photos stay behind and why, which photos in it go out without a
 * kept look, and which go out with an earlier look than the one last applied. Each is one sentence with the names a press away; with `count` the first one also says how many
 * go out, and says so when nothing stays behind. The only action is leaving the unfinished photos out;
 * exporting them anyway is the sheet's own primary button.
 */
export function ExportGapLines({ gap, count, split, onLeaveOut }: {
  readonly gap: ExportGap;
  /** Photos in the export; absent while the look states are unknown or where the count is already beside this line. */
  readonly count?: number;
  /** "30 results and 6 originals", when the export sends originals the person chose. */
  readonly split?: string | null;
  readonly onLeaveOut: (ids: readonly string[]) => void;
}): JSX.Element | null {
  const id = useId();
  const [outShown, setOutShown] = useState(false);
  const outToggle = useRef<HTMLButtonElement>(null);
  // Leaving photos out removes the pressed button; focus goes to the count that just rose instead of being dropped.
  const refocus = useRef(false);
  const unfinishedCount = gap.unfinishedInExport.length;
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (unfinishedCount === 0) outToggle.current?.focus();
  }, [unfinishedCount]);
  const { notInExport, unfinishedInExport, earlierLookInExport } = gap;
  const leftOut = exportLeftOutText(notInExport);
  const summary = count ? COPY.exportSummary(count, leftOut, split) : leftOut;
  if (summary === null && unfinishedCount === 0 && earlierLookInExport.length === 0) return null;

  return (
    <div aria-live="polite" className="grid gap-2" data-batch-export-gap="true">
      {summary !== null ? (
        <div className={leftOut === null ? PLAIN_CLASS : NOTE_CLASS} data-batch-export-gap-line="not-in-export">
          <p className={ROW_CLASS}>
            <span className={leftOut === null ? undefined : 'text-primary'} id={`${id}-out`}>{summary}</span>
            {leftOut !== null ? <button aria-controls={`${id}-out-names`} aria-describedby={`${id}-out`} aria-expanded={outShown} className={TEXT_LINK}
              onClick={() => setOutShown(shown => !shown)} ref={outToggle} type="button">
              <span className={RESERVE_LABEL} data-reserve={COPY.show}>{outShown ? COPY.hide : COPY.show}</span>
            </button> : null}
          </p>
          {outShown && leftOut !== null ? (
            <div className="mo-reveal grid gap-2" id={`${id}-out-names`}>
              {EXPORT_GAP_ORDER.map((why) => {
                const names = notInExport.filter(photo => photo.why === why).map(photo => photo.title);
                if (names.length === 0) return null;
                const heading = COPY.groupHeading(COPY.groups[why], names.length);
                return (
                  <div aria-labelledby={`${id}-out-${why}`} className="grid gap-0.5" key={why} role="group">
                    <p className="font-medium text-primary" id={`${id}-out-${why}`}>{heading}</p>
                    <ExportNameList label={heading} names={names} />
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
      {unfinishedCount > 0 ? (
        <GapCallout line="unfinished" names={unfinishedInExport.map(photo => photo.title)} text={COPY.unfinished(unfinishedCount)}>
          <button className={SECONDARY} onBlur={() => { refocus.current = false; }} onClick={() => {
            refocus.current = true;
            onLeaveOut(unfinishedInExport.map(photo => photo.id));
          }} type="button">
            {COPY.leaveOut(unfinishedCount)}
          </button>
        </GapCallout>
      ) : null}
      {/* No Leave Out here: in a folder exported before, a photo left out is a file with the old look that stays. */}
      {earlierLookInExport.length > 0 ? (
        <GapCallout line="earlier-look" names={earlierLookInExport.map(photo => photo.title)} text={COPY.earlierLook(earlierLookInExport.length)} />
      ) : null}
    </div>
  );
}

/** A sentence the person should read before exporting, its photos a press away, and what can be done about it here. */
function GapCallout({ line, names, text, children }: {
  readonly line: string; readonly names: readonly string[]; readonly text: string; readonly children?: ReactNode;
}): JSX.Element {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className={CALLOUT_CLASS} data-batch-export-gap-line={line}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p className={`${ROW_CLASS} min-w-0 grow basis-60 flex-nowrap items-start`}>
          <TriangleAlert aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
          <span id={`${id}-text`}>{text}</span>
          <button aria-controls={`${id}-names`} aria-describedby={`${id}-text`} aria-expanded={shown}
            className={TEXT_LINK} onClick={() => setShown(value => !value)} type="button">
            <span className={RESERVE_LABEL} data-reserve={COPY.show}>{shown ? COPY.hide : COPY.show}</span>
          </button>
        </p>
        {children}
      </div>
      {shown ? <div className="mo-reveal" id={`${id}-names`}><ExportNameList label={text} names={names} /></div> : null}
    </div>
  );
}
