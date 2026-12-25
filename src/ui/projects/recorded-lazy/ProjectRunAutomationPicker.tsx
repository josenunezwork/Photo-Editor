import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Ban, Check, ChevronRight, CircleDot, CircleSlash, Info, Layers, Play, Scaling, type LucideIcon } from 'lucide-react';

import type { RecordedAutomationInventory, RecordedAutomationStorageLike } from '@/lib/automation/recorded/recordedAutomationStorage';
import type { RecordedRunRefusalV1 } from '@/lib/automation/recorded/recordedRunRefusal';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import {
  PROJECT_RUN_AUTOMATION_COPY, projectRunAutomationUnreadableRowsCopy,
  type ProjectRunAutomationBlockerV1, type ProjectRunAutomationRouteV1, type ProjectRunRailStateV1,
} from './projectRunAutomationCopy';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

type RouteOf = (automation: RecordedAutomationV1) => ProjectRunAutomationRouteV1;
type RefusalOf = (automation: RecordedAutomationV1) => RecordedRunRefusalV1 | null;

const REFUSAL_ICON: Readonly<Record<ProjectRunAutomationBlockerV1, LucideIcon>> = {
  'resizes-canvas': Scaling, 'needs-the-editor': Layers, 'cannot-repeat': Ban, 'nothing-to-do': CircleSlash,
};

const RAIL_DOT: Readonly<Record<ProjectRunRailStateV1, string>> = {
  done: 'border-accent bg-accent-surface text-accent',
  needs: 'border-warn bg-warn-surface text-warn',
  ready: 'border-accent text-primary',
  optional: 'border-border text-secondary',
  blocked: 'border-dashed border-border text-muted',
};

/**
 * Progress as structure: one dot per stage with its icon, joined by a line. Shared by History's Automation sheet
 * (Record, Guide, Check, Try on, Save) and the project run (Samples, Check, Review, Export). It lives in this leaf so
 * the project screens reach it without loading the sheet's chunk. The state and its numbers are each stage's accessible
 * name and tooltip, never colour alone. With `onGo` each stage is a button that brings its part of the screen into view.
 */
