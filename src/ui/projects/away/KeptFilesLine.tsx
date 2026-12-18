import { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import type { LibraryProject } from '@/lib/library/types';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { BAND_LINE, GHOST, RESERVE_LABEL, SECONDARY } from '@/ui/projects/projectButtonStyles';
import {
  KEPT_FILES_WAIT_MS,
  keptFilesState,
  readKeptFilesRaw,
  savedFor,
  subscribeKeptFiles,
  type KeptFilesFolder,
} from './keptFiles';
import { KEPT_FILES_COPY as COPY } from './keptFilesCopy';

export interface KeptFilesLineProps {
  readonly project: Pick<LibraryProject, 'id'>;
  readonly folder: KeptFilesFolder | null;
  /** The photos of the last Keep. */
  readonly keptIds: readonly string[];
  /** The photos of the last Undo; empty once a later Keep happens. */
  readonly undoneIds: readonly string[];
  /** Whether the last Keep was Keep and Save. */
  readonly saving: boolean;
  /** Asks the folder to write what it could not. */
  readonly onRetry: () => void;
  /** The page's own Undo for the Keep, when this line stands in for its Keep line. */
  readonly onUndo?: () => void;
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const firstFolder = (path: string) => path.slice(0, Math.max(0, path.indexOf('/')));

/**
 * One line under the band about the files a watched folder saved for the last Keep, or, after its Undo, the
 * files that are still in the output folder. Undo never deletes them, so the line says they are there.
 */
export function KeptFilesLine({ project, folder, keptIds, undoneIds, saving, onRetry, onUndo }: KeptFilesLineProps) {
  const listId = useId();
  const raw = useSyncExternalStore(subscribeKeptFiles, () => readKeptFilesRaw(project.id), () => null);
  const asked = useMemo(() => [...new Set([...keptIds, ...undoneIds])], [keptIds, undoneIds]);
  // `raw` changes whenever a file is reported; it is the snapshot the list is read from.
  const saved = useMemo(() => (raw === null ? [] : savedFor(project.id, asked)), [raw, project.id, asked]);
  const done = useMemo(() => new Set(saved.map(file => file.documentId)), [saved]);
  const keptKey = keptIds.join('\u0000');
  const waitingOn = saving && undoneIds.length === 0 && keptIds.some(id => !done.has(id));
  const [waited, setWaited] = useState(false);
  const [open, setOpen] = useState(false);

  // The quiet wait restarts with each file reported, so a long Keep is not called short while it is still writing.
  useEffect(() => {
    setWaited(false);
    if (!waitingOn) return undefined;
    const timer = setTimeout(() => setWaited(true), KEPT_FILES_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waitingOn, done.size, keptKey]);

  const state = keptFilesState({ keptIds, undoneIds, saved, saving, waited });
  if (!state) return null;
  const byId = new Map(saved.map(file => [file.documentId, file]));
  const shown = (state.kind === 'still-there' ? undoneIds : keptIds).flatMap(id => byId.get(id) ?? []);
  const outputName = folder?.output ?? firstFolder(shown[0]?.output ?? '');
  const reveal = getPlatformHost().folders?.reveal;
  const grantId = folder?.grantId;
  const text = state.kind === 'saved' ? COPY.saved(state.count, outputName)
    : state.kind === 'partly-saved' ? COPY.partlySaved(state.done, state.count, outputName)
      : COPY.stillThere(state.count, outputName);

  const canReveal = Boolean(reveal && grantId && shown[0]);
  const canUndo = state.kind === 'saved' && Boolean(onUndo);
  const hasControls = state.kind === 'partly-saved' || shown.length > 0 || canReveal || canUndo;

  // The line is first drawn only after the quiet wait or the last file, so it arrives rather than appears.
  return (
    <div className="mo-reveal flex flex-col gap-1 text-[12px] text-secondary">
      <div className={`${BAND_LINE} flex-wrap gap-y-1`}>
        <p aria-live="polite" className="min-w-0">{text}</p>
        {/* By weight: the one thing left to do leads; Undo, which takes the Keep back, sits last. */}
        {hasControls && <span className="ml-auto flex shrink-0 items-center gap-1">
          {state.kind === 'partly-saved' && <button className={SECONDARY} onClick={onRetry} type="button">{COPY.tryAgain}</button>}
          {shown.length > 0 && (
            <button aria-controls={open ? listId : undefined} aria-expanded={open} className={GHOST} onClick={() => setOpen(value => !value)} type="button">
              <span className={RESERVE_LABEL} data-reserve={COPY.show}>{open ? COPY.hide : COPY.show}</span>
            </button>
          )}
          {reveal && grantId && shown[0] && (
            <button className={GHOST} type="button"
              onClick={() => { void reveal({ grantId, path: shown[0]!.output }).catch(() => undefined); }}>
              {COPY.showInFinder}
            </button>
          )}
          {state.kind === 'saved' && onUndo && <button className={GHOST} onClick={onUndo} type="button">{COPY.undo}</button>}
        </span>}
      </div>
      {open && (
        <ul aria-label={COPY.filesIn(outputName)} className="mo-reveal max-h-40 overflow-y-auto rounded bg-control-fill px-3 py-2 text-primary" id={listId}>
          {shown.map(file => <li className="truncate" key={file.documentId}>{baseName(file.output)}</li>)}
        </ul>
      )}
    </div>
  );
}
