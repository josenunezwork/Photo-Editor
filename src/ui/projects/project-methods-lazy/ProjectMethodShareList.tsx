import type { OtherProjectSavedLook } from './projectMethodShare';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY, SECTION } from './projectMethodsStyles';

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
  return <section aria-labelledby="project-methods-other-projects" className={SECTION}>
    <h3 className="text-[13px] font-semibold text-primary" id="project-methods-other-projects">{COPY.otherProjectsTitle}</h3>
    <p className="text-[12px] text-secondary">{COPY.otherProjectsHelp}</p>
    {failed ? <p className="text-[12px] text-primary" role="status">{COPY.otherProjectsFailed}</p>
      : looks === null ? <p className="text-[12px] text-secondary" role="status">{COPY.otherProjectsLoading}</p>
        : !looks.length ? <p className="text-[12px] text-secondary">{COPY.otherProjectsEmpty}</p>
          : <ul className="grid gap-2">
            {looks.map(look => {
              const key = `${look.projectId}:${look.methodId}`;
              const itemId = `project-method-other-look-${look.projectId}-${look.methodId}`;
              return <li className="flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-panel-raised p-3"
                data-project-method-other-look={key} key={key}>
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded border border-border bg-input">
                    {look.samplePreviewDataUrl
                      ? <img alt={COPY.otherLookSampleAlt(look.name, look.projectName)} className="max-h-full max-w-full object-contain" src={look.samplePreviewDataUrl} />
                      : null}
                  </span>
                  <div className="grid min-w-0 gap-0.5" id={itemId}>
                    <p className="truncate text-[12px] font-medium text-primary">{look.name}</p>
                    <p className="truncate text-[11px] text-secondary">{COPY.fromProject(look.projectName)}</p>
                    <p className="text-[11px] text-secondary">{look.settingsSummary}</p>
                  </div>
                </div>
                <button aria-describedby={itemId} className={PRIMARY} disabled={busy} onClick={() => onSelect(look)} type="button">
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
  canShowActions,
  canTry,
  canTryDirectly,
  onChangeSettings,
  onTry,
}: {
  readonly name: string;
  readonly sourceProjectName?: string;
  readonly settingsSummary: string;
  readonly canShowActions: boolean;
  readonly canTry: boolean;
  readonly canTryDirectly: boolean;
  readonly onChangeSettings: () => void;
  readonly onTry: () => void;
}) {
  return <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-panel-raised p-2.5" data-project-method-imported="true">
    <div className="grid min-w-0 gap-0.5">
      <p className="truncate text-[12px] font-medium text-primary">{COPY.importedLookBanner(name, sourceProjectName)}</p>
      <p className="text-[11px] text-secondary">{settingsSummary}</p>
    </div>
    {canShowActions ? <div className="flex flex-wrap gap-2">
      <button className={BUTTON} onClick={onChangeSettings} type="button">{COPY.changeImportedSettings}</button>
      <button className={PRIMARY} disabled={!canTry} onClick={onTry} type="button">{canTryDirectly ? COPY.tryOnSamples : COPY.retrySetUp}</button>
    </div> : null}
  </div>;
}
