import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent } from 'react';

import { Eye, EyeOff, Images, Upload, X } from 'lucide-react';
import { clsx } from 'clsx';

import type { OpPreset } from '@/engine/ops/presets';
import { opDisplayLabel } from '@/engine/ops/registry';
import { buildLookFromSamples } from '@/lib/effect/lookFromPhotos/lookSampleSynthesize';
import {
  buildLookPresetCandidate,
  type LookSampleProfile,
  type MeasuredLookSample,
} from '@/lib/effect/lookFromPhotos/lookSampleTypes';
import type { LookPresetPreviewRequest } from '@/lib/shell/lookPresetPreview';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { PHOTO_SHEET_OVERLAY_CLASS } from '@/ui/dialogs/photoSheet';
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

interface SampleEntry {
  readonly id: string;
  readonly name: string;
  readonly thumbUrl: string | null;
  readonly profile: LookSampleProfile | null;
  readonly error?: string;
}

export interface MakeLookFromPhotosDialogProps {
  readonly open: boolean;
  readonly canAddToLayer: boolean;
  readonly layerId: string | null;
  readonly previewLookPreset: ((request: LookPresetPreviewRequest) => boolean) | undefined;
  readonly onSavedLook: (preset: OpPreset) => void;
  readonly onClose: () => void;
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(file.name);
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
  const fieldId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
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

  const [samples, setSamples] = useState<SampleEntry[]>([]);
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(() => new Set());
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

  const measuredSamples = useMemo<MeasuredLookSample[]>(
    () => samples.flatMap((entry) => (entry.profile ? [{ id: entry.id, name: entry.name, profile: entry.profile }] : [])),
    [samples],
  );

  const built = useMemo(
    () => buildLookFromSamples(measuredSamples, excludedIds),
    [measuredSamples, excludedIds],
  );

  const reportById = useMemo(
    () => new Map(built.sampleReports.map((report) => [report.id, report])),
    [built.sampleReports],
  );

  const activeCount = measuredSamples.filter((s) => !excludedIds.has(s.id)).length;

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

