import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { Contrast, Type } from 'lucide-react';

import { colorName } from '@/lib/shell/colorName';
import { markTextMovedByHand } from '@/lib/text/readableInk';
import { LONGEST_WORDS, WORDS_ARRANGEMENTS, WORDS_SIZE, type WordsArrangement, type WordsPart, type WordsWeight } from '@/lib/text/wordsOnPhoto/arrangements';
import { makeWordsOnPhotoGroup } from '@/lib/text/wordsOnPhoto/makeWordsOnPhotoGroup';
import { findWordsPlace, reanchorPlace, setWords, type WordsOnPhoto, type WordsPlace } from '@/lib/text/wordsOnPhoto/setWords';
import { findTypefaces } from '@/lib/text/wordsOnPhoto/typefaces';
import type { CutoutGround } from '@/lib/text/wordsOnPhoto/wordsInk';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { useDialogVisit } from '@/ui/dialogs/useDialogVisit';
import { Dialog, Slider, TextField, ToggleGroup } from '@/ui/primitives';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_RESET_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_SUBMIT_REASON_CLASS } from '@/ui/primitives/dialogLayout';

import { usePhotoForWords } from './usePhotoForWords';
import { WordsOnCanvas } from './WordsOnCanvas';
import { photoForTiles, WordsTile } from './WordsTile';

const COPY = {
  title: 'Words on Photo',
  hint: 'Drag the words to move them',
  fields: { title: 'Title', second: 'Second line', small: 'Small line' },
  optional: 'Optional',
  arrangements: 'Arrangements',
  size: 'Size',
  weight: 'Weight',
  light: 'Light',
  strong: 'Strong',
  color: 'Color',
  auto: 'Auto',
  autoDetail: 'Light or dark, whatever can be read there',
  standOn: 'Stands on',
  onLight: 'Light',
  onDark: 'Dark',
  move: 'Move the words with the arrow keys',
  reset: 'Reset',
  cancel: 'Cancel',
  add: 'Add',
  nothingTyped: 'Type a title first',
};
/** Shown until something is typed. */
const SAMPLE_COPY: WordsOnPhoto['copy'] = { title: 'Your title', second: 'A second line', small: 'Small line' };

interface Draft {
  readonly copy: WordsOnPhoto['copy'];
  readonly arrangement: WordsArrangement;
  readonly weight: WordsWeight;
  /** Null leaves the color to the photo. */
  readonly color: string | null;
  /** What a cut-out's see-through ground will stand on. */
  readonly standOn: CutoutGround;
  /** In percent of the arrangement's own size. */
  readonly size: number;
  /** Where the words were put by hand; null where they found their place themselves. */
  readonly moved: WordsPlace | null;
}

const AS_ARRANGED = { weight: 'light', color: null, standOn: 'dark', size: 100, moved: null } as const;
const EMPTY: Draft = { copy: { title: '', second: '', small: '' }, arrangement: WORDS_ARRANGEMENTS[0]!, ...AS_ARRANGED };

/** The words of the last visit, as long as the photo does not carry them: a window closed by mistake loses nothing, and after an Undo it goes on from there. */
let lastVisit: { readonly documentId: string; readonly draft: Draft; readonly groupId: string | null } | null = null;

function draftFor({ id, layers }: Document): Draft {
  if (!lastVisit || lastVisit.documentId !== id || layers.some((layer) => layer.id === lastVisit?.groupId)) return EMPTY;
  return lastVisit.draft;
}

/** The place for the words is found again after a pause in the typing: at every letter it would make them jump. */
const PAUSE_MS = 450;

function usePaused<T>(value: T): T {
  const [paused, setPaused] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setPaused(value), PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [value]);
  return paused;
}

/** The sheet's width, and what it holds beside the pictures of the arrangements: its head and foot, the fields and the rows under them. */
const SHEET_CLASS = 'w-[min(348px,calc(100vw-24px))]', INNER_WIDTH = 316, OTHER_HEIGHT = 374;
const GAP = 8, CARD_EDGE = 4;

