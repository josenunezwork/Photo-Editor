import { useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore, type SingleMarkResult } from '@/state/libraryStore';
import { useProjectChanges } from '@/state/projectChangeOrder';
import { documentFlag, documentRating } from './browserModel';
import { cycleDocumentFlag, nextRatingForStarClick } from './detailModel';
import type { ProjectPhotoQuery } from './projectPhotoQueryModel';
import {
  captureProjectTileCullTarget, classifyProjectTileCullResult, projectTileCullNeighbor, projectTileCullViewKey,
  type ProjectTileCullEdit, type ProjectTileCullOutcome,
} from './projectTileCullModel';
import { lastProjectTileSpot, projectSpotNeighbour, projectTileTarget, type ProjectTileSpot } from './projectTileSpot';

interface Reservation { current: () => boolean; finish: () => void; }
interface Ports {
  projectId: string;
  shown: readonly LibraryDocumentRef[];
  query: ProjectPhotoQuery;
  sort: string;
  reset: number;
  modal: boolean;
  busy: boolean;
  reserve: () => Reservation | null;
  isCurrentView: () => boolean;
  filterRef: RefObject<HTMLInputElement>;
}
interface Attempt {
  active: boolean;
  pending: boolean;
  focus: boolean;
  viewKey: string;
  view: () => boolean;
  reservation: Reservation | null;
  origin: WeakRef<HTMLButtonElement>;
  filter: WeakRef<HTMLInputElement> | null;
  selector: string;
  /** The copy of the photo the edit started from; By Product draws some photos twice. */
  spot: ProjectTileSpot | null;
  outcome: ProjectTileCullOutcome;
  change: ProjectChange | null;
  removeFocus: () => void;
  dispose: () => void;
}

function modalShown(): boolean {
  return document.querySelector('[role="dialog"]:not([data-project-doc-details]):not([data-state="closed"]):not([hidden]), [role="alertdialog"]:not([data-state="closed"]):not([hidden])') !== null;
}

function tileControl(pane: HTMLElement, id: string, selector: string, spot: ProjectTileSpot | null): HTMLButtonElement | null {
  const details = [...pane.querySelectorAll<HTMLElement>('[data-project-doc-details]')].find(content => content.dataset.projectDocDetails === id);
  const target = (spot ? projectTileTarget(pane, id, spot.region) : null) ?? projectTileTarget(pane, id);
  return details?.querySelector<HTMLButtonElement>(selector)
    ?? target?.closest('[data-project-doc-tile]')?.querySelector<HTMLButtonElement>(selector) ?? target;
}

function revealInPane(pane: HTMLElement, control: HTMLElement): void {
  const bounds = pane.getBoundingClientRect();
  const tile = control.closest('[data-project-doc-tile]') ?? control;
  const destination = tile.getBoundingClientRect();
  if (destination.top < bounds.top) pane.scrollTop += destination.top - bounds.top;
  else if (destination.bottom > bounds.bottom) pane.scrollTop += destination.bottom - bounds.bottom;
}

