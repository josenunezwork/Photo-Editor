import { memo, useLayoutEffect, useMemo, useRef } from 'react';

import type { WordsArrangement } from '@/lib/text/wordsOnPhoto/arrangements';
import { setWords, type WordsOnPhoto, type WordsPlace } from '@/lib/text/wordsOnPhoto/setWords';
import type { CutoutGround } from '@/lib/text/wordsOnPhoto/wordsInk';
import type { ScopeSourceData } from '@/state/layerResourceBridge';
import { Tooltip } from '@/ui/primitives';
import { choiceCard } from '@/ui/primitives/choiceCard';

import { WordsDrawing } from './WordsDrawing';

interface PictureSize { readonly height: number; readonly width: number }

function canvasOf(width: number, height: number, paint: (context: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context) paint(context);
  return canvas;
}

/** The photo at the size of the tiles, once for all of them. By halves: shrunk in one step, words already on it break into dots. */
export function photoForTiles({ data, height, width }: ScopeSourceData, size: PictureSize): HTMLCanvasElement {
  const shrunk = (photo: HTMLCanvasElement, wide: number, tall: number) => canvasOf(wide, tall, (context) => context.drawImage(photo, 0, 0, wide, tall));
  const wide = Math.round(size.width * window.devicePixelRatio), tall = Math.round(size.height * window.devicePixelRatio);
  let photo = canvasOf(width, height, (context) => context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0));
  while (photo.width > wide * 2) photo = shrunk(photo, Math.ceil(photo.width / 2), Math.ceil(photo.height / 2));
  return shrunk(photo, wide, tall);
}

function TilePhoto({ photo }: { readonly photo: HTMLCanvasElement }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => { canvasRef.current?.getContext('2d')?.drawImage(photo, 0, 0); }, [photo]);
  return <canvas className="block h-full w-full" height={photo.height} ref={canvasRef} width={photo.width} />;
}

/** One arrangement with the person's own words on their own photo. */
export const WordsTile = memo(function WordsTile({ arrangement, color, cutoutGround, isChosen, keepClearOfFaces, onChoose, photo, place, scale, size, words }: Readonly<{
  arrangement: WordsArrangement;
  color: string | null;
  cutoutGround: CutoutGround;
  isChosen: boolean;
  keepClearOfFaces: boolean;
  onChoose: (arrangement: WordsArrangement) => void;
  photo: HTMLCanvasElement | null;
  place: WordsPlace | null;
  /** In percent of the arrangement's own size. */
  scale: number;
  size: PictureSize;
  words: WordsOnPhoto | null;
}>) {
  const set = useMemo(() => (words && place ? setWords(arrangement, words, place, scale / 100, color, cutoutGround, keepClearOfFaces) : null), [arrangement, color, cutoutGround, keepClearOfFaces, place, scale, words]);
  const backdrop = set?.isSeeThrough || words?.calm?.isCutout ? (cutoutGround === 'dark' ? 'var(--brush-ground-dark)' : 'var(--brush-ground-light)') : undefined;
  return (
    <Tooltip content={arrangement.name} detail={set?.typefaces.join(', ')} side="left">
      <button
        aria-label={arrangement.name}
        aria-pressed={isChosen}
        className={'flex justify-center rounded-floating p-1 ' + choiceCard(isChosen)}
        data-dialog-choice=""
        onClick={() => onChoose(arrangement)}
        type="button"
      >
        <span aria-hidden="true" className={`relative block overflow-hidden rounded-inner ${photo ? '' : 'bg-control-fill-hover'}`} style={{ background: backdrop, height: size.height, width: size.width }}>
          {photo ? <TilePhoto photo={photo} /> : null}
          {set && words ? <WordsDrawing parts={set.parts} scale={size.width / words.photo.width} /> : null}
        </span>
      </button>
    </Tooltip>
  );
});
