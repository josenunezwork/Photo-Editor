import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { LibraryProject } from '@/lib/library/types';
import { Tooltip } from '@/ui/primitives';
import { setLookProposalDismissed } from '@/ui/projects/catalogue-flow/catalogueLookProposalMemory';
import { ICON_GHOST, SECONDARY } from '@/ui/projects/projectButtonStyles';
import type { ProjectStartLook } from '@/ui/projects/projectMethodsRequest';
import { START_COPY as COPY } from './homeCopy';
import { brandKitMissing, readSetupLookStates, setupLookKey, setupProblems, type SetupLookState } from './projectSetup';
import { clearProjectStart, readProjectStart } from './projectTemplateStore';

/** More buttons than this would wrap the strip; the rest are still in Looks, under looks from other projects. */
const SHOWN_LOOKS = 3;

/**
 * On a project made from a setup: the look or brand kit it came with, one press from being tried on this project's own
 * photos. It goes for good once the project has a look of its own, or when dismissed.
 */
export function ProjectStartStrip({ project, hasLook, canTry, onTry, onGone }: {
  readonly project: LibraryProject;
  readonly hasLook: boolean;
  /** False until there are photos to try a look on, and while Looks cannot open. */
  readonly canTry: boolean;
  readonly onTry: (look: ProjectStartLook, opener: HTMLButtonElement) => void;
  readonly onGone: () => void;
}) {
  const [start] = useState(() => readProjectStart(project));
  const [states, setStates] = useState<ReadonlyMap<string, SetupLookState> | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void readSetupLookStates(start?.looks ?? []).then(next => { if (live) setStates(next); });
    return () => { live = false; };
  }, [start]);
  useEffect(() => {
    if (start && !hasLook) return;
    // A record this version cannot read is left in place for the version that wrote it.
    if (start) clearProjectStart(project);
    onGone();
  }, [hasLook, onGone, project, start]);
  if (!start || hasLook || states === undefined) return null;

  const looks = start.looks.filter(look => (states?.get(setupLookKey(look)) ?? 'ready') === 'ready');
  const kit = start.brandKit && !brandKitMissing(start.brandKit.id) ? start.brandKit : null;
  const problems = setupProblems({ looks: start.looks, brandKit: start.brandKit, exportPresets: [] }, states);
  const choices: { readonly key: string; readonly name: string; readonly look: ProjectStartLook }[] = [
    ...looks.map(look => ({ key: setupLookKey(look), name: look.name,
      look: { kind: 'project', projectId: look.projectId, projectCreatedAt: look.projectCreatedAt, methodId: look.methodId } as const })),
    ...(kit ? [{ key: kit.id, name: kit.name, look: { kind: 'brand-kit', kitId: kit.id } as const }] : []),
  ];
  const sentence = looks.length === 1 ? COPY.look(looks[0]!.name) : looks.length > 1 ? COPY.looks(looks.length) : kit ? COPY.kit(kit.name) : null;
  return <section aria-label={COPY.region} className="mt-2 flex items-center gap-3 rounded-panel bg-panel px-3 py-2 text-[12px]" data-project-start-strip="true">
    <div className="min-w-0 flex-1 space-y-0.5">
      <p className="text-primary"><span className="font-medium">{COPY.lead(start.from)}</span>{sentence ? ` · ${sentence}` : null}{sentence && !canTry ? ` ${COPY.addFirst}` : null}</p>
      {problems.map(problem => <p className="text-secondary" data-project-start-problem="true" key={problem}>{problem}</p>)}
    </div>
    {canTry ? choices.slice(0, SHOWN_LOOKS).map(choice => <button className={SECONDARY} data-project-start-try="true" key={choice.key}
      onClick={event => onTry(choice.look, event.currentTarget)} type="button">
      <span className="max-w-[180px] truncate">{choices.length === 1 ? COPY.tryLook : COPY.tryNamed(choice.name)}</span></button>) : null}
    <Tooltip content={COPY.dismiss} side="bottom"><button aria-label={COPY.dismiss} className={ICON_GHOST} data-project-start-dismiss="true"
      onClick={() => { clearProjectStart(project); setLookProposalDismissed(project.id, false); onGone(); }} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip>
  </section>;
}
