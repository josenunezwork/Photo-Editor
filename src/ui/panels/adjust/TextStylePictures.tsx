import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { clsx } from 'clsx';
import { X } from 'lucide-react';

import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import type { PhotoUnderText } from '@/lib/text/photoUnderText';
import { readableTextFilter, readableTextOf } from '@/lib/text/readableText';
import { renderTextToPixels } from '@/lib/text/text';
import { measureTextEditingLayout, textFrameBox } from '@/lib/text/textFrame';
import { textInStyle } from '@/lib/text/textStyleOnPhoto';
import { TEXT_STYLE_PRESETS, textStylePresetButtonMeta, type TextStylePreset } from '@/lib/text/textStylePresets';
import type { Document } from '@/model/Document';
import { createTextContent, layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import { useCanvasActions, useInlineTextScope, useInlineTextStyle } from '@/ui/canvas/CanvasActionsContext';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { Tooltip } from '@/ui/primitives';
import { BadgeDrawing } from '@/ui/badges/BadgeDrawing';
import { useBadgePanelStore } from '@/ui/badges/badgePanelStore';
import { badgeForWords, layOutBadge, ownBadgeWords } from '@/ui/badges/makeBadge';
import { BADGE_DESIGNS, seatBadge } from '@/lib/badge/badgeDesigns';
import { activeLayerOf } from '@/model/Layer';
import { shapeWithWords } from '@/model/shapeWithWords';
import { useEditorStore } from '@/state/editorStore';
import { photoUnderWords } from '@/state/photoUnderWords';
import { textStylePresetPreviewFrame } from './textPreviewFrame';
import { useStylePresetPreview } from './useStylePresetPreview';

const COPY = {
  group: 'Type styles',
  quietLine: 'and a quiet line',
  remove: (label: string) => 'Delete ' + label,
  label: 'On a label',
  labelHint: 'Your words on a badge that moves with them',
} as const;

const FIRST_LINE = 16;
const QUIET_LINE = 24;
/** Words fill most of a tile, and small type still shows some of the photo round it. */
const WORDS_SHARE = 0.86;
const LEAST_SHARE_OF_PHOTO = 0.14;

function cutAtWord(line: string, limit: number): string {
  const letters = Array.from(line.trim());
  if (letters.length <= limit) return letters.join('');
  const cut = letters.slice(0, limit).join('');
  const space = cut.lastIndexOf(' ');
  return (space > limit / 2 ? cut.slice(0, space) : cut).trimEnd() + '…';
}

/** The person's own words, as many as a tile holds. */
function sampleWords(content: string, preset: TextStylePreset): string {
  const lines = content.split('\n').map((line) => line.trim()).filter(Boolean);
  const first = cutAtWord(lines[0] ?? '', FIRST_LINE);
  return preset.ready?.quietLines ? first + '\n' + cutAtWord(lines[1] ?? COPY.quietLine, QUIET_LINE) : first;
}

function scaledText(text: TextContent, scale: number, x: number, y: number): TextContent {
  return { ...text, x, y, fontSize: text.fontSize * scale, letterSpacing: text.letterSpacing * scale,
    ...(text.runs ? { runs: text.runs.map((run) => ({ ...run, style: { ...run.style,
      ...(run.style.fontSize === undefined ? {} : { fontSize: run.style.fontSize * scale }),
      ...(run.style.letterSpacing === undefined ? {} : { letterSpacing: run.style.letterSpacing * scale }) } })) } : {}) };
}

interface Standing { readonly text: TextContent; readonly origin: { readonly x: number; readonly y: number }; readonly layer: Layer | null }

/** One style on the photo: the piece of it under the words, and the words in the style. A sketch of what the renderer draws. */
function StylePicture({ backdrop, photo, preset, standing }: {
  backdrop: HTMLCanvasElement | null; photo: PhotoUnderText; preset: TextStylePreset; standing: Standing;
}) {
  const groundRef = useRef<HTMLCanvasElement>(null);
  const wordsRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ground = groundRef.current;
    const words = wordsRef.current;
    const box = ground?.getBoundingClientRect();
    const pen = ground?.getContext('2d');
    const ink = words?.getContext('2d');
    if (!ground || !words || !box?.width || !pen || !ink) return;
    // `offsetWidth`, not the box: a panel that is still sliding in is scaled.
    const pixel = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(ground.offsetWidth * pixel);
    const height = Math.round(ground.offsetHeight * pixel);
    for (const canvas of [ground, words]) { canvas.width = width; canvas.height = height; }
    const { layer, origin, text } = standing;
    const { bend: _bend, boxHeight: _height, boxWidth: _width, overflow: _overflow, paragraphs: _paragraphs, runs: _runs, ...plain } = text;
    const worn = textInStyle({ ...plain, content: sampleWords(text.content, preset) }, preset, photo, origin, layer ? readableTextOf(layer.styles) : null);
    const frame = textFrameBox(worn.text, measureTextEditingLayout(worn.text));
    const cropW = Math.max(frame.w / WORDS_SHARE, frame.h * 1.3 * width / height, photo.width * LEAST_SHARE_OF_PHOTO);
    const cropH = cropW * height / width;
    const inside = (at: number, size: number, whole: number) => (size >= whole ? (whole - size) / 2 : Math.max(0, Math.min(whole - size, at)));
    const left = inside(origin.x + worn.text.x + frame.x + frame.w / 2 - cropW / 2, cropW, photo.width);
    const top = inside(origin.y + worn.text.y + frame.h / 2 - cropH / 2, cropH, photo.height);
    const scale = width / cropW;
    if (backdrop) {
      const source = backdrop.width / photo.width;
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(backdrop, left * source, top * source, cropW * source, cropH * source, 0, 0, width, height);
    }
    // Measured again: a system font sets small letters wider, and the words must still stand in the middle.
    let small = scaledText(worn.text, scale, 0, 0);
    let set = textFrameBox(small, measureTextEditingLayout(small));
    if (set.w > width * WORDS_SHARE) {
      small = scaledText(worn.text, scale * width * WORDS_SHARE / set.w, 0, 0);
      set = textFrameBox(small, measureTextEditingLayout(small));
    }
    small = { ...small, x: width / 2 - set.x - set.w / 2, y: height / 2 - set.h / 2 };
    const image = ink.createImageData(width, height);
    image.data.set(renderTextToPixels(small, width, height));
    ink.putImageData(image, 0, 0);
    words.style.filter = readableTextFilter(small, worn.readable, 1 / pixel) ?? '';
  }, [backdrop, photo, preset, standing]);
  return <>
    <canvas aria-hidden="true" className="absolute inset-0 h-full w-full" ref={groundRef} />
    <canvas aria-hidden="true" className="absolute inset-0 h-full w-full" ref={wordsRef} />
  </>;
}

