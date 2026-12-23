import { useEffect, useMemo, useRef } from 'react';
import { selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import { openHubAskEntry } from '@/lib/shell/askEntryRouting';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { projectMethodReviewIsLive } from '@/ui/projects/projectMethodReviewModel';
import type { OpenProjectMethodsFlow } from '@/ui/projects/projectMethodsRequest';

/** The control to return to once what a seat opened is closed. Absent: whichever control has focus at the press. */
interface SeatOpener { readonly opener?: HTMLElement | null }

/**
 * The project page's named openings: the only way for a line, another surface or Ask to open something on the page.
 * What stands behind one can change without its callers. Each returns whether something opened; a seat with nothing
 * behind it yet, or a project whose page is not on screen, opens nothing.
 */
export interface PageSeats {
  /** The photos of one run that need the person, on `photoId`'s group when given. */
  readonly openReviewDesk: (at: { readonly jobId: string; readonly photoId?: string } & SeatOpener) => boolean;
  /** Results a command wrote to a folder. */
  readonly openRunFolder: (at?: SeatOpener) => boolean;
  /** An Ask set's results, large. Nothing stands behind it yet. */
  readonly openSetResults: (at: { readonly setId: string } & SeatOpener) => boolean;
  /** Ask beside the page with these photos chosen. Photos no longer here, or stored only elsewhere, are left out. */
  readonly askAbout: (photoIds: readonly string[]) => boolean;
  /** Choosing a look to run on just these photos. */
  readonly runLookOn: (at: { readonly photoIds: readonly string[] } & SeatOpener) => boolean;
}

const CLOSED: PageSeats = {
  openReviewDesk: () => false, openRunFolder: () => false, openSetResults: () => false, askAbout: () => false, runLookOn: () => false,
};
const seatsByProject = new Map<string, PageSeats>();

/** The seats of the project page on screen; for any other project, seats that open nothing. */
export const pageSeats = (projectId: string): PageSeats => seatsByProject.get(projectId) ?? CLOSED;

/** What the page itself does for a seat. */
export interface PageSeatsHost {
  /** Opens the Looks dialog afresh on this step; false when the page refused, having said why. */
  readonly openMethods: (flow: OpenProjectMethodsFlow) => boolean;
  readonly openRunFolder: () => void;
  readonly sayAskPhotosGone: () => void;
}

/**
 * Full Review shows a live run's progress, not its photos, so until the run ends the page's own lines show them: the
 * open line stays, or the first one opens.
 */
function openHeldOnPage(): boolean {
  const row = document.querySelector('[data-project-detail] [data-need-you-row]');
  const toggle = row?.querySelector<HTMLElement>('[data-need-you-toggle][aria-expanded="true"]') ?? row?.querySelector<HTMLElement>('[data-need-you-toggle]');
  // With one photo per reason there is no line to open: the photos already stand there, above their buttons.
  const target = toggle ?? row?.querySelector<HTMLElement>('[data-need-you-action]');
  if (!target) return false;
  if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
  target.scrollIntoView?.({ block: 'nearest' });
  target.focus({ preventScroll: true });
  return true;
}

function seatsFor(projectId: string, host: () => PageSeatsHost): PageSeats {
  const openMethods = (flow: OpenProjectMethodsFlow, opener: HTMLElement | null | undefined) => {
    if (opener !== undefined) rememberDialogOpener(opener);
    return host().openMethods(flow);
  };
  return {
    openReviewDesk: ({ jobId, photoId, opener }) => {
      if (!jobId) return false;
      const job = useAutomationJobsStore.getState().jobs.find(item => item.id === jobId);
      if (!photoId && job && projectMethodReviewIsLive(job) && openHeldOnPage()) return true;
      return openMethods({ reviewJobId: jobId, reviewSection: 'checks', ...(photoId ? { reviewPhotoId: photoId } : {}) }, opener);
    },
    openRunFolder: at => {
      if (at?.opener !== undefined) rememberDialogOpener(at.opener);
      host().openRunFolder();
      return true;
    },
    openSetResults: () => false,
    askAbout: photoIds => {
      const here = new Set(useLibraryStore.getState().projects.find(project => project.id === projectId)?.documents
        .filter(ref => ref.source.kind !== 'placeholder').map(ref => ref.id));
      const open = photoIds.filter(id => here.has(id));
      if (open.length === 0) { host().sayAskPhotosGone(); return false; }
      if (!openHubAskEntry(__AGENT_RUNS__, projectId)) return false;
      selectProjectReviewPhotos(projectId, open);
      return true;
    },
    runLookOn: ({ photoIds, opener }) => photoIds.length > 0 && openMethods({ reviewJobId: null, targetPhotoIds: photoIds }, opener),
  };
}

/** The page's side: its seats, open to others while the page is on screen. They run the page's newest handlers. */
export function usePageSeats(projectId: string, host: PageSeatsHost): PageSeats {
  const latest = useRef(host);
  latest.current = host;
  const seats = useMemo(() => seatsFor(projectId, () => latest.current), [projectId]);
  useEffect(() => {
    seatsByProject.set(projectId, seats);
    return () => { if (seatsByProject.get(projectId) === seats) seatsByProject.delete(projectId); };
  }, [projectId, seats]);
  return seats;
}
