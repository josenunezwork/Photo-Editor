import { useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';

import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { requestDropProject } from './hubDropProject';
import { SAMPLE_PRODUCT_FOLDER_NAME, createSampleProductFiles } from './hubSampleProducts';

export interface HubSampleProjectProps {
  /** Runs just before the request, to show Projects where the drop queue makes the project. */
  beforeRequest: () => void;
}

/**
 * "Try with Sample Photos": draws a few product photos on this device and hands them to the same
 * queue a dropped folder uses, so the sample project is an ordinary project in every way.
 */
export function HubSampleProject({ beforeRequest }: HubSampleProjectProps) {
  const actions = useOptionalCanvasActions();
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const files = await createSampleProductFiles();
      beforeRequest();
      requestDropProject({
        files,
        handles: files.map(() => null),
        folderName: SAMPLE_PRODUCT_FOLDER_NAME,
        openInTabs: () => { void actions?.openFileList(files, {}); },
      });
    } catch {
      actions?.showToast(FIRST_RUN_COPY.trySamplesFailed, 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  return (
    <Tooltip content={FIRST_RUN_COPY.trySamplesHint} side="bottom">
      <button aria-busy={busy || undefined} aria-label={FIRST_RUN_COPY.trySamples}
        className="focus-ring inline-flex h-7 items-center gap-2 rounded bg-[var(--control-fill)] px-3 text-[13px] font-medium text-primary transition-colors hover:bg-[var(--control-hover)] [@media(pointer:coarse)]:h-11"
        data-start-try-samples="true" onClick={() => void start()} type="button">
        <Sparkles aria-hidden="true" className="h-4 w-4 text-accent" /><span>{busy ? FIRST_RUN_COPY.trySamplesBusy : FIRST_RUN_COPY.trySamples}</span>
      </button>
    </Tooltip>
  );
}
