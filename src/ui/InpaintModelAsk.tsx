import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { MIGAN_MODEL_BYTES } from '@/lib/segmentation/miganModelFacts';
import type { InpaintModelAskState } from '@/lib/shell/inpaintModelRequest';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { ObjectModelAsk } from '@/ui/projects/away/ObjectModelAskLine';
import { objectModelMegabytes, type ObjectModelAsk as ObjectModelAskModel } from '@/ui/projects/away/objectModelAsk';
import { GHOST } from '@/ui/projects/projectButtonStyles';

const COPY = {
  label: 'Fill model',
  ask: (megabytes: number) => `To fill larger areas cleanly, this needs a one-time ${megabytes} MB download. Your photo stays on this computer.`,
  downloading: (percent: number) => `Downloading the fill model · ${percent}%`,
  starting: 'Starting the fill model…',
  cancel: 'Cancel',
} as const;

/**
 * The one question asked before the on-device fill model downloads for the first time,
 * rendered over the workspace using the same line and tokens as the cut-out model question.
 */
export function InpaintModelAsk({ ask }: { readonly ask: InpaintModelAskState }) {
  const { onDownload, onNotNow, onCancel, progress = { loaded: 0, total: 0 } } = ask;
  const finishedBytes = progress.total > 0 && progress.loaded >= progress.total;
  const card = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  const stageRef = useRef(ask.stage);
  stageRef.current = ask.stage;
  useEffect(() => {
    const node = card.current;
    const stop = (event: Event) => { event.stopPropagation(); };
    node?.addEventListener('pointerdown', stop);
    return () => { node?.removeEventListener('pointerdown', stop); };
  }, []);
  useEffect(() => {
    // Switching tabs or leaving to Projects while an unanswered prompt is up cancels the prompt first so the click switches cleanly instead of hitting the busy guard.
    const onPointerDown = (event: PointerEvent) => {
      if (stageRef.current !== 'ask' && stageRef.current !== 'failed' && stageRef.current !== 'offline') return;
      const target = event.target;
      if (!(target instanceof Element) || card.current?.contains(target)) return;
      if (target.closest('nav[aria-label="Open documents"], [data-document-tab], [role="tab"]')) {
        cancelRef.current();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => { window.removeEventListener('pointerdown', onPointerDown, true); };
  }, []);
  useEffect(() => {
    // Handle Escape directly so Healing Brush, Ask and Content-Aware Fill all dismiss/cancel cleanly without leaving selection changes behind.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancelRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => { window.removeEventListener('keydown', onKeyDown, true); };
  }, []);
  const workspace = document.getElementById('canvas-workspace') ?? document.body;
  if (!workspace) return null;

  const model: ObjectModelAskModel = {
    state: ask.stage === 'ask' ? 'ask' : 'failed',
    offline: ask.stage === 'offline',
    megabytes: objectModelMegabytes(MIGAN_MODEL_BYTES),
    progress: null,
    goesOn: false,
    ready: false,
    failures: 0,
    cancellable: false,
    download: onDownload,
    // `ObjectModelAskLine` runs `model.withdraw(); onNotNow();` on Not Now, so keep `withdraw` a no-op to avoid firing `onNotNow` twice.
    withdraw: () => undefined,
  };

  return createPortal(
    <div
      aria-label={COPY.label}
      className="floating-material pointer-events-auto absolute left-1/2 top-12 z-[25] w-max max-w-[92%] -translate-x-1/2 rounded-floating border border-border px-3 py-2 shadow-raised"
      data-inpaint-model-ask={ask.stage}
      ref={card}
      role="group"
    >
      {ask.stage === 'downloading' ? (
        <div className="flex min-h-7 items-center gap-3 text-[12px] leading-4 text-primary">
          <BusyMark progress={progress.loaded > 0 && progress.total > 0 && !finishedBytes ? progress.loaded / progress.total : null} size={14} />
          <p className="tabular-nums" role="status">
            {finishedBytes
              ? COPY.starting
              : COPY.downloading(progress.total > 0 ? Math.floor((100 * progress.loaded) / progress.total) : 0)}
          </p>
          <button aria-keyshortcuts="Escape" className={GHOST} data-inpaint-model-ask-control="cancel" onClick={onCancel} type="button">
            {COPY.cancel}
          </button>
        </div>
      ) : ask.stage === 'working' ? (
        <div className="flex min-h-7 items-center gap-3 text-[12px] leading-4 text-primary">
          <BusyMark progress={ask.workingFraction ?? null} size={14} />
          <p className="tabular-nums" role="status">{ask.workingLabel ?? 'Filling…'}</p>
          <button aria-keyshortcuts="Escape" className={GHOST} data-inpaint-model-ask-control="cancel" onClick={onCancel} type="button">
            {COPY.cancel}
          </button>
        </div>
      ) : (
        <ObjectModelAsk ask={model} onNotNow={onNotNow} question={COPY.ask} />
      )}
    </div>,
    workspace,
  );
}
