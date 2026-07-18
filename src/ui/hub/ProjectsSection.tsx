import { Suspense, lazy, useEffect, useState } from 'react';

import { Cloud, FolderKanban, FolderPlus } from 'lucide-react';

import { useLibraryStore } from '@/state/libraryStore';
import { Dialog, DialogButtons } from '@/ui/primitives';
import { ProjectCard, PROJECT_COLOR_HEX } from '@/ui/projects/ProjectCard';
import { BrowserRefreshButton, RemoteProjectActions } from '@/ui/projects/SyncControls';
import { filterProjects, sortProjects } from '@/ui/projects/browserModel';

/**
 * `ProjectDetail` pulls in `SyncControls` + `detailModel` (and, when hosted, the
 * sync backend seam) — none of which the landing grid needs. Split behind its own
 * `lazy()` boundary so the eager hub entry chunk carries only the grid + cards
 * (brief: ProjectsSection + ProjectCard eager, ProjectDetail lazy on card-open).
 */
const ProjectDetailLazy = lazy(() =>
  import('@/ui/projects/ProjectDetail').then((module) => ({ default: module.ProjectDetail })),
);

/**
 * `ProjectsSection` — the Projects pane of the IMP8 Project Hub. It is the IMP7
 * `ProjectsBrowser` body (card grid, filter, New project, refresh, remote-only
 * "In cloud" cards, and the on-select detail view) lifted out of its old
 * absolutely-positioned overlay: the hub shell now owns the full-bleed layout, the
 * leave affordance, and Esc, so the overlay chrome (inset/z-40 wrapper, close
 * button, own Esc handler, `#projects-browser` region) is gone. Every
 * `data-project-*` attribute is preserved byte-identical for the e2e contract.
 *
 * Reads/writes the shared hub state on {@link useLibraryStore} (`hubProjectId` /
 * `selectHubProject`); it is propless so it drops straight into the hub's
 * `projectsSlot`. Eager on the landing path — the grid + cards ship in the entry
 * chunk; only {@link ProjectDetailLazy} defers.
 */
