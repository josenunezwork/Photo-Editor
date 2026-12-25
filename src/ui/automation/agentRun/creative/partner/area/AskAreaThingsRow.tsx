import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import { nextGridIndex } from '@/lib/shell/gridRoving';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ASK_AREA_LIVE_COPY } from './askAreaLiveCopy';
import { clearAskMarkedArea, useActiveAskArea } from './askAreaState';
import { askAreaThingsInMark, markAskAreaThing, setAskAreaLitThing, useAskAreaLitThing, useAskAreaThings, useAskAreaThingsExpected, type AskAreaThing } from './askAreaThings';

const NONE: ReadonlySet<AskAreaThing> = new Set();
/** As many places as the finder's look gives things (photoThings.ts), so the row's height never depends on the photo. */
const COLUMNS = 8;
const ROW = 'grid max-w-[22.5rem] grid-cols-8 gap-1 [[data-ask-area-bar]+&]:mt-1.5';

/**
 * The photo's things as a row of little cut-outs above the words: one tap marks the thing on the photo, Shift adds
 * another, a tap on a marked one takes it away. Pointing at a cut-out lights the thing on the photo, and pointing at
 * the thing on the photo lights its cut-out. Nothing shows until the finder on this device has looked
 * (useAskAreaThingsLook.ts), and nothing while a draft covers the photo.
 */
export function AskAreaThingsRow({ disabled = false }: { readonly disabled?: boolean }) {
  const openDocument = useDocumentExceptEffectPreview();
  const area = useActiveAskArea(openDocument);
  const things = useAskAreaThings(openDocument);
  const expected = useAskAreaThingsExpected(openDocument);
  const lit = useAskAreaLitThing();
  const draftShowing = useCanvasDraftPresent();
  const mask = area.source === 'ask' ? area.featheredMask : null;
  const marked = useMemo(() => (things && mask ? askAreaThingsInMark(things, mask) : NONE), [mask, things]);
  const [stop, setStop] = useState(0);
  const row = useRef<HTMLDivElement>(null);
  // A cut-out that goes away under the pointer never sends its leave.
  useEffect(() => () => setAskAreaLitThing(null), []);
  if (!openDocument || draftShowing) return null;
  if (!things) {
    return expected ? <div data-ask-area-things="coming" aria-hidden="true" className={`${ROW} animate-fade-in motion-reduce:animate-none`}>
      {Array.from({ length: COLUMNS }, (_, index) => <span key={index} className="aspect-square rounded bg-button-fill opacity-60" />)}
    </div> : null;
  }
  if (things.list.length === 0) return null;

  const choose = (thing: AskAreaThing, add: boolean) => {
    if (disabled) return;
    if (!marked.has(thing)) markAskAreaThing(thing, add ? 'add' : 'replace');
    else if (marked.size > 1) markAskAreaThing(thing, 'remove');
    else clearAskMarkedArea(openDocument);
  };
  const tabStop = Math.min(stop, things.list.length - 1);

  return (
    <div
      ref={row}
      role="toolbar"
      aria-label={ASK_AREA_LIVE_COPY.things}
      data-ask-area-things="true"
      className={`${ROW} animate-fade-in motion-reduce:animate-none`}
      onKeyDown={(event) => {
        const next = nextGridIndex(event.key, tabStop, things.list.length, things.list.length);
        if (next === null || event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        setStop(next);
        row.current?.querySelectorAll<HTMLElement>('button')[next]?.focus();
      }}
    >
      {things.list.map((thing, index) => {
        const on = marked.has(thing);
        return (
          <Tooltip key={thing.id} content={on ? ASK_AREA_LIVE_COPY.thingMarkedTooltip : ASK_AREA_LIVE_COPY.thingTooltip} side="top">
            <button
              type="button"
              data-ask-area-thing={thing.id}
              data-ask-area-thing-lit={lit === thing ? 'true' : undefined}
              aria-label={thing.name}
              aria-pressed={on}
              aria-disabled={disabled || undefined}
              tabIndex={index === tabStop ? 0 : -1}
              className={`btn focus-ring ask-focus-ring mo-press aspect-square min-w-0 rounded border p-0.5 transition-colors duration-150 ease-pro ${
                on ? 'border-ask bg-ask-muted' : `bg-button-fill hover:border-strong ${lit === thing ? 'border-strong' : 'border-transparent'}`}`}
              onPointerEnter={() => setAskAreaLitThing(thing)}
              onPointerLeave={() => setAskAreaLitThing(null)}
              onFocus={() => { setStop(index); setAskAreaLitThing(thing); }}
              onBlur={() => setAskAreaLitThing(null)}
              onClick={(event) => choose(thing, event.shiftKey)}
            >
              <CutOut picture={thing.picture} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** The thing on nothing, with a hairline of light round it so a dark coat still stands out on a dark panel. */
function CutOut({ picture }: { readonly picture: AskAreaThing['picture'] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (context) context.putImageData(new ImageData(picture.rgba as Uint8ClampedArray<ArrayBuffer>, picture.size, picture.size), 0, 0);
  }, [picture]);
  return (
    <canvas ref={canvas} width={picture.size} height={picture.size} aria-hidden="true"
      className="pointer-events-none block h-full w-full" style={{ filter: 'drop-shadow(0 0 1px var(--text-primary))' }} />
  );
}
