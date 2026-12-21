import { useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Sparkles } from 'lucide-react';

import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { requestDropProject } from './hubDropProject';
import { SAMPLE_PRODUCT_FOLDER_NAME, SAMPLE_PRODUCT_SPECS, createSampleProductFiles } from './hubSampleProducts';

export interface HubSampleProjectProps {
  /** Runs just before the request, to show Projects where the drop queue makes the project. */
  beforeRequest: () => void;
  /** `tile` is the picture tile in Start's sample row; the default is the small button. */
  variant?: 'button' | 'tile';
  /** Another sample is opening: the control stays focusable but does nothing. */
  blocked?: boolean;
  /** Told on the click itself, and again when the request has been handed over or has failed. */
  onBusyChange?: (busy: boolean) => void;
}

export interface HubSampleTileProps {
  kind: 'photo' | 'project';
  label: string;
  busyLabel: string;
  /** From the click until the next screen takes over. */
  busy: boolean;
  /** Focusable, but a click does nothing: the other sample is opening, or the editor is not ready. */
  blocked?: boolean;
  hint?: string;
  picture: ReactNode;
  button?: ButtonHTMLAttributes<HTMLButtonElement> & Record<`data-${string}`, string | undefined>;
}

/**
 * One picture tile in Start's sample row. The click is answered on the tile itself: the frame is
 * marked and the label changes at once, and the picture grows slowly while the next screen loads.
 * With reduced motion only the instant change shows.
 */
export function HubSampleTile({ kind, label, busyLabel, busy, blocked = false, hint, picture, button }: HubSampleTileProps) {
  const tile = (
    <button aria-busy={busy || undefined} aria-disabled={busy || blocked} aria-label={label}
      className="group focus-ring min-w-0 rounded text-left aria-disabled:opacity-50 data-[busy=true]:opacity-100"
      data-busy={busy ? 'true' : undefined} data-sample-tile={kind} type="button" {...button}>
      <span aria-hidden="true" className="block aspect-[8/5] w-full origin-center overflow-hidden rounded border-2 border-transparent transition-[filter,transform,border-color] duration-[var(--motion-slow)] ease-pro group-hover:brightness-[1.04] group-data-[busy=true]:scale-[1.06] group-data-[busy=true]:border-accent motion-reduce:transform-none motion-reduce:transition-none">{picture}</span>
      <span className="mt-2 block text-[12px] text-secondary group-hover:text-primary group-data-[busy=true]:text-primary">{busy ? busyLabel : label}</span>
    </button>
  );
  return hint ? <Tooltip content={hint} side="bottom">{tile}</Tooltip> : tile;
}

/**
 * The sample project: draws a few product photos on this device and hands them to the same
 * queue a dropped folder uses, so the sample project is an ordinary project in every way.
 */
export function HubSampleProject({ beforeRequest, variant = 'button', blocked = false, onBusyChange }: HubSampleProjectProps) {
  const actions = useOptionalCanvasActions();
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    if (busyRef.current || blocked) return;
    busyRef.current = true;
    setBusy(true);
    onBusyChange?.(true);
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
      onBusyChange?.(false);
    }
  };
  if (variant === 'tile') {
    return (
      <HubSampleTile blocked={blocked} busy={busy} busyLabel={FIRST_RUN_COPY.trySamplesBusy} hint={FIRST_RUN_COPY.trySamplesHint}
        kind="project" label={FIRST_RUN_COPY.sampleProject}
        button={{ 'data-start-try-samples': 'true', onClick: () => void start() }}
        picture={(
          <span className="grid h-full w-full grid-cols-3 grid-rows-2 gap-0.5 bg-panel-raised">
            {SAMPLE_PRODUCT_SPECS.map(spec => (
              <span className="grid place-items-center" key={spec.file} style={{ background: spec.background }}>
                <span className="h-1/2 w-1/3 rounded" style={{ background: spec.color }} />
              </span>
            ))}
          </span>
        )} />
    );
  }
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