const LABEL_TILE = { w: 264, h: 76 };
const LABEL_DESIGN = BADGE_DESIGNS.find(({ id }) => id === 'block')!;

/** The words on a badge of their own length, over the photo behind them. */
function LabelPicture({ backdrop, photo, standing: { origin, text } }: { backdrop: HTMLCanvasElement | null; photo: PhotoUnderText; standing: Standing }) {
  const pictureRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = pictureRef.current;
    const pen = canvas?.getContext('2d');
    if (!canvas || !pen || !backdrop) return;
    canvas.width = LABEL_TILE.w * 2;
    canvas.height = LABEL_TILE.h * 2;
    const w = backdrop.width, h = Math.min(backdrop.height, w * LABEL_TILE.h / LABEL_TILE.w);
    const middle = (origin.y + text.y + text.fontSize / 2) * backdrop.height / photo.height;
    pen.drawImage(backdrop, 0, Math.max(0, Math.min(backdrop.height - h, middle - h / 2)), w, h, 0, 0, canvas.width, canvas.height);
  }, [backdrop, origin, photo, text]);
  const badge = useMemo(() => {
    const words = { ...text, content: cutAtWord(ownBadgeWords(text), QUIET_LINE) };
    const design = badgeForWords(LABEL_DESIGN, words, { w: photo.width, h: photo.height })?.design ?? LABEL_DESIGN;
    const measure = Math.min(LABEL_TILE.h * 0.62 / design.h, LABEL_TILE.w * WORDS_SHARE / design.w);
    const { box } = seatBadge(design, LABEL_TILE, { corner: 'top-left' }, measure);
    const light = photo.judge?.({ x: 0, y: 0, w: photo.width, h: photo.height }, '#ffffff', '#161616')?.dark;
    return layOutBadge({ colors: light ? { fill: '#161616', ink: '#ffffff' } : { fill: '#ffffff', ink: '#161616' }, design, fontFamily: text.fontFamily, frame: LABEL_TILE, measure,
      place: { corner: 'top-left', slide: { x: (LABEL_TILE.w - box.w) / 2 - box.x, y: (LABEL_TILE.h - box.h) / 2 - box.y } }, under: null, words: words.content });
  }, [photo, text]);
  return <>
    <canvas aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" ref={pictureRef} />
    <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox={`0 0 ${LABEL_TILE.w.toString()} ${LABEL_TILE.h.toString()}`}><BadgeDrawing badge={badge} /></svg>
  </>;
}

