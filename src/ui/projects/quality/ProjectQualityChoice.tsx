import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import { QUALITY_LIMIT_ASK_TWICE_MICROS, QUALITY_LIMIT_DEFAULT_MICROS } from '@/lib/run/quality/choice';
import type { QualityChoiceAnswer } from '@/lib/run/quality/engine';
import { qualityEngineLink, type AskQualityEngine } from '@/lib/run/quality/engineLink';
import { dollars, QUALITY_AGENT_LINE, QUALITY_PROJECT as COPY, qualityWords, qualityWordsDigest } from '@/lib/run/quality/words';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { choiceCardLabel } from '@/ui/primitives/choiceCard';
import { DialogDetails } from '@/ui/primitives/dialogParts';
import { FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { BAND_LINE_PACKED, GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';

const ROW = 'grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-2';

function typedMicros(value: string): number | null {
  const amount = /^\$?(\d{1,4}(?:\.\d{1,2})?)$/u.exec(value.trim());
  return amount ? Math.round(Number(amount[1]) * 1_000_000) : null;
}

export function QualityChoiceCard({ project, ask }: { readonly project: Pick<LibraryProject, 'id' | 'name' | 'createdAt'>; readonly ask: AskQualityEngine }) {
  const [answer, setAnswer] = useState<QualityChoiceAnswer | null>(null);
  const [changing, setChanging] = useState(false);
  const [best, setBest] = useState(true);
  const [limit, setLimit] = useState((QUALITY_LIMIT_DEFAULT_MICROS / 1_000_000).toFixed(2));
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const [asking, setAsking] = useState(false);
  const life = useRef<AbortController | null>(null), useButton = useRef<HTMLButtonElement>(null);
  const titleId = useId(), group = useId(), limitId = useId(), refusedId = useId();
  const place = { id: project.id, created: String(project.createdAt) };
  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    // An engine that is older, busy or gone leaves no card: without it no run can send.
    ask({ project: { id: project.id, created: String(project.createdAt) } }, controller.signal)
      .then(next => { if (!controller.signal.aborted) setAnswer(next); }, () => undefined);
    return () => controller.abort();
  }, [ask, project.id, project.createdAt]);
  if (!answer?.canSend) return null;

  const { standing } = answer;
  const chosen = standing.standing === 'best' || standing.standing === 'this-mac';
  if (chosen && !changing) return <div className={BAND_LINE_PACKED + ' mt-3'} data-project-quality="chosen">
    <p>{standing.standing === 'best' ? COPY.chosenBest(standing.limitMicros) : COPY.chosenMac}</p>
    <button aria-label={COPY.changeName} className={GHOST} onClick={() => {
      setBest(standing.standing === 'best');
      if (standing.standing === 'best') setLimit((standing.limitMicros / 1_000_000).toFixed(2));
      setState('idle'); setChanging(true);
    }} type="button">{COPY.change}</button>
  </div>;

  const micros = typedMicros(limit);
  const refused = !best ? null : micros === null ? COPY.notAnAmount : micros < answer.onePhotoMicros ? COPY.tooLow(answer.onePhotoMicros) : null;
  const words = qualityWords('project', project.name, dollars(micros ?? QUALITY_LIMIT_DEFAULT_MICROS));
  const save = async () => {
    const signal = life.current?.signal;
    if (!signal || signal.aborted || state === 'saving' || refused) return;
    setState('saving');
    try {
      const next = await ask({ project: place, save: { quality: best ? 'best' : 'this-mac', limitMicros: best ? micros! : QUALITY_LIMIT_DEFAULT_MICROS, words: await qualityWordsDigest('project') } }, signal);
      if (signal.aborted) return;
      const { standing: now } = next;
      const kept = best ? now.standing === 'best' && now.limitMicros === micros : now.standing === 'this-mac';
      setAnswer(next); setChanging(!kept); setState(kept ? 'idle' : 'failed');
    } catch { if (!signal.aborted) setState('failed'); }
  };
  const radio = (value: boolean, name: string) => <span className="flex items-center gap-2 text-[12px] font-medium text-primary">
    <input checked={best === value} className="shrink-0" name={group} onChange={() => { setBest(value); setState('idle'); }} type="radio" />{name}</span>;
  const box = (value: boolean) => choiceCardLabel(best === value) + ' min-w-0 rounded p-3 text-[12px] leading-4 text-secondary';
  const [who, sent, most] = words.best.rows;
  return <section aria-labelledby={titleId} className="mt-3 rounded-lg bg-panel p-4" data-project-quality="asking">
    <h2 className="text-[13px] font-semibold text-primary" id={titleId}>{words.title}</h2>
    {standing.standing === 'unreadable' ? <p className="mt-1 text-[12px] text-primary">{COPY.unreadable}</p> : null}
    <div aria-labelledby={titleId} className="mt-3 grid items-start gap-3 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" role="radiogroup">
      {/* The label ends before the limit and the details, so a press on those is theirs and not the radio's. */}
      <div className={box(true)}>
        <label className="grid cursor-pointer gap-2">{radio(true, words.best.name)}
          {[who!, sent!].map(([label, text]) => <span className={ROW} key={label}><span className="text-muted">{label}</span><span>{text}</span></span>)}</label>
        <div className={ROW + ' mt-1 items-center'}>
          <label className="text-muted" htmlFor={limitId}>{most![0]}</label>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2">
            <span aria-hidden="true">$</span>
            <input aria-describedby={refused ? refusedId : undefined} aria-invalid={refused ? true : undefined} aria-label={COPY.limit} className={FIELD_CLASS.panel + ' w-20'} id={limitId} inputMode="decimal"
              onChange={event => { setBest(true); setLimit(event.currentTarget.value); setState('idle'); }} type="text" value={limit} />
            <span>{COPY.eachRun}</span>
            {refused ? <span className="text-primary" id={refusedId}>{refused}</span> : null}
          </span>
        </div>
        <div className="-ml-1.5 mt-1.5"><DialogDetails summary={COPY.more}><ul className="grid list-disc gap-1 pl-5">{words.best.more.map(line => <li key={line}>{line}</li>)}</ul></DialogDetails></div>
      </div>
      <label className={box(false) + ' grid cursor-pointer gap-2'}>{radio(false, words.mac.name)}<span>{words.mac.line}</span></label>
    </div>
    <div className="mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <p className="min-w-0 max-w-[88ch] flex-1 basis-96 text-[12px] leading-4 text-secondary">{words.saved} {QUALITY_AGENT_LINE}</p>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {state === 'failed' ? <p className="text-[12px] text-primary" role="status">{COPY.failed}</p> : null}
        {chosen ? <button className={GHOST} onClick={() => setChanging(false)} type="button">{COPY.keep}</button> : null}
        <button aria-busy={state === 'saving'} className={SECONDARY} disabled={refused !== null} onClick={() => { if (best && micros !== null && micros > QUALITY_LIMIT_ASK_TWICE_MICROS) setAsking(true); else void save(); }} ref={useButton} type="button">{COPY.confirm(best)}</button>
      </div>
    </div>
    <ConfirmDialog body={COPY.high} confirmLabel={COPY.highYes(micros ?? 0)} onConfirm={save} onOpenChange={setAsking} open={asking} returnFocusFallback={() => useButton.current} title={COPY.highTitle(micros ?? 0)} />
  </section>;
}

/** The card for the image engine that is connected now. */
export function ProjectQualityChoice({ project }: { readonly project: LibraryProject }) {
  const ask = useSyncExternalStore(qualityEngineLink.subscribe, qualityEngineLink.get);
  return ask ? <QualityChoiceCard ask={ask} key={project.id} project={project} /> : null;
}
