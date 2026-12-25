import { useEffect, useRef, useState } from 'react';

import { ArrowRight, Palette } from 'lucide-react';

import { buildLutEffect } from '@/lib/layer/lutEffect';
import { createMatchColorCube, type ColorImage } from '@/lib/matchColor';
import { createSceneLightCube, isCutOut } from '@/lib/pixelOps/sceneLight';
import type { TransientDocumentPreviewActionResult, TransientDocumentPreviewRequest } from '@/lib/shell/transientDocumentPreview';
import { createId } from '@/model/Layer';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';
import { useEditorStore } from '@/state/editorStore';
import { MATCH_COLOR_COPY as COPY } from '@/ui/canvas/hooks/matchColorCopy';
import { firstMatchColorReference, sampleSeenThroughMask, standsInReference, type MatchColorReference, type MatchColorReview } from '@/ui/canvas/hooks/matchColorReference';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Dialog, DraftNumberInput, Select, Slider } from '@/ui/primitives';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_RESET_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';

/** The filter dialogs' row label, so both kinds of Image dialog read as one. */
const LABEL_CLASS = 'text-[12px] leading-4 text-secondary';
const KEEP_REASON_ID = 'match-color-keep-reason';
/** Radix items cannot carry an empty value, so the unchosen state is a disabled sentinel option. */
const CHOOSE_VALUE = '__choose__';

interface Props {
  review: MatchColorReview;
  sample: (review: MatchColorReview, reference: MatchColorReference, signal: AbortSignal) => Promise<{ target: ColorImage; reference: ColorImage } | null>;
  preview: (request: TransientDocumentPreviewRequest) => TransientDocumentPreviewActionResult;
  keep: (review: MatchColorReview, reference: MatchColorReference, asset: LutAsset, opacity: number) => boolean;
  close: () => void;
  turnOffCompare?: () => void;
}

interface LoadedMatch {
  reference: MatchColorReference;
  asset: LutAsset;
  targetSwatches: readonly string[];
  referenceSwatches: readonly string[];
}

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
}

/**
 * Extracts three tonal RGB swatches (shadows, midtones, highlights) directly from
 * the in-memory RGBA sample already returned by `sample(...)` — no extra reads or workers.
 */
function extractColorSwatches(image: ColorImage | null | undefined): readonly string[] {
  if (!image || !image.data || !(image.width > 0) || !(image.height > 0) || image.data.length < 4) return [];
  const totalPixels = Math.min(image.width * image.height, Math.floor(image.data.length / 4));
  if (totalPixels < 1) return [];
  const step = Math.max(1, Math.floor(totalPixels / 1024));
  const visible: { r: number; g: number; b: number; luma: number }[] = [];
  for (let i = 0; i < totalPixels; i += step) {
    const offset = i * 4;
    const alpha = image.data[offset + 3] ?? 0;
    if (alpha < 16) continue;
    const r = image.data[offset] ?? 0;
    const g = image.data[offset + 1] ?? 0;
    const b = image.data[offset + 2] ?? 0;
    visible.push({ r, g, b, luma: 0.2126 * r + 0.7152 * g + 0.0722 * b });
  }
  if (visible.length === 0) return [];
  visible.sort((a, b) => a.luma - b.luma);
  const bucketCount = Math.min(3, visible.length);
  const swatches: string[] = [];
  for (let bucket = 0; bucket < bucketCount; bucket += 1) {
    const start = Math.floor((bucket * visible.length) / bucketCount);
    const end = Math.max(start + 1, Math.floor(((bucket + 1) * visible.length) / bucketCount));
    let sr = 0;
    let sg = 0;
    let sb = 0;
    const count = end - start;
    for (let i = start; i < end; i += 1) {
      sr += visible[i].r;
      sg += visible[i].g;
      sb += visible[i].b;
    }
    swatches.push(`#${toHexByte(sr / count)}${toHexByte(sg / count)}${toHexByte(sb / count)}`);
  }
  return swatches;
}