function paintedBackdrop({ picture }: PhotoUnderText): HTMLCanvasElement | null {
  if (!picture) return null;
  const canvas = window.document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  const image = new ImageData(picture.width, picture.height);
  image.data.set(picture.data);
  canvas.getContext('2d')?.putImageData(image, 0, 0);
  return canvas;
}

/** Type styles as pictures: the person's own words in each, on their own photo. Resting on one shows it on the photo itself. */
export function TextStylePictures({ activeId, columns, custom, document, layer, onDelete, onLeave, onPick, shown, words }: {
  activeId?: string;
  columns: 2 | 3;
  custom: readonly TextStylePreset[];
  document: Document;
  /** The text layer the styles are for; null for text being placed or still to come. */
  layer: Layer | null;
  onDelete?: (id: string) => void;
  /** Called when something else opens in place of the styles. */
  onLeave?: () => void;
  onPick: (preset: TextStylePreset, photo: PhotoUnderText) => void;
  /** Which styles to show, when a search leaves some out. */
  shown?: ReadonlySet<string>;
  /** Stands in while there are no words yet. */
  words: string;
}) {
  const actions = useCanvasActions();
  const draft = useInlineTextStyle();
  const draftLayerId = useInlineTextScope()?.layerId;
  const editedId = draft ? draftLayerId ?? null : layer?.id ?? null;
  const readSource = actions?.smallPhotoSource;
  const [read, setRead] = useState(0);
  const photo = useMemo(() => photoUnderWords(document, editedId, readSource?.()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` asks again for a photo that was not on the graphics card yet
    [document, editedId, read, readSource]);
  useEffect(() => {
    if (photo.picture || read >= 4) return undefined;
    const timer = window.setTimeout(() => setRead((count) => count + 1), 150 * 2 ** read);
    return () => window.clearTimeout(timer);
  }, [photo, read]);
  const backdrop = useMemo(() => paintedBackdrop(photo), [photo]);
  const standing = useMemo((): Standing => {
    const placed = layer?.text && !draft ? layer : null;
    const text = draft ?? layer?.text ?? { ...createTextContent(document.width, document.height), content: '' };
    const size = placed && layerSourceSize(placed);
    const flat = placed && size && placed.rotation === 0 && placed.size.w === size.w;
    // A draft of a click-made layer counts from that layer's corner; text not placed yet, from the photo's.
    const holder = draft ? document.layers.find((candidate) => candidate.id === draftLayerId) : placed;
    return { layer: placed, origin: (flat || draft) && holder ? holder.offset : placed ? { x: placed.offset.x + placed.size.w / 2, y: placed.offset.y + placed.size.h / 2 } : { x: 0, y: 0 },
      text: { ...text, content: text.content.trim() || words } };
  }, [document, draft, draftLayerId, layer, words]);
  const preview = useStylePresetPreview<TextStylePreset>(
    (preset) => textStylePresetPreviewFrame(preset, photo),
    (preset) => actions?.previewInlineTextStyle?.(preset && { photo, preset }),
  );
  const locked = Boolean(layer && layerHasLockedAncestry(document, layer));
  const edited = document.layers.find(({ id }) => id === editedId);
  const canTakeLabel = !shown && !edited?.hasMask && !(edited && shapeWithWords(document, edited));
  const putOnLabel = () => {
    if (locked || actions?.finishInlineText?.() === false) return;
    preview.stop();
    onLeave?.();
    const text = activeLayerOf(useEditorStore.getState().document);
    const panel = useBadgePanelStore.getState();
    if (text?.text?.content.trim()) panel.openForText(text.id); else panel.setOpen(true);
  };
  const tile = (preset: TextStylePreset, saved: boolean) => {
    if (shown && !shown.has(preset.id)) return null;
    const active = preset.id === activeId;
    const button = (
      <button
        aria-disabled={locked || undefined}
        aria-label={textStylePresetButtonMeta(preset).ariaLabel}
        aria-pressed={activeId === undefined ? undefined : active}
        className={clsx('focus-ring mo-press block w-full min-w-0 rounded text-left', locked && 'cursor-not-allowed opacity-dim')}
        onClick={() => { if (locked) return; preview.stop(); onPick(preset, photo); }}
        type="button"
        {...preview.tileProps(preset)}
      >
        <span className={clsx('relative block overflow-hidden rounded bg-control-fill', columns === 3 ? 'h-[76px]' : 'h-[64px]')}>
          <StylePicture backdrop={backdrop} photo={photo} preset={preset} standing={standing} />
          {active ? <span aria-hidden="true" className="absolute inset-0 rounded ring-2 ring-inset ring-accent" /> : null}
        </span>
        <span className={clsx('block truncate px-0.5 pt-1 text-[11px] leading-4', active ? 'text-primary' : 'text-secondary group-hover/preset:text-primary')}>{preset.label}</span>
      </button>
    );
    return (
      <div className="group/preset relative min-w-0" data-type-preset-id={saved ? preset.id : undefined} key={preset.id}>
        {locked ? <Tooltip content={textPlacementCopy.unlockToStyle} side="bottom">{button}</Tooltip> : button}
        {saved && onDelete ? (
          <Tooltip content={COPY.remove(preset.label)} side="bottom">
            <button
              aria-label={COPY.remove(preset.label)}
              className="focus-ring absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-inner bg-elevated text-secondary opacity-0 transition-[color,opacity] duration-150 ease-pro hover:text-danger focus-visible:opacity-100 group-hover/preset:opacity-100 [@media(pointer:coarse)]:opacity-100"
              onClick={() => { preview.stop(); onDelete(preset.id); }}
              type="button"
            >
              <X aria-hidden="true" className="h-3 w-3" />
            </button>
          </Tooltip>
        ) : null}
      </div>
    );
  };
  return (
    <div aria-label={COPY.group} className={clsx('grid gap-x-1.5 gap-y-2', columns === 3 ? 'grid-cols-3' : 'grid-cols-2')} role="group">
      {custom.map((preset) => tile(preset, true))}
      {TEXT_STYLE_PRESETS.map((preset) => tile(preset, false))}
      {canTakeLabel ? (
        <Tooltip content={locked ? textPlacementCopy.unlockToStyle : COPY.labelHint} side="bottom">
          <button aria-disabled={locked || undefined} aria-label={COPY.label} className={clsx('group/preset focus-ring mo-press col-span-2 block min-w-0 rounded text-left', locked && 'cursor-not-allowed opacity-dim')}
            onClick={putOnLabel} type="button">
            <span className={clsx('relative block overflow-hidden rounded bg-control-fill', columns === 3 ? 'h-[76px]' : 'h-[64px]')}>
              <LabelPicture backdrop={backdrop} photo={photo} standing={standing} />
            </span>
            <span className="block truncate px-0.5 pt-1 text-[11px] leading-4 text-secondary group-hover/preset:text-primary">{COPY.label}</span>
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}