/** As large as the pictures can be with all of them in sight, and how many stand side by side. */
function pictureSize({ height, width }: Document, room: number): { readonly columns: number; readonly height: number; readonly width: number } {
  return [2, 3, 4].map((columns) => {
    const rows = Math.ceil(WORDS_ARRANGEMENTS.length / columns);
    const wide = (INNER_WIDTH - GAP * (columns - 1)) / columns - CARD_EDGE * 2, tall = (room - GAP * (rows - 1)) / rows - CARD_EDGE * 2;
    const scale = Math.max(0.001, Math.min(wide / width, tall / height));
    return { columns, height: Math.round(height * scale), width: Math.round(width * scale) };
  }).reduce((best, next) => (next.width > best.width ? next : best));
}

const InkDot = ({ color }: { readonly color: string }) => <span aria-hidden="true" className="h-3.5 w-3.5 rounded-full ring-1 ring-inset ring-border" style={{ background: color }} />;

function Row({ children, label }: { readonly children: ReactNode; readonly label: string }) {
  return (
    <div className="grid min-h-7 grid-cols-[72px_minmax(0,1fr)] items-center gap-x-2">
      <span className="text-[12px] text-secondary">{label}</span>
      <div className="flex min-w-0 items-center gap-3">{children}</div>
    </div>
  );
}

const ARROWS: Readonly<Record<string, readonly [number, number]>> = { ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1] };
/** How far an arrow key moves the words, in shares of the photo's short side; the second with Shift. */
const STEP = 0.005, LONG_STEP = 0.03;
const AUTO = 'auto';

