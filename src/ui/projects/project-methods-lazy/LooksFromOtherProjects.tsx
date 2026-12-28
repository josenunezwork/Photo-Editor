import { useEffect, useState } from 'react';
import { ProjectMethodOtherProjectsView } from './ProjectMethodShareList';
import { readOtherProjectMethods, type OtherProjectSavedLook } from './projectMethodShare';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

/** A project without a look of its own offers the ones saved elsewhere, so a new folder starts from the look the shop already has. */
export function LooksFromOtherProjects({ offered, projectId, busy, onSelect }: {
  readonly offered: boolean;
  readonly projectId: string;
  readonly busy: boolean;
  readonly onSelect: (look: OtherProjectSavedLook) => void;
}) {
  const [looks, setLooks] = useState<readonly OtherProjectSavedLook[] | null>(null);
  useEffect(() => {
    if (!offered) { setLooks([]); return; }
    const controller = new AbortController();
    setLooks(null);
    // A failed read shows the plain empty line; Import… says what went wrong.
    readOtherProjectMethods(projectId, undefined, controller.signal).catch(() => [])
      .then(items => { if (!controller.signal.aborted) setLooks(items); });
    return () => controller.abort();
  }, [offered, projectId]);
  if (!looks?.length) return <p className="text-[12px] text-secondary">{looks ? COPY.noSaved : COPY.otherProjectsLoading}</p>;
  return <div data-project-method-looks-elsewhere="true"><ProjectMethodOtherProjectsView busy={busy} failed={false} looks={looks} onSelect={onSelect} /></div>;
}
