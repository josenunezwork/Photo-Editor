import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

import { Eye, EyeOff, Images, Upload, X } from 'lucide-react';
import { clsx } from 'clsx';

import type { OpPreset } from '@/engine/ops/presets';
import { opDisplayLabel } from '@/engine/ops/registry';
import { buildLookFromSamples } from '@/lib/effect/lookFromPhotos/lookSampleSynthesize';
import { buildLookPresetCandidate, type MeasuredLookSample } from '@/lib/effect/lookFromPhotos/lookSampleTypes';
import { isSupportedImageFile } from '@/lib/image/imageFileSupport';
import type { LookPresetPreviewRequest } from '@/lib/shell/lookPresetPreview';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { LOOK_WRITE_REASON_COPY } from '@/ui/panels/adjust/saveLookCopy';
import { Dialog, DraftNumberInput, Slider } from '@/ui/primitives';
import { ClampNotice, heldClampNotice, heldClampText, type HeldClampNotice } from '@/ui/primitives/clampNotice';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

import { LOOK_FROM_PHOTOS_COPY as COPY } from './lookFromPhotosCopy';
import { measureSampleFilesInWorker } from './lookFromPhotosWorkerHost';

const MAX_SAMPLES = 10;
const PROGRESS_DELAY_MS = 850;
const PREVIEW_PRESET_ID = 'look-from-photos-preview';
const PHOTO_ACCEPT = 'image/*,.avif,.heic,.heif,.hif,.dng,.nef,.arw';

interface SampleEntry extends MeasuredLookSample {
  readonly thumbUrl: string;
}

export interface MakeLookFromPhotosDialogProps {
  readonly open: boolean;
  readonly canAddToLayer: boolean;
  readonly layerId: string | null;
  readonly previewLookPreset: ((request: LookPresetPreviewRequest) => boolean) | undefined;
  readonly onSavedLook: (preset: OpPreset) => void;
  readonly onClose: () => void;
}

