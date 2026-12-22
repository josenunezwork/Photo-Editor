import { WaitRows } from '@/ui/primitives/Waiting';
import type { OtherProjectSavedLook } from './projectMethodShare';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { GHOST, PRIMARY, TINTED } from './projectMethodsStyles';
import { DialogEmptyState } from '@/ui/primitives/dialogParts';

function placeholderTileDataUrl(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  for (const word of words) {
    const clipped = word.length > 12 ? `${word.slice(0, 11)}…` : word;
    const current = lines.at(-1);
    if (current && `${current} ${clipped}`.length <= 12) lines[lines.length - 1] = `${current} ${clipped}`;
    else if (lines.length < 3) lines.push(clipped);
    else { lines[2] = `${lines[2]!.slice(0, 11)}…`; break; }
  }
  const escapeXml = (value: string) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const startY = lines.length <= 1 ? 35 : lines.length === 2 ? 29 : 23;
  const textNodes = (lines.length ? lines : ['Look']).map((line, index) =>
    `<text x="32" y="${startY + index * 11}" text-anchor="middle" fill="#9ca3af" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="500">${escapeXml(line)}</text>`,
  ).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">${textNodes}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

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
                  <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded bg-input">
                    {look.samplePreviewDataUrl
                      ? <img alt={COPY.otherLookSampleAlt(look.name, look.projectName)} className="max-h-full max-w-full object-contain" src={look.samplePreviewDataUrl} />
                      : <img alt={COPY.otherLookPlaceholderAlt(look.name, look.projectName)} className="h-full w-full object-contain [:root[data-theme=light]_&]:brightness-50" data-project-method-other-placeholder="true" src={placeholderTileDataUrl(look.name)} />}
                  </span>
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
      {maxEnlargementDefaulted ? <p className="text-[11px] text-secondary" data-project-method-imported-enlargement="true">{COPY.importedEnlargementDefault}</p> : null}
    </div>
    {canShowActions ? <div className="flex flex-wrap gap-2">
      <button className={GHOST} onClick={onChangeSettings} type="button">{COPY.changeImportedSettings}</button>
      <button className={PRIMARY} disabled={!canTry} onClick={onTry} type="button">{canTryDirectly ? COPY.tryOnSamples : COPY.retrySetUp}</button>
    </div> : null}
  </div>;
}
