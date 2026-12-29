import { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { useEditorStore } from '@/state/editorStore';
import { setAskAreaLitThing, type AskAreaThing } from './area/askAreaThings';

const THING_NUMBERS_COPY = {
  group: 'Things in the photo. Press a number to choose one.',
  number: (at: number, name: string) => `Number ${at.toString()}, ${name}`,
};

/** The numbers on the photo's things, for the keyboard and for programs. `rest`: what is outlined while no number is pointed at. */
export function AskThingNumbers({ list, rest = null, onPick }: { readonly list: readonly AskAreaThing[]; readonly rest?: AskAreaThing | null; readonly onPick: (thing: AskAreaThing) => void }) {
  const viewport = useEditorStore(state => state.viewport), photo = useEditorStore(state => state.document), host = document.getElementById('canvas-workspace');
  useEffect(() => () => setAskAreaLitThing(null), []);
  if (!host || !photo) return null;
  return createPortal(<div role="group" aria-label={THING_NUMBERS_COPY.group} data-ask-tap-numbers="true" className="pointer-events-none absolute inset-0 z-[8] overflow-clip">
    {list.slice(0, 9).map((thing, at) => <button key={thing.id} type="button" data-ask-number={at + 1} data-automation-workspace-host="true" data-ask-document-shortcuts="true" aria-label={THING_NUMBERS_COPY.number(at + 1, thing.name)}
      className="numeric pointer-events-auto absolute grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full border text-[12px] font-semibold leading-none outline-none focus-visible:shadow-[0_0_0_2px_var(--door)]"
      style={{ left: viewport.panX + thing.x * photo.width * viewport.zoom, top: viewport.panY + thing.y * photo.height * viewport.zoom, background: 'black', color: 'var(--canvas-ink)', borderColor: 'var(--canvas-ink)' }}
      onPointerEnter={() => setAskAreaLitThing(thing)} onPointerLeave={() => setAskAreaLitThing(rest)} onFocus={() => setAskAreaLitThing(thing)} onBlur={() => setAskAreaLitThing(rest)}
      onClick={() => onPick(thing)}>{at + 1}</button>)}
  </div>, host);
}
