import { useState } from 'react';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { SavedProjectMethod } from './projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON } from './projectMethodsStyles';

export function isLookAtVersionLimit(base: SavedProjectMethod | null): boolean {
  return Boolean(base && base.versions.length >= GENERAL_IMAGE_METHOD_LIMITS.projectVersions);
}

interface Props {
  readonly base: SavedProjectMethod;
  /** Version digest that must stay stored as the parent of the pending successor version. */
  readonly protectedDigest?: string | null;
  readonly mode: 'before-trial' | 'quota-blocked';
  readonly disabled?: boolean;
  readonly className?: string;
  readonly onDeleteVersion: (version: GeneralImageMethodVersion) => void;
}

/**
 * Surfaces the 12-version limit before sample trials and inline on Proof so the person can delete an older
 * version through the existing confirmation dialog without losing their accepted samples.
 */
export function ProjectMethodVersionQuotaNotice({
  base,
  protectedDigest,
  mode,
  disabled = false,
  className = '',
  onDeleteVersion,
}: Props) {
  const [open, setOpen] = useState(false);
  const keepDigest = protectedDigest ?? base.versions.at(-1)?.version.contentDigest ?? null;
  const deletable = base.versions.filter(entry => entry.version.contentDigest !== keepDigest);
  const panelId = `project-method-quota-versions-${mode}`;

  return (
    <div
      className={`grid w-full gap-2 ${mode === 'before-trial' ? 'rounded bg-panel-raised p-3' : ''} ${className}`.trim()}
      data-project-method-quota-manage={mode === 'quota-blocked' ? 'true' : undefined}
      data-project-method-version-slot-warning={mode === 'before-trial' ? 'true' : undefined}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {mode === 'before-trial' ? (
          <p className="min-w-0 flex-1 text-[12px] text-primary" role="status">
            {COPY.versionSlotWarning(base.versions.length, GENERAL_IMAGE_METHOD_LIMITS.projectVersions)}
          </p>
        ) : null}
        <button
          aria-controls={panelId}
          aria-expanded={open}
          className={`${BUTTON} w-fit`}
          disabled={disabled}
          onClick={() => setOpen(current => !current)}
          type="button"
        >
          {open ? COPY.manageVersionsHide : COPY.manageVersions}
        </button>
      </div>
      {open ? (
        <div className="grid gap-1.5 border-t border-hairline pt-2" id={panelId}>
          <p className="text-[11px] text-secondary">{COPY.manageVersionsOlderNote}</p>
          {deletable.length ? (
            <ul className="grid max-h-44 gap-1 overflow-y-auto pr-1">
              {deletable.map(entry => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-primary"
                  key={entry.version.contentDigest}
                >
                  <span className="min-w-0 truncate">
                    {entry.version.definition.name} · {COPY.version(entry.version.version)} · {COPY.provenOn(entry.proof.trials.length)}
                    {entry.stale ? ` · ${COPY.earlierVersion}` : ''}
                  </span>
                  <button
                    className={`${BUTTON} shrink-0 hover:border-danger`}
                    disabled={disabled}
                    onClick={() => onDeleteVersion(entry.version)}
                    type="button"
                  >
                    {COPY.deleteVersion}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-secondary">{COPY.manageVersionsNoneDeletable}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
