import { useEffect, useRef, useSyncExternalStore } from 'react';
import { publishProjectExportTwin } from '@/lib/command/projectCommandTwins';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { CatalogueStage, CatalogueStageInputs } from './catalogue-flow/catalogueStage';
import type { HandBuiltMethodSettings } from './project-methods-lazy/projectMethodHandBuilt';
import type { ProjectWaiting } from './projectWaitingModel';

/** The band's own next steps, as the project page runs them (same prompts, same refusals). */
export interface AskProjectStandingActions {
  readonly onShowProposal?: () => void;
  /** `count` is the number the step itself named; the page keeps no more than that. */
  readonly onKeepReady?: (jobId: string, count?: number) => void;
  readonly onShowHeld?: (jobId?: string) => void;
  readonly onChangeLook?: () => void;
  readonly onExport?: () => void;
  readonly onExportChanged?: () => void;
  readonly onShowTodo?: () => void;
  readonly onOpenWaiting?: (waiting: ProjectWaiting) => void;
  readonly onStopImport?: () => void;
  readonly onStopExport?: () => void;
  readonly onStopKeep?: () => void;
}

/** The suggested look on the page, while its strip is up. */
export interface AskProjectStandingLook {
  readonly summary: string;
  readonly settings: HandBuiltMethodSettings;
  readonly photoCount: number;
  /** `photoCount` plus the photos the person left out of the look; the strip says "All" only when the two are equal. */
  readonly photoTotal?: number;
  readonly ready: boolean;
  /** The strip's own "Use This Look on All N". */
  readonly apply: () => void;
}

/**
 * Where a project stands, as its page knows it: the inputs its band was drawn from, the band's actions and the
 * suggested look. The page that shows the project publishes it; project Ask reads it, so its standing line and next
 * step are the band's, never a guess. (Ask used to be given none of this and said "no look yet" on every project.)
 */
export interface AskProjectStanding {
  readonly band: CatalogueStageInputs | null;
  readonly actions: AskProjectStandingActions;
  readonly look: AskProjectStandingLook | null;
  /** The photos the page asks the person about, without those they set aside; absent when none. */
  readonly needYou?: readonly string[];
}

interface Slot {
  page: { readonly key: string; readonly band: CatalogueStageInputs; readonly actions: AskProjectStandingActions } | null;
  look: { readonly key: string; readonly look: AskProjectStandingLook } | null;
  needYou: readonly string[];
  /** The merged view, rebuilt only when a key changes, so `useSyncExternalStore` sees a stable snapshot. */
  view: AskProjectStanding | null;
}

const slots = new Map<string, Slot>();
const listeners = new Set<() => void>();

function changed(projectId: string, slot: Slot): void {
  if (!slot.page && !slot.look && slot.needYou.length === 0) slots.delete(projectId);
  else slot.view = { band: slot.page?.band ?? null, actions: slot.page?.actions ?? {}, look: slot.look?.look ?? null,
    ...(slot.needYou.length > 0 ? { needYou: slot.needYou } : {}) };
  for (const listener of [...listeners]) listener();
}

function slotFor(projectId: string): Slot {
  let slot = slots.get(projectId);
  if (!slot) { slot = { page: null, look: null, needYou: [], view: null }; slots.set(projectId, slot); }
  return slot;
}

/** Publishes the page's band for a project. `key` stands for everything Ask reads from it; an equal key changes nothing. */
export function publishAskProjectStandingPage(projectId: string, page: { readonly key: string; readonly band: CatalogueStageInputs;
  readonly actions: AskProjectStandingActions } | null): void {
  const slot = page ? slotFor(projectId) : slots.get(projectId);
  if (!slot || (slot.page?.key ?? null) === (page?.key ?? null)) return;
  slot.page = page;
  changed(projectId, slot);
}

/** Publishes the suggested look on a project's page, or null once its strip has gone or has nothing settled to show. */
export function publishAskProjectStandingLook(projectId: string, look: AskProjectStandingLook | null): void {
  const key = look ? `${look.summary}\n${look.photoCount.toString()}\n${look.photoTotal?.toString() ?? ''}\n${look.ready ? 'ready' : 'waiting'}` : null;
  const slot = look ? slotFor(projectId) : slots.get(projectId);
  if (!slot || (slot.look?.key ?? null) === key) return;
  slot.look = look && key !== null ? { key, look } : null;
  changed(projectId, slot);
}

