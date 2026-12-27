import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Film, Music, Pause, Play, Shuffle, X } from 'lucide-react';

import { formatExportBytes } from '@/lib/export/exportByteText';
import { downloadBlob } from '@/lib/export/exportFormats';
import { hasProjectFilm } from '@/lib/library/projectFilmDatabase';
import { readProjectFilm, writeProjectFilm, type SavedProjectFilm } from '@/lib/library/projectFilmStore';
import { isAacEncodingSupported } from '@/lib/movingPicture/mp4AudioSupport';
import { pickAvcConfig } from '@/lib/movingPicture/mp4Support';
import type { MovingPictureFormat } from '@/lib/movingPicture/movingPicturePlan';
import { encodePhotoFilm } from '@/lib/movingPicture/photoFilmEncode';
import {
  buildFilmTimeline,
  canSaveFilmAsGif,
  clampPhotoDuration,
  estimateFilmBytes,
  evaluateFilmAtTime,
  FILM_TEMPOS,
  filmFileName,
  filmOutputDimensions,
  formatFilmClock,
  MAX_FILM_PHOTOS,
  MIN_FILM_PHOTOS,
  type FilmShape,
  type FilmTempo,
  type FilmTitleStyle,
} from '@/lib/movingPicture/photoFilmPlan';
import { drawFilmFrame } from '@/lib/movingPicture/photoFilmRenderer';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { MultiPhotoPickStage } from '@/ui/dialogs/MultiPhotoPickStage';
import {
  isPhotoFile,
  PHOTO_ACCEPT,
  readOpenTabPhotos,
  type ChosenPhoto,
} from '@/ui/dialogs/multiPhotoDocument';
import { notifyProjectFilmSaved, type PhotoFilmLaunch } from '@/ui/layout/menuBar/photoFilmEvent';
import { Dialog, Slider, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

import { PHOTO_FILM_COPY as COPY } from './photoFilmCopy';
import {
  chosenPhotoToFilmItem,
  decodeFilmAudioFile,
  FilmPreviewAudioPlayer,
  FilmPreviewBitmapCache,
  loadExportPhotoBitmap,
  probePhotoQuickMeta,
  projectRefToFilmItem,
  refinePhotoSubjectWithModel,
  resolveProjectThumbUrl,
  type FilmPhotoItem,
  type LoadedFilmAudio,
} from './photoFilmSources';
import { PhotoFilmTimeline, type PhotoFilmTimelineHandle } from './PhotoFilmTimeline';

const WIDTH_CLASS = 'w-[min(1040px,calc(100vw-24px))]';
const STAGE_W = 680;
const STAGE_H = 384;
const STAGE_PAD = 12;
const PREVIEW_STAGE_MAX_EDGE = 960;
const PLAYBACK_UI_STEP_MS = 80;
const PROGRESS_DELAY_MS = 1000;
const PROJECT_SAVE_DEBOUNCE_MS = 450;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface TransportHandle {
  setTime(seconds: number): void;
}

interface TransportBarProps {
  readonly durationSec: number;
  readonly playing: boolean;
  readonly disabled: boolean;
  readonly onTogglePlay: () => void;
  readonly onScrub: (seconds: number) => void;
  readonly onDifferent: () => void;
}

/** Isolated transport row updated at ~12 Hz so live playback never re-renders the settings rail. */
const FilmTransportBar = memo(forwardRef<TransportHandle, TransportBarProps>(function FilmTransportBar(
  { disabled, durationSec, onDifferent, onScrub, onTogglePlay, playing },
  ref,
) {
  const [timeSec, setTimeSec] = useState(0);

  useImperativeHandle(ref, () => ({ setTime: setTimeSec }), []);

  return (
    <div className="flex items-center gap-2.5 px-0.5">
      <button
        aria-label={playing ? COPY.pause : COPY.play}
        className="focus-ring flex h-7 w-7 shrink-0 items-center justify-center rounded bg-control-fill text-primary transition-colors duration-[var(--mo-hover)] hover:bg-control-fill-hover disabled:opacity-dim"
        data-photo-film-play=""
        disabled={disabled}
        onClick={onTogglePlay}
        type="button"
      >
        {playing ? <Pause size={13} /> : <Play size={13} />}
      </button>
      <div className="min-w-0 flex-1">
        <Slider
          disabled={disabled}
          label={COPY.scrubLabel}
          max={Math.max(0.5, durationSec)}
          min={0}
          onChange={(next) => {
            const clamped = Math.min(durationSec, Math.max(0, next));
            setTimeSec(clamped);
            onScrub(clamped);
          }}
          step={0.05}
          value={Math.min(durationSec, timeSec)}
          valueText={formatFilmClock(timeSec)}
        />
      </div>
      <span className="numeric min-w-[74px] shrink-0 text-right text-[11px] text-secondary" data-photo-film-clock="">
        {formatFilmClock(timeSec)} / {formatFilmClock(durationSec)}
      </span>
      <button
        className="focus-ring inline-flex h-7 shrink-0 items-center gap-1.5 rounded bg-control-fill px-2.5 text-[12px] text-primary transition-colors duration-[var(--mo-hover)] hover:bg-control-fill-hover disabled:opacity-dim"
        data-photo-film-different=""
        disabled={disabled}
        onClick={onDifferent}
        title={COPY.differentHint}
        type="button"
      >
        <Shuffle aria-hidden size={12} />
        <span>{COPY.different}</span>
      </button>
    </div>
  );
}));

interface SaveJobState {
  readonly format: MovingPictureFormat;
  readonly showProgress: boolean;
  readonly percent: number | null;
}

export interface PhotoFilmDialogProps {
  readonly open: boolean;
  readonly launch: PhotoFilmLaunch;
  readonly onOpenChange: (open: boolean) => void;
}

function defaultFilmTitle(launch: PhotoFilmLaunch): string {
  if (launch.project?.name.trim()) return launch.project.name.trim();
  return 'Photo Film';
}

export function PhotoFilmDialog({ launch, onOpenChange, open }: PhotoFilmDialogProps) {
  const actions = useCanvasActions();
  const formId = useId();
  const titleInputId = useId();
  const chooseRef = useRef<HTMLButtonElement>(null);
  const addMoreInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const [openPhotos] = useState(readOpenTabPhotos);
  const [photos, setPhotos] = useState<readonly FilmPhotoItem[]>(() => {
    const initial = launch.chosen ?? [];
    const baseSec = FILM_TEMPOS.medium.photoSec;
    return initial.slice(0, MAX_FILM_PHOTOS).map((ref) => projectRefToFilmItem(ref, baseSec));
  });
  const [stage, setStage] = useState<'pick' | 'studio'>(() => (
    (launch.chosen?.length ?? 0) >= MIN_FILM_PHOTOS || launch.reopenSaved ? 'studio' : 'pick'
  ));
  const [hydratedProject, setHydratedProject] = useState(!launch.reopenSaved);
  const [projectCheckDone, setProjectCheckDone] = useState(() => !launch.project || Boolean(launch.reopenSaved));
  const [existingProjectFilm, setExistingProjectFilm] = useState(false);
  const [allowProjectPersist, setAllowProjectPersist] = useState(() => Boolean(launch.project && launch.reopenSaved));
  const [dirty, setDirty] = useState(false);
  const [savedNoticeOn, setSavedNoticeOn] = useState(() => Boolean(launch.project && launch.reopenSaved));

  const [title, setTitle] = useState(() => defaultFilmTitle(launch));
  const [titleStyle, setTitleStyle] = useState<FilmTitleStyle>('card');
  const [tempo, setTempo] = useState<FilmTempo>('medium');
  const [shape, setShape] = useState<FilmShape>('wide');
  const [variation, setVariation] = useState(0);
  const [format, setFormat] = useState<MovingPictureFormat>('mp4');
  const [mp4Supported, setMp4Supported] = useState<boolean | null>(null);
  const [audio, setAudio] = useState<LoadedFilmAudio | null>(null);
  const [audioMp4Supported, setAudioMp4Supported] = useState(true);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  const [encodeError, setEncodeError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const [saveJob, setSaveJob] = useState<SaveJobState | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const transportRef = useRef<TransportHandle>(null);
  const timelineStripRef = useRef<PhotoFilmTimelineHandle>(null);
  const previewCacheRef = useRef<FilmPreviewBitmapCache | null>(null);
  const audioPlayerRef = useRef<FilmPreviewAudioPlayer | null>(null);
  const timeRef = useRef(0);
  const savingControllerRef = useRef<AbortController | null>(null);
  const createdUrlsRef = useRef<Set<string>>(new Set());
  const heldThumbReleasesRef = useRef<Array<() => void>>([]);
  const probedIdsRef = useRef<Set<string>>(new Set());
  const refinedIdsRef = useRef<Set<string>>(new Set());
  const pendingSaveTimerRef = useRef<number | null>(null);
  const pendingSaveActionRef = useRef<(() => void) | null>(null);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  const saving = saveJob !== null;

  const flushPendingProjectSave = useCallback(() => {
    if (pendingSaveTimerRef.current !== null) {
      window.clearTimeout(pendingSaveTimerRef.current);
      pendingSaveTimerRef.current = null;
    }
    const action = pendingSaveActionRef.current;
    if (action) {
      pendingSaveActionRef.current = null;
      action();
    }
  }, []);

  // Create cache + audio player for this dialog lifetime and release all resources on unmount.
  useEffect(() => {
    const cache = new FilmPreviewBitmapCache();
    const player = new FilmPreviewAudioPlayer();
    previewCacheRef.current = cache;
    audioPlayerRef.current = player;
    const urls = createdUrlsRef.current;
    const releases = heldThumbReleasesRef.current;
    return () => {
      flushPendingProjectSave();
      savingControllerRef.current?.abort();
      savingControllerRef.current = null;
      cache.dispose();
      player.dispose();
      previewCacheRef.current = null;
      audioPlayerRef.current = null;
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
      for (const release of releases) release();
      releases.length = 0;
    };
  }, [flushPendingProjectSave]);

  // Check whether a project opened via Make a Film… already has a saved film so temporary selections never overwrite it.
  useEffect(() => {
    if (!launch.project || launch.reopenSaved) return undefined;
    let active = true;
    const proj = launch.project;
    void hasProjectFilm({ id: proj.id, createdAt: proj.createdAt }).then((found) => {
      if (!active) return;
      setExistingProjectFilm(found);
      setAllowProjectPersist(!found);
      setProjectCheckDone(true);
    });
    return () => { active = false; };
  }, [launch]);

  // Restore saved project film when reopening from a project.
  useEffect(() => {
    if (!launch.project || !launch.reopenSaved) return undefined;
    let active = true;
    const proj = launch.project;
    void readProjectFilm({ id: proj.id, createdAt: proj.createdAt }).then(async (saved) => {
      if (!active) return;
      if (saved) {
        const byId = new Map(proj.allPhotos.map((ref) => [ref.id, ref]));
        const restored: FilmPhotoItem[] = [];
        for (const item of saved.items) {
          const ref = byId.get(item.refId);
          if (ref) restored.push(projectRefToFilmItem(ref, item.durationSec, item.subject));
        }
        if (restored.length >= MIN_FILM_PHOTOS) {
          setPhotos(restored);
          setTitle(saved.title);
          setTitleStyle(saved.titleStyle);
          setTempo(saved.tempo);
          setShape(saved.shape);
          setVariation(saved.variation);
          if (saved.audio) {
            try {
              const decoded = await decodeFilmAudioFile(saved.audio.blob, saved.audio.name);
              if (active) setAudio(decoded);
            } catch { /* Stored audio unreadable; ignore cleanly. */ }
          }
          if (active) {
            setStage('studio');
            setHydratedProject(true);
            setSavedNoticeOn(true);
          }
          return;
        }
      }
      // Fallback if saved film was missing or photos were removed below 5.
      const fallback = proj.allPhotos.slice(0, MAX_FILM_PHOTOS).map((ref) => projectRefToFilmItem(ref, FILM_TEMPOS.medium.photoSec));
      if (active) {
        setPhotos(fallback);
        setStage(fallback.length >= MIN_FILM_PHOTOS ? 'studio' : 'pick');
        setHydratedProject(true);
      }
    });
    return () => { active = false; };
  }, [launch]);

  // Probe MP4 WebCodecs support at the selected shape's dimensions.
  const mp4Dims = useMemo(() => filmOutputDimensions(shape, 'mp4'), [shape]);
  useEffect(() => {
    let active = true;
    void pickAvcConfig(mp4Dims.width, mp4Dims.height).then((cfg) => {
      if (!active) return;
      setMp4Supported(cfg !== null);
      if (!cfg) setFormat('gif');
    });
    return () => { active = false; };
  }, [mp4Dims.height, mp4Dims.width]);

  // Probe whether this browser can mux the attached sound into MP4 (AAC-LC).
  useEffect(() => {
    if (!audio) {
      setAudioMp4Supported(true);
      return undefined;
    }
    let active = true;
    void isAacEncodingSupported(audio.sampleRate, audio.channels.length).then((supported) => {
      if (active) setAudioMp4Supported(supported);
    });
    return () => { active = false; };
  }, [audio]);

  // Build timeline from current photos, tempo, shape, title style, and variation seed.
  const timeline = useMemo(() => buildFilmTimeline({
    photos: photos.map((p) => ({
      id: p.id,
      width: p.width,
      height: p.height,
      durationSec: p.durationSec,
      subject: p.subject,
    })),
    tempo,
    shape,
    titleStyle,
    hasTitle: title.trim().length > 0,
    hasClosing: true,
    variation,
  }), [photos, shape, tempo, title, titleStyle, variation]);

  const visuals = useMemo(() => ({
    title: title.trim(),
    titleStyle,
    closingText: title.trim(),
    photoCount: photos.length,
  }), [photos.length, title, titleStyle]);

  const gifAllowed = canSaveFilmAsGif(timeline.totalDurationSec);
  const effectiveFormat: MovingPictureFormat = mp4Supported === false
    ? 'gif'
    : (format === 'gif' && !gifAllowed ? 'mp4' : format);
  const outputDims = useMemo(() => filmOutputDimensions(shape, effectiveFormat), [effectiveFormat, shape]);

  // Fit preview stage rectangle cleanly inside STAGE_W × STAGE_H.
  const stageDisplay = useMemo(() => {
    const availW = STAGE_W - STAGE_PAD * 2;
    const availH = STAGE_H - STAGE_PAD * 2;
    const scale = Math.min(availW / outputDims.width, availH / outputDims.height);
    const cssW = Math.max(80, Math.round(outputDims.width * scale));
    const cssH = Math.max(80, Math.round(outputDims.height * scale));
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const renderScale = Math.min(1, PREVIEW_STAGE_MAX_EDGE / Math.max(cssW * dpr, cssH * dpr));
    const pixelW = Math.max(2, Math.round(cssW * dpr * renderScale));
    const pixelH = Math.max(2, Math.round(cssH * dpr * renderScale));
    return { cssW, cssH, pixelW, pixelH };
  }, [outputDims.height, outputDims.width]);

  const photosRef = useRef(photos);
  photosRef.current = photos;
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const photoIdsKey = useMemo(() => photos.map((p) => p.id).join('|'), [photos]);

  // Fast probe pass: loads thumbnails, natural dimensions, and immediate busiest-place focus for any new photo.
  // Keyed on `photoIdsKey` so updating a photo's metadata never aborts the rest of the queue, and paused when closed or saving.
  useEffect(() => {
    if (!open || saving) return undefined;
    const toProbe = photosRef.current.filter((p) => !probedIdsRef.current.has(p.id));
    if (toProbe.length === 0) return undefined;
    const controller = new AbortController();

    void (async () => {
      // Load lightweight project thumbnails in parallel first so the timeline fills immediately.
      await Promise.all(toProbe.map(async (item) => {
        if (!item.projectRef || item.thumbUrl || controller.signal.aborted) return;
        const quickThumb = await resolveProjectThumbUrl(item.projectRef);
        if (!quickThumb) return;
        if (controller.signal.aborted) {
          quickThumb.release?.();
          return;
        }
        if (quickThumb.release) heldThumbReleasesRef.current.push(quickThumb.release);
        setPhotos((prev) => prev.map((p) => (p.id === item.id && !p.thumbUrl ? { ...p, thumbUrl: quickThumb.url } : p)));
      }));
      for (const item of toProbe) {
        if (controller.signal.aborted) return;
        const meta = await probePhotoQuickMeta(item, actionsRef.current, controller.signal);
        if (!meta || controller.signal.aborted) continue;
        probedIdsRef.current.add(item.id);
        if (meta.thumbUrl && meta.thumbUrl.startsWith('blob:') && meta.thumbUrl !== item.thumbUrl) {
          createdUrlsRef.current.add(meta.thumbUrl);
        }
        setPhotos((prev) => prev.map((p) => (
          p.id === item.id
            ? {
              ...p,
              width: meta.width,
              height: meta.height,
              thumbUrl: p.thumbUrl ?? meta.thumbUrl,
              subject: p.subject.fromSubjectModel ? p.subject : meta.subject,
            }
            : p
        )));
      }
    })();

    return () => { controller.abort(); };
  }, [open, photoIdsKey, saving]);

  // Background Select Subject refinement pass: prioritizes the current playhead photo and next photo first so heads are never cut.
  useEffect(() => {
    if (stage !== 'studio' || !open || !hydratedProject || saving) return undefined;
    const controller = new AbortController();

    const pickNextUnrefined = (): FilmPhotoItem | null => {
      const list = photosRef.current;
      const isPending = (item: FilmPhotoItem | undefined): item is FilmPhotoItem => (
        item !== undefined && !item.subject.fromSubjectModel && !refinedIdsRef.current.has(item.id)
      );
      const active = evaluateFilmAtTime(timelineRef.current, timeRef.current).activePhotos;
      let maxActive = -1;
      for (const layer of active) {
        if (layer.index > maxActive) maxActive = layer.index;
        const candidate = list[layer.index];
        if (isPending(candidate)) return candidate;
      }
      if (maxActive >= 0 && isPending(list[maxActive + 1])) return list[maxActive + 1]!;
      return list.find(isPending) ?? null;
    };

    void (async () => {
      while (!controller.signal.aborted) {
        const item = pickNextUnrefined();
        if (!item) return;
        const refined = await refinePhotoSubjectWithModel(item, actionsRef.current, controller.signal);
        if (controller.signal.aborted) return;
        refinedIdsRef.current.add(item.id);
        if (refined) {
          setPhotos((prev) => prev.map((p) => (p.id === item.id ? { ...p, subject: refined } : p)));
        }
      }
    })();

    return () => { controller.abort(); };
  }, [hydratedProject, open, photoIdsKey, saving, stage]);

  const buildSavedFilmRecord = useCallback((): SavedProjectFilm | null => {
    const projectItems = photos.filter((p) => p.projectRef !== undefined);
    if (projectItems.length < MIN_FILM_PHOTOS) return null;
    return {
      title,
      titleStyle,
      closingText: title,
      tempo,
      shape,
      variation,
      items: projectItems.map((p) => ({
        refId: p.projectRef!.id,
        durationSec: p.durationSec,
        subject: p.subject,
      })),
      audio: audio ? { name: audio.name, type: audio.type, blob: audio.blob } : null,
      updatedAt: Date.now(),
    };
  }, [audio, photos, shape, tempo, title, titleStyle, variation]);

  const persistProjectFilmNow = useCallback((record: SavedProjectFilm) => {
    const proj = launch.project;
    if (!proj) return;
    void writeProjectFilm({ id: proj.id, createdAt: proj.createdAt }, record)
      .then(() => {
        setSavedNoticeOn(true);
        notifyProjectFilmSaved(proj.id, proj.createdAt);
      })
      .catch(() => undefined);
  }, [launch.project]);

  // Auto-save film state back to the project ONLY after an explicit user edit (never on initial open + Cancel),
  // and keep a pending flush handle so closing or saving within 450 ms never drops quick edits.
  useEffect(() => {
    if (
      !launch.project
      || !hydratedProject
      || !projectCheckDone
      || !allowProjectPersist
      || !dirty
      || stage !== 'studio'
      || photos.length < MIN_FILM_PHOTOS
    ) {
      return undefined;
    }
    const record = buildSavedFilmRecord();
    if (!record) return undefined;

    const doWrite = () => { persistProjectFilmNow(record); };
    pendingSaveActionRef.current = doWrite;
    const timer = window.setTimeout(() => {
      pendingSaveTimerRef.current = null;
      if (pendingSaveActionRef.current === doWrite) {
        pendingSaveActionRef.current = null;
        doWrite();
      }
    }, PROJECT_SAVE_DEBOUNCE_MS);
    pendingSaveTimerRef.current = timer;

    return () => {
      window.clearTimeout(timer);
      if (pendingSaveTimerRef.current === timer) pendingSaveTimerRef.current = null;
    };
  }, [
    allowProjectPersist,
    buildSavedFilmRecord,
    dirty,
    hydratedProject,
    launch.project,
    persistProjectFilmNow,
    photos.length,
    projectCheckDone,
    stage,
  ]);

  const drawFrameAt = useCallback((seconds: number) => {
    const canvas = previewCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    const cache = previewCacheRef.current;
    if (!canvas || !ctx || !cache) return;
    if (canvas.width !== stageDisplay.pixelW || canvas.height !== stageDisplay.pixelH) {
      canvas.width = stageDisplay.pixelW;
      canvas.height = stageDisplay.pixelH;
    }
    const state = evaluateFilmAtTime(timeline, seconds);

    // Ensure active photo(s) + strictly one photo ahead are decoded in the bounded preview cache.
    let maxActive = -1;
    for (const active of state.activePhotos) {
      if (active.index > maxActive) maxActive = active.index;
      const item = photos[active.index];
      if (item && !cache.get(item.id)) {
        cache.ensure(item, actionsRef.current, () => {
          drawFrameAt(timeRef.current);
        });
      }
    }
    if (maxActive >= 0 && maxActive + 1 < photos.length) {
      const nextItem = photos[maxActive + 1]!;
      if (!cache.get(nextItem.id)) {
        cache.ensure(nextItem, actionsRef.current, () => undefined);
      }
    }

    drawFilmFrame(
      ctx,
      stageDisplay.pixelW,
      stageDisplay.pixelH,
      state,
      (index) => {
        const item = photos[index];
        return item ? cache.get(item.id) : null;
      },
      visuals,
    );
    timelineStripRef.current?.setPlayheadTime(seconds);
  }, [photos, stageDisplay.pixelH, stageDisplay.pixelW, timeline, visuals]);

  // Keep canvas synced when settings change while paused or on initial mount (never before saved project hydrates).
  useEffect(() => {
    if (stage !== 'studio' || !open || !hydratedProject || photos.length === 0) return;
    if (timeRef.current > timeline.totalDurationSec) timeRef.current = 0;
    drawFrameAt(timeRef.current);
    transportRef.current?.setTime(timeRef.current);
  }, [drawFrameAt, hydratedProject, open, photos.length, stage, timeline.totalDurationSec]);

  // Imperative RAF loop + synchronized preview audio.
  useEffect(() => {
    if (stage !== 'studio' || !open || !hydratedProject || photos.length === 0 || !playing || saving) {
      audioPlayerRef.current?.stop();
      return undefined;
    }

    if (audio) {
      audioPlayerRef.current?.start(audio, timeRef.current, timeline.totalDurationSec);
    }

    let rafId = 0;
    let lastNow = performance.now();
    let lastUiSync = lastNow;
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;
      let nextTime = timeRef.current + dt;
      if (nextTime >= timeline.totalDurationSec) {
        nextTime = 0;
        if (audio) audioPlayerRef.current?.start(audio, 0, timeline.totalDurationSec);
      }
      timeRef.current = nextTime;
      drawFrameAt(nextTime);
      if (now - lastUiSync >= PLAYBACK_UI_STEP_MS) {
        lastUiSync = now;
        transportRef.current?.setTime(nextTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      audioPlayerRef.current?.stop();
    };
  }, [audio, drawFrameAt, hydratedProject, open, photos.length, playing, saving, stage, timeline.totalDurationSec]);

  const handleAddFiles = useCallback((files: readonly File[]) => {
    setPickNotice(null);
    const valid = files.filter(isPhotoFile);
    const skipped = files.length - valid.length;
    if (valid.length === 0) {
      if (skipped > 0) setPickNotice(COPY.unreadableNotice(skipped));
      return;
    }
    const prevCount = photosRef.current.length;
    const room = Math.max(0, MAX_FILM_PHOTOS - prevCount);
    if (room === 0) {
      setPickNotice(COPY.tooManyNotice);
      return;
    }
    const slice = valid.slice(0, room);
    if (valid.length > room) setPickNotice(COPY.tooManyNotice);
    else if (skipped > 0) setPickNotice(COPY.unreadableNotice(skipped));

    const baseSec = FILM_TEMPOS[tempo].photoSec;
    const batchTag = Date.now().toString(36);
    // Keep `url: null` so raw 24 MP files are never mounted in timeline <img> tags; probePhotoQuickMeta generates bounded 180 px thumbnails.
    const nextItems = slice.map((file, idx) => chosenPhotoToFilmItem(
      { id: `file:${batchTag}-${idx.toString()}-${file.name}`, name: file.name, file, url: null },
      baseSec,
    ));
    setPhotos((prev) => [...prev, ...nextItems].slice(0, MAX_FILM_PHOTOS));
    setDirty(true);
    // Once the person drops/picks at least 5 photos from the picker, start playing at once.
    if (stage === 'pick' && prevCount + nextItems.length >= MIN_FILM_PHOTOS) {
      setStage('studio');
    }
  }, [stage, tempo]);

  const handleToggleOpenPhoto = useCallback((photo: ChosenPhoto) => {
    const current = photosRef.current;
    const exists = current.some((p) => p.id === photo.id);
    if (exists) {
      setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
      setDirty(true);
      return;
    }
    if (current.length >= MAX_FILM_PHOTOS) {
      setPickNotice(COPY.tooManyNotice);
      return;
    }
    const baseSec = FILM_TEMPOS[tempo].photoSec;
    const nextItem = chosenPhotoToFilmItem(photo, baseSec);
    setPhotos((prev) => (prev.length >= MAX_FILM_PHOTOS ? prev : [...prev, nextItem]));
    setDirty(true);
  }, [tempo]);

  const handleRemovePhoto = useCallback((id: string) => {
    const removed = photosRef.current.find((p) => p.id === id);
    if (removed?.thumbUrl && createdUrlsRef.current.has(removed.thumbUrl)) {
      URL.revokeObjectURL(removed.thumbUrl);
      createdUrlsRef.current.delete(removed.thumbUrl);
    }
    const nextCount = photosRef.current.filter((p) => p.id !== id).length;
    setPhotos((prev) => prev.filter((p) => p.id !== id));
    setDirty(true);
    if (nextCount < MIN_FILM_PHOTOS) setStage('pick');
  }, []);

  const handleReorder = useCallback((fromIndex: number, toIndex: number) => {
    setPhotos((prev) => {
      if (fromIndex < 0 || fromIndex >= prev.length || toIndex < 0 || toIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      if (!moved) return prev;
      copy.splice(toIndex, 0, moved);
      return copy;
    });
    setDirty(true);
  }, []);

  const handleDurationChange = useCallback((id: string, durationSec: number) => {
    const clamped = clampPhotoDuration(durationSec);
    setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, durationSec: clamped, customDuration: true } : p)));
    setDirty(true);
  }, []);

  const handleTempoChange = useCallback((nextTempo: FilmTempo) => {
    setTempo(nextTempo);
    const targetSec = FILM_TEMPOS[nextTempo].photoSec;
    setPhotos((prev) => prev.map((p) => (p.customDuration ? p : { ...p, durationSec: targetSec })));
    setDirty(true);
  }, []);

  const handleSeek = useCallback((seconds: number) => {
    const clamped = Math.min(timeline.totalDurationSec, Math.max(0, seconds));
    timeRef.current = clamped;
    transportRef.current?.setTime(clamped);
    drawFrameAt(clamped);
    if (playing && audio) {
      audioPlayerRef.current?.start(audio, clamped, timeline.totalDurationSec);
    }
  }, [audio, drawFrameAt, playing, timeline.totalDurationSec]);

  const handleTogglePlay = useCallback(() => {
    setPlaying((prev) => !prev);
  }, []);

  const handleDifferent = useCallback(() => {
    setVariation((prev) => prev + 1);
    setDirty(true);
  }, []);

  const handlePickAudio = useCallback(async (file: File | undefined) => {
    if (!file) return;
    setAudioError(null);
    try {
      const decoded = await decodeFilmAudioFile(file, file.name);
      setAudio(decoded);
      setDirty(true);
    } catch {
      setAudioError(COPY.soundReadFailed);
    }
  }, []);

  const handleReplaceSavedFilm = useCallback(() => {
    const record = buildSavedFilmRecord();
    if (!record) return;
    setExistingProjectFilm(false);
    setAllowProjectPersist(true);
    setDirty(true);
    persistProjectFilmNow(record);
  }, [buildSavedFilmRecord, persistProjectFilmNow]);

  const handleCancelWork = useCallback(() => {
    if (savingControllerRef.current) {
      savingControllerRef.current.abort();
      savingControllerRef.current = null;
      setSaveJob(null);
      return;
    }
    flushPendingProjectSave();
    onOpenChange(false);
  }, [flushPendingProjectSave, onOpenChange]);

  const handleSave = useCallback(async () => {
    if (saving || !hydratedProject || photos.length < MIN_FILM_PHOTOS) return;
    setEncodeError(null);
    setPlaying(false);
    audioPlayerRef.current?.stop();

    if (launch.project && projectCheckDone && allowProjectPersist) {
      flushPendingProjectSave();
      if (!dirty) {
        const record = buildSavedFilmRecord();
        if (record) persistProjectFilmNow(record);
      }
    }

    const jobFormat = effectiveFormat;
    const dims = filmOutputDimensions(shape, jobFormat);
    const workingLongEdge = Math.round(Math.max(dims.width, dims.height) * 1.15);

    const controller = new AbortController();
    savingControllerRef.current = controller;
    setSaveJob({ format: jobFormat, showProgress: false, percent: 0 });

    const progressTimer = window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setSaveJob((curr) => (curr ? { ...curr, showProgress: true } : curr));
      }
    }, PROGRESS_DELAY_MS);

    try {
      const { audioDropped, blob } = await encodePhotoFilm(
        {
          format: jobFormat,
          width: dims.width,
          height: dims.height,
          timeline,
          visuals,
          audio: jobFormat === 'mp4' && audio
            ? { sampleRate: audio.sampleRate, channels: audio.channels }
            : null,
          loadPhotoBitmap: async (index, signal) => {
            const item = photos[index];
            if (!item) return null;
            return loadExportPhotoBitmap(item, actionsRef.current, workingLongEdge, signal);
          },
        },
        (fraction) => {
          if (!controller.signal.aborted) {
            const pct = Math.min(99, Math.max(1, Math.round(fraction * 100)));
            setSaveJob((curr) => (curr ? { ...curr, percent: pct } : curr));
          }
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const fileName = filmFileName(title || 'film', jobFormat);
      downloadBlob(blob, fileName);
      actionsRef.current?.showToast(
        audioDropped ? COPY.savedWithoutSoundNotice(fileName) : COPY.savedNotice(fileName),
        audioDropped ? 'info' : 'success',
      );
      onOpenChange(false);
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return;
      setEncodeError(COPY.encodeFailed);
    } finally {
      window.clearTimeout(progressTimer);
      savingControllerRef.current = null;
      setSaveJob(null);
    }
  }, [
    allowProjectPersist,
    audio,
    buildSavedFilmRecord,
    dirty,
    effectiveFormat,
    flushPendingProjectSave,
    hydratedProject,
    launch.project,
    onOpenChange,
    persistProjectFilmNow,
    photos,
    projectCheckDone,
    saving,
    shape,
    timeline,
    title,
    visuals,
  ]);

  const estimatedBytes = useMemo(
    () => estimateFilmBytes(outputDims, timeline.totalDurationSec, effectiveFormat, effectiveFormat === 'mp4' && audio !== null),
    [audio, effectiveFormat, outputDims, timeline.totalDurationSec],
  );

  const subtitle = stage === 'studio'
    ? `${COPY.photoCountLabel(photos.length)} · ${formatFilmClock(timeline.totalDurationSec)} · ${outputDims.width.toString()} × ${outputDims.height.toString()}`
    : COPY.pickIntro;

  const pickerPhotos: readonly ChosenPhoto[] = useMemo(() => photos.map((p) => ({
    id: p.id,
    name: p.name,
    url: p.thumbUrl,
    file: p.file,
    tabId: p.tabId,
  })), [photos]);

  const canSave = stage === 'studio' && hydratedProject && photos.length >= MIN_FILM_PHOTOS && mp4Supported !== null && !saving;

  return (
    <Dialog
      footer={
        stage === 'pick' ? (
          <>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => onOpenChange(false)} type="button">
              {COPY.cancel}
            </button>
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              data-photo-film-start=""
              disabled={photos.length < MIN_FILM_PHOTOS}
              onClick={() => setStage('studio')}
              type="button"
            >
              {COPY.startFilm}
            </button>
          </>
        ) : (
          <div className="flex w-full items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              {saveJob?.showProgress ? (
                <div className="flex max-w-xs items-center gap-2.5" data-photo-film-progress="">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-control-fill">
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none"
                      style={{ width: `${Math.max(4, saveJob.percent ?? 4).toString()}%` }}
                    />
                  </div>
                  <span className="numeric shrink-0 text-[12px] text-secondary">
                    {COPY.workingLabel(saveJob.format, saveJob.percent)}
                  </span>
                </div>
              ) : existingProjectFilm && launch.project ? (
                <div className="flex flex-wrap items-center gap-2" data-photo-film-existing-note="">
                  <span className="text-[12px] text-secondary">{COPY.existingProjectFilmNote}</span>
                  <button
                    className="focus-ring rounded bg-control-fill px-2 py-0.5 text-[12px] text-primary shadow-[inset_0_0_0_1px_var(--control-hairline)] transition-colors duration-[var(--mo-hover)] hover:bg-control-fill-hover disabled:opacity-dim"
                    data-photo-film-replace-saved=""
                    disabled={saving}
                    onClick={handleReplaceSavedFilm}
                    type="button"
                  >
                    {COPY.replaceSavedFilm}
                  </button>
                </div>
              ) : savedNoticeOn && launch.project ? (
                <span className="text-[12px] text-secondary" data-photo-film-saved-note="">
                  {COPY.savedWithProject}
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                className={DIALOG_CANCEL_BUTTON_CLASS}
                data-photo-film-cancel=""
                onClick={handleCancelWork}
                type="button"
              >
                {savedNoticeOn && !saving ? COPY.close : COPY.cancel}
              </button>
              <button
                className={DIALOG_SUBMIT_BUTTON_CLASS}
                data-photo-film-save=""
                disabled={!canSave}
                form={formId}
                type="submit"
              >
                <SteadyLabel
                  busy={saving}
                  rest={COPY.saveLabel(effectiveFormat, COPY.aboutSize(formatExportBytes(estimatedBytes)))}
                  working={COPY.workingLabel(saveJob?.format ?? effectiveFormat, saveJob?.percent ?? null)}
                />
              </button>
            </div>
          </div>
        )
      }
      icon={Film}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleCancelWork();
        else onOpenChange(true);
      }}
      open={open}
      subtitle={stage === 'studio' ? subtitle : undefined}
      surfaceWidthClass={stage === 'studio' ? WIDTH_CLASS : 'w-[min(680px,calc(100vw-24px))]'}
      title={COPY.title}
      tone="tool"
    >
      {stage === 'pick' ? (
        <MultiPhotoPickStage
          chooseRef={chooseRef}
          copy={COPY}
          maxPhotos={MAX_FILM_PHOTOS}
          minPhotos={MIN_FILM_PHOTOS}
          notice={pickNotice}
          onAddFiles={handleAddFiles}
          onRemove={handleRemovePhoto}
          onToggleOpen={handleToggleOpenPhoto}
          openPhotos={openPhotos}
          photos={pickerPhotos}
          shape="wide"
        />
      ) : (
        <form
          className="grid grid-cols-[minmax(0,1fr)_280px] gap-5"
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          {/* Left column: cinema preview, playback transport + Different, and draggable timeline strip */}
          <div className="flex min-w-0 flex-col gap-3">
            <div
              aria-label={COPY.previewLabel}
              className="relative grid w-full place-items-center overflow-hidden rounded-floating bg-canvas"
              data-photo-film-stage=""
              role="group"
              style={{ height: STAGE_H }}
            >
              <div
                className="relative overflow-hidden rounded-[2px] shadow-floating"
                style={{ width: stageDisplay.cssW, height: stageDisplay.cssH }}
              >
                <canvas
                  className="block h-full w-full"
                  data-photo-film-preview=""
                  height={stageDisplay.pixelH}
                  ref={previewCanvasRef}
                  width={stageDisplay.pixelW}
                />
              </div>
            </div>

            <FilmTransportBar
              disabled={saving || !hydratedProject}
              durationSec={timeline.totalDurationSec}
              onDifferent={handleDifferent}
              onScrub={handleSeek}
              onTogglePlay={handleTogglePlay}
              playing={playing}
              ref={transportRef}
            />

            <PhotoFilmTimeline
              disabled={saving || !hydratedProject}
              onAddMore={launch.project ? undefined : () => addMoreInputRef.current?.click()}
              onDurationChange={handleDurationChange}
              onRemove={handleRemovePhoto}
              onReorder={handleReorder}
              onSeek={handleSeek}
              photos={photos}
              ref={timelineStripRef}
              timeline={timeline}
            />

            {!launch.project ? (
              <input
                accept={PHOTO_ACCEPT}
                aria-label={COPY.addMore}
                className="hidden"
                multiple
                onChange={(event) => {
                  handleAddFiles(Array.from(event.target.files ?? []));
                  event.target.value = '';
                }}
                ref={addMoreInputRef}
                tabIndex={-1}
                type="file"
              />
            ) : null}
          </div>

          {/* Right column: calm, minimal settings rail */}
          <div className="flex min-w-0 flex-col gap-4">
            {/* Title text + 3 quiet styles */}
            <div className="space-y-2">
              <label className={DIALOG_SECTION_LABEL_CLASS} htmlFor={titleInputId}>
                {COPY.titleSection}
              </label>
              <input
                className="focus-ring h-8 w-full rounded bg-control-fill px-2.5 text-[13px] text-primary shadow-[inset_0_0_0_1px_var(--control-hairline)] placeholder:text-muted disabled:opacity-dim"
                data-photo-film-title-input=""
                disabled={saving || !hydratedProject}
                id={titleInputId}
                maxLength={80}
                onChange={(event) => {
                  setTitle(event.currentTarget.value);
                  setDirty(true);
                }}
                placeholder={COPY.titlePlaceholder}
                type="text"
                value={title}
              />
              <ToggleGroup
                items={[
                  { value: 'card', label: COPY.titleStyles.card, disabled: saving || !hydratedProject },
                  { value: 'overlay', label: COPY.titleStyles.overlay, disabled: saving || !hydratedProject },
                  { value: 'editorial', label: COPY.titleStyles.editorial, disabled: saving || !hydratedProject },
                ]}
                label={COPY.titleStyleSection}
                onValueChange={(value) => {
                  setTitleStyle(value as FilmTitleStyle);
                  setDirty(true);
                }}
                value={titleStyle}
              />
            </div>

            {/* Tempo */}
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.tempoSection}</div>
              <ToggleGroup
                items={[
                  { value: 'slow', label: COPY.tempos.slow, disabled: saving || !hydratedProject },
                  { value: 'medium', label: COPY.tempos.medium, disabled: saving || !hydratedProject },
                  { value: 'brisk', label: COPY.tempos.brisk, disabled: saving || !hydratedProject },
                ]}
                label={COPY.tempoSection}
                onValueChange={(value) => handleTempoChange(value as FilmTempo)}
                value={tempo}
              />
            </div>

            {/* Shape */}
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.shapeSection}</div>
              <ToggleGroup
                items={[
                  { value: 'wide', label: COPY.shapes.wide, disabled: saving || !hydratedProject },
                  { value: 'square', label: COPY.shapes.square, disabled: saving || !hydratedProject },
                  { value: 'tall', label: COPY.shapes.tall, disabled: saving || !hydratedProject },
                ]}
                label={COPY.shapeSection}
                onValueChange={(value) => {
                  setShape(value as FilmShape);
                  setDirty(true);
                }}
                value={shape}
              />
            </div>

            {/* Own sound file (no bundled music) */}
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.soundSection}</div>
              {audio ? (
                <div className="flex items-center justify-between gap-2 rounded bg-control-fill px-2.5 py-1.5 shadow-[inset_0_0_0_1px_var(--control-hairline)]">
                  <div className="flex min-w-0 items-center gap-2">
                    <Music aria-hidden className="shrink-0 text-secondary" size={13} />
                    <div className="min-w-0">
                      <div className="truncate text-[12px] text-primary" title={audio.name}>{audio.name}</div>
                      <div className="numeric text-[11px] text-secondary">{formatFilmClock(audio.durationSec)} · {COPY.soundFadesNote}</div>
                    </div>
                  </div>
                  <button
                    aria-label={COPY.removeSound}
                    {...busyRefusal(saving || !hydratedProject, () => {
                      audioPlayerRef.current?.stop();
                      setAudio(null);
                      setDirty(true);
                    })}
                    className="focus-ring grid h-6 w-6 shrink-0 place-items-center rounded text-secondary transition-colors hover:bg-control-fill-hover hover:text-primary aria-disabled:opacity-dim"
                    data-photo-film-remove-sound=""
                    type="button"
                  >
                    <X aria-hidden size={13} />
                  </button>
                </div>
              ) : (
                <div className="space-y-1">
                  <button
                    className="focus-ring inline-flex h-8 w-full items-center justify-center gap-1.5 rounded bg-control-fill px-3 text-[12px] text-primary shadow-[inset_0_0_0_1px_var(--control-hairline)] transition-colors duration-[var(--mo-hover)] hover:bg-control-fill-hover aria-disabled:opacity-dim"
                    data-photo-film-add-sound=""
                    {...busyRefusal(saving || !hydratedProject, () => audioInputRef.current?.click())}
                    type="button"
                  >
                    <Music aria-hidden size={13} />
                    <span>{COPY.addSound}</span>
                  </button>
                  <p className="text-[11px] leading-4 text-secondary">{COPY.soundNote}</p>
                </div>
              )}
              {effectiveFormat === 'mp4' && audio && !audioMp4Supported ? (
                <p className="text-[11px] leading-4 text-secondary" data-photo-film-sound-unsupported="">
                  {COPY.soundMp4Unsupported}
                </p>
              ) : null}
              {audioError ? (
                <p className="text-[11px] leading-4 text-danger" role="alert">{audioError}</p>
              ) : null}
              <input
                accept="audio/*"
                aria-label={COPY.addSound}
                className="hidden"
                onChange={(event) => {
                  void handlePickAudio(event.target.files?.[0]);
                  event.target.value = '';
                }}
                ref={audioInputRef}
                tabIndex={-1}
                type="file"
              />
            </div>

            {/* Format: MP4 or GIF for short films */}
            <div className="space-y-1.5">
              <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.formatSection}</div>
              {mp4Supported === false ? (
                <p className="text-[12px] leading-4 text-secondary" data-photo-film-no-mp4="">
                  {COPY.mp4Unavailable}
                </p>
              ) : (
                <ToggleGroup
                  items={[
                    { value: 'mp4', label: COPY.formats.mp4, disabled: saving },
                    {
                      value: 'gif',
                      label: COPY.formats.gif,
                      disabled: saving || !gifAllowed,
                      disabledReason: !gifAllowed ? COPY.gifTooLong : undefined,
                    },
                  ]}
                  label={COPY.formatSection}
                  onValueChange={(value) => setFormat(value as MovingPictureFormat)}
                  value={effectiveFormat}
                />
              )}
              {!gifAllowed && mp4Supported !== false ? (
                <p className="text-[11px] leading-4 text-secondary">{COPY.gifTooLong}</p>
              ) : null}
              {effectiveFormat === 'gif' && audio ? (
                <p className="text-[11px] leading-4 text-secondary">{COPY.soundGifNote}</p>
              ) : null}
            </div>

            {encodeError ? (
              <div className="rounded bg-danger-surface px-3 py-2 text-[12px] leading-4 text-primary" role="alert">
                {encodeError}
              </div>
            ) : null}
          </div>
        </form>
      )}
    </Dialog>
  );
}
