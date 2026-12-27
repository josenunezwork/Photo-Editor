import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { FILL_MODEL_BYTES, fillModelYes } from '@/lib/segmentation/fillModelChoice';
import { LARGE_FILL_BYTES, largeFillYes } from '@/lib/segmentation/largeFillChoice';
import { PROMPT_OBJECT_MODEL_BYTES } from '@/lib/segmentation/promptObjectModelChoice';
import type { ModelQuestion } from '@/lib/shell/modelQuestion';
import { OBJECT_FINDER_STARTS } from '@/lib/shell/statusHintText';
import { allowAskAreaFinder, declineAskAreaFinder } from '@/ui/automation/agentRun/creative/partner/area/askAreaFinderQuestion';
import { resumeAskObjectSelector } from '@/ui/canvas/segmentation-lazy/askObjectSelector';
import { useEditorNoticeSeat } from '@/ui/layout/EditorNoticeSeat';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { ObjectModelAsk } from '@/ui/projects/away/ObjectModelAskLine';
import { objectModelMegabytes, type ObjectModelAsk as ObjectModelAskModel } from '@/ui/projects/away/objectModelAsk';
import { GHOST } from '@/ui/projects/projectButtonStyles';

const CANCEL = 'Cancel';

/** What each model is for, in its question's words, and where its yes and no are kept. */
const MODELS = {
  /** Asked where a press on the photo found nothing: Ask's own question, yes and no. */
  finder: {
    label: 'Object finder',
    ask: (megabytes: number) => `Nothing found there. The object finder can look closer. It is a one-time ${megabytes} MB download and runs on this device.`,
    downloading: 'Downloading the object finder',
    starts: OBJECT_FINDER_STARTS,
    bytes: PROMPT_OBJECT_MODEL_BYTES,
    yes: () => { resumeAskObjectSelector(); allowAskAreaFinder(); },
    no: declineAskAreaFinder,
  },
  fill: {
    label: 'Better fill',
    ask: (megabytes: number) => `This spot fills better with a one-time ${megabytes} MB download. Your photo stays on this device.`,
    downloading: 'Downloading',
    starts: 'Starting…',
    bytes: FILL_MODEL_BYTES,
    yes: fillModelYes.remember,
    no: fillModelYes.withdraw,
  },
  'large-fill': {
    label: 'Better fill',
    ask: (megabytes: number) => `Fills like this one come out better with a one-time ${megabytes} MB download from huggingface.co. Your photo stays on this device.`,
    downloading: 'Downloading',
    starts: 'Starting…',
    bytes: LARGE_FILL_BYTES,
    yes: largeFillYes.remember,
    no: largeFillYes.withdraw,
  },
} as const;

/** The one question before a small model's download, and how the download goes, over the photo it is for. */
export function ModelQuestionCard({ model, onDownload, onStop, over, progress = { loaded: 0, total: 0 }, stage }: ModelQuestion) {
  const words = MODELS[model];
  const here = progress.total > 0 && progress.loaded >= progress.total;
  const card = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = card.current;
    // Native: the canvas around listens natively, and a press on Download is no press on the photo.
    const keep = (event: Event) => { event.stopPropagation(); };
    node?.addEventListener('pointerdown', keep);
    return () => { node?.removeEventListener('pointerdown', keep); };
  }, []);
  // First in the notices' own seat, so that none of them lies on it; over a dialog it hangs there by itself.
  const seat = useEditorNoticeSeat(), place = over ?? seat;
  if (!place) return null;
  const stop = () => { words.no(); onStop(); };
  const ask: ObjectModelAskModel = {
    state: stage === 'ask' ? 'ask' : 'failed', offline: stage === 'offline', megabytes: objectModelMegabytes(words.bytes),
    progress: null, goesOn: false, ready: false, failures: 0, cancellable: false,
    download() { words.yes(); onDownload(); },
    withdraw: words.no,
  };
  return createPortal(<div
    aria-label={words.label} ref={card} role="group"
    className={'border border-border bg-panel px-3 py-2 ' + (over ? 'absolute left-1/2 top-8 z-[17] w-max max-w-[92%] -translate-x-1/2 rounded shadow-lg' : 'max-w-full')}
    style={over ? undefined : { height: 'auto', order: -1 }}
  >
    {stage === 'downloading' ? <div className="flex min-h-7 items-center gap-3 text-[12px] leading-4 text-primary">
      <BusyMark progress={progress.total > 0 && !here ? progress.loaded / progress.total : null} size={14} />
      <p className="tabular-nums" role="status">{here ? words.starts : `${words.downloading} · ${progress.total > 0 ? Math.floor(100 * progress.loaded / progress.total) : 0}%`}</p>
      <button className={GHOST} onClick={stop} type="button">{CANCEL}</button>
    </div> : <ObjectModelAsk ask={ask} onNotNow={onStop} question={words.ask} />}
  </div>, place);
}
