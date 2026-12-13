import { useEffect, useMemo, useState } from 'react';
import { Info } from 'lucide-react';

import type { RecordedAutomationInventory, RecordedAutomationStorageLike } from '@/lib/automation/recorded/recordedAutomationStorage';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { PROJECT_RUN_AUTOMATION_COPY, projectRunAutomationUnreadableRowsCopy, type ProjectRunAutomationRouteV1 } from './projectRunAutomationCopy';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

type RouteOf = (automation: RecordedAutomationV1) => ProjectRunAutomationRouteV1;

const ROW = 'focus-ring w-full rounded border border-border bg-input px-2 py-1 text-left text-[12px] text-primary hover:bg-hover';

/**
 * Lists saved automations; choosing one hands back its route. Both routes open the project's run and review
 * (ProjectRoleMethods): role-method ones as a method, recipe-batch ones through the recorded project runner.
 */
export function ProjectRunAutomationPicker({ onClose, onRoute, storage }: {
  onClose: () => void;
  onRoute: (route: ProjectRunAutomationRouteV1) => void;
  storage?: RecordedAutomationStorageLike | null;
}) {
  // The reader and the compiler load only once the picker is open.
  const [loaded, setLoaded] = useState<Readonly<{ inventory: RecordedAutomationInventory; routeOf: RouteOf }> | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([import('./projectRunAutomationModel'), import('./projectRunAutomationRoute')]).then(([model, route]) => {
      if (live) setLoaded({ inventory: model.projectRunAutomationChoicesV1(storage), routeOf: route.projectRunAutomationRouteV1 });
    }).catch(() => { if (live) setLoaded({ inventory: { status: 'unreadable' }, routeOf: () => { throw new Error('unreachable'); } }); });
    return () => { live = false; };
  }, [storage]);
  const inventory = loaded?.inventory ?? null;
  const rows = useMemo(() => (loaded && loaded.inventory.status === 'readable'
    ? loaded.inventory.automations.map((automation) => ({ automation, route: loaded.routeOf(automation) }))
    : []), [loaded]);
  // Rows this version skips stay in storage untouched; the picker only counts them.
  const skipped = inventory?.status === 'readable' ? inventory.unreadableRows.length : 0;
  const footer = <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{PROJECT_RUN_AUTOMATION_COPY.close}</button>;
  return (
    <Dialog description={PROJECT_RUN_AUTOMATION_COPY.description} footer={footer} onOpenChange={(open) => { if (!open) onClose(); }} open title={PROJECT_RUN_AUTOMATION_COPY.title}>
      {inventory?.status === 'unreadable' ? <p className="text-[12px] text-secondary">{PROJECT_RUN_AUTOMATION_COPY.unreadable}</p> : null}
      {inventory?.status === 'readable' && inventory.automations.length === 0 && skipped === 0 ? <p className="text-[12px] text-secondary">{PROJECT_RUN_AUTOMATION_COPY.empty}</p> : null}
      {skipped > 0 ? (
        <p className="flex items-center gap-2 text-[12px] text-secondary">
          <Info aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{projectRunAutomationUnreadableRowsCopy(skipped)}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="space-y-1">
          {rows.map(({ automation, route }) => (
            <li key={automation.id}>
              <button aria-describedby={`run-automation-${automation.id}`} className={ROW} onClick={() => onRoute(route)} type="button">{automation.name}</button>
              <p className="px-2 text-[11px] text-secondary" id={`run-automation-${automation.id}`}>{PROJECT_RUN_AUTOMATION_COPY.roleMethod}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </Dialog>
  );
}