    let hadUnreadable = false;
    try {
      while (pendingQueueRef.current.length > 0 && !controller.signal.aborted && !unmountedRef.current) {
        const batchFiles = pendingQueueRef.current.splice(0, pendingQueueRef.current.length);
        const batchItems = batchFiles.map((file) => ({
          id: createId('look-sample'),
          name: file.name || 'Photo',
          file,
        }));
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
        const validEntries: SampleEntry[] = [];
        for (const outcome of outcomes) {
          if (outcome.profile) {
            const thumbUrl = outcome.thumbBlob ? URL.createObjectURL(outcome.thumbBlob) : null;
            if (thumbUrl) urlsRef.current.add(thumbUrl);
            validEntries.push({ id: outcome.id, name: outcome.name, thumbUrl, profile: outcome.profile });
          } else {
            hadUnreadable = true;
          }
        }

        if (validEntries.length > 0) {
          setSamples((prev) => {
            const allowed = Math.max(0, MAX_SAMPLES - prev.length);
            const toAdd = validEntries.slice(0, allowed);
            for (const overflow of validEntries.slice(allowed)) {
              if (overflow.thumbUrl) {
                URL.revokeObjectURL(overflow.thumbUrl);
                urlsRef.current.delete(overflow.thumbUrl);
              }
            }
            const next = [...prev, ...toAdd];
            samplesCountRef.current = next.length;
            return next;
          });
        }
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
          if (hadUnreadable && !controller.signal.aborted) {
            setNotice(COPY.unreadableSkipped);
          }
        }
      }
    }
  };

  const ingestFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter(isImageFile);
    if (incoming.length === 0) {
      setNotice(COPY.unreadableSkipped);
      return;
    }

    const reserved = samplesCountRef.current + inFlightCountRef.current + pendingQueueRef.current.length;
    const remaining = MAX_SAMPLES - reserved;
    if (remaining <= 0) {
      setNotice(COPY.maxReached);
      return;
    }

    const accepted = incoming.slice(0, remaining);
    setNotice(incoming.length > remaining ? COPY.maxReached : '');
    setSaveError('');

    pendingQueueRef.current.push(...accepted);

    if (isMeasuringRef.current) {
      sessionTotalRef.current += accepted.length;
      setMeasuring({ done: sessionDoneRef.current, total: sessionTotalRef.current });
      return;
    }

    void drainMeasureQueue();
  };

  const toggleExclude = (id: string) => {
    setSaveError('');
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const removeSample = (id: string) => {
    setSaveError('');
    setSamples((prev) => {
      const target = prev.find((entry) => entry.id === id);
      if (target?.thumbUrl) {
        URL.revokeObjectURL(target.thumbUrl);
        urlsRef.current.delete(target.thumbUrl);
      }
      const next = prev.filter((entry) => entry.id !== id);
      samplesCountRef.current = next.length;
      return next;
    });
    setExcludedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const clearSamples = () => {
    cancelMeasuring();
    hideOwnPreview();
    for (const entry of samples) {
      if (entry.thumbUrl) {
        URL.revokeObjectURL(entry.thumbUrl);
        urlsRef.current.delete(entry.thumbUrl);
      }
    }
    samplesCountRef.current = 0;
    setSamples([]);
    setExcludedIds(new Set());
    setClampNotice(null);
    setNotice('');
    setSaveError('');
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (event.dataTransfer?.files?.length) {
      ingestFiles(event.dataTransfer.files);
    }
  };

  const trimmedName = name.trim();
  const canSave = Boolean(!measuring && activeCount > 0 && built.nodes.length > 0 && trimmedName.length > 0);
  const outlierNotes = built.sampleReports.filter(
    (report) => !excludedIds.has(report.id) && report.reason.length > 0,
  );
  const adjustmentLabels = built.nodes.map((node) => opDisplayLabel(node.type));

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

  const subtitle = samples.length === 0
    ? COPY.emptySubtitle
    : COPY.subtitle(activeCount, samples.length);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => { if (!nextOpen) handleClose(); }}
      icon={Images}
      tone="tool"
      title={COPY.title}
      subtitle={subtitle}
      initialFocusRef={samples.length > 0 ? nameInputRef : undefined}
      overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceWidthClass="w-[min(448px,calc(100vw-24px))]"
      surfaceStyle={{ left: 'max(50%, calc(100% - 240px))' }}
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
      <div
        className="space-y-4 text-[12px] text-primary"
        data-look-from-photos-dialog="true"
        onDragEnter={(event) => { event.preventDefault(); setIsDragging(true); }}
        onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
        onDragLeave={(event) => {
          if (event.currentTarget === event.target) setIsDragging(false);
        }}
        onDrop={handleDrop}
      >
        <input
          accept="image/*"
          aria-hidden="true"
          className="sr-only"
          data-look-from-photos-input="true"
          multiple
          onChange={(event) => {
            if (event.currentTarget.files?.length) {
              ingestFiles(event.currentTarget.files);
            }
            event.currentTarget.value = '';
          }}
          ref={fileInputRef}
          tabIndex={-1}
          type="file"
        />

        {samples.length === 0 ? (
          <div
            className={clsx(
              'flex flex-col items-center gap-2.5 rounded-floating border border-dashed px-4 py-6 text-center transition-colors duration-150 ease-pro',
              isDragging ? 'border-primary bg-control-fill-hover' : 'border-border bg-control-fill',
            )}
            data-look-from-photos-dropzone="true"
          >
            <Upload aria-hidden="true" className="h-5 w-5 text-secondary" />
            <div className="space-y-1">
              <p className="text-[12px] font-medium text-primary">{COPY.dropPrompt}</p>
              <p className="text-[11px] leading-4 text-secondary">{COPY.dropHint}</p>
            </div>
            <button
              className="btn btn-quiet focus-ring mo-press h-7 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              onClick={() => fileInputRef.current?.click()}
              type="button"
            >
              {COPY.choosePhotos}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className={DIALOG_SECTION_LABEL_CLASS}>Samples</span>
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
                'grid grid-cols-2 gap-2 rounded-floating p-1 transition-colors duration-150 ease-pro',
                isDragging && 'bg-control-fill-hover',
              )}
              data-look-from-photos-samples="true"
            >
              {samples.map((entry) => {
                const excluded = excludedIds.has(entry.id);
                const report = reportById.get(entry.id);
                const badge = excluded
                  ? COPY.excludedBadge
                  : report?.status === 'left-out'
                    ? COPY.leftOutBadge
                    : report?.status === 'reduced'
                      ? COPY.reducedBadge
                      : '';
                return (
                  <div
                    className={clsx(
                      'flex items-center gap-2 rounded-floating border border-hairline bg-control-fill p-1.5 transition-opacity duration-150 ease-pro',
                      excluded && 'opacity-60',
                    )}
                    data-look-sample-id={entry.id}
                    data-look-sample-status={excluded ? 'excluded' : (report?.status ?? 'included')}
                    key={entry.id}
                  >
                    {entry.thumbUrl ? (
                      <img
                        alt={entry.name}
                        className={clsx(
                          'h-10 w-10 shrink-0 rounded object-cover transition-opacity duration-150 ease-pro',
                          !excluded && report?.status === 'left-out' && 'opacity-50',
                        )}
                        decoding="async"
                        height={40}
                        src={entry.thumbUrl}
                        width={40}
                      />
                    ) : (
                      <div
                        aria-hidden="true"
                        className={clsx(
                          'grid h-10 w-10 shrink-0 place-items-center rounded bg-inset text-muted transition-opacity duration-150 ease-pro',
                          !excluded && report?.status === 'left-out' && 'opacity-50',
                        )}
                      >
                        <Images className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-medium leading-4 text-primary" title={entry.name}>
                        {entry.name}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1">
                        <button
                          aria-label={excluded ? COPY.includeAria(entry.name) : COPY.leaveOutAria(entry.name)}
                          aria-pressed={excluded}
                          className="focus-ring inline-flex items-center gap-1 rounded px-1 py-0.5 text-[10px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                          data-look-sample-toggle="true"
                          onClick={() => toggleExclude(entry.id)}
                          type="button"
                        >
                          {excluded ? (
                            <Eye aria-hidden="true" className="h-3 w-3 shrink-0" />
                          ) : (
                            <EyeOff aria-hidden="true" className="h-3 w-3 shrink-0" />
                          )}
                          <span>{excluded ? COPY.include : COPY.leaveOut}</span>
                        </button>
                        {badge ? (
                          <span
                            className="rounded bg-inset px-1 py-0.5 text-[10px] leading-3 text-secondary"
                            title={report?.reason || undefined}
                          >
                            {badge}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <button
                      aria-label={COPY.removeAria(entry.name)}
                      className="focus-ring grid h-5 w-5 shrink-0 place-items-center self-start rounded text-muted transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
                      onClick={() => removeSample(entry.id)}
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

        {(outlierNotes.length > 0 || built.mixedNotice) ? (
          <div
            className="space-y-1 rounded-floating bg-control-fill px-3 py-2 text-[11px] leading-4 text-secondary"
            data-look-from-photos-outliers="true"
            role="status"
          >
            {outlierNotes.map((report) => (
              <p key={report.id}>
                <span className="font-medium text-primary">{report.name}</span> — {report.reason}
              </p>
            ))}
            {built.mixedNotice ? <p>{built.mixedNotice}</p> : null}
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

            {adjustmentLabels.length > 0 ? (
              <div className="flex items-baseline justify-between gap-2 text-[11px] leading-4 text-secondary" data-look-from-photos-adjustments="true">
                <span className="shrink-0">{COPY.builtFrom}</span>
                <span className="truncate text-right text-primary" title={adjustmentLabels.join(' · ')}>
                  {adjustmentLabels.join(' · ')}
                </span>
              </div>
            ) : null}

            <label className="grid gap-1.5" htmlFor={`${fieldId}-name`}>
              <span className={DIALOG_SECTION_LABEL_CLASS}>{COPY.name}</span>
              <input
                className={TEXT_FIELD_CLASS.dialog}
                data-look-from-photos-name="true"
                id={`${fieldId}-name`}
                onChange={(event) => {
                  setName(event.currentTarget.value);
                  setSaveError('');
                }}
                ref={nameInputRef}
                value={name}
              />
            </label>
          </>
        ) : null}

        {!canAddToLayer && samples.length > 0 ? (
          <p className="text-[11px] leading-4 text-secondary">{COPY.groupPreviewNotice}</p>
        ) : null}

        {samples.length > 0 && activeCount === 0 ? (
          <p className="text-[11px] leading-4 text-secondary" role="status">{COPY.allExcludedNotice}</p>
        ) : null}

        {samples.length > 0 && activeCount > 0 && built.nodes.length === 0 && !measuring ? (
          <p className="text-[11px] leading-4 text-secondary" role="status">{COPY.neutralNotice}</p>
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
