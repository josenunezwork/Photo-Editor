import * as Popover from '@radix-ui/react-popover';
import { useEffect, useMemo, useState } from 'react';

import { formatBytes } from '@/lib/document/documentStats';
import { projectsInView } from '@/lib/library/projectLifecycle';
import { estimateBrowserStorage, LIBRARY_STORAGE_COPY, storageMeterMeta, type BrowserStorageEstimate } from '@/lib/library/storageUsage';
import type { LibraryProject } from '@/lib/library/types';
import { DeviceStorage } from '@/ui/icons/glyphs/extra-slim-hub';
import { Tooltip } from '@/ui/primitives';
import { BUTTON_GHOST, BUTTON_ICON, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { SAFETY_COPIES_COMMAND, showSafetyCopies } from '@/lib/shell/safetyCopiesOpen';
import { projectLocalStorageBytes } from '@/ui/projects/browserModel';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';
import { HUB_STORAGE_COPY as COPY } from './hubStorageCopy';

const LARGEST_SHOWN = 5;
const ROW = 'focus-ring mo-press flex min-h-7 w-full items-center justify-between gap-3 rounded-inner px-2 text-left text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover';

interface HubStorageButtonProps {
  readonly projects: readonly LibraryProject[];
  /** Asks the browser to keep the projects; null when it already does, or cannot be asked. */
  readonly onKeep: (() => void) | null;
  readonly onOpenProject: (projectId: string) => void;
  readonly onSortBySize: () => void;
  readonly onShowDeleted: () => void;
}

/** The drive icon in the Projects header: how much is used, which projects use it, and where to clear some. */
export function HubStorageButton(props: HubStorageButtonProps) {
  const [open, setOpen] = useState(false);
  const close = (then: () => void) => () => { setOpen(false); then(); };
  return <Popover.Root open={open} onOpenChange={setOpen}>
    {/* Silent while open, or the bubble covers the first line of the panel. */}
    <Tooltip content={open ? null : COPY.open} side="bottom">
      <Popover.Trigger asChild>
        <button aria-label={COPY.open} className={BUTTON_ICON} data-hub-storage-open="true" type="button">
          <DeviceStorage className="h-4 w-4" />
        </button>
      </Popover.Trigger>
    </Tooltip>
    <Popover.Portal>
      <Popover.Content align="end" aria-label={COPY.open} collisionPadding={8} data-hub-storage="true" sideOffset={6}
        className="z-dialog max-h-[var(--radix-popover-content-available-height)] w-[288px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-floating border border-hairline bg-elevated p-1 text-[12px] text-primary shadow-floating">
        <StorageDetails {...props} onKeep={props.onKeep && close(props.onKeep)} onSortBySize={close(props.onSortBySize)}
          onShowDeleted={close(props.onShowDeleted)} />
        <div className="border-t border-hairline p-1"><button className={ROW} data-safety-copies-open="true" onClick={close(() => showSafetyCopies('folder'))} type="button">{SAFETY_COPIES_COMMAND}</button></div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function StorageDetails({ projects, onKeep, onOpenProject, onSortBySize, onShowDeleted }: HubStorageButtonProps) {
  // Undefined until the browser answers, null when it cannot say.
  const [estimate, setEstimate] = useState<BrowserStorageEstimate | null>();
  useEffect(() => {
    let live = true;
    void estimateBrowserStorage({ fresh: true }).then(value => { if (live) setEstimate(value && value.quotaBytes > 0 ? value : null); });
    return () => { live = false; };
  }, []);
  const { largest, measured, unmeasured, deleted } = useMemo(() => {
    const sized = projects.filter(project => project.deletedAt === undefined && project.documents.length > 0)
      .map(project => ({ project, bytes: projectLocalStorageBytes(project) }));
    const known = sized.filter((entry): entry is { project: LibraryProject; bytes: number } => entry.bytes !== null)
      .sort((a, b) => b.bytes - a.bytes);
    return { largest: known.slice(0, LARGEST_SHOWN), measured: known.length, unmeasured: sized.length - known.length,
      deleted: projectsInView(projects, 'deleted').length };
  }, [projects]);
  const meter = estimate ? storageMeterMeta(estimate.usageBytes, estimate.quotaBytes) : null;

  return <>
    <div className="px-2 pb-2 pt-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium">{LIBRARY_STORAGE_COPY.used}</span>
        <span className="tabular-nums text-secondary" data-hub-storage-used="true">{meter ? LIBRARY_STORAGE_COPY.usage(meter.usageLabel, meter.quotaLabel) : null}</span>
      </div>
      {estimate === null ? <p className="mt-1 text-[11px] text-secondary">{COPY.unavailable}</p> : <>
        <div aria-hidden="true" className="mt-1.5 h-1 overflow-hidden rounded-full bg-control-track"><ProgressFill percent={meter?.percent ?? 0} tone="bg-secondary" /></div>
        {/* The line keeps its height while the browser answers. */}
        <p className="mt-1.5 min-h-4 text-[11px] leading-4 tabular-nums text-secondary">
          {estimate ? COPY.available(formatBytes(Math.max(0, estimate.quotaBytes - estimate.usageBytes))) : null}</p>
      </>}
      <p className="mt-0.5 text-[11px] leading-4 text-muted">{LIBRARY_STORAGE_COPY.usedDescription}</p>
    </div>
    {largest.length > 0 || unmeasured > 0 ? <section aria-label={COPY.largest} className="border-t border-hairline py-1">
      <h3 className={`px-2 py-1 ${DIALOG_SECTION_LABEL_CLASS}`}>{COPY.largest}</h3>
      {largest.map(({ project, bytes }) => <button aria-label={COPY.openProject(project.name, formatBytes(bytes))} className={ROW} data-hub-storage-project={project.id}
        key={project.id} onClick={() => onOpenProject(project.id)} type="button">
        <span className="min-w-0 truncate" title={project.name}>{project.name}</span>
        <span className="shrink-0 tabular-nums text-secondary">{formatBytes(bytes)}</span>
      </button>)}
      {unmeasured > 0 ? <p className="px-2 py-1 text-[11px] text-muted">{COPY.unmeasured(unmeasured)}</p> : null}
    </section> : null}
    {measured > LARGEST_SHOWN || deleted > 0 ? <div className="flex flex-wrap gap-1 border-t border-hairline p-1">
      {measured > LARGEST_SHOWN ? <button className={BUTTON_GHOST} onClick={onSortBySize} type="button">{COPY.showAll}</button> : null}
      {deleted > 0 ? <button className={BUTTON_GHOST} data-hub-storage-deleted="true" onClick={onShowDeleted} type="button">
        {PROJECT_LIFECYCLE_COPY.deleted} <span className="tabular-nums text-secondary">{deleted}</span></button> : null}
    </div> : null}
    {onKeep ? <div className="border-t border-hairline px-2 pb-1.5 pt-2">
      <p className="mb-2 text-[11px] leading-4 text-secondary">{LIBRARY_STORAGE_COPY.keepDescription}</p>
      <button className={BUTTON_SECONDARY} data-project-keep-on-device="true" onClick={onKeep} type="button">{LIBRARY_STORAGE_COPY.keepLabel}</button>
    </div> : null}
  </>;
}
