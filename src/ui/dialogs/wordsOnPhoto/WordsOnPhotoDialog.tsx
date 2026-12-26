import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Type } from 'lucide-react';

import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { colorName } from '@/lib/shell/colorName';
import { dimensionText } from '@/lib/shell/copyFormat';
import {
  buildWordsArrangement,
  SAMPLE_WORDS_COPY,
  WORDS_ARRANGEMENTS,
  type WordsArrangementId,
  type WordsCopyInput,
  type WordsTone,
} from '@/lib/text/wordsOnPhoto/arrangements';
import { resolveFontPalette } from '@/lib/text/wordsOnPhoto/availableFonts';
import { makeWordsOnPhotoGroup } from '@/lib/text/wordsOnPhoto/makeWordsOnPhotoGroup';
import {
  analyzePhotoForWords,
  withPhotoPalette,
  wordsColorSwatches,
  type PhotoCalmMap,
} from '@/lib/text/wordsOnPhoto/photoCalmMap';
import type { Document } from '@/model/Document';
import type { TextAlign } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';
import { Dialog, Slider, TextField, ToggleGroup, Tooltip } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

import { WordsOnPhotoStage, WordsOnPhotoTile } from './WordsOnPhotoPreview';

const PREVIEW_EDGE = 768;
const AUTO_COLOR = 'auto';
const SLOW_SAMPLING_MS = 1000;

interface SessionDraft {
  readonly title: string;
  readonly secondLine: string;
  readonly smallLine: string;
  readonly selectedId: WordsArrangementId;
  readonly sizePercent: number;
  readonly tone: WordsTone;
  readonly colorChoice: string;
}

const DEFAULT_DRAFT: SessionDraft = {
  title: '',
  secondLine: '',
  smallLine: '',
  selectedId: 'editorial',
  sizePercent: 100,
  tone: 'light',
  colorChoice: AUTO_COLOR,
};

const COPY = {
  title: 'Words on Photo',
  fallbackSubtitle: 'Set words cleanly on the photo',
  titleField: 'Title',
  secondField: 'Second line',
  smallField: 'Small line',
  optional: 'Optional',
  size: 'Size',
  weight: 'Weight',
  light: 'Light',
  strong: 'Strong',
  color: 'Color',
  colorAuto: 'Automatic color from the photo, black or white',
  colorSwatch: (hex: string) => colorName(hex),
  arrangements: 'Arrangements',
  dragHint: 'Drag the words on the photo to move them',
  movedHint: 'Custom place',
  resetPlace: 'Reset place',
  resetAll: 'Reset',
  shadeNote: 'Soft shade',
  cancel: 'Cancel',
  add: 'Add Words',
  missingWords: 'Type a title to add',
} as const;

interface PhotoSnapshot {
  readonly documentId: string;
  readonly revision: number;
  readonly url: string;
  readonly calmMap: PhotoCalmMap;
  readonly paletteReady: boolean;
}

function pixelsToDataUrl(width: number, height: number, data: ArrayLike<number>): string | null {
  try {
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const image = ctx.createImageData(width, height);
    image.data.set(data);
    ctx.putImageData(image, 0, 0);
    const url = canvas.toDataURL('image/jpeg', 0.88);
    canvas.width = 0;
    canvas.height = 0;
    return url;
  } catch {
    return null;
  }
}

