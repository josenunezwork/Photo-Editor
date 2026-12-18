import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { CATALOGUE_LOOK_PROPOSAL_COPY } from '@/ui/projects/catalogue-flow/catalogueLookProposalCopy';
import { SECONDARY } from '@/ui/projects/projectButtonStyles';
import { useObjectModelAsk, type ObjectModelAsk as ObjectModelAskModel } from './objectModelAsk';
import { OBJECT_MODEL_ASK_COPY as COPY } from './objectModelAskCopy';

export interface ObjectModelAskProps {
  /** New photos that arrived by themselves and wait for the model; the line then says they wait. */
  readonly waiting?: number;
  /** The page's own `useObjectModelAsk()`, when it already holds one; otherwise the line reads its own. */
  readonly ask?: ObjectModelAskModel;
}

/** The sentence and its one button, or null when there is nothing to say. Pure, so it is tested without a cache. */
export function objectModelAskView(ask: Pick<ObjectModelAskModel, 'state' | 'offline' | 'megabytes' | 'progress'>, waiting?: number):
  { readonly text: string; readonly action: string | null } | null {
  switch (ask.state) {
    case 'ask':
      return { text: waiting && waiting > 0 ? COPY.waiting(waiting, ask.megabytes) : COPY.ask(ask.megabytes), action: COPY.download };
    case 'downloading':
      // Today's download line, as the suggested look shows it; before the first byte it reads 0%.
      return { text: CATALOGUE_LOOK_PROPOSAL_COPY.downloadingModel(ask.progress ?? { loaded: 0, total: SALIENT_OBJECT_MODEL.byteLength }), action: null };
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
export function ObjectModelAsk({ waiting, ask }: ObjectModelAskProps) {
  return ask ? <ObjectModelAskLine model={ask} waiting={waiting} /> : <OwnObjectModelAsk waiting={waiting} />;
}

function OwnObjectModelAsk({ waiting }: { readonly waiting?: number }) {
  return <ObjectModelAskLine model={useObjectModelAsk()} waiting={waiting} />;
}

function ObjectModelAskLine({ model, waiting }: { readonly model: ObjectModelAskModel; readonly waiting?: number }) {
  const view = objectModelAskView(model, waiting);
  if (!view) return null;
  return <div className="flex flex-wrap items-center justify-between gap-x-3 px-3 text-[12px] text-secondary" data-object-model-ask={model.state}>
    <p className="min-w-0 tabular-nums" role="status">{view.text}</p>
    {view.action ? <button className={SECONDARY} data-object-model-ask-control={model.state === 'failed' ? 'try-again' : 'download'}
      onClick={() => model.download()} type="button">{view.action}</button> : null}
  </div>;
}

export default ObjectModelAsk;
