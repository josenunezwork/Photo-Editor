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
import { ASK_MODEL_LINE_ROOM, dropSecondPress, ObjectModelAsk } from '@/ui/projects/away/ObjectModelAskLine';
import { objectModelMegabytes, useObjectModelAsk, type ObjectModelAsk as ObjectModelAskModel } from '@/ui/projects/away/objectModelAsk';
import { OBJECT_MODEL_ASK_COPY } from '@/ui/projects/away/objectModelAskCopy';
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
    ask: (megabytes: number) => `Fills like this one come out better with a one-time ${megabytes} MB download from Hugging Face. Your photo stays on this device.`,
    downloading: 'Downloading',
    starts: 'Starting…',
    bytes: LARGE_FILL_BYTES,
    yes: largeFillYes.remember,
    no: largeFillYes.withdraw,
  },
} as const;

const cardClass = (over: HTMLElement | undefined, extra = '') =>
  `border border-border bg-panel px-3 py-2 ${extra}` + (over ? 'absolute left-1/2 top-8 z-[17] w-max max-w-[92%] -translate-x-1/2 rounded shadow-lg' : 'max-w-full');

// Native: the canvas around listens natively, and a press on Download is no press on the photo.
function useStopCanvasPointerDown(ref: { readonly current: HTMLDivElement | null }, active: boolean): void {
  useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const keep = (event: Event) => { event.stopPropagation(); };
    node.addEventListener('pointerdown', keep);
    return () => { node.removeEventListener('pointerdown', keep); };
  }, [active, ref]);
}

/** The one question before a small model's download, and how the download goes, over the photo it is for. */
export function ModelQuestionCard({ model, onDownload, onStop, over, progress = { loaded: 0, total: 0 }, stage }: ModelQuestion) {
  if (model === 'subject') {
    return <SubjectObjectModelQuestionCard onDownload={onDownload} onStop={onStop} over={over} />;
  }
  return <InlineModelQuestionCard model={model} onDownload={onDownload} onStop={onStop} over={over} progress={progress} stage={stage} />;
}

function SubjectObjectModelQuestionCard({ onDownload, onStop, over }: Pick<ModelQuestion, 'onDownload' | 'onStop' | 'over'>) {
  const ask = useObjectModelAsk();
  const pressed = useRef(false);
  const cancelledDownload = useRef(false);
  const card = useRef<HTMLDivElement | null>(null);
  const seat = useEditorNoticeSeat(), place = over ?? seat;
  const visible = Boolean(place) && (ask.state === 'ask' || ask.state === 'downloading' || ask.state === 'failed');
  useStopCanvasPointerDown(card, visible);

  const ready = ask.state === 'on-device' || ask.state === 'allowed';
  useEffect(() => {
    if (cancelledDownload.current && ask.state !== 'downloading') {
      cancelledDownload.current = false;
      onStop();
      return;
    }
    if (!ready) return;
    if (pressed.current) {
      pressed.current = false;
      onDownload();
    } else {
      onStop();
    }
  }, [ask.state, onDownload, onStop, ready]);

  if (!visible || !place) return null;

  const wrapped: ObjectModelAskModel = {
    ...ask,
    download() {
      cancelledDownload.current = false;
      pressed.current = true;
      ask.download();
    },
    withdraw() {
      pressed.current = false;
      // On Cancel during an active download, stay mounted while downloading so `goesOn` can display if another job joined.
      if (ask.state === 'downloading') cancelledDownload.current = true;
      ask.withdraw();
    },
  };
  return createPortal(<div
    aria-label="Stronger finder" data-menu-cutout-finder="true" onClickCapture={dropSecondPress} ref={card} role="group"
    className={cardClass(over, `${ASK_MODEL_LINE_ROOM} `)}
    style={over ? undefined : { height: 'auto', order: -1 }}
  >
    <ObjectModelAsk
      ask={wrapped}
      downloading={OBJECT_MODEL_ASK_COPY.cutoutFinderDownloading}
      onNotNow={onStop}
      question={OBJECT_MODEL_ASK_COPY.cutoutFinderQuestion}
      quiet
    />
  </div>, place);
}

function InlineModelQuestionCard({ model, onDownload, onStop, over, progress = { loaded: 0, total: 0 }, stage }: Omit<ModelQuestion, 'model'> & { readonly model: 'finder' | 'fill' | 'large-fill' }) {
  const words = MODELS[model];
  const here = progress.total > 0 && progress.loaded >= progress.total;
  const card = useRef<HTMLDivElement | null>(null);
  // First in the notices' own seat, so that none of them lies on it; over a dialog it hangs there by itself.
  const seat = useEditorNoticeSeat(), place = over ?? seat;
  useStopCanvasPointerDown(card, Boolean(place));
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
    className={cardClass(over)}
    style={over ? undefined : { height: 'auto', order: -1 }}
  >
    {stage === 'downloading' ? <div className="flex min-h-7 items-center gap-3 text-[12px] leading-4 text-primary">
      <BusyMark progress={progress.total > 0 && !here ? progress.loaded / progress.total : null} size={14} />
      <p className="tabular-nums" role="status">{here ? words.starts : `${words.downloading} · ${progress.total > 0 ? Math.floor(100 * progress.loaded / progress.total) : 0}%`}</p>
      <button className={GHOST} onClick={stop} type="button">{CANCEL}</button>
    </div> : <ObjectModelAsk ask={ask} onNotNow={onStop} question={words.ask} />}
  </div>, place);
}
