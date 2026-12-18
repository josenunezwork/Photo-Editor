import { useId, useLayoutEffect, useRef, useState } from 'react';

import { SECONDARY } from '@/ui/projects/projectButtonStyles';

import { EXPORT_GAP_ORDER, type ExportGap } from './exportGap';
import { EXPORT_RECORD_COPY as COPY } from './exportRecordCopy';

// The export sheet's own note and callout recipes (dialog-language.md), restated here because importing them from the
// dialog would make the dialog and this file import each other.
const NOTE_CLASS = 'grid gap-1.5 rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary';
const CALLOUT_CLASS = 'grid gap-1.5 rounded-floating bg-warn-surface px-3 py-2 text-[11px] leading-4 text-primary';
const ROW_CLASS = 'flex flex-wrap items-center gap-x-2 gap-y-1.5';
const SHOW_CLASS =
  'focus-ring rounded px-1 text-[11px] font-medium text-primary underline underline-offset-2 transition-colors duration-150 ease-pro hover:text-secondary';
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
 * The two facts an export must not hide: which project photos stay behind, and which photos in it go out without a
 * kept look. Each is one sentence with the names a press away. The only action is leaving the unfinished photos out;
 * exporting them anyway is the sheet's own primary button.
 */
export function ExportGapLines({ gap, onLeaveOut }: {
  readonly gap: ExportGap;
  readonly onLeaveOut: (ids: readonly string[]) => void;
}): JSX.Element | null {
  const id = useId();
  const [outShown, setOutShown] = useState(false);
  const [unfinishedShown, setUnfinishedShown] = useState(false);
  const outToggle = useRef<HTMLButtonElement>(null);
  // Leaving photos out removes the pressed button; focus goes to the count that just rose instead of being dropped.
  const refocus = useRef(false);
  const unfinishedCount = gap.unfinishedInExport.length;
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (unfinishedCount === 0) outToggle.current?.focus();
  }, [unfinishedCount]);
  const { notInExport, unfinishedInExport } = gap;
  if (notInExport.length === 0 && unfinishedCount === 0) return null;

  return (
    <div aria-live="polite" className="grid gap-2" data-batch-export-gap="true">
      {notInExport.length > 0 ? (
        <div className={NOTE_CLASS} data-batch-export-gap-line="not-in-export">
          <p className={ROW_CLASS}>
            <span className="text-primary" id={`${id}-out`}>{COPY.notInExport(notInExport.length)}</span>
            <button aria-controls={`${id}-out-names`} aria-describedby={`${id}-out`} aria-expanded={outShown} className={SHOW_CLASS}
              onClick={() => setOutShown(shown => !shown)} ref={outToggle} type="button">
              {outShown ? COPY.hide : COPY.show}
            </button>
          </p>
          {outShown ? (
            <div className="grid gap-2" id={`${id}-out-names`}>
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
        <div className={CALLOUT_CLASS} data-batch-export-gap-line="unfinished">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
            <p className={`${ROW_CLASS} min-w-0 grow basis-60`}>
              <span id={`${id}-unfinished`}>{COPY.unfinished(unfinishedCount)}</span>
              <button aria-controls={`${id}-unfinished-names`} aria-describedby={`${id}-unfinished`} aria-expanded={unfinishedShown}
                className={SHOW_CLASS} onClick={() => setUnfinishedShown(shown => !shown)} type="button">
                {unfinishedShown ? COPY.hide : COPY.show}
              </button>
            </p>
            <button className={SECONDARY} onBlur={() => { refocus.current = false; }} onClick={() => {
              refocus.current = true;
              onLeaveOut(unfinishedInExport.map(photo => photo.id));
            }} type="button">
              {COPY.leaveOut(unfinishedCount)}
            </button>
          </div>
          {unfinishedShown ? (
            <div id={`${id}-unfinished-names`}>
              <ExportNameList label={COPY.unfinished(unfinishedCount)} names={unfinishedInExport.map(photo => photo.title)} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