function WordsSheet({ document, onOpenChange, open }: { readonly document: Document; readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const { reading, sample } = usePhotoForWords(document, open);
  const sheetStyle = usePhotoSheetOverPanels(open);
  const [draft, setDraft] = useState(() => draftFor(document));
  const [isKeyed, setIsKeyed] = useState(false);
  const addedRef = useRef(false);
  const titleRef = useRef<HTMLInputElement>(null), moveRef = useRef<HTMLButtonElement>(null);
  const typefaces = useMemo(() => findTypefaces(), []);
  const change = (part: Partial<Draft>) => setDraft((now) => ({ ...now, ...part }));

  const isTyped = Object.values(draft.copy).some((words) => words.trim() !== '');
  const copy = isTyped ? draft.copy : SAMPLE_COPY;
  const paused = usePaused(copy);
  const { height, width } = document;
  const ground = useMemo(() => reading && { calm: reading.calm, photo: { height, width }, typefaces, weight: draft.weight }, [draft.weight, height, reading, typefaces, width]);
  const places = useMemo(() => ground && new Map(WORDS_ARRANGEMENTS.map((arrangement) => [arrangement.id, findWordsPlace(arrangement, { ...ground, copy: paused })])), [ground, paused]);
  const words = useMemo((): WordsOnPhoto | null => ground && { ...ground, copy }, [copy, ground]);

  const { arrangement, color, moved, size, standOn } = draft;
  const set = useMemo(() => {
    const place = moved ?? places?.get(arrangement.id);
    return words && place ? setWords(arrangement, words, place, size / 100, color, standOn, moved === null) : null;
  }, [arrangement, color, moved, places, size, standOn, words]);
  const isSeeThrough = Boolean(set?.isSeeThrough || reading?.calm?.isCutout);
  // The pictures follow when there is time: typing and dragging come first.
  const pictured = useDeferredValue(useMemo(() => ({ color, moved: { id: arrangement.id, place: moved }, places, size, standOn, words }), [arrangement, color, moved, places, size, standOn, words]));
  const picture = useMemo(() => pictureSize(document, Number(sheetStyle?.maxHeight ?? window.innerHeight - 24) - OTHER_HEIGHT - (isSeeThrough ? 36 : 0)), [document, isSeeThrough, sheetStyle?.maxHeight]);
  const tilePhoto = useMemo(() => sample && photoForTiles(sample, picture), [picture, sample]);
  const choose = useCallback((next: WordsArrangement) => setDraft((now) => ({ ...now, arrangement: next, moved: null })), []);

  const close = (groupId: string | null = null) => {
    lastVisit = { documentId: document.id, draft, groupId };
    onOpenChange(false);
  };
  const add = () => {
    const state = useEditorStore.getState();
    if (!isTyped || !set || state.document?.id !== document.id) return;
    const { group, textLayers } = makeWordsOnPhotoGroup(state.document, set);
    // A refusal has said why, and the window stays for another try.
    if (!state.addTextGroup(group, textLayers, 'Add words on photo')) return;
    if (moved !== null) textLayers.forEach((layer) => markTextMovedByHand(layer.id));
    state.setActiveTool('move');
    addedRef.current = true;
    close(group.id);
  };
  const moveByKey = (event: KeyboardEvent) => {
    // After a drag the keys go here, and Enter does what it does in the rest of the window.
    if (event.key === 'Enter') { event.preventDefault(); add(); return; }
    const way = ARROWS[event.key];
    if (!way || !set || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const step = Math.min(width, height) * (event.shiftKey ? LONG_STEP : STEP);
    const dx = way[0] * step, dy = way[1] * step;
    const nextPlace: WordsPlace = { ...set.place, x: set.place.x + dx / width, y: set.place.y + dy / height };
    const nextBox = { ...set.box, x: Math.max(0, Math.min(width - set.box.w, set.box.x + dx)), y: Math.max(0, Math.min(height - set.box.h, set.box.y + dy)) };
    setIsKeyed(true);
    change({ moved: reanchorPlace(nextPlace, nextBox, document, arrangement.align) });
  };
  const isAsArranged = Object.entries(AS_ARRANGED).every(([name, value]) => draft[name as keyof typeof AS_ARRANGED] === value);
  const field = (part: WordsPart) => ({
    label: COPY.fields[part], maxLength: LONGEST_WORDS[part], value: draft.copy[part],
    onChange: (event: { readonly currentTarget: { readonly value: string } }) => change({ copy: { ...draft.copy, [part]: event.currentTarget.value } }),
  });

  const moveTo = useCallback((next: WordsPlace) => change({ moved: next }), []);
  const commitMove = useCallback(() => {
    if (!set) return;
    // Re-anchor once after drag so resizing grows from the edge or middle where the words now sit.
    change({ moved: reanchorPlace(set.place, set.box, document, arrangement.align) });
  }, [arrangement.align, document, set]);

  return (
    <>
      {open && set ? (
        <WordsOnCanvas isKeyed={isKeyed} isSample={!isTyped} onDragEnd={commitMove} onMove={moveTo} onPress={() => moveRef.current?.focus()} photo={document} words={set} />
      ) : null}
      <Dialog
        dismissable={false}
        escapeDismissable
        footer={
          <>
            <button className={DIALOG_RESET_BUTTON_CLASS} type="button" {...busyRefusal(isAsArranged, () => change(AS_ARRANGED))}>{COPY.reset}</button>
            <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => close()} type="button">{COPY.cancel}</button>
            <button className={`${DIALOG_SUBMIT_BUTTON_CLASS} ${DIALOG_SUBMIT_REASON_CLASS}`} type="button" {...busyRefusal(!isTyped || !set)} onClick={() => { if (isTyped) add(); else titleRef.current?.focus(); }}>{COPY.add}</button>
          </>
        }
        icon={Type}
        initialFocusRef={titleRef}
        onOpenChange={(next) => { if (!next) close(); }}
        open={open}
        overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
        returnFocusTarget={() => (addedRef.current ? window.document.getElementById('canvas-workspace') : null)}
        subtitle={isTyped ? COPY.hint : COPY.nothingTyped}
        surfaceStyle={sheetStyle}
        surfaceWidthClass={SHEET_CLASS}
        title={COPY.title}
        tone="tool"
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <TextField {...field('title')} dir="auto" inputRef={titleRef} placeholder={SAMPLE_COPY.title} />
            <TextField {...field('second')} dir="auto" placeholder={COPY.optional} />
            <TextField {...field('small')} dir="auto" placeholder={COPY.optional} />
          </div>
          <div aria-label={COPY.arrangements} className="grid gap-2" role="group" style={{ gridTemplateColumns: `repeat(${picture.columns.toString()}, minmax(0, 1fr))` }}>
            {WORDS_ARRANGEMENTS.map((each) => (
              <WordsTile
                arrangement={each}
                color={pictured.color}
                cutoutGround={pictured.standOn}
                isChosen={each === arrangement}
                keepClearOfFaces={!(each.id === pictured.moved.id && pictured.moved.place !== null)}
                key={each.id}
                onChoose={choose}
                photo={tilePhoto}
                place={(each.id === pictured.moved.id ? pictured.moved.place : null) ?? pictured.places?.get(each.id) ?? null}
                scale={pictured.size}
                size={picture}
                words={pictured.words}
              />
            ))}
          </div>
          <button
            aria-label={COPY.move}
            className="sr-only"
            onBlur={() => setIsKeyed(false)}
            onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) setIsKeyed(true); }}
            onKeyDown={moveByKey}
            ref={moveRef}
            type="button"
          />
          <div className="flex flex-col gap-2">
            <Row label={COPY.size}>
              <div className="min-w-0 flex-1">
                <Slider defaultValue={100} label={COPY.size} max={WORDS_SIZE.max} min={WORDS_SIZE.min} onChange={(next) => change({ size: Math.round(next) })} step={5} value={size} valueText={`${size.toString()}%`} />
              </div>
              <span aria-hidden="true" className="numeric w-10 text-right text-[12px] text-primary">{size}%</span>
            </Row>
            <Row label={COPY.weight}>
              <ToggleGroup
                items={[{ label: COPY.light, value: 'light' }, { label: COPY.strong, value: 'strong' }]}
                label={COPY.weight}
                onValueChange={(next) => change({ weight: next as WordsWeight })}
                value={draft.weight}
              />
            </Row>
            <Row label={COPY.color}>
              <ToggleGroup
                items={[
                  { detail: COPY.autoDetail, icon: <Contrast aria-hidden="true" className="h-3.5 w-3.5" />, iconOnly: true, label: COPY.auto, value: AUTO },
                  ...['#ffffff', '#000000', ...reading?.inks ?? []].map((ink) => ({ icon: <InkDot color={ink} />, iconOnly: true, label: colorName(ink), value: ink })),
                ]}
                label={COPY.color}
                onValueChange={(next) => change({ color: next === AUTO ? null : next })}
                value={color ?? AUTO}
              />
            </Row>
            {isSeeThrough ? (
              <Row label={COPY.standOn}>
                <ToggleGroup
                  items={[{ label: COPY.onLight, value: 'light' }, { label: COPY.onDark, value: 'dark' }]}
                  label={COPY.standOn}
                  onValueChange={(next) => change({ standOn: next as CutoutGround })}
                  value={standOn}
                />
              </Row>
            ) : null}
          </div>
        </div>
      </Dialog>
    </>
  );
}

/** Designed titles for a photo: they find a calm place and a color that can be read, and stay ordinary text layers. */
export function WordsOnPhotoDialog({ onOpenChange, open }: { readonly onOpenChange: (open: boolean) => void; readonly open: boolean }) {
  const document = useEditorStore((state) => state.document);
  const visit = useDialogVisit(open);
  return document ? <WordsSheet document={document} key={`${document.id} ${visit.toString()}`} onOpenChange={onOpenChange} open={open} /> : null;
}