/** Publishes which photos the page asks the person about; an empty list withdraws them. */
export function publishAskProjectStandingNeedYou(projectId: string, ids: readonly string[]): void {
  const slot = ids.length > 0 ? slotFor(projectId) : slots.get(projectId);
  if (!slot || slot.needYou.join('\n') === ids.join('\n')) return;
  slot.needYou = [...ids];
  changed(projectId, slot);
}

/** Where this project stands, or null when no page is showing it. */
export function askProjectStanding(projectId: string | null | undefined): AskProjectStanding | null {
  return projectId ? slots.get(projectId)?.view ?? null : null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Project Ask's read of the page: re-renders when the band's stage, counts or the look on the page change. */
export function useAskProjectStanding(projectId: string | null): AskProjectStanding | null {
  return useSyncExternalStore(subscribe, () => askProjectStanding(projectId), () => null);
}

/**
 * Everything project Ask reads from the band, as one string. The band's model already holds the stage, the counts in
 * its words and its primary; the rest are the inputs Ask's own steps count from.
 */
export function askProjectStandingKey(band: CatalogueStageInputs, stage: CatalogueStage): string {
  return JSON.stringify([stage, band.photoCount, band.edited?.count ?? 0, band.keptCount, band.setAside ?? 0, band.exportCount ?? null, band.exportSplit ?? null, band.canChooseLook, band.canKeepReady ?? null,
    band.waiting ?? null, band.secondaryWaiting ?? null]);
}

/**
 * The project page's side: publishes its band on every change of `askProjectStandingKey` and withdraws it when the
 * page leaves. Actions are read at call time, so a step pressed in Ask always runs the page's newest handler.
 */
export function useProvideAskProjectStanding(projectId: string, band: CatalogueStageInputs, stage: CatalogueStage,
  actions: AskProjectStandingActions, needYou: readonly string[] = []): void {
  const latest = useRef({ band, actions });
  latest.current = { band, actions };
  const key = askProjectStandingKey(band, stage);
  useEffect(() => {
    const now = () => latest.current.actions;
    publishAskProjectStandingPage(projectId, { key, band: latest.current.band, actions: {
      onShowProposal: () => now().onShowProposal?.(),
      onKeepReady: (jobId, count) => now().onKeepReady?.(jobId, count),
      onShowHeld: jobId => now().onShowHeld?.(jobId),
      onChangeLook: () => now().onChangeLook?.(),
      onExport: () => now().onExport?.(),
      onExportChanged: () => now().onExportChanged?.(),
      onShowTodo: () => now().onShowTodo?.(),
      onOpenWaiting: waiting => now().onOpenWaiting?.(waiting),
      onStopImport: () => now().onStopImport?.(),
      onStopExport: () => now().onStopExport?.(),
      onStopKeep: () => now().onStopKeep?.(),
    } });
  }, [projectId, key]);
  // Ask's and Search's Export open this page's own window; the counts are read when they are asked for.
  useEffect(() => publishProjectExportTwin({
    projectId,
    get changedCount() { const sent = latest.current.band.delivery; return (sent?.changed ?? 0) - (sent?.untouched ?? 0); },
    get selectedCount() { return projectPhotoSelection(projectId).length; },
    get totalCount() { return latest.current.band.photoCount; },
    openExport: scope => { const { onExport, onExportChanged } = latest.current.actions; (scope === 'changed' ? onExportChanged : onExport)?.(); },
  }), [projectId]);
  const needYouKey = needYou.join('\n');
  useEffect(() => { publishAskProjectStandingNeedYou(projectId, needYouKey ? needYouKey.split('\n') : []); }, [projectId, needYouKey]);
  useEffect(() => () => { publishAskProjectStandingPage(projectId, null); publishAskProjectStandingNeedYou(projectId, []); }, [projectId]);
}

/** Test seam: forget every page and look. */
export function resetAskProjectStanding(): void {
  slots.clear();
  for (const listener of [...listeners]) listener();
}
