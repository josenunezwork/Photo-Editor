import { useRef, useState } from 'react';

import {
  clearHubOpenTransitionFrame,
  setHubOpenTransitionFrame,
  warmEditorEntry,
} from '@/lib/shell/hubOpenTransition';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import citrusUrl from './sample-citrus.jpg';
import hillsUrl from './sample-hills.jpg';
import { START_SECTION_COPY } from './startSectionCopy';

const SAMPLES = [
  { name: START_SECTION_COPY.sampleCitrus, url: citrusUrl, file: 'Citrus still life.jpg' },
  { name: START_SECTION_COPY.sampleLandscape, url: hillsUrl, file: 'Evening hills.jpg' },
];

/** Small, locally authored scenes warm on pointer intent and open only after a click. */
export function HubSamplePhotos() {
  const actions = useOptionalCanvasActions();
  const opening = useRef(false);
  const preparedSamples = useRef(new Map<string, Promise<File>>());
  const [busy, setBusy] = useState(false);
  const prepareSample = (sample: typeof SAMPLES[number]): Promise<File> => {
    warmEditorEntry();
    const existing = preparedSamples.current.get(sample.file);
    if (existing) return existing;
    const pending = (async () => {
      const response = await fetch(sample.url);
      if (!response.ok) throw new Error('Sample unavailable');
      const file = new File([await response.blob()], sample.file, { type: 'image/jpeg' });
      const { warmImageOpen } = await import('@/lib/image/open');
      warmImageOpen(file);
      return file;
    })();
    preparedSamples.current.set(sample.file, pending);
    void pending.catch(() => {
      if (preparedSamples.current.get(sample.file) === pending) {
        preparedSamples.current.delete(sample.file);
      }
    });
    return pending;
  };
  const openSample = async (sample: typeof SAMPLES[number], button: HTMLButtonElement) => {
    if (!actions || opening.current) return;
    opening.current = true;
    setBusy(true);
    try {
      const file = await prepareSample(sample);
      setHubOpenTransitionFrame({ src: sample.url, width: 640, height: 400 });
      const result = await actions.openFileByMode(file, 'open');
      if (result && !result.opened) clearHubOpenTransitionFrame();
    } catch {
      clearHubOpenTransitionFrame();
      actions.showToast(START_SECTION_COPY.sampleFailure, 'error');
    } finally {
      opening.current = false;
      setBusy(false);
      // A failed open leaves the person on the Hub: keep the keyboard on the sample they chose.
      const focused = document.activeElement;
      if (button.isConnected && (focused === null || focused === document.body)) button.focus();
    }
  };
  return (
    <section aria-label={START_SECTION_COPY.sampleHeading} className="mt-4">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[13px] font-medium text-primary">{START_SECTION_COPY.sampleHeading}</h3>
        <p className="text-[12px] text-muted">{START_SECTION_COPY.sampleDescription}</p>
      </div>
      <div className="grid max-w-[480px] grid-cols-2 gap-5">
        {SAMPLES.map(sample => <button aria-label={START_SECTION_COPY.sampleOpen(sample.name)} className="group focus-ring min-w-0 rounded text-left aria-disabled:opacity-50" aria-disabled={busy || !actions} key={sample.file} onClick={(event) => void openSample(sample, event.currentTarget)} onFocus={() => void prepareSample(sample)} onPointerDown={() => void prepareSample(sample)} onPointerEnter={() => void prepareSample(sample)} type="button">
          <img alt="" className="aspect-[8/5] w-full rounded object-cover transition-[filter] group-hover:brightness-110" draggable={false} height={400} src={sample.url} width={640} />
          <span className="mt-2 block text-[12px] text-secondary group-hover:text-primary">{sample.name}</span>
        </button>)}
      </div>
      <p aria-label={START_SECTION_COPY.sampleHeading} aria-live="polite" className="sr-only" role="status">{busy ? START_SECTION_COPY.sampleLoading : ''}</p>
    </section>
  );
}
