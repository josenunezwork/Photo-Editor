import { useEffect, useRef, type MouseEvent } from 'react';
import { SALIENT_OBJECT_MODEL_BYTES } from '@/lib/segmentation/salientObjectModelFacts';
import { CATALOGUE_LOOK_PROPOSAL_COPY } from '@/ui/projects/catalogue-flow/catalogueLookProposalCopy';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BAND_LINE, GHOST, PRIMARY, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { useObjectModelAsk, type ObjectModelAsk as ObjectModelAskModel } from './objectModelAsk';
import { OBJECT_MODEL_ASK_COPY as COPY } from './objectModelAskCopy';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';

export interface ObjectModelAskProps {
  /** New photos that arrived by themselves and wait for the model; the line then says they wait. */
  readonly waiting?: number;
  /** The page's own `useObjectModelAsk()`, when it already holds one; otherwise the line reads its own. */
  readonly ask?: ObjectModelAskModel;
  /** The question for another on-device model; its own `ask` carries that model's size. Defaults to the look model's. */
  readonly question?: (megabytes: number) => string;
  /** The line while the download runs; defaults to the look model's line when omitted. */
  readonly downloading?: (progress: { readonly loaded: number; readonly total: number }) => string;
  /** Set where the person was stopped by the question: offers Not Now beside Download. What they had pressed may then go on without the model. */
  readonly onNotNow?: () => void;
  /** The view around the question already has its one filled button (Ask's Send, the selection bar's Ask, a band's or dialog's own primary), so this one takes the quiet fill. */
  readonly quiet?: boolean;
  /** The model is here, so what the person had pressed before the question goes on. */
  readonly onReady?: () => void;
}

/** The sentence and its one button, or null when there is nothing to say. Pure, so it is tested without a cache. */
export function objectModelAskView(ask: Pick<ObjectModelAskModel, 'state' | 'offline' | 'megabytes' | 'progress' | 'goesOn'>, waiting?: number,
  question: (megabytes: number) => string = COPY.ask,
  downloading: (progress: { readonly loaded: number; readonly total: number }) => string = CATALOGUE_LOOK_PROPOSAL_COPY.downloadingModel):
  { readonly text: string; readonly action: string | null } | null {
  switch (ask.state) {
    case 'ask':
      return { text: waiting && waiting > 0 ? COPY.waiting(waiting, ask.megabytes) : question(ask.megabytes), action: COPY.download };
    case 'downloading':
      if (ask.goesOn) return { text: COPY.goesOn, action: null };
      // Today's download line, as the suggested look shows it; before the first byte it reads 0%.
      return { text: downloading(ask.progress ?? { loaded: 0, total: SALIENT_OBJECT_MODEL_BYTES }), action: null };
    case 'failed':
      return { text: ask.offline ? COPY.offline : COPY.failed, action: COPY.tryAgain };
    default:
      return null;
  }
}

/**
 * The line that asks once before the look model's download. Its button is the only thing on the page that starts that
 * download for a person who has not said yes; mounting the line starts nothing.
 */
export function ObjectModelAsk({ ask, ...rest }: ObjectModelAskProps) {
  return ask ? <ObjectModelAskLine {...rest} model={ask} /> : <OwnObjectModelAsk {...rest} />;
}

function OwnObjectModelAsk(props: Omit<ObjectModelAskProps, 'ask'>) {
  return <ObjectModelAskLine {...props} model={useObjectModelAsk()} />;
}

/** A double click's second press never answers: these buttons appear where Apply, Cancel or Download just was. */
export const onePress = (answer: () => void) => (event: MouseEvent) => { if (event.detail <= 1) answer(); };

/** Capture-phase guard shared by Ask's narrow model lines so a double click never clicks the replacement button. */
export const dropSecondPress = (event: MouseEvent) => { if (event.detail > 1) { event.preventDefault(); event.stopPropagation(); } };

/** In Ask's narrow rail the shared line wraps: its buttons get a row of their own, set off from the sentence and at the right. */
export const ASK_MODEL_LINE_ROOM = 'min-w-0 [&>[data-object-model-ask]]:gap-y-1.5 [&>[data-object-model-ask]>:last-child:not(:first-child)]:ml-auto';

function ObjectModelAskLine({ model, waiting, question, downloading, onNotNow, onReady, quiet = false }: Omit<ObjectModelAskProps, 'ask'> & { readonly model: ObjectModelAskModel }) {
  const view = objectModelAskView(model, waiting, question, downloading);
  const ready = model.state === 'on-device' || model.state === 'allowed';
  const latestReady = useRef(onReady);
  latestReady.current = onReady;
  useEffect(() => { if (ready) latestReady.current?.(); }, [ready]);
  if (!view) return null;
  // The ring fills with the same bytes the sentence counts; before the first byte is reported it turns instead.
  const fraction = model.progress && model.progress.total > 0 ? model.progress.loaded / model.progress.total : null;
  // The line keeps a button's height (`BAND_LINE`) when it has none, so nothing under it moves.
  return <div className={`${BAND_LINE} flex-wrap`} data-object-model-ask={model.state}>
    <div className="flex min-w-0 items-center gap-1.5">
      {model.state === 'downloading' ? <BusyMark progress={fraction} size={14} /> : null}
      <ProgressStatus className="min-w-0 tabular-nums" phase={model.state !== 'downloading' ? null : model.goesOn ? 'goes-on' : 'downloading'} text={view.text}
        done={model.progress?.loaded} total={model.progress?.total} />
    </div>
    {view.action ? <div className="flex items-center gap-1">
      {onNotNow ? <button className={GHOST} data-object-model-ask-control="not-now"
        onClick={onePress(() => { model.withdraw(); onNotNow(); })} type="button">{COPY.notNow}</button> : null}
      <button className={quiet ? SECONDARY : PRIMARY} data-object-model-ask-control={model.state === 'failed' ? 'try-again' : 'download'}
        onClick={onePress(() => model.download())} type="button">{view.action}</button>
    </div> : model.cancellable ? <button className={GHOST} data-object-model-ask-control="cancel"
      onClick={onePress(() => model.withdraw())} type="button">{COPY.cancel}</button> : null}
  </div>;
}

export default ObjectModelAsk;
