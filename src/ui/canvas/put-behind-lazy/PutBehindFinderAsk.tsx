import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { PROMPT_OBJECT_MODEL_BYTES } from '@/lib/segmentation/promptObjectModelChoice';
import { allowAskAreaFinder, declineAskAreaFinder } from '@/ui/automation/agentRun/creative/partner/area/askAreaFinderQuestion';
import { resumeAskObjectSelector } from '@/ui/canvas/segmentation-lazy/askObjectSelector';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { ObjectModelAsk } from '@/ui/projects/away/ObjectModelAskLine';
import { objectModelMegabytes, type ObjectModelAsk as ObjectModelAskModel } from '@/ui/projects/away/objectModelAsk';
import { GHOST } from '@/ui/projects/projectButtonStyles';

import type { FinderDownload } from './thingUnderPress';

const COPY = {
  label: 'Object finder',
  ask: (megabytes: number) => `Nothing found there. The object finder can: a one-time ${megabytes} MB download that runs on this device.`,
  downloading: (percent: number) => `Downloading the object finder · ${percent}%`,
  cancel: 'Cancel',
} as const;

export type FinderAskStage =
  | { readonly stage: 'ask' | 'download-failed' | 'offline' }
  | { readonly stage: 'downloading'; readonly progress: FinderDownload };

/** Ask's own question, yes and no for the object finder's download, asked over the photo where Put Behind found nothing. */
export function PutBehindFinderAsk({ ask, onDownload, onStop }: {
  readonly ask: FinderAskStage;
  /** The yes is on record: look again at the same spot. */
  readonly onDownload: () => void;
  /** Not Now, or Cancel on the download. */
  readonly onStop: () => void;
}) {
  const card = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = card.current;
    // Native: the canvas around listens natively, and a press on Download is no press on the photo.
    const keep = (event: Event) => { event.stopPropagation(); };
    node?.addEventListener('pointerdown', keep);
    return () => { node?.removeEventListener('pointerdown', keep); };
  }, []);
  const workspace = document.getElementById('canvas-workspace');
  if (!workspace) return null;
  const stop = () => { declineAskAreaFinder(); onStop(); };
  const model: ObjectModelAskModel = {
    state: ask.stage === 'ask' ? 'ask' : 'failed', offline: ask.stage === 'offline', megabytes: objectModelMegabytes(PROMPT_OBJECT_MODEL_BYTES),
    progress: null, goesOn: false, ready: false, failures: 0, cancellable: false,
    download() { resumeAskObjectSelector(); allowAskAreaFinder(); onDownload(); },
    withdraw: declineAskAreaFinder,
  };
  return createPortal(<div
    aria-label={COPY.label} ref={card} role="group"
    className="absolute left-1/2 top-8 z-[17] w-max max-w-md -translate-x-1/2 rounded border border-border bg-panel px-3 py-2 shadow-lg"
  >
    {ask.stage === 'downloading' ? <div className="flex min-h-7 items-center gap-3 text-[12px] leading-4 text-primary">
      <BusyMark progress={ask.progress.total > 0 ? ask.progress.loaded / ask.progress.total : null} size={14} />
      <p className="tabular-nums" role="status">{COPY.downloading(ask.progress.total > 0 ? Math.floor(100 * ask.progress.loaded / ask.progress.total) : 0)}</p>
      <button className={GHOST} onClick={stop} type="button">{COPY.cancel}</button>
    </div> : <ObjectModelAsk ask={model} onNotNow={onStop} question={COPY.ask} />}
  </div>, workspace);
}