export function WordsOnPhotoDialog({ onOpenChange, open }: { onOpenChange: (open: boolean) => void; open: boolean }) {
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const resourceBridge = useEditorStore((state) => state.resourceBridge);
  const readSource = actions?.smallPhotoSource;
  const titleInputRef = useRef<HTMLInputElement>(null);
  const reasonId = useId();

  const [title, setTitle] = useState(DEFAULT_DRAFT.title);
  const [secondLine, setSecondLine] = useState(DEFAULT_DRAFT.secondLine);
  const [smallLine, setSmallLine] = useState(DEFAULT_DRAFT.smallLine);
  const [selectedId, setSelectedId] = useState<WordsArrangementId>(DEFAULT_DRAFT.selectedId);
  const [sizePercent, setSizePercent] = useState(DEFAULT_DRAFT.sizePercent);
  const [tone, setTone] = useState<WordsTone>(DEFAULT_DRAFT.tone);
  const [colorChoice, setColorChoice] = useState<string>(DEFAULT_DRAFT.colorChoice);
  const [customOrigin, setCustomOrigin] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [lockedAlign, setLockedAlign] = useState<TextAlign | null>(null);
  const [snapshot, setSnapshot] = useState<PhotoSnapshot | null>(null);
  const [isSampling, setIsSampling] = useState(false);
  const [isSlowSampling, setIsSlowSampling] = useState(false);

  const committedRef = useRef<{ readonly documentId: string | null; readonly draft: SessionDraft }>({
    documentId: document?.id ?? null,
    draft: DEFAULT_DRAFT,
  });
  const justCommittedRef = useRef(false);
  const wasOpenRef = useRef(open);
  const snapshotRef = useRef<PhotoSnapshot | null>(null);
  snapshotRef.current = snapshot;

  const applyDraft = (draft: SessionDraft) => {
    setTitle(draft.title);
    setSecondLine(draft.secondLine);
    setSmallLine(draft.smallLine);
    setSelectedId(draft.selectedId);
    setSizePercent(draft.sizePercent);
    setTone(draft.tone);
    setColorChoice(draft.colorChoice);
    setCustomOrigin(null);
    setLockedAlign(null);
  };

  // Resolve available local app fonts on each open so installed fonts are detected accurately.
  const [fonts, setFonts] = useState(() => resolveFontPalette());
  useEffect(() => {
    if (open) setFonts(resolveFontPalette());
  }, [open]);

  // Reset all session controls and cached photo sample whenever the active document switches.
  useEffect(() => {
    const nextDocId = document?.id ?? null;
    if (committedRef.current.documentId === nextDocId) return;
    committedRef.current = { documentId: nextDocId, draft: DEFAULT_DRAFT };
    applyDraft(DEFAULT_DRAFT);
    setSnapshot(null);
  }, [document?.id]);

  // Discard cancelled unapplied edits whenever the dialog closes without Add Words.
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (wasOpen && !open) {
      if (justCommittedRef.current) {
        justCommittedRef.current = false;
        setCustomOrigin(null);
        setLockedAlign(null);
      } else {
        const baseline = committedRef.current.documentId === (document?.id ?? null)
          ? committedRef.current.draft
          : DEFAULT_DRAFT;
        applyDraft(baseline);
      }
    } else if (!wasOpen && open) {
      setCustomOrigin(null);
      setLockedAlign(null);
    }
  }, [document?.id, open]);

  // Sample the photo composite asynchronously at <= 768 px so multi-layer 24 MP photos never block
  // the window, cancelling cleanly if the person closes the dialog or switches photos.
  useEffect(() => {
    if (!open || !document) {
      setIsSampling(false);
      setIsSlowSampling(false);
      return undefined;
    }

    const existing = snapshotRef.current;
    if (existing && existing.documentId === document.id && existing.revision === document.revision && existing.paletteReady) {
      setIsSampling(false);
      setIsSlowSampling(false);
      return undefined;
    }

    const controller = new AbortController();
    setIsSampling(true);
    const slowTimer = window.setTimeout(() => {
      if (!controller.signal.aborted) setIsSlowSampling(true);
    }, SLOW_SAMPLING_MS);

    const run = async () => {
      let sampled: { readonly width: number; readonly height: number; readonly data: ArrayLike<number> } | null = null;
      try {
        if (resourceBridge?.captureCompositeSampleAsync) {
          // Wait asynchronously for any in-flight GPU composite frame first so the dialog paints immediately.
          if (resourceBridge.whenPhotoDrawn) {
            await resourceBridge.whenPhotoDrawn(controller.signal);
            if (controller.signal.aborted) return;
          }
          sampled = await resourceBridge.captureCompositeSampleAsync(PREVIEW_EDGE, controller.signal);
        } else if (resourceBridge?.captureCompositeSample) {
          sampled = resourceBridge.captureCompositeSample(PREVIEW_EDGE);
        } else {
          sampled = readSource?.()?.renderer.captureCompositeSample?.(document, PREVIEW_EDGE, true) ?? null;
        }
      } catch {
        sampled = null;
      } finally {
        window.clearTimeout(slowTimer);
        if (!controller.signal.aborted) {
          setIsSampling(false);
          setIsSlowSampling(false);
        }
      }

      if (controller.signal.aborted) return;
      if (!sampled) {
        setSnapshot(null);
        return;
      }

      const occupied = document.layers
        .filter((layer) => (layer.text || layer.vector) && layerHasVisibleAncestry(document, layer))
        .map(layerContentBounds);
      const data = new Uint8ClampedArray(sampled.data);
      const url = pixelsToDataUrl(sampled.width, sampled.height, data) ?? '';
      const picture = { width: sampled.width, height: sampled.height, data };

      // Run photo calmness analysis once; attach extracted photo inks to the same map once ready.
      const initialMap = analyzePhotoForWords(picture, document.width, document.height, [], occupied);
      setSnapshot({
        documentId: document.id,
        revision: document.revision,
        url,
        calmMap: initialMap,
        paletteReady: false,
      });

      const palette = await pictureMainColors(picture).catch(() => [] as readonly string[]);
      if (controller.signal.aborted) return;
      setSnapshot((prev) => {
        if (!prev || prev.documentId !== document.id || prev.revision !== document.revision) return prev;
        const calmMap = palette.length > 0 ? withPhotoPalette(prev.calmMap, palette) : prev.calmMap;
        return { ...prev, calmMap, paletteReady: true };
      });
    };

    void run();

    return () => {
      controller.abort();
      window.clearTimeout(slowTimer);
      setIsSampling(false);
      setIsSlowSampling(false);
    };
  }, [document, open, readSource, resourceBridge]);

  const activeSnap = snapshot && document && snapshot.documentId === document.id ? snapshot : null;
  const photoWidth = document?.width ?? 1600;
  const photoHeight = document?.height ?? 1067;

  const hasUserWords = title.trim().length > 0 || secondLine.trim().length > 0 || smallLine.trim().length > 0;
  const activeCopy: WordsCopyInput = useMemo(
    () => (hasUserWords ? { title, secondLine, smallLine } : SAMPLE_WORDS_COPY),
    [hasUserWords, secondLine, smallLine, title],
  );

  const sizeScale = sizePercent / 100;
  const swatches = useMemo(() => wordsColorSwatches(activeSnap?.calmMap ?? null), [activeSnap]);
  const activeColorChoice = useMemo(() => {
    if (colorChoice === AUTO_COLOR) return AUTO_COLOR;
    return swatches.some((hex) => hex.toLowerCase() === colorChoice.toLowerCase()) ? colorChoice : AUTO_COLOR;
  }, [colorChoice, swatches]);
  const forcedColor = activeColorChoice === AUTO_COLOR ? null : activeColorChoice;

  // Once the photo's palette is ready, drop any non-auto swatch that no longer belongs to this photo.
  useEffect(() => {
    if (!activeSnap?.paletteReady) return;
    if (colorChoice !== AUTO_COLOR && activeColorChoice === AUTO_COLOR) {
      setColorChoice(AUTO_COLOR);
    }
  }, [activeColorChoice, activeSnap?.paletteReady, colorChoice]);

  // All 8 live arrangements drawn with the person's own photo and words.
  const arrangements = useMemo(() => (
    WORDS_ARRANGEMENTS.map((spec) => buildWordsArrangement(spec, {
      photoWidth,
      photoHeight,
      copy: activeCopy,
      tone,
      sizeScale,
      calmMap: activeSnap?.calmMap ?? null,
      forcedColor,
      fonts,
    }))
  ), [activeCopy, activeSnap, fonts, forcedColor, photoHeight, photoWidth, sizeScale, tone]);

  // Active arrangement honors any dragged position on the photo and re-checks 4.5:1 ink + soft shade live.
  const activeLayout = useMemo(() => {
    const spec = WORDS_ARRANGEMENTS.find((item) => item.id === selectedId) ?? WORDS_ARRANGEMENTS[0]!;
    if (!customOrigin) {
      return arrangements.find((item) => item.spec.id === spec.id) ?? arrangements[0]!;
    }
    return buildWordsArrangement(spec, {
      photoWidth,
      photoHeight,
      copy: activeCopy,
      tone,
      sizeScale,
      calmMap: activeSnap?.calmMap ?? null,
      customOrigin,
      lockedAlign,
      forcedColor,
      fonts,
    });
  }, [activeCopy, activeSnap, arrangements, customOrigin, fonts, forcedColor, lockedAlign, photoHeight, photoWidth, selectedId, sizeScale, tone]);

  const isModified = customOrigin !== null || sizePercent !== 100 || tone !== 'light' || activeColorChoice !== AUTO_COLOR;

  const handleReset = () => {
    setSizePercent(100);
    setTone('light');
    setColorChoice(AUTO_COLOR);
    setCustomOrigin(null);
    setLockedAlign(null);
  };

  const handleSelectArrangement = (id: WordsArrangementId) => {
    setSelectedId(id);
    // Picking another arrangement adopts its calm photo placement cleanly.
    setCustomOrigin(null);
    setLockedAlign(null);
  };

  const handleAdd = () => {
    const state = useEditorStore.getState();
    const liveDoc: Document | null = state.document;
    if (!liveDoc || !hasUserWords) return;
    const made = makeWordsOnPhotoGroup(liveDoc, activeLayout);
    if (!made) return;
    const ok = state.addTextGroup(made.group, made.textLayers, 'Add words on photo', made.group.id);
    if (!ok) return;
    committedRef.current = {
      documentId: liveDoc.id,
      draft: {
        title,
        secondLine,
        smallLine,
        selectedId,
        sizePercent,
        tone,
        colorChoice: activeColorChoice,
      },
    };
    justCommittedRef.current = true;
    state.setActiveTool('move');
    onOpenChange(false);
  };

  const subtitle = document
    ? `${document.name.trim() || 'Untitled'} · ${dimensionText(document.width, document.height)}`
    : COPY.fallbackSubtitle;

  const missingReason = hasUserWords ? null : COPY.missingWords;

  const footer = (
    <div className="flex w-full items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {isModified ? (
          <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={handleReset} type="button">
            {COPY.resetAll}
          </button>
        ) : null}
        {missingReason ? (
          <p className="min-w-0 truncate text-[11px] leading-4 text-secondary" id={reasonId}>{missingReason}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => onOpenChange(false)} type="button">
          {COPY.cancel}
        </button>
        <button
          aria-describedby={missingReason ? reasonId : undefined}
          aria-disabled={missingReason ? 'true' : undefined}
          className={clsx(
            DIALOG_SUBMIT_BUTTON_CLASS,
            missingReason && 'aria-disabled:cursor-default aria-disabled:hover:bg-action aria-disabled:hover:ring-0 aria-disabled:active:scale-100',
          )}
          data-words-add-button=""
          onClick={() => { if (!missingReason) handleAdd(); }}
          title={missingReason ?? undefined}
          type="button"
        >
          {COPY.add}
        </button>
      </div>
    </div>
  );

  return (
    <Dialog
      footer={footer}
      icon={Type}
      initialFocusRef={titleInputRef}
      onOpenChange={onOpenChange}
      open={open}
      scrollHint
      subtitle={subtitle}
      surfaceWidthClass={DIALOG_WIDTH_XL}
      title={COPY.title}
      tone="tool"
    >
      <div
        className="space-y-3"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.altKey && hasUserWords) {
            event.preventDefault();
            handleAdd();
          }
        }}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.45fr)_minmax(280px,1fr)]">
          {/* Left: live interactive photo stage */}
          <div className="min-w-0 space-y-1.5">
            <WordsOnPhotoStage
              isPlaceholder={!hasUserWords}
              isSampling={isSampling}
              isSlowSampling={isSlowSampling}
              layout={activeLayout}
              onMoveBlock={(origin, align) => {
                setCustomOrigin(origin);
                setLockedAlign(align);
              }}
              photoHeight={photoHeight}
              photoUrl={activeSnap?.url ?? null}
              photoWidth={photoWidth}
            />
            <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] leading-4 text-secondary">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate">{customOrigin ? COPY.movedHint : COPY.dragHint}</span>
                {customOrigin ? (
                  <button
                    className="focus-ring shrink-0 rounded px-1 text-[11px] font-medium text-primary underline decoration-[var(--border-control)] underline-offset-2 hover:text-accent"
                    onClick={() => { setCustomOrigin(null); setLockedAlign(null); }}
                    type="button"
                  >
                    {COPY.resetPlace}
                  </button>
                ) : null}
              </div>
              <span className="shrink-0 truncate text-muted" data-words-font-summary="">
                {activeLayout.fontLabels.join(' · ')}{activeLayout.usesShade ? ` · ${COPY.shadeNote}` : ''}
              </span>
            </div>
          </div>

          {/* Right: words and quiet controls */}
          <div className="flex min-w-0 flex-col justify-start gap-3">
            <div className="space-y-2">
              <TextField
                id="words-on-photo-title"
                label={COPY.titleField}
                labelWidth={76}
                onChange={(event) => setTitle(event.currentTarget.value)}
                placeholder={SAMPLE_WORDS_COPY.title}
                inputRef={titleInputRef}
                value={title}
              />
              <TextField
                id="words-on-photo-second"
                label={COPY.secondField}
                labelWidth={76}
                onChange={(event) => setSecondLine(event.currentTarget.value)}
                placeholder={COPY.optional}
                value={secondLine}
              />
              <TextField
                id="words-on-photo-small"
                label={COPY.smallField}
                labelWidth={76}
                onChange={(event) => setSmallLine(event.currentTarget.value)}
                placeholder={COPY.optional}
                value={smallLine}
              />
            </div>

            <div className="space-y-2.5 border-t border-[var(--hairline)] pt-2.5">
              {/* Size slider */}
              <div className="grid grid-cols-[76px_1fr] items-center gap-2">
                <span className="text-[12px] text-secondary">{COPY.size}</span>
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="min-w-0 flex-1">
                    <Slider
                      defaultValue={100}
                      label={COPY.size}
                      max={180}
                      min={50}
                      onChange={(next) => setSizePercent(Math.round(next))}
                      step={5}
                      value={sizePercent}
                      valueText={`${sizePercent.toString()}%`}
                    />
                  </div>
                  <span aria-hidden="true" className="numeric w-10 text-right text-[12px] text-primary">
                    {sizePercent}%
                  </span>
                </div>
              </div>

              {/* Light or Strong */}
              <div className="grid grid-cols-[76px_1fr] items-center gap-2">
                <span className="text-[12px] text-secondary">{COPY.weight}</span>
                <div className="min-w-0 [&_.control-segment]:flex-1 [&_.control-segmented]:flex [&_.control-segmented]:w-full">
                  <ToggleGroup
                    items={[
                      { value: 'light', label: COPY.light },
                      { value: 'strong', label: COPY.strong },
                    ]}
                    label={COPY.weight}
                    onValueChange={(next) => setTone(next as WordsTone)}
                    value={tone}
                  />
                </div>
              </div>

              {/* Color swatches: Auto + white + black + photo-derived tones */}
              <div className="grid grid-cols-[76px_1fr] items-center gap-2">
                <span className="text-[12px] text-secondary">{COPY.color}</span>
                <div aria-label={COPY.color} className="flex flex-wrap items-center gap-1.5" role="radiogroup">
                  <Tooltip content={COPY.colorAuto} side="bottom">
                    <button
                      aria-checked={activeColorChoice === AUTO_COLOR}
                      aria-label={COPY.colorAuto}
                      className={clsx(
                        'focus-ring mo-press relative grid h-6 w-6 place-items-center overflow-hidden rounded-full ring-1 ring-inset',
                        activeColorChoice === AUTO_COLOR ? 'ring-2 ring-accent ring-offset-1 ring-offset-elevated' : 'ring-[var(--border-control)]',
                      )}
                      data-words-color="auto"
                      onClick={() => setColorChoice(AUTO_COLOR)}
                      role="radio"
                      style={{ background: 'linear-gradient(135deg, #ffffff 50%, #141418 50%)' }}
                      type="button"
                    />
                  </Tooltip>
                  {swatches.map((hex) => {
                    const active = activeColorChoice.toLowerCase() === hex.toLowerCase();
                    return (
                      <Tooltip content={COPY.colorSwatch(hex)} key={hex} side="bottom">
                        <button
                          aria-checked={active}
                          aria-label={COPY.colorSwatch(hex)}
                          className={clsx(
                            'focus-ring mo-press h-6 w-6 rounded-full ring-1 ring-inset',
                            active ? 'ring-2 ring-accent ring-offset-1 ring-offset-elevated' : 'ring-[var(--border-control)]',
                          )}
                          data-words-color={hex}
                          onClick={() => setColorChoice(hex)}
                          role="radio"
                          style={{ backgroundColor: hex }}
                          type="button"
                        />
                      </Tooltip>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom: eight live arrangements */}
        <div className="space-y-1.5">
          <p className={DIALOG_SECTION_LABEL_CLASS}>{COPY.arrangements}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label={COPY.arrangements}>
            {arrangements.map((layout) => (
              <WordsOnPhotoTile
                isPlaceholder={!hasUserWords}
                isSampling={isSampling}
                key={layout.spec.id}
                layout={layout}
                onSelect={() => handleSelectArrangement(layout.spec.id)}
                photoHeight={photoHeight}
                photoUrl={activeSnap?.url ?? null}
                photoWidth={photoWidth}
                selected={layout.spec.id === selectedId}
              />
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