export function MakeLookFromPhotosDialog({
  open,
  canAddToLayer,
  layerId,
  previewLookPreset,
  onSavedLook,
  onClose,
}: MakeLookFromPhotosDialogProps) {
  usePhotoSheetPreviewHold();
  const surfaceStyle = usePhotoSheetOverPanels(open);
  const fieldId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseButtonRef = useRef<HTMLButtonElement>(null);
  const nameSelectedRef = useRef(false);
  if (!open) nameSelectedRef.current = false;
  const abortRef = useRef<AbortController | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const urlsRef = useRef<Set<string>>(new Set());
  const activePreviewLayerIdRef = useRef<string | null>(null);
  const previewLookPresetRef = useRef(previewLookPreset);
  previewLookPresetRef.current = previewLookPreset;
  const unmountedRef = useRef(false);
  const samplesCountRef = useRef(0);
  const inFlightCountRef = useRef(0);
  const pendingQueueRef = useRef<File[]>([]);
  const isMeasuringRef = useRef(false);
  const sessionDoneRef = useRef(0);
  const sessionTotalRef = useRef(0);

  const [samples, setSamples] = useState<readonly SampleEntry[]>([]);
  /** What the person said about a sample; the others are judged by how well they fit together. */
  const [choices, setChoices] = useState<ReadonlyMap<string, 'in' | 'out'>>(() => new Map());
  const [strength, setStrength] = useState(100);
  const [clampNotice, setClampNotice] = useState<HeldClampNotice | null>(null);
  const [name, setName] = useState<string>(COPY.defaultName);
  const [isDragging, setIsDragging] = useState(false);
  const [measuring, setMeasuring] = useState<{ done: number; total: number } | null>(null);
  const [showProgress, setShowProgress] = useState(false);
  const [notice, setNotice] = useState('');
  const [saveError, setSaveError] = useState('');

  samplesCountRef.current = samples.length;

  const hideOwnPreview = useCallback(() => {
    const shownLayerId = activePreviewLayerIdRef.current;
    if (!shownLayerId) return;
    activePreviewLayerIdRef.current = null;
    previewLookPresetRef.current?.({
      kind: 'hide',
      layerId: shownLayerId,
      presetId: PREVIEW_PRESET_ID,
    });
  }, []);

  // Clean up object URLs, running worker, and live canvas preview on unmount.
  useEffect(() => {
    unmountedRef.current = false;
    const urls = urlsRef.current;
    return () => {
      unmountedRef.current = true;
      pendingQueueRef.current = [];
      inFlightCountRef.current = 0;
      isMeasuringRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      if (progressTimerRef.current !== null) window.clearTimeout(progressTimerRef.current);
      hideOwnPreview();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [hideOwnPreview]);

  const built = useMemo(() => {
    const idsOf = (choice: 'in' | 'out') => new Set([...choices].flatMap(([id, said]) => (said === choice ? [id] : [])));
    return buildLookFromSamples(samples, idsOf('out'), idsOf('in'));
  }, [choices, samples]);

  const usedIds = useMemo(
    () => new Set(built.sampleReports.flatMap((report) => (report.weight > 0 ? [report.id] : []))),
    [built.sampleReports],
  );

  const previewPreset = useMemo<OpPreset | null>(() => {
    if (built.nodes.length === 0) return null;
    return {
      id: PREVIEW_PRESET_ID,
      label: name.trim() || COPY.defaultName,
      nodes: [...built.nodes],
    };
  }, [built.nodes, name]);

  const previewTargetRef = useRef({ open, canAddToLayer, layerId, previewPreset, strength });
  previewTargetRef.current = { open, canAddToLayer, layerId, previewPreset, strength };

  const syncPreview = useCallback(() => {
    const target = previewTargetRef.current;
    if (!target.open || !target.canAddToLayer || !target.layerId || !previewLookPresetRef.current || !target.previewPreset) {
      hideOwnPreview();
      return;
    }
    if (activePreviewLayerIdRef.current && activePreviewLayerIdRef.current !== target.layerId) {
      hideOwnPreview();
    }
    const shown = previewLookPresetRef.current({
      kind: 'show',
      layerId: target.layerId,
      preset: target.previewPreset,
      strength: target.strength / 100,
    });
    activePreviewLayerIdRef.current = shown ? target.layerId : null;
  }, [hideOwnPreview]);

  // Keep the open photo live-previewed in sync with the measured Look and strength.
  useEffect(() => {
    syncPreview();
  }, [open, canAddToLayer, layerId, previewLookPreset, previewPreset, strength, syncPreview]);

  // AdjustPanel clears transient look previews on window blur (e.g. when the OS file picker opens).
  // Re-issue this dialog's preview once focus returns or the file picker closes.
  useEffect(() => {
    if (!open) return;
    const restore = () => syncPreview();
    const onVisibility = () => {
      if (window.document.visibilityState === 'visible') syncPreview();
    };
    const fileInput = fileInputRef.current;
    window.addEventListener('focus', restore);
    window.document.addEventListener('visibilitychange', onVisibility);
    fileInput?.addEventListener('cancel', restore);
    return () => {
      window.removeEventListener('focus', restore);
      window.document.removeEventListener('visibilitychange', onVisibility);
      fileInput?.removeEventListener('cancel', restore);
    };
  }, [open, syncPreview]);

  const cancelMeasuring = () => {
    pendingQueueRef.current = [];
    inFlightCountRef.current = 0;
    isMeasuringRef.current = false;
    abortRef.current?.abort();
    abortRef.current = null;
    if (progressTimerRef.current !== null) {
      window.clearTimeout(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    setMeasuring(null);
    setShowProgress(false);
  };

  const handleClose = () => {
    cancelMeasuring();
    hideOwnPreview();
    onClose();
  };

  const drainMeasureQueue = async () => {
    if (isMeasuringRef.current) return;
    isMeasuringRef.current = true;
    sessionDoneRef.current = 0;
    sessionTotalRef.current = pendingQueueRef.current.length;

    const controller = new AbortController();
    abortRef.current = controller;
    setMeasuring({ done: 0, total: sessionTotalRef.current });
    setShowProgress(false);
    progressTimerRef.current = window.setTimeout(() => {
      if (!controller.signal.aborted && !unmountedRef.current) {
        setShowProgress(true);
      }
    }, PROGRESS_DELAY_MS);

    const unreadable: string[] = [];
    try {
      while (pendingQueueRef.current.length > 0 && !controller.signal.aborted && !unmountedRef.current) {
        const batchFiles = pendingQueueRef.current.splice(0, pendingQueueRef.current.length);
        const batchItems = batchFiles.map((file) => ({ id: createId('look-sample'), name: file.name, file }));
        inFlightCountRef.current = batchItems.length;
        const batchOffset = sessionDoneRef.current;

        const outcomes = await measureSampleFilesInWorker(
          batchItems,
          controller.signal,
          (done) => {
            if (controller.signal.aborted || unmountedRef.current) return;
            sessionDoneRef.current = batchOffset + done;
            setMeasuring({ done: sessionDoneRef.current, total: sessionTotalRef.current });
          },
        );

        if (abortRef.current !== controller || controller.signal.aborted || unmountedRef.current) {
          break;
        }
        inFlightCountRef.current = 0;
        if (!outcomes) break;

        sessionDoneRef.current = batchOffset + batchItems.length;
        const read: SampleEntry[] = [];
        for (const outcome of outcomes) {
          if (outcome.profile && outcome.thumbBlob) {
            const thumbUrl = URL.createObjectURL(outcome.thumbBlob);
            urlsRef.current.add(thumbUrl);
            read.push({ id: outcome.id, name: outcome.name, thumbUrl, profile: outcome.profile });
          } else {
            unreadable.push(outcome.name);
          }
        }
        samplesCountRef.current += read.length;
        setSamples((prev) => [...prev, ...read]);
      }
    } finally {
      if (abortRef.current === controller) {
        inFlightCountRef.current = 0;
        isMeasuringRef.current = false;
        abortRef.current = null;
        if (progressTimerRef.current !== null) {
          window.clearTimeout(progressTimerRef.current);
          progressTimerRef.current = null;
        }
        if (!unmountedRef.current) {
          setMeasuring(null);
          setShowProgress(false);
          if (unreadable.length > 0) setNotice(COPY.unreadable(unreadable));
        }
      }
    }
  };

  const addFiles = (files: readonly File[]) => {
    const photos = files.filter(isSupportedImageFile);
    const others = files.filter((file) => !photos.includes(file)).map((file) => file.name);
    const room = MAX_SAMPLES - samplesCountRef.current - inFlightCountRef.current - pendingQueueRef.current.length;
    const accepted = photos.slice(0, Math.max(0, room));
    setSaveError('');
    setNotice(photos.length > accepted.length ? COPY.maxReached : others.length > 0 ? COPY.unreadable(others) : '');
    if (accepted.length === 0) return;

    pendingQueueRef.current.push(...accepted);
    if (isMeasuringRef.current) {
      sessionTotalRef.current += accepted.length;
      setMeasuring({ done: sessionDoneRef.current, total: sessionTotalRef.current });
      return;
    }
    void drainMeasureQueue();
  };

  // Nothing else can be reached while the dialog is open, so photos dropped anywhere are samples. The page would open them.
  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;
  useEffect(() => {
    if (!open) return;
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      setIsDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (event.relatedTarget === null) setIsDragging(false);
    };
    const drop = (event: DragEvent) => {
      setIsDragging(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      addFilesRef.current(files);
    };
    window.addEventListener('dragenter', over, true);
    window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);
    return () => {
      window.removeEventListener('dragenter', over, true);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
    };
  }, [open]);

  const releaseThumbs = (entries: readonly SampleEntry[]) => {
    for (const { thumbUrl } of entries) {
      URL.revokeObjectURL(thumbUrl);
      urlsRef.current.delete(thumbUrl);
    }
  };

  const removeSample = (entry: SampleEntry) => {
    releaseThumbs([entry]);
    setSaveError('');
    setSamples((prev) => prev.filter(({ id }) => id !== entry.id));
  };

  const clearSamples = () => {
    cancelMeasuring();
    hideOwnPreview();
    releaseThumbs(samples);
    setSamples([]);
    setChoices(new Map());
    setClampNotice(null);
    setNotice('');
    setSaveError('');
  };

  const trimmedName = name.trim();
  const canSave = !measuring && built.nodes.length > 0 && trimmedName.length > 0;
  const outOfLine = built.sampleReports.filter((report) => report.reason !== '');
  const adjustmentNames = built.nodes.map((node) => opDisplayLabel(node.type)).join(' · ');

  const handleSave = () => {
    if (!canSave) return;
    const candidate = buildLookPresetCandidate(createId('preset'), trimmedName, built.nodes, strength / 100);
    const result = useEditorStore.getState().saveLookPreset(candidate);
    if (result.code !== 'stored') {
      setSaveError(`${COPY.saveFailed} ${LOOK_WRITE_REASON_COPY[result.reason]}`);
      return;
    }
    cancelMeasuring();
    hideOwnPreview();
    onSavedLook(result.preset);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => { if (!nextOpen) handleClose(); }}
      icon={Images}
      tone="tool"
      title={COPY.title}
      subtitle={samples.length === 0 ? COPY.emptySubtitle : COPY.subtitle(usedIds.size, samples.length)}
      initialFocusRef={chooseButtonRef}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      scrollHint
      surfaceWidthClass="w-[min(448px,calc(100vw-24px))]"
      surfaceStyle={surfaceStyle}
      footer={
        <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleClose} type="button">
            {COPY.cancel}
          </button>
          <button
            className={DIALOG_SUBMIT_BUTTON_CLASS}
            disabled={!canSave}
            onClick={handleSave}
            type="button"
          >
            {COPY.save}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-[12px] text-primary" data-look-from-photos-dialog="true">
        <input
          accept={PHOTO_ACCEPT}
          aria-hidden="true"
          className="sr-only"
          data-look-from-photos-input="true"
          multiple
          onChange={(event) => {
            addFiles(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = '';
          }}
          ref={fileInputRef}
          tabIndex={-1}
          type="file"
        />

        {samples.length === 0 ? (
          <div
            className={clsx(
              'flex flex-col items-center gap-3 rounded-floating border border-dashed px-4 py-6 text-center transition-colors duration-150 ease-pro',
              isDragging ? 'border-primary bg-control-fill-hover' : 'border-border bg-control-fill',
            )}
            data-look-from-photos-dropzone="true"
          >
            <Upload aria-hidden="true" className="h-5 w-5 text-secondary" />
            <p className="text-[12px] font-medium text-primary">{COPY.dropPrompt}</p>
            <button
              className="btn btn-quiet focus-ring mo-press h-7 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              onClick={() => fileInputRef.current?.click()}
              ref={chooseButtonRef}
              type="button"
            >
              {COPY.choosePhotos}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.samples}</span>
              <div className="flex items-center gap-1.5">
                <button
                  className="btn btn-quiet focus-ring mo-press h-6 rounded bg-button-fill px-2 text-[11px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover disabled:opacity-dim"
                  disabled={samples.length >= MAX_SAMPLES || Boolean(measuring)}
                  onClick={() => fileInputRef.current?.click()}
                  type="button"
                >
                  {COPY.addPhotos}
                </button>
                <button
                  className="btn btn-ghost focus-ring mo-press h-6 rounded px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                  onClick={clearSamples}
                  type="button"
                >
                  {COPY.clearAll}
                </button>
              </div>
            </div>

            <div
              className={clsx(
                '-mx-1 grid grid-cols-2 gap-2 rounded-floating p-1 transition-colors duration-150 ease-pro',
                isDragging && 'bg-control-fill-hover',
              )}
              data-look-from-photos-samples="true"
            >
              {samples.map((entry) => {
                const isUsed = usedIds.has(entry.id);
                const Icon = isUsed ? EyeOff : Eye;
                return (
                  <div
                    className="flex items-center gap-2 rounded-floating border border-hairline bg-control-fill p-1.5"
                    data-look-sample-id={entry.id}
                    key={entry.id}
                  >
                    <img
                      alt=""
                      className={clsx('h-10 w-10 shrink-0 rounded object-cover transition-opacity duration-150 ease-pro', !isUsed && 'opacity-40')}
                      decoding="async"
                      height={40}
                      src={entry.thumbUrl}
                      width={40}
                    />
                    <div className="min-w-0 flex-1">
                      <p className={clsx('truncate text-[11px] font-medium leading-4', isUsed ? 'text-primary' : 'text-muted')} title={entry.name}>
                        {entry.name}
                      </p>
                      <button
                        aria-label={isUsed ? COPY.leaveOutAria(entry.name) : COPY.includeAria(entry.name)}
                        className="focus-ring -ml-1 mt-0.5 inline-flex items-center gap-1 rounded px-1 text-[11px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                        data-look-sample-toggle="true"
                        onClick={() => {
                          setSaveError('');
                          setChoices((prev) => new Map(prev).set(entry.id, isUsed ? 'out' : 'in'));
                        }}
                        type="button"
                      >
                        <Icon aria-hidden="true" className="h-3 w-3 shrink-0" />
                        {isUsed ? COPY.leaveOut : COPY.include}
                      </button>
                    </div>
                    <button
                      aria-label={COPY.removeAria(entry.name)}
                      className="focus-ring grid h-5 w-5 shrink-0 place-items-center self-start rounded text-muted transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                      onClick={() => removeSample(entry)}
                      type="button"
                    >
                      <X aria-hidden="true" className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {measuring && showProgress ? (
          <div
            className="flex items-center justify-between gap-2 rounded-floating bg-control-fill px-3 py-2 text-[12px] text-secondary"
            role="status"
          >
            <span>{COPY.measuring(measuring.done, measuring.total)}</span>
            <button
              className="btn btn-quiet focus-ring mo-press h-6 shrink-0 rounded bg-button-fill px-2 text-[11px] font-medium text-primary hover:bg-button-fill-hover"
              onClick={cancelMeasuring}
              type="button"
            >
              {COPY.stopMeasuring}
            </button>
          </div>
        ) : null}

        {outOfLine.length > 0 || built.mixedSamples ? (
          <div
            className="space-y-1 rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary"
            data-look-from-photos-outliers="true"
            role="status"
          >
            {outOfLine.map(({ id, name: file, reason, weight }) => (
              <p key={id}>{weight > 0 ? COPY.countsLess(file, reason) : COPY.leftOut(file, reason)}</p>
            ))}
            {built.mixedSamples ? <p>{COPY.mixed}</p> : null}
          </div>
        ) : null}

        {samples.length > 0 ? (
          <>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] leading-4 text-secondary">{COPY.strength}</span>
                <div className="flex shrink-0 items-center gap-0.5">
                  <DraftNumberInput
                    aria-label={`${COPY.strength} value`}
                    disabled={built.nodes.length === 0}
                    label=""
                    max={100}
                    min={5}
                    onClamp={(typed, committed) => setClampNotice(heldClampNotice(COPY.strength, typed, committed, '%'))}
                    onCommit={(next) => {
                      setClampNotice(null);
                      setStrength(Math.max(5, Math.min(100, Math.round(next))));
                    }}
                    step={1}
                    value={strength}
                    variant="inline"
                  />
                  <span aria-hidden="true" className="text-[12px] tabular-nums text-muted">%</span>
                </div>
              </div>
              <Slider
                disabled={built.nodes.length === 0}
                label={COPY.strength}
                defaultValue={100}
                max={100}
                min={5}
                onChange={(next) => {
                  setClampNotice(null);
                  setStrength(next);
                }}
                onThumbDoubleClick={() => {
                  setClampNotice(null);
                  setStrength(100);
                }}
                value={strength}
                valueText={`${strength}%`}
              />
              <ClampNotice text={heldClampText(clampNotice, { [COPY.strength]: strength })} />
            </div>

            {adjustmentNames ? (
              <div className="flex items-baseline justify-between gap-2 text-[11px] leading-4 text-secondary" data-look-from-photos-adjustments="true">
                <span className="shrink-0">{COPY.builtFrom}</span>
                <span className="truncate text-right text-primary" title={adjustmentNames}>{adjustmentNames}</span>
              </div>
            ) : null}

            <label className="grid gap-1.5" htmlFor={`${fieldId}-name`}>
              <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.name}</span>
              <input
                className={TEXT_FIELD_CLASS.dialog}
                data-look-from-photos-name="true"
                id={`${fieldId}-name`}
                onFocus={(event) => {
                  if (nameSelectedRef.current) return;
                  nameSelectedRef.current = true;
                  event.currentTarget.select();
                }}
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setSaveError('');
                }}
                value={name}
              />
            </label>
          </>
        ) : null}

        {!canAddToLayer && samples.length > 0 ? (
          <p className="text-[11px] leading-4 text-secondary">{COPY.groupPreviewNotice}</p>
        ) : null}

        {samples.length > 0 && built.nodes.length === 0 && !measuring ? (
          <p className="text-[11px] leading-4 text-secondary" role="status">
            {usedIds.size === 0 ? COPY.allExcludedNotice : COPY.neutralNotice}
          </p>
        ) : null}

        {notice ? (
          <p className="text-[11px] leading-4 text-secondary" role="status">{notice}</p>
        ) : null}

        {saveError ? (
          <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-4 text-primary" role="status">
            {saveError}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