export function ProjectsSection() {
  const hydrated = useLibraryStore((state) => state.hydrated);
  const projects = useLibraryStore((state) => state.projects);
  const remoteProjects = useLibraryStore((state) => state.remoteProjects);
  const hubProjectId = useLibraryStore((state) => state.hubProjectId);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const createProject = useLibraryStore((state) => state.createProject);
  const selectHubProject = useLibraryStore((state) => state.selectHubProject);

  const [filter, setFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  // The inner dialogs (`ProjectDetail`'s delete/remove confirms, a remote card's
  // cloud-delete) report their open state through these setters. The hub shell now
  // owns Esc, so nothing local consumes the flags today; they are retained from the
  // overlay era so a future hub-level Esc guard can stand down while a dialog shows.
  const [, setDetailDialogOpen] = useState(false);
  const [, setCloudDialogOpen] = useState(false);

  useEffect(() => {
    if (!hydrated) {
      void hydrateLibrary();
    }
  }, [hydrated, hydrateLibrary]);

  const visibleProjects = filterProjects(sortProjects(projects), filter);
  const selectedProject = hubProjectId
    ? projects.find((project) => project.id === hubProjectId) ?? null
    : null;

  const trimmedCreateName = createName.trim();
  const canCreate = trimmedCreateName.length > 0;

  const openCreate = () => {
    setCreateName('');
    setCreateOpen(true);
  };
  const submitCreate = () => {
    if (!canCreate) {
      return;
    }
    void createProject(trimmedCreateName).then((project) => {
      selectHubProject(project.id);
    });
    setCreateOpen(false);
  };

  const hasNothing = projects.length === 0 && remoteProjects.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-3 border-b border-border bg-panel px-4 py-2.5">
        <span className="numeric text-[11px] text-muted" data-project-count>
          {projects.length === 1 ? '1 project' : projects.length.toString() + ' projects'}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <input
            aria-label="Filter projects"
            className="focus-ring h-7 w-44 rounded border border-border bg-input px-2 text-[12px] text-primary placeholder:text-muted"
            data-project-filter="true"
            onChange={(event) => setFilter(event.currentTarget.value)}
            placeholder="Filter projects…"
            type="search"
            value={filter}
          />
          <button
            className="focus-ring inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
            data-project-create="true"
            onClick={openCreate}
            type="button"
          >
            <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
            New project
          </button>
          <BrowserRefreshButton />
        </div>
      </header>

      {selectedProject ? (
        <Suspense fallback={<ProjectDetailSkeleton />}>
          <ProjectDetailLazy
            onBack={() => selectHubProject(null)}
            onDialogOpenChange={setDetailDialogOpen}
            project={selectedProject}
          />
        </Suspense>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {hasNothing ? (
            <div className="grid h-full place-items-center">
              <div
                className="max-w-sm rounded border border-border bg-panel-raised p-6 text-center"
                data-projects-empty="true"
              >
                <FolderKanban aria-hidden="true" className="mx-auto h-8 w-8 text-muted" />
                <p className="mt-3 text-[13px] font-medium text-primary">No projects yet</p>
                <p className="mt-1 text-[12px] text-muted">
                  Projects are durable, named collections of your documents — saved on this device.
                </p>
                <button
                  className="focus-ring mt-4 inline-flex h-8 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
                  data-project-create-first="true"
                  onClick={openCreate}
                  type="button"
                >
                  <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
                  Create your first project
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {visibleProjects.length > 0 ? (
                <div
                  className="grid gap-3"
                  data-project-grid="true"
                  style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}
                >
                  {visibleProjects.map((project) => (
                    <ProjectCard key={project.id} onOpen={selectHubProject} project={project} />
                  ))}
                </div>
              ) : projects.length > 0 ? (
                <p className="text-[12px] text-muted" data-project-filter-empty="true">
                  No projects match “{filter.trim()}”.
                </p>
              ) : null}

              {remoteProjects.length > 0 ? (
                <section aria-label="Projects in the cloud" data-remote-project-section="true">
                  <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-secondary">
                    <Cloud aria-hidden="true" className="h-3.5 w-3.5" />
                    In cloud
                  </h3>
                  <div
                    className="grid gap-3"
                    style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}
                  >
                    {remoteProjects.map((remote) => (
                      <div
                        className="flex flex-col overflow-hidden rounded border border-dashed border-border bg-panel-raised/60 opacity-70"
                        data-remote-project-card={remote.id}
                        key={remote.id}
                      >
                        <div className="relative aspect-[4/3] w-full overflow-hidden bg-input">
                          {remote.thumbnail ? (
                            <img alt="" className="h-full w-full object-cover" src={remote.thumbnail} />
                          ) : (
                            <div className="grid h-full w-full place-items-center text-muted">
                              <Cloud aria-hidden="true" className="h-8 w-8" />
                            </div>
                          )}
                        </div>
                        <div className="flex min-w-0 flex-col gap-1 p-2.5">
                          <div className="flex items-center gap-1.5">
                            {remote.colorTag ? (
                              <span
                                aria-hidden="true"
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: PROJECT_COLOR_HEX[remote.colorTag] }}
                              />
                            ) : null}
                            <span className="truncate text-[13px] font-medium text-primary">{remote.name}</span>
                          </div>
                          <div className="numeric flex items-center justify-between gap-2 text-[11px] text-muted">
                            <span>
                              {remote.documentCount === 1
                                ? '1 document'
                                : remote.documentCount.toString() + ' documents'}
                            </span>
                            <span data-remote-project-badge="true">In cloud</span>
                          </div>
                          <RemoteProjectActions
                            onDialogOpenChange={setCloudDialogOpen}
                            remoteId={remote.id}
                            remoteName={remote.name}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </div>
      )}

      <Dialog onOpenChange={setCreateOpen} open={createOpen} title="New Project">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submitCreate();
          }}
        >
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <span className="text-[11px] text-muted">Name</span>
            <input
              autoFocus
              className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
              data-project-create-name="true"
              onChange={(event) => setCreateName(event.currentTarget.value)}
              placeholder="Untitled project"
              value={createName}
            />
          </div>
          <DialogButtons actionLabel="Create" disabled={!canCreate} onCancel={() => setCreateOpen(false)} />
        </form>
      </Dialog>
    </div>
  );
}

/** Lightweight fallback while the lazy detail chunk loads on card-open. */
function ProjectDetailSkeleton() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4" data-project-detail-skeleton="true">
      <div className="h-7 w-40 animate-pulse rounded bg-panel-raised" />
      <div className="mt-3 h-5 w-32 animate-pulse rounded bg-panel-raised" />
      <div className="mt-4 h-[72px] w-full animate-pulse rounded bg-panel-raised" />
      <div
        className="mt-5 grid gap-3"
        style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))' }}
      >
        {[0, 1, 2].map((index) => (
          <div className="aspect-[4/3] animate-pulse rounded bg-panel-raised" key={index} />
        ))}
      </div>
    </div>
  );
}