function buildSubtitle(review: MatchColorReview): string {
  const sourceName = review.source?.name?.trim();
  const targetName = review.target?.name?.trim();
  if (sourceName && targetName && sourceName !== targetName) return `${sourceName} · ${targetName}`;
  return sourceName || targetName || 'Match tone to another layer or open photo';
}

export function MatchColorDialog({ review, sample, preview, keep, close, turnOffCompare }: Props) {
  usePhotoSheetPreviewHold();
  const [sourceKey, setSourceKey] = useState(() => firstMatchColorReference(review)?.key ?? '');
  const [strength, setStrength] = useState(100);
  const [loaded, setLoaded] = useState<LoadedMatch | null>(null);
  const [shown, setShown] = useState<{ asset: LutAsset; strength: number } | null>(null);
  const [feedback, setFeedback] = useState('');
  const [clampNotice, setClampNotice] = useState<HeldClampNotice | null>(null);
  const [previewRetry, setPreviewRetry] = useState(0);
  const referenceInput = useRef<HTMLButtonElement>(null);
  const leaseTokenRef = useRef<string | null>(null);
  const previewGenRef = useRef(0);
  const stableNodeIdRef = useRef<{ asset: LutAsset; nodeId: string } | null>(null);
  const [ownerToken] = useState(() => createId('match-color-review'));
  const selected = review.references.find(reference => reference.key === sourceKey);
  const activeLoaded = selected && selected === loaded?.reference ? loaded : null;
  const asset = activeLoaded?.asset ?? null;

  useEffect(() => {
    if (!selected) return;
    const abort = new AbortController();
    setFeedback(COPY.reading);
    setLoaded(null);
    void (async () => {
      try {
        const samples = await sample(review, selected, abort.signal);
        const { resourceBridge } = useEditorStore.getState();
        const [target, reference] = samples ? await Promise.all([
          sampleSeenThroughMask(samples.target, review.target, resourceBridge, abort.signal),
          selected.kind === 'layer' ? sampleSeenThroughMask(samples.reference, selected.layer, resourceBridge, abort.signal) : samples.reference,
        ]) : [null, null];
        if (abort.signal.aborted) return;
        if (!target || !reference) {
          setFeedback(COPY.unavailable);
          return;
        }
        const title = COPY.assetTitle(selected.name);
        // A placed thing takes the light of its scene; a whole photo takes on the look of the other.
        const placed = isCutOut(target) || standsInReference(review, selected);
        const cube = placed ? createSceneLightCube(reference, title) : createMatchColorCube(target, reference, title);
        const nextAsset = await createLutAsset(createId('match-lut'), cube);
        if (abort.signal.aborted) return;
        setFeedback('');
        setLoaded({
          reference: selected,
          asset: nextAsset,
          targetSwatches: extractColorSwatches(target),
          referenceSwatches: extractColorSwatches(reference),
        });
      } catch {
        if (!abort.signal.aborted) setFeedback(COPY.unavailable);
      }
    })();
    return () => abort.abort();
  }, [review, sample, selected]);

  useEffect(() => () => {
    previewGenRef.current += 1;
    const leaseToken = leaseTokenRef.current;
    leaseTokenRef.current = null;
    if (leaseToken) preview({ kind: 'clear', ownerToken, leaseToken });
  }, [ownerToken, preview]);

  useEffect(() => {
    const clearActiveLease = () => {
      const staleLease = leaseTokenRef.current;
      leaseTokenRef.current = null;
      if (staleLease) {
        try {
          preview({ kind: 'clear', ownerToken, leaseToken: staleLease });
        } catch {
          // Best-effort clear; the UI already reports the preview error below.
        }
      }
    };

    if (!asset || strength === 0) {
      previewGenRef.current += 1;
      clearActiveLease();
      return;
    }

    const gen = previewGenRef.current + 1;
    previewGenRef.current = gen;
    try {
      const draft = buildLutEffect(review.source, review.target.id, asset, strength / 100);
      if (!draft.ok) {
        clearActiveLease();
        setFeedback(draft.message);
        return;
      }
      const { after, node } = draft;
      if (stableNodeIdRef.current?.asset !== asset) {
        stableNodeIdRef.current = { asset, nodeId: node.id };
      } else {
        node.id = stableNodeIdRef.current.nodeId;
      }
      const result = preview({
        kind: 'show',
        ownerToken,
        sourceDocument: review.source,
        previewDocument: { ...after, revision: review.source.revision },
        affectedEffectNodeIds: [node.id],
        presentation: {
          previewAtViewport: true,
          // No pill over the photo: its coral spark is Ask's, and this dialog already says what is shown.
          visualLabel: '',
          announceShown: COPY.previewShown,
          announceCleared: '',
        },
        onCleared: () => {
          if (previewGenRef.current !== gen) return;
          leaseTokenRef.current = null;
          setShown(null);
          setFeedback(COPY.changed);
        },
      });
      if (result.code === 'shown') {
        leaseTokenRef.current = result.leaseToken;
        setShown({ asset, strength });
      } else {
        clearActiveLease();
        if (result.code === 'occupied') {
          setFeedback(COPY.occupied);
        } else {
          setFeedback(result.code === 'stale' ? COPY.changed : COPY.unavailable);
        }
      }
    } catch {
      clearActiveLease();
      setFeedback(COPY.unavailable);
    }
  }, [asset, ownerToken, preview, previewRetry, review, strength]);

  const canKeep = Boolean(selected && asset && asset === shown?.asset && strength === shown.strength && strength > 0);
  const keepReason = feedback || canKeep ? '' : !selected ? COPY.keepNeedsReference : strength === 0 ? COPY.keepZeroStrength : '';
  const statusText = feedback || keepReason;
  const isErrorFeedback = feedback === COPY.unavailable || feedback === COPY.changed || feedback === COPY.occupied;
  const hasSwatches = Boolean(activeLoaded && activeLoaded.targetSwatches.length > 0 && activeLoaded.referenceSwatches.length > 0);
  // With more than one layer the photo's name would not say which of them changes.
  const [photoName, layerName] = [review.source?.name?.trim(), review.target?.name?.trim()];
  const targetLabel = (review.source?.layers.length > 1 ? layerName || photoName : photoName || layerName) || 'This photo';

  function changeStrength(next: number) {
    if (next === strength) return;
    setStrength(next);
    setShown(null);
    setFeedback('');
  }

  function handleTurnOffCompare() {
    turnOffCompare?.();
    setFeedback('');
    setPreviewRetry(count => count + 1);
  }

  function keepMatch() {
    if (!selected || !asset || !canKeep) return;
    if (keep(review, selected, asset, strength / 100)) close();
    else setFeedback(COPY.changed);
  }

  return (
    <Dialog
      open
      icon={Palette}
      tone="tool"
      title={COPY.title}
      subtitle={buildSubtitle(review)}
      initialFocusRef={referenceInput}
      overlayClassName="!bg-transparent"
      surfaceWidthClass="w-[min(400px,calc(100vw-24px))]"
      surfaceStyle={{ left: 'max(50%, calc(100% - 216px))' }}
      onOpenChange={open => { if (!open) close(); }}
      footer={
        <>
          <button aria-disabled={strength === 100 || undefined} className={DIALOG_RESET_BUTTON_CLASS} onClick={() => changeStrength(100)} type="button">{COPY.reset}</button>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={close} type="button">{COPY.cancel}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!canKeep} aria-describedby={keepReason ? KEEP_REASON_ID : undefined} onClick={keepMatch} type="button">{COPY.keep}</button>
        </>
      }
    >
      <div className="space-y-4 text-[12px] text-primary">
        {selected && (hasSwatches || feedback === COPY.reading) && (
          <div
            className="rounded-floating bg-control-fill p-3"
            data-match-color-swatch={hasSwatches ? 'ready' : 'loading'}
          >
            <div className="flex items-center gap-2.5">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div
                  aria-hidden="true"
                  className={
                    'flex h-7 overflow-hidden rounded shadow-[inset_0_0_0_1px_var(--hairline)]' +
                    (hasSwatches ? '' : ' relative bg-control-fill-hover')
                  }
                  data-match-swatch-group="target"
                >
                  {hasSwatches ? null : <SkeletonSheen index={0} />}
                  {activeLoaded?.targetSwatches.map((hex, index) => (
                    <span className="flex-1" data-swatch-color={hex} key={`${hex}-${index.toString()}`} style={{ backgroundColor: hex }} />
                  ))}
                </div>
                <span className="truncate text-[11px] leading-4 text-secondary">{targetLabel}</span>
              </div>
              <ArrowRight aria-hidden="true" className="-mt-4 h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div
                  aria-hidden="true"
                  className={
                    'flex h-7 overflow-hidden rounded shadow-[inset_0_0_0_1px_var(--hairline)]' +
                    (hasSwatches ? '' : ' relative bg-control-fill-hover')
                  }
                  data-match-swatch-group="reference"
                >
                  {hasSwatches ? null : <SkeletonSheen index={1} />}
                  {activeLoaded?.referenceSwatches.map((hex, index) => (
                    <span className="flex-1" data-swatch-color={hex} key={`${hex}-${index.toString()}`} style={{ backgroundColor: hex }} />
                  ))}
                </div>
                <span className="truncate text-[11px] font-medium leading-4 text-primary">{selected.name}</span>
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <span className={LABEL_CLASS}>{COPY.reference}</span>
          <Select
            className="h-8 w-full text-[13px]"
            groups={(['tab', 'layer'] as const)
              .map(kind => ({
                label: kind === 'tab' ? COPY.tabs : COPY.layers,
                options: review.references.filter(reference => reference.kind === kind).map(option => ({ value: option.key, label: option.name })),
              }))
              .filter(group => group.options.length > 0)}
            label={COPY.reference}
            onChange={value => {
              setSourceKey(value);
              setShown(null);
              setFeedback('');
            }}
            options={[{ value: CHOOSE_VALUE, label: COPY.choose, disabled: true }]}
            triggerRef={referenceInput}
            value={sourceKey || CHOOSE_VALUE}
          />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className={LABEL_CLASS}>{COPY.strength}</span>
            <div className="flex shrink-0 items-center gap-0.5">
              <DraftNumberInput
                aria-label={`${COPY.strength} value`}
                disabled={!asset}
                label=""
                max={100}
                min={0}
                onClamp={(typed, committed) => setClampNotice(heldClampNotice(COPY.strength, typed, committed, '%'))}
                onCommit={next => { setClampNotice(null); changeStrength(Math.round(next)); }}
                step={1}
                value={strength}
                variant="inline"
              />
              <span aria-hidden="true" className="text-[12px] tabular-nums text-muted">%</span>
            </div>
          </div>
          <Slider
            disabled={!asset}
            label={COPY.strength}
            defaultValue={100}
            max={100}
            min={0}
            onChange={changeStrength}
            onThumbDoubleClick={() => changeStrength(100)}
            value={strength}
            valueText={`${strength}%`}
          />
          <ClampNotice text={heldClampText(clampNotice, { [COPY.strength]: strength })} />
        </div>

        {statusText && (
          <div
            className={
              isErrorFeedback
                ? 'flex flex-wrap items-center justify-between gap-2 rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary'
                : 'text-[12px] leading-4 text-secondary'
            }
          >
            <p id={feedback ? undefined : KEEP_REASON_ID} role="status">
              {statusText}
            </p>
            {feedback === COPY.occupied && turnOffCompare && (
              <button
                className="btn btn-quiet focus-ring mo-press h-7 shrink-0 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
                onClick={handleTurnOffCompare}
                type="button"
              >
                {COPY.turnOffCompare}
              </button>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