/** The selection reservation owns native work; this satellite owns only its result and guarded focus. */
export function useProjectTileCullWorkflow(bindings: Ports) {
  const ports = useRef<Ports | null>(bindings);
  const owner = useRef<Attempt | null>(null);
  const mounted = useRef(false);
  const paneRef = useRef<HTMLDivElement>(null);
  const [outcome, setOutcome] = useState<ProjectTileCullOutcome | null>(null);
  const changes = useProjectChanges(bindings.projectId);

  const retire = (attempt: Attempt) => {
    attempt.active = false;
    attempt.focus = false;
    attempt.dispose();
    if (owner.current === attempt) {
      owner.current = null;
      if (mounted.current) setOutcome(null);
    }
  };

  useLayoutEffect(() => {
    mounted.current = true;
    setOutcome(null);
    return () => {
      mounted.current = false;
      const attempt = owner.current;
      if (attempt) { attempt.active = false; attempt.focus = false; attempt.dispose(); }
      owner.current = null;
      ports.current = null;
    };
  }, [bindings.projectId]);

  useLayoutEffect(() => {
    ports.current = bindings;
    const attempt = owner.current;
    if (!attempt) return;
    if (!attempt.view() || (attempt.pending && !attempt.reservation?.current())) { retire(attempt); return; }
    if (attempt.viewKey !== projectTileCullViewKey(bindings.query, bindings.sort, bindings.reset)
      || bindings.modal || modalShown()) attempt.focus = false;
    if (attempt.pending) return;
    attempt.removeFocus();
    if (bindings.busy) attempt.focus = false;
    if (!attempt.focus) return;
    attempt.focus = false;
    const origin = attempt.origin.deref();
    if (document.activeElement !== document.body && document.activeElement !== origin) return;
    const pane = paneRef.current;
    if (!pane) return;
    const { target } = attempt.outcome;
    const remaining = bindings.shown.filter(ref => ref.id === target.id);
    let destination: HTMLButtonElement | HTMLInputElement | null = null;
    if (remaining.length === 1) destination = tileControl(pane, target.id, attempt.selector, attempt.spot);
    else if (remaining.length === 0 && attempt.outcome.status === 'changed' && attempt.outcome.excluded) {
      const neighbor = projectTileCullNeighbor(target, bindings.shown);
      destination = (attempt.spot ? projectSpotNeighbour(pane, attempt.spot) : null)
        ?? (neighbor ? tileControl(pane, neighbor, attempt.selector, attempt.spot) : attempt.filter?.deref() ?? null);
    }
    if (!destination?.isConnected || destination.disabled || !pane.contains(destination)) return;
    destination.focus({ preventScroll: true });
    if (document.activeElement === destination) revealInPane(pane, destination);
  });

  const settle = async (attempt: Attempt, mutation: Promise<SingleMarkResult>, query: ProjectPhotoQuery) => {
    try {
      const written = await mutation;
      attempt.change = written.receipt ?? null;
      attempt.outcome = classifyProjectTileCullResult(attempt.outcome.target, attempt.outcome.edit, written, query);
    } catch {
      attempt.outcome = { ...attempt.outcome, status: 'unconfirmed', excluded: false };
    } finally {
      attempt.pending = false;
      const reservation = attempt.reservation;
      attempt.reservation = null;
      reservation?.finish();
    }
    if (!mounted.current || owner.current !== attempt || !attempt.active) return;
    if (!attempt.view()) { retire(attempt); return; }
    setOutcome(attempt.outcome);
  };

  const begin = (id: string, star: number | null, event: MouseEvent<HTMLButtonElement>) => {
    const current = ports.current;
    if (!mounted.current || !current || current.busy || current.modal || modalShown() || !current.isCurrentView()) return;
    const projects = useLibraryStore.getState().projects.filter(project => project.id === current.projectId);
    const refs = projects.length === 1 ? projects[0].documents.filter(ref => ref.id === id) : [];
    if (refs.length !== 1 || (star !== null && (!Number.isInteger(star) || star < 1 || star > 5))) return;
    const ref = refs[0];
    const target = captureProjectTileCullTarget(ref, current.shown);
    if (!target) return;
    const reservation = current.reserve();
    if (!reservation) return;
    if (owner.current) retire(owner.current);
    const edit: ProjectTileCullEdit = star === null
      ? { kind: 'flag', value: cycleDocumentFlag(documentFlag(ref)) }
      : { kind: 'rating', value: nextRatingForStarClick(documentRating(ref), star) };
    const origin = event.currentTarget;
    const attempt: Attempt = { active: true, pending: true, focus: event.detail === 0 && document.activeElement === origin,
      viewKey: projectTileCullViewKey(current.query, current.sort, current.reset), view: current.isCurrentView, reservation,
      origin: new WeakRef(origin), filter: current.filterRef.current ? new WeakRef(current.filterRef.current) : null,
      selector: star === null ? '[data-project-doc-flag-toggle]' : `[data-project-doc-rating-star="${star}"]`,
      spot: lastProjectTileSpot(paneRef.current, id),
      outcome: { target, edit, status: 'pending', excluded: false }, change: null, removeFocus: () => {}, dispose: () => {} };
    owner.current = attempt;
    const claimFocus = (focusEvent: FocusEvent) => {
      if (focusEvent.target !== attempt.origin.deref()) attempt.focus = false;
    };
    const leavePage = () => retire(attempt);
    const visibility = () => { if (document.visibilityState !== 'visible') retire(attempt); };
    document.addEventListener('focusin', claimFocus, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', leavePage);
    attempt.removeFocus = () => document.removeEventListener('focusin', claimFocus, true);
    attempt.dispose = () => {
      attempt.removeFocus();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', leavePage);
    };
    setOutcome(attempt.outcome);
    const query = { ...current.query };
    const store = useLibraryStore.getState();
    // Dispatch only the captured value. Cache checks do not add a native compare-and-swap fence.
    const mutation = edit.kind === 'rating' ? store.setDocumentRating(current.projectId, id, edit.value)
      : store.setDocumentFlag(current.projectId, id, edit.value);
    void settle(attempt, mutation, query);
  };

  // The line says what is saved, so it goes once that change is undone.
  const undone = owner.current?.change && !changes.includes(owner.current.change);
  return {
    paneRef, outcome: undone ? null : outcome,
    rate: (id: string, star: number, event: MouseEvent<HTMLButtonElement>) => begin(id, star, event),
    flag: (id: string, event: MouseEvent<HTMLButtonElement>) => begin(id, null, event),
    cancelFocus: () => { if (owner.current) owner.current.focus = false; },
    dismiss: (event: MouseEvent<HTMLButtonElement>) => {
      const attempt = owner.current;
      if (!attempt || attempt.pending) return;
      const filter = attempt.filter?.deref();
      if (event.detail === 0 && document.activeElement === event.currentTarget && attempt.view()
        && !ports.current?.modal && !modalShown() && filter?.isConnected && paneRef.current?.contains(filter)) {
        filter.focus({ preventScroll: true });
        if (document.activeElement === filter && paneRef.current) revealInPane(paneRef.current, filter);
      }
      retire(attempt);
    },
  };
}
