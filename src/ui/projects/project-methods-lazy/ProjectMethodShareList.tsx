import { WaitRows } from '@/ui/primitives/Waiting';
import { SavedLookThumbnail } from '@/ui/projects/SavedLookThumbnail';
import type { LookPartLeftOut, OtherProjectSavedLook } from './projectMethodShare';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { GHOST, PRIMARY, TINTED } from './projectMethodsStyles';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';

export function ProjectMethodOtherProjectsView({
  looks,
  failed,
  busy,
  onSelect,
}: {
  readonly looks: readonly OtherProjectSavedLook[] | null;
  readonly failed: boolean;
  readonly busy: boolean;
  readonly onSelect: (look: OtherProjectSavedLook) => void;
}) {
  return <section aria-labelledby="project-methods-other-projects" className="grid gap-3">
    {/* The visible title is in the dialog's step header. */}
    <h3 className="focus-ring sr-only" data-project-method-step-heading id="project-methods-other-projects" tabIndex={-1}>{COPY.otherProjectsTitle}</h3>
    <p className="text-[12px] text-secondary">{COPY.otherProjectsHelp}</p>
    {failed ? <p className="text-[12px] text-primary" role="status">{COPY.otherProjectsFailed}</p>
      : looks === null ? <WaitRows local className="" name="your other projects' Looks" rows={3} status={COPY.otherProjectsLoading} />
        : !looks.length ? <DialogEmptyState message={COPY.otherProjectsEmpty} spot="looks" />
          : <ul className="grid gap-2">
            {looks.map(look => {
              const key = `${look.projectId}:${look.methodId}`;
              const itemId = `project-method-other-look-${look.projectId}-${look.methodId}`;
              return <li className="flex flex-wrap items-center justify-between gap-3 rounded bg-panel-raised p-3"
                data-project-method-other-look={key} key={key}>
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <SavedLookThumbnail alt={COPY.otherLookSampleAlt(look.name, look.projectName)} parameters={look.proof.parameters}
                    src={look.samplePreviewDataUrl} version={look.version} />
                  <div className="grid min-w-0 gap-0.5" id={itemId}>
                    <p className="truncate text-[13px] font-medium text-primary">{look.name}</p>
                    <p className="truncate text-[11px] text-secondary">{COPY.fromProject(look.projectName)}</p>
                    <p className="text-[11px] text-secondary">{look.settingsSummary}</p>
                  </div>
                </div>
                <button aria-describedby={itemId} className={TINTED} disabled={busy} onClick={() => onSelect(look)} type="button">
                  {COPY.useThisLook}
                </button>
              </li>;
            })}
          </ul>}
  </section>;
}

export function ProjectMethodImportedBanner({
  name,
  sourceProjectName,
  settingsSummary,
  maxEnlargementDefaulted,
  lightingLeftOut,
  partsLeftOut,
  canShowActions,
  canTry,
  canTryDirectly,
  onChangeSettings,
  onTry,
}: {
  readonly name: string;
  readonly sourceProjectName?: string;
  readonly settingsSummary: string;
  readonly maxEnlargementDefaulted?: boolean;
  readonly lightingLeftOut?: boolean;
  readonly partsLeftOut?: readonly LookPartLeftOut[];
  readonly canShowActions: boolean;
  readonly canTry: boolean;
  readonly canTryDirectly: boolean;
  readonly onChangeSettings: () => void;
  readonly onTry: () => void;
}) {
  return <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-panel-raised p-3" data-project-method-imported="true">
    <div className="grid min-w-0 flex-1 gap-0.5">
      <p className="text-[12px] font-medium text-primary">{COPY.importedLookBanner(name, sourceProjectName)}</p>
      <p className="text-[11px] text-secondary">{settingsSummary}</p>
      {sourceProjectName ? <p className="text-[11px] text-secondary">{COPY.importedSamplesNeeded}</p> : null}
      {lightingLeftOut ? <p className="text-[11px] text-secondary">{COPY.importedLightingLeftOut}</p> : null}
      {partsLeftOut ? <p className="text-[11px] text-secondary">{COPY.importedPartsLeftOut(partsLeftOut)}</p> : null}
      {maxEnlargementDefaulted ? <p className="text-[11px] text-secondary" data-project-method-imported-enlargement="true">{COPY.importedEnlargementDefault}</p> : null}
    </div>
    {canShowActions ? <div className="flex flex-wrap gap-2">
      <button className={GHOST} onClick={onChangeSettings} type="button">{COPY.changeImportedSettings}</button>
      <button className={PRIMARY} disabled={!canTry} onClick={onTry} type="button">{canTryDirectly ? COPY.tryOnSamples : COPY.retrySetUp}</button>
    </div> : null}
  </div>;
}