export function StepRailV1<Key extends string>({ label, stages, icons, onGo }: {
  label: string;
  stages: readonly Readonly<{ key: Key; label: string; state: ProjectRunRailStateV1; detail: string }>[];
  icons: Readonly<Record<Key, LucideIcon>>;
  onGo?: (key: Key) => void;
}) {
  return (
    <ol aria-label={label} className="flex items-start" data-rail="">
      {stages.map((stage, index) => {
        const Icon: LucideIcon = icons[stage.key];
        const name = stage.label + ': ' + stage.detail;
        return (
          <li className="relative flex min-w-0 flex-1 justify-center" data-rail-state={stage.state} key={stage.key}>
            {index > 0 ? <span aria-hidden="true" className={'absolute right-[calc(50%+16px)] top-3 h-px w-[calc(100%-32px)] ' + (stage.state === 'done' && stages[index - 1]?.state === 'done' ? 'bg-accent' : 'bg-border')} /> : null}
            <button
              aria-label={name}
              className="focus-ring group relative flex shrink-0 flex-col items-center gap-0.5 rounded px-1 py-0.5 transition-colors duration-150 ease-pro hover:bg-control-fill disabled:cursor-default disabled:hover:bg-transparent"
              disabled={onGo === undefined}
              onClick={() => onGo?.(stage.key)}
              title={name}
              type="button"
            >
              <span className={'relative grid h-6 w-6 place-items-center rounded-full border ' + RAIL_DOT[stage.state]}>
                <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                {stage.state === 'done' ? (
                  <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 grid h-2.5 w-2.5 place-items-center rounded-full bg-accent text-on-accent"><Check className="h-2 w-2" strokeWidth={3} /></span>
                ) : stage.state === 'needs' ? (
                  <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 grid h-2.5 w-2.5 place-items-center rounded-full bg-warn text-[var(--bg-app)]">
                    <svg className="h-2 w-2" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth={1.5} viewBox="0 0 8 8"><path d="M4 1.5v2.75M4 6.5v.01" /></svg>
                  </span>
                ) : null}
              </span>
              <span aria-hidden="true" className={'text-[11px] leading-3 ' + (stage.state === 'blocked' ? 'text-muted' : stage.state === 'optional' ? 'text-secondary' : 'text-primary')}>{stage.label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** The one honest line for an automation that can't run on a whole project: the step in the way, and why. */
export function ProjectRunAutomationRefusal({ blocker, name, sentence }: { blocker: ProjectRunAutomationBlockerV1; name: string; sentence?: string }) {
  const Icon = REFUSAL_ICON[blocker];
  return <p className="flex items-center gap-2 rounded border-l-2 border-l-warn bg-warn-surface px-3 py-2 text-[12px] text-primary" role="status">
    <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-warn" /><span className="font-medium">{name}</span><span>{sentence ?? PROJECT_RUN_AUTOMATION_COPY.refused[blocker]}</span>
  </p>;
}

const ROW = 'focus-ring group flex min-h-8 w-full items-center gap-2 rounded px-3 py-1.5 text-left text-[13px] font-medium text-primary transition-colors duration-150 ease-pro';

/**
 * Lists saved automations; choosing one hands back its route (with the automation id) into the project's run and
 * review (ProjectRoleMethods). One the runner would hold on every photo (text or layer steps, unrepeatable steps,
 * nothing to do) is refused here with its reason and Open in Editor, before any photo is read.
 */
export function ProjectRunAutomationPicker({ emptyView, onClose, onOpenInEditor, onRoute, preselectedId = null, storage }: {
  /** Draws the nothing-saved line. The opener passes DialogEmptyState: importing it here would give this leaf chunk an edge to another lazy chunk. */
  emptyView?: (message: string) => ReactNode;
  onClose: () => void;
  /** Offered beside a refusal; absent when there is no photo to open. */
  onOpenInEditor?: () => void;
  onRoute: (route: ProjectRunAutomationRouteV1) => void;
  /**
   * "Run on this project": the automation is already chosen, so its route is handed back as soon as it is known and no
   * list is shown. Nothing runs yet: the next screen names the automation, its steps and its photos, with Run on it.
   * One that can't run opens the list on its refusal; one that is gone opens the plain list.
   */
  preselectedId?: string | null;
  storage?: RecordedAutomationStorageLike | null;
}) {
  // The reader and the compiler load only once the picker is open.
  const [loaded, setLoaded] = useState<Readonly<{ inventory: RecordedAutomationInventory; routeOf: RouteOf; refusalOf: RefusalOf }> | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([import('./projectRunAutomationModel'), import('./projectRunAutomationRoute'), import('@/lib/automation/recorded/recordedRunRefusal')]).then(([model, route, refusal]) => {
      if (live) setLoaded({ inventory: model.projectRunAutomationChoicesV1(storage), routeOf: route.projectRunAutomationRouteV1, refusalOf: refusal.recordedRunRefusalV1 });
    }).catch(() => { if (live) setLoaded({ inventory: { status: 'unreadable' }, routeOf: () => { throw new Error('unreachable'); }, refusalOf: () => null }); });
    return () => { live = false; };
  }, [storage]);
  const inventory = loaded?.inventory ?? null;
  const rows = useMemo(() => (loaded && loaded.inventory.status === 'readable'
    ? loaded.inventory.automations.map((automation) => {
      // One saved automation that no longer compiles is refused on its own row; the others stay on offer.
      try { return { automation, route: loaded.routeOf(automation), refusal: loaded.refusalOf(automation) }; }
      catch { return { automation, route: null, refusal: { blocker: 'cannot-repeat', sentence: PROJECT_RUN_AUTOMATION_COPY.refused['cannot-repeat'] } as const }; }
    })
    : []), [loaded]);
  // Rows this version skips stay in storage untouched; the picker only counts them.
  const skipped = inventory?.status === 'readable' ? inventory.unreadableRows.length : 0;
  const preselected = preselectedId === null ? null : rows.find(({ automation }) => automation.id === preselectedId) ?? null;
  const handedOver = useRef(false);
  useEffect(() => {
    if (handedOver.current || !preselected) return;
    handedOver.current = true;
    if (preselected.refusal) setRefused({ ...preselected.refusal, name: preselected.automation.name });
    else if (preselected.route) onRoute(preselected.route);
  }, [preselected, onRoute]);
  const detailId = useId();
  const [refused, setRefused] = useState<(RecordedRunRefusalV1 & { name: string }) | null>(null);
  // Already chosen and not refused: the next screen is on its way, so no list flashes up first.
  if (preselectedId !== null && (inventory === null || (preselected && !preselected.refusal))) return null;
  const footer = (
    <>
      {refused && onOpenInEditor ? <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onOpenInEditor} type="button">{PROJECT_RUN_AUTOMATION_COPY.openInEditor}</button> : null}
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{refused ? PROJECT_RUN_AUTOMATION_COPY.dismiss : PROJECT_RUN_AUTOMATION_COPY.close}</button>
    </>
  );
  return (
    <Dialog description={PROJECT_RUN_AUTOMATION_COPY.description} footer={footer} icon={Play} onOpenChange={(open) => { if (!open) onClose(); }} open title={PROJECT_RUN_AUTOMATION_COPY.title}>
      {inventory === null ? <p aria-busy="true" className="p-6 text-center text-[12px] text-secondary">{PROJECT_RUN_AUTOMATION_COPY.loading}</p> : null}
      {inventory?.status === 'unreadable' ? <p className="p-6 text-center text-[12px] text-secondary">{PROJECT_RUN_AUTOMATION_COPY.unreadable}</p> : null}
      {inventory?.status === 'readable' && inventory.automations.length === 0 && skipped === 0 ? emptyView?.(PROJECT_RUN_AUTOMATION_COPY.empty) ?? <p className="p-6 text-center text-[12px] text-secondary">{PROJECT_RUN_AUTOMATION_COPY.empty}</p> : null}
      {skipped > 0 ? (
        <p className="flex items-center gap-2 text-[12px] tabular-nums text-secondary">
          <Info aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{projectRunAutomationUnreadableRowsCopy(skipped)}
        </p>
      ) : null}
      {refused ? <ProjectRunAutomationRefusal {...refused} /> : null}
      {rows.length > 0 ? (
        <ul className="mt-3 space-y-1">
          {rows.map(({ automation, route, refusal }, index) => (
            <li key={automation.id}>
              {/* Named by the automation alone; the step count or the refusal is its description. */}
              <button aria-label={automation.name} aria-describedby={`${detailId}-${index}`} aria-current={automation.id === preselectedId ? 'true' : undefined} autoFocus={automation.id === preselectedId}
                className={ROW + (automation.id === preselectedId ? ' bg-accent-surface hover:bg-accent-surface-strong' : ' bg-control-fill hover:bg-control-fill-hover')} data-preselected={automation.id === preselectedId ? '' : undefined} type="button" onClick={() => {
                if (refusal) setRefused({ ...refusal, name: automation.name });
                else if (route) onRoute(route);
              }}>
                <CircleDot aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-secondary" />
                <span className="min-w-0 flex-1 truncate" title={automation.name}>{automation.name}</span>
                <span className="shrink-0 text-[12px] font-normal tabular-nums text-secondary" id={`${detailId}-${index}`}>
                  {refusal ? PROJECT_RUN_AUTOMATION_COPY.cannotRun : PROJECT_RUN_AUTOMATION_COPY.steps(automation.steps.length)}</span>
                <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted group-hover:text-secondary" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </Dialog>
  );
}
