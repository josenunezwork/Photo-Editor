import { useEffect, useRef, useState } from 'react';
import { readProjectBackupLooks } from '@/lib/library/projectBackupLooks';
import { parseProjectLookFileText, type ImportedProjectLook } from './projectMethodShare';
import { BUTTON } from './projectMethodsStyles';

const COPY = {
  title: 'From your project backup',
  help: 'Try a look on this project’s photos before you use it.',
  tryLook: (name: string) => `Try the look ${name}`,
  failed: (name: string) => `The look “${name}” can’t be used here.`,
};

/**
 * Looks that came back with a project backup. Each goes through the look file's import path, so it is tried on this
 * project's samples before it can be saved or run. A look saved under the same name since then is no longer offered.
 */
export function ProjectMethodBackupLooksBar({ projectId, savedNames, disabled = false, onStart }: {
  readonly projectId: string;
  readonly savedNames: readonly string[];
  readonly disabled?: boolean;
  readonly onStart: (look: ImportedProjectLook) => void;
}) {
  const [looks] = useState(() => readProjectBackupLooks(projectId));
  const [failed, setFailed] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const shown = looks.filter(look => !savedNames.includes(look.name));
  if (shown.length === 0) return null;

  const start = async (name: string, text: string) => {
    if (disabled || starting) return;
    setStarting(true);
    setFailed(null);
    try {
      const result = await parseProjectLookFileText(text);
      if (!live.current) return;
      if (result.status === 'ready') onStart(result.look);
      else setFailed(name);
    } catch {
      if (live.current) setFailed(name);
    } finally {
      if (live.current) setStarting(false);
    }
  };

  return <div aria-labelledby="project-methods-backup-looks" className="grid gap-1.5" data-project-method-backup-looks="true" role="group">
    <p className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
      <span className="font-medium text-primary" id="project-methods-backup-looks">{COPY.title}</span>
      <span className="text-secondary">{COPY.help}</span>
    </p>
    <div className="flex flex-wrap gap-2">
      {shown.map((look, index) => <button aria-disabled={starting || undefined} aria-label={COPY.tryLook(look.name)} className={`${BUTTON} max-w-[240px]`}
        disabled={disabled} key={`${look.name}-${index.toString()}`} onClick={() => void start(look.name, look.text)} type="button">
        <span className="min-w-0 truncate">{look.name}</span>
      </button>)}
    </div>
    {failed ? <p className="text-[12px] text-primary" role="status">{COPY.failed(failed)}</p> : null}
  </div>;
}
