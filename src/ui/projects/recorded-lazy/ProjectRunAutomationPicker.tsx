import { useEffect, useMemo, useState } from 'react';
import { Ban, CircleSlash, Info, Layers, Scaling, Type, type LucideIcon } from 'lucide-react';

import type { RecordedAutomationInventory, RecordedAutomationStorageLike } from '@/lib/automation/recorded/recordedAutomationStorage';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { PROJECT_RUN_AUTOMATION_COPY, projectRunAutomationUnreadableRowsCopy, type ProjectRunAutomationBlockerV1, type ProjectRunAutomationRouteV1 } from './projectRunAutomationCopy';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

type RouteOf = (automation: RecordedAutomationV1) => ProjectRunAutomationRouteV1;
type BlockerOf = (automation: RecordedAutomationV1) => ProjectRunAutomationBlockerV1 | null;

const REFUSAL_ICON: Readonly<Record<ProjectRunAutomationBlockerV1, LucideIcon>> = {
  'adds-text': Type, 'resizes-canvas': Scaling, 'needs-the-editor': Layers, 'cannot-repeat': Ban, 'nothing-to-do': CircleSlash,
};

/** The one honest line for an automation that can't run on a whole project, with its reason's icon. */
export function ProjectRunAutomationRefusal({ blocker, name }: { blocker: ProjectRunAutomationBlockerV1; name: string }) {
  const Icon = REFUSAL_ICON[blocker];
  return <p className="flex items-center gap-2 text-[12px] text-secondary" role="status">
    <Icon aria-hidden="true" className="h-4 w-4 shrink-0" /><span className="font-medium text-primary">{name}</span>{PROJECT_RUN_AUTOMATION_COPY.refused[blocker]}
  </p>;
}

const ROW = 'focus-ring w-full rounded border border-border bg-input px-2 py-1 text-left text-[12px] text-primary hover:bg-hover';

/**
 * Lists saved automations; choosing one hands back its route (with the automation id) into the project's run and
 * review (ProjectRoleMethods). One the runner would hold on every photo (text or layer steps, unrepeatable steps,
 * nothing to do) is refused here with its reason and Open in editor, before any photo is read.
 */
export function ProjectRunAutomationPicker({ onClose, onOpenInEditor, onRoute, storage }: {
  onClose: () => void;
  /** Offered beside a refusal; absent when there is no photo to open. */
  onOpenInEditor?: () => void;
  onRoute: (route: ProjectRunAutomationRouteV1) => void;
  storage?: RecordedAutomationStorageLike | null;
}) {
  // The reader and the compiler load only once the picker is open.
  const [loaded, setLoaded] = useState<Readonly<{ inventory: RecordedAutomationInventory; routeOf: RouteOf; blockerOf: BlockerOf }> | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([import('./projectRunAutomationModel'), import('./projectRunAutomationRoute')]).then(([model, route]) => {
      if (live) setLoaded({ inventory: model.projectRunAutomationChoicesV1(storage), routeOf: route.projectRunAutomationRouteV1, blockerOf: route.projectRunAutomationBlockerV1 });
    }).catch(() => { if (live) setLoaded({ inventory: { status: 'unreadable' }, routeOf: () => { throw new Error('unreachable'); }, blockerOf: () => null }); });
    return () => { live = false; };
  }, [storage]);
  const inventory = loaded?.inventory ?? null;
  const rows = useMemo(() => (loaded && loaded.inventory.status === 'readable'
    ? loaded.inventory.automations.map((automation) => ({ automation, route: loaded.routeOf(automation) }))
    : []), [loaded]);
  // Rows this version skips stay in storage untouched; the picker only counts them.
  const skipped = inventory?.status === 'readable' ? inventory.unreadableRows.length : 0;
  const [refused, setRefused] = useState<{ blocker: ProjectRunAutomationBlockerV1; name: string } | null>(null);
  const footer = (
    <>
      {refused && onOpenInEditor ? <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onOpenInEditor} type="button">{PROJECT_RUN_AUTOMATION_COPY.openInEditor}</button> : null}
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{refused ? PROJECT_RUN_AUTOMATION_COPY.dismiss : PROJECT_RUN_AUTOMATION_COPY.close}</button>
    </>
  );
  return (
    <Dialog description={PROJECT_RUN_AUTOMATION_COPY.description} footer={footer} onOpenChange={(open) => { if (!open) onClose(); }} open title={PROJECT_RUN_AUTOMATION_COPY.title}>
      {inventory?.status === 'unreadable' ? <p className="text-[12px] text-secondary">{PROJECT_RUN_AUTOMATION_COPY.unreadable}</p> : null}
      {inventory?.status === 'readable' && inventory.automations.length === 0 && skipped === 0 ? <p className="text-[12px] text-secondary">{PROJECT_RUN_AUTOMATION_COPY.empty}</p> : null}
      {skipped > 0 ? (
        <p className="flex items-center gap-2 text-[12px] text-secondary">
          <Info aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{projectRunAutomationUnreadableRowsCopy(skipped)}
        </p>
      ) : null}
      {refused ? <ProjectRunAutomationRefusal blocker={refused.blocker} name={refused.name} /> : null}
      {rows.length > 0 ? (
        <ul className="space-y-1">
          {rows.map(({ automation, route }) => (
            <li key={automation.id}>
              <button className={ROW} type="button" onClick={() => {
                const blocker = loaded!.blockerOf(automation);
                if (blocker) setRefused({ blocker, name: automation.name });
                else onRoute(route);
              }}>{automation.name}</button>
            </li>
          ))}
        </ul>
      ) : null}
    </Dialog>
  );
}
