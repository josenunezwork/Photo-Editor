import { useId, useMemo, useState } from 'react';
import { GHOST, RESERVE_LABEL, SECTION_HEADING } from '@/ui/projects/projectButtonStyles';
import { NOT_LOOKED_AFTER_COPY, RUN_DETAILS_COPY as COPY } from './runDetailsCopy';
import { runDetailsModel, type RunDetailsInput } from './runDetailsModel';

export type { RunDetailsInput } from './runDetailsModel';

const HEADING = `mb-1 ${SECTION_HEADING}`;
/** How many things the short form names before "and N more". */
const NAMED = 3;

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Details' first section: what the newest run did, in the page's own counts. The sentence about where the results
 * were made is drawn only when the run's stored rows say so for every result. A run with nothing to count draws nothing.
 */
export function RunSummary({ input }: Readonly<{ input: RunDetailsInput }>) {
  const model = useMemo(() => runDetailsModel(input), [input]);
  const heading = useId();
  if (model.parts.length === 0) return null;
  return <section aria-labelledby={heading} className="space-y-1" data-run-details="this-run">
    <h3 id={heading} className={HEADING}>{COPY.thisRun}</h3>
    <p className="tabular-nums" data-run-details-counts="true">{model.line}</p>
    {model.madeHere ? <p data-run-details-made-here="true">{COPY.madeHere}</p> : null}
    <p className="text-secondary">{COPY.fullSize}</p>
  </section>;
}

/**
 * Details' second section: what no measurement on these results looked for. Three are named and Show opens the rest,
 * in place. The list is worked out from the run's rows, so a section with nothing in it draws nothing, heading included.
 */
export function NotLookedAfter({ input }: Readonly<{ input: RunDetailsInput }>) {
  const model = useMemo(() => runDetailsModel(input), [input]);
  const [open, setOpen] = useState(false);
  const heading = useId();
  const body = useId();
  const phrases = model.notLookedAfter.map(defect => NOT_LOOKED_AFTER_COPY[defect]);
  if (phrases.length === 0) return null;
  const more = phrases.length - NAMED;
  const all = open || more <= 0;
  return <section aria-labelledby={heading} data-run-details="not-looked-after">
    <h3 id={heading} className={HEADING}>{COPY.notLookedAfter}</h3>
    <div className="flex items-start gap-2">
      <div id={body} className="min-w-0 flex-1">
        {all && more > 0 ? <ul role="list" data-run-details-list="lines">
          {/* The opened list is long (up to nineteen names), so each name has its own line instead of one run-on
              sentence. Only the names Show adds fade in: the first three were already on the page, in the short form. */}
          {phrases.map((phrase, index) => <li key={phrase} className={index < NAMED ? undefined : 'mo-reveal'}>{sentenceCase(phrase)}</li>)}
        </ul> : all ? <ul role="list" data-run-details-list="true">
          {phrases.map((phrase, index) => <li key={phrase} className="inline">
            {index === 0 ? sentenceCase(phrase) : phrase}
            {index < phrases.length - 1 ? <span aria-hidden="true"> · </span> : null}
          </li>)}
        </ul> : <p data-run-details-short="true">{[...phrases.slice(0, NAMED).map((phrase, index) => index === 0 ? sentenceCase(phrase) : phrase),
          COPY.andMore(more)].join(' · ')}</p>}
      </div>
      {more > 0 ? <button type="button" className={GHOST} aria-expanded={open} aria-controls={body} aria-describedby={heading}
        data-run-details-show="true" onClick={() => { setOpen(value => !value); }}>
        <span className={RESERVE_LABEL} data-reserve={open ? COPY.show : COPY.showLess}>{open ? COPY.showLess : COPY.show}</span>
      </button> : null}
    </div>
  </section>;
}
