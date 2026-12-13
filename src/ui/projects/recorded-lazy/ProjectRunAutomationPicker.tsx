import { useEffect, useMemo, useState } from 'react';
import { Ban, Info } from 'lucide-react';

import type { RecordedAutomationInventory, RecordedAutomationStorageLike } from '@/lib/automation/recorded/recordedAutomationStorage';
import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { PROJECT_RUN_AUTOMATION_COPY, projectRunAutomationUnreadableRowsCopy, type ProjectRunAutomationRouteV1 } from './projectRunAutomationCopy';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

type RouteOf = (automation: RecordedAutomationV1) => ProjectRunAutomationRouteV1;

const ROW = 'focus-ring w-full rounded border border-border bg-input px-2 py-1 text-left text-[12px] text-primary hover:bg-hover';

/**
 * Lists saved automations; choosing a role-method one hands back its route. A recipe-batch one is refused here:
 * no project-wide runner exists for it yet, and the generic Apply Recipe dialog would silently ignore it.
 */
export function ProjectRunAutomationPicker({ onClose, onOpenInEditor, onRoute, storage }: {
  onClose: () => void;
  /** Offered when a chosen automation can't run on the whole project; absent when there is no photo to open. */
  onOpenInEditor?: () => void;
  onRoute: (route: ProjectRunAutomationRouteV1 & { readonly route: 'role-method' }) => void;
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
  const [refused, setRefused] = useState(false);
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
      {refused ? (
        <p className="flex items-center gap-2 text-[12px] text-secondary" role="status">
          <Ban aria-hidden="true" className="h-4 w-4 shrink-0" />{PROJECT_RUN_AUTOMATION_COPY.recipeBatchRefused}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="space-y-1">
          {rows.map(({ automation, route }) => (
            <li key={automation.id}>
              {route.route === 'role-method' ? (
                <>
                  <button aria-describedby={`run-automation-${automation.id}`} className={ROW} onClick={() => onRoute({ ...route, route: 'role-method' })} type="button">{automation.name}</button>
                  <p className="px-2 text-[11px] text-secondary" id={`run-automation-${automation.id}`}>{PROJECT_RUN_AUTOMATION_COPY.roleMethod}</p>
                </>
              ) : (
                <button className={ROW} onClick={() => setRefused(true)} title={PROJECT_RUN_AUTOMATION_COPY.recipeBatchRefused} type="button">{automation.name}</button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </Dialog>
  );
}
