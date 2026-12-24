import { useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { GHOST } from '@/ui/projects/projectButtonStyles';
import { FIRST_RUN_COPY } from './firstRunCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { openProjectHub } from '@/lib/shell/projectHub';
import { requestDropProject } from './hubDropProject';
import { existingSampleProject } from './hubSampleExisting';
import { SAMPLE_PRODUCT_FOLDER_NAME, SAMPLE_PRODUCT_SPECS, sampleProductAspect, type SampleProductKind } from './hubSampleProductSpecs';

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
      className="group focus-ring min-w-0 rounded-floating text-left focus-visible:!outline-offset-2 aria-disabled:opacity-dim data-[busy=true]:opacity-100"
      data-busy={busy ? 'true' : undefined} data-hub-card="" data-sample-tile={kind} tabIndex={0} type="button" {...button}>
      <span aria-hidden="true" className="block aspect-[8/5] w-full origin-center overflow-hidden rounded-floating transition-transform duration-[var(--mo-hover)] ease-pro group-hover:shadow-floating motion-safe:group-hover:-translate-y-1 motion-safe:group-active:translate-y-0 group-data-[busy=true]:duration-[var(--motion-slow)] group-data-[busy=true]:!translate-y-0 group-data-[busy=true]:scale-[1.06] group-data-[busy=true]:shadow-[0_0_0_2px_var(--accent)] motion-reduce:transform-none motion-reduce:transition-none">{picture}</span>
      <span className="mt-2.5 block px-1 text-[12px] text-secondary group-hover:text-primary group-data-[busy=true]:text-primary">{busy ? busyLabel : label}</span>
    </button>
  );
  return hint ? <Tooltip content={hint} side="bottom">{tile}</Tooltip> : tile;
}

/** Where each product's lid, label or ribbon sits, as top and bottom percentages of its height. */
const ACCENT_BAND: Readonly<Record<SampleProductKind, readonly [number, number]>> = {
  mug: [0, 8], bottle: [0, 14], box: [42, 54], jar: [0, 18], tube: [86, 100], can: [30, 70],
};

/**
 * The sample project: draws a few product photos on this device and hands them to the same
 * queue a dropped folder uses, so the sample project is an ordinary project in every way. A device
 * that already has it opens that one, so pressing the sample again never makes "Sample products (2)".
 */
export function useSampleProject({ beforeRequest, blocked = false, onBusyChange }: Omit<HubSampleProjectProps, 'variant'>) {
  const actions = useOptionalCanvasActions();
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const existingId = useLibraryStore(state => existingSampleProject(state.projects)?.id ?? null);
  const hint = existingId === null ? FIRST_RUN_COPY.trySamplesHint : FIRST_RUN_COPY.trySamplesOpenHint;
  const start = async () => {
    if (busyRef.current || blocked) return;
    if (existingId !== null) { openProjectHub({ section: 'projects', projectId: existingId }); return; }
    busyRef.current = true;
    setBusy(true);
    onBusyChange?.(true);
    try {
      const { createSampleProductFiles } = await import('./hubSampleProducts');
      // A project shows its newest photo first, so handing them over last to first makes the page match this tile.
      const files = (await createSampleProductFiles()).reverse();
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
  return { busy, hint, start };
}

/** The sample project as a picture tile or a small button. */
export function HubSampleProject({ variant = 'button', ...request }: HubSampleProjectProps) {
  const { busy, hint, start } = useSampleProject(request);
  if (variant === 'tile') {
    return (
      <HubSampleTile blocked={request.blocked} busy={busy} busyLabel={FIRST_RUN_COPY.trySamplesBusy} hint={hint}
        kind="project" label={FIRST_RUN_COPY.sampleProject}
        button={{ 'data-start-try-samples': 'true', onClick: () => void start() }}
        picture={(
          <span className="grid h-full w-full grid-cols-3 grid-rows-2 gap-0.5 bg-panel-raised">
            {SAMPLE_PRODUCT_SPECS.map(spec => (
              <span className="relative overflow-hidden" key={spec.file} style={{ background: spec.background }}>
                {/* The same place, size and shape as the photo it stands for, so the set looks as uneven as it is. */}
                <span className="absolute -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-sm" data-sample-product={spec.kind}
                  style={{ aspectRatio: sampleProductAspect(spec.kind), background: spec.color, height: `${spec.scale * 100}%`, left: `${spec.x * 100}%`, top: `${spec.y * 100}%` }}>
                  <span className="absolute inset-x-0" style={{ background: spec.accent, top: `${ACCENT_BAND[spec.kind][0]}%`, bottom: `${100 - ACCENT_BAND[spec.kind][1]}%` }} />
                </span>
              </span>
            ))}
          </span>
        )} />
    );
  }
  return (
    <Tooltip content={hint} side="bottom">
      <button aria-busy={busy || undefined} aria-label={FIRST_RUN_COPY.trySamples}
        className={GHOST}
        data-start-try-samples="true" onClick={() => void start()} type="button">
        <span>{busy ? FIRST_RUN_COPY.trySamplesBusy : FIRST_RUN_COPY.trySamples}</span>
      </button>
    </Tooltip>
  );
}
