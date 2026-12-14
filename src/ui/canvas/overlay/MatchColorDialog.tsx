import { useEffect, useRef, useState } from 'react';

import { buildLutEffect } from '@/lib/layer/lutEffect';
import { createMatchColorCube, type ColorImage } from '@/lib/matchColor';
import type { TransientDocumentPreviewActionResult, TransientDocumentPreviewRequest } from '@/lib/shell/transientDocumentPreview';
import { createId } from '@/model/Layer';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';
import { MATCH_COLOR_COPY as COPY } from '@/ui/canvas/hooks/matchColorCopy';
import type { MatchColorReference, MatchColorReview } from '@/ui/canvas/hooks/matchColorReference';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

const KEEP_REASON_ID = 'match-color-keep-reason';

interface Props {
  review: MatchColorReview;
  sample: (review: MatchColorReview, reference: MatchColorReference, signal: AbortSignal) => Promise<{ target: ColorImage; reference: ColorImage } | null>;
  preview: (request: TransientDocumentPreviewRequest) => TransientDocumentPreviewActionResult;
  keep: (review: MatchColorReview, reference: MatchColorReference, asset: LutAsset, opacity: number) => boolean;
  close: () => void;
}

export function MatchColorDialog({ review, sample, preview, keep, close }: Props) {
  const [sourceKey, setSourceKey] = useState('');
  const [strength, setStrength] = useState(100);
  const [loaded, setLoaded] = useState<{ reference: MatchColorReference; asset: LutAsset } | null>(null);
  const [shown, setShown] = useState<{ asset: LutAsset; strength: number } | null>(null);
  const [feedback, setFeedback] = useState('');
  const referenceInput = useRef<HTMLSelectElement>(null);
  const [ownerToken] = useState(() => createId('match-color-review'));
  const selected = review.references.find(reference => reference.key === sourceKey);
  const asset = selected && selected === loaded?.reference ? loaded.asset : null;

  useEffect(() => {
    if (!selected) return;
    const abort = new AbortController();
    setFeedback(COPY.reading);
    setLoaded(null);
    void (async () => {
      try {
        const samples = await sample(review, selected, abort.signal);
        if (abort.signal.aborted) return;
        if (!samples) {
          setFeedback(COPY.unavailable);
          return;
        }
        const cube = createMatchColorCube(samples.target, samples.reference, COPY.assetTitle(selected.name));
        const asset = await createLutAsset(createId('match-lut'), cube);
        if (abort.signal.aborted) return;
        setFeedback('');
        setLoaded({ reference: selected, asset });
      } catch {
        if (!abort.signal.aborted) setFeedback(COPY.unavailable);
      }
    })();
    return () => abort.abort();
  }, [review, sample, selected]);

  useEffect(() => {
    if (!asset || strength === 0) return;
    let leaseToken: string | null = null;
    let ownsPreview = true;
    try {
      const { after, node } = buildLutEffect(review.source, review.target.id, asset, strength / 100);
      const result = preview({
        kind: 'show',
        ownerToken,
        sourceDocument: review.source,
        previewDocument: { ...after, revision: review.source.revision },
        affectedEffectNodeIds: [node.id],
        presentation: {
          visualLabel: COPY.history,
          announceShown: COPY.previewShown,
          announceCleared: '',
        },
        onCleared: () => {
          if (!ownsPreview) return;
          setShown(null);
          setFeedback(COPY.changed);
        },
      });
      if (result.code === 'shown') {
        leaseToken = result.leaseToken;
        setShown({ asset, strength });
      } else {
        setFeedback(result.code === 'stale' ? COPY.changed : COPY.unavailable);
      }
    } catch {
      setFeedback(COPY.unavailable);
    }
    return () => {
      ownsPreview = false;
      if (leaseToken) preview({ kind: 'clear', ownerToken, leaseToken });
    };
  }, [asset, ownerToken, preview, review, strength]);

  const canKeep = Boolean(selected && asset && asset === shown?.asset && strength === shown.strength && strength > 0);
  const keepReason = feedback || canKeep ? '' : !selected ? COPY.keepNeedsReference : strength === 0 ? COPY.keepZeroStrength : '';
  const statusText = feedback || keepReason;
  function keepMatch() {
    if (!selected || !asset || !canKeep) return;
    if (keep(review, selected, asset, strength / 100)) close();
    else setFeedback(COPY.changed);
  }

  return (
    <Dialog
      open
      title={COPY.title}
      initialFocusRef={referenceInput}
      overlayClassName="!bg-transparent"
      surfaceWidthClass="w-[min(376px,calc(100vw-24px))]"
      surfaceStyle={{ left: 'max(50%, calc(100% - 200px))' }}
      onOpenChange={open => { if (!open) close(); }}
      footer={
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} type="button">{COPY.cancel}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!canKeep} aria-describedby={keepReason ? KEEP_REASON_ID : undefined} onClick={keepMatch} type="button">{COPY.keep}</button>
        </>
      }
    >
      <div className="space-y-4 text-[12px] text-primary">
        <label className="flex flex-col gap-1.5">
          {COPY.reference}
          <select
            ref={referenceInput}
            className="focus-ring min-h-9 min-w-0 rounded border border-control bg-input px-2 text-primary"
            value={sourceKey}
            onChange={event => {
              setSourceKey(event.currentTarget.value);
              setShown(null);
              setFeedback('');
            }}
          >
            <option value="" disabled>{COPY.choose}</option>
            {(['tab', 'layer'] as const).map(kind => {
              const options = review.references.filter(reference => reference.kind === kind);
              return options.length > 0 && (
                <optgroup key={kind} label={kind === 'tab' ? COPY.tabs : COPY.layers}>
                  {options.map(option => <option key={option.key} value={option.key}>{option.name}</option>)}
                </optgroup>
              );
            })}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="flex justify-between">{COPY.strength}<span aria-hidden="true">{strength}%</span></span>
          <input
            aria-valuetext={`${strength}%`}
            className="focus-ring"
            type="range"
            min={0}
            max={100}
            value={strength}
            disabled={!asset}
            onChange={event => {
              setStrength(event.currentTarget.valueAsNumber);
              setShown(null);
              setFeedback('');
            }}
          />
        </label>
        {statusText && <p id={feedback ? undefined : KEEP_REASON_ID} role="status" className="text-secondary">{statusText}</p>}
      </div>
    </Dialog>
  );
}
