import { useEffect, useMemo, useState } from 'react';
import { FolderInput, LayoutGrid } from 'lucide-react';
import { RadioGroup } from '@/ui/primitives/RadioGroup';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { GHOST } from '@/ui/projects/projectButtonStyles';
import type { ProjectCreationStart } from '@/ui/projects/useProjectCreationWorkflow';
import { BUILT_IN_TEMPLATES } from './builtInTemplates';
import { TEMPLATES_COPY as COPY } from './homeCopy';
import { createProjectFromSetup, readSetupLookStates, setupProblems, setupSummary, type SetupLookState } from './projectSetup';
import { readProjectTemplates, type ProjectSetupV1 } from './projectTemplateStore';

const BLANK = 'blank';

export function creationStart(template: { readonly id: string; readonly name: string; readonly setup: ProjectSetupV1 }): ProjectCreationStart {
  return { id: template.id, create: name => createProjectFromSetup(name, template.name, template.setup) };
}

/** New Project's choice of what to start with. Blank stays chosen until the person picks something else. */
export function StartFromPicker({ start, onStart, onImportFolder, onManage }: {
  readonly start: ProjectCreationStart | null;
  readonly onStart: (start: ProjectCreationStart | null) => void;
  readonly onImportFolder?: () => void;
  readonly onManage?: () => void;
}) {
  const [{ templates }] = useState(readProjectTemplates);
  const [lookStates, setLookStates] = useState<ReadonlyMap<string, SetupLookState> | null>(null);
  useEffect(() => {
    let live = true;
    void readSetupLookStates(templates.flatMap(template => template.setup.looks)).then(states => { if (live) setLookStates(states); });
    return () => { live = false; };
  }, [templates]);
  const all = useMemo(() => [...templates, ...BUILT_IN_TEMPLATES], [templates]);
  const choose = (id: string) => {
    const template = all.find(item => item.id === id);
    onStart(template ? creationStart(template) : null);
  };
  const option = (template: { readonly id: string; readonly name: string; readonly setup: ProjectSetupV1 }) =>
    ({ value: template.id, label: template.name, description: setupSummary(template.setup) });
  const chosen = all.find(item => item.id === start?.id);
  const problems = chosen ? setupProblems(chosen.setup, lookStates) : [];
  const value = chosen?.id ?? BLANK;
  // One set of radios under two headings: the shared name keeps the arrow keys moving through all of it.
  const group = (label: string, options: { value: string; label: string; description: string }[], hideLabel = false) =>
    <RadioGroup className="[&>span:first-child]:pb-1" hideLabel={hideLabel} label={label} name="project-start-from" onValueChange={choose} options={options} value={value} />;
  // Nothing of the person's own yet: there is nothing to edit.
  const manage = templates.length > 0 ? onManage : undefined;
  return <div className="space-y-2" data-project-start-from="true">
    <p className={DIALOG_SECTION_LABEL_CLASS}>{COPY.startFrom}</p>
    <div className="-mx-1 max-h-[min(300px,38vh)] space-y-3 overflow-y-auto px-2.5 py-1">
      {group(COPY.startFrom, [{ value: BLANK, label: COPY.blank, description: COPY.blankHelp }], true)}
      {templates.length > 0 ? group(COPY.yours, templates.map(option)) : null}
      {group(COPY.builtIn, BUILT_IN_TEMPLATES.map(option))}
    </div>
    {chosen?.setup.instructions ? <div className="max-h-[112px] overflow-y-auto px-1.5 text-[12px] leading-4 text-secondary" data-project-start-instructions="true">
      <p className="font-medium">{COPY.askTold}</p>
      <ul>{COPY.instructionLines(chosen.setup.instructions).map((line, index) => <li key={index}>{line}</li>)}</ul>
    </div> : null}
    {problems.length > 0 ? <ul className="space-y-0.5 rounded-floating bg-warn-surface px-3 py-2 text-[12px] text-primary" data-project-start-problems="true">
      {problems.map(problem => <li key={problem}>{problem}</li>)}
    </ul> : null}
    {onImportFolder || manage ? <div className="flex flex-wrap items-center gap-1">
      {onImportFolder ? <button className={GHOST} data-project-start-folder="true" onClick={onImportFolder} type="button">
        <FolderInput aria-hidden="true" className="h-3.5 w-3.5" />{COPY.fromFolder}</button> : null}
      {manage ? <button className={GHOST} data-project-start-manage="true" onClick={manage} type="button">
        <LayoutGrid aria-hidden="true" className="h-3.5 w-3.5" />{COPY.manage}</button> : null}
    </div> : null}
  </div>;
}
