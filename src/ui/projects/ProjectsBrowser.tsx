import { useEffect, useState } from 'react';

import { Cloud, FolderKanban, FolderPlus, X } from 'lucide-react';

import { useLibraryStore } from '@/state/libraryStore';
import { Dialog, DialogButtons } from '@/ui/primitives';

import { ProjectCard, PROJECT_COLOR_HEX } from './ProjectCard';
import { ProjectDetail } from './ProjectDetail';
import { BrowserRefreshButton, RemoteProjectActions } from './SyncControls';
import { filterProjects, sortProjects } from './browserModel';

/**
 * `ProjectsBrowser` — the IMP7 full-content Projects browser (free in both
 * editions). It is an absolutely-positioned overlay mounted inside the
 * always-mounted `#canvas-workspace` (see `CanvasView`), toggled by the
 * `browserOpen` flag in {@link useLibraryStore}; the canvas / Home tree stays
 * mounted underneath so the IMP6 e2e-safe contract holds. This lane lands the
 * grid, cards, create flow, and a detail-view placeholder (IMP7-09 replaces the
 * interior; IMP7-10 wires the remote-card actions and sync badges).
 *
 * Lazily imported from `CanvasView` — hence the default export — keeping the
 * browser/detail UI out of the eager main chunk (the ProjectPanel lazy precedent).
 */
export default function ProjectsBrowser() {
  const hydrated = useLibraryStore((state) => state.hydrated);
  const projects = useLibraryStore((state) => state.projects);
  const remoteProjects = useLibraryStore((state) => state.remoteProjects);
  const browserProjectId = useLibraryStore((state) => state.browserProjectId);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const createProject = useLibraryStore((state) => state.createProject);
  const closeProjectsBrowser = useLibraryStore((state) => state.closeProjectsBrowser);
  const selectBrowserProject = useLibraryStore((state) => state.selectBrowserProject);

  const [filter, setFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  // True while a confirm dialog owned by the detail view is open — the detail view
  // reports it so this overlay's Esc handler stands down (the dialog owns its Esc).
  const [detailDialogOpen, setDetailDialogOpen] = useState(false);
  // Same coordination for a cloud dialog owned by a remote-card action (the
  // "Delete from cloud" confirm) — its Esc must dismiss the dialog, not the overlay.
  const [cloudDialogOpen, setCloudDialogOpen] = useState(false);

  useEffect(() => {
    if (!hydrated) {
      void hydrateLibrary();
    }
  }, [hydrated, hydrateLibrary]);

  // Esc closes the browser — but only when no inner dialog is open, so the first
  // Esc dismisses the Create dialog (Radix handles that) rather than the overlay.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !createOpen && !detailDialogOpen && !cloudDialogOpen) {
        event.preventDefault();
        closeProjectsBrowser();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createOpen, detailDialogOpen, cloudDialogOpen, closeProjectsBrowser]);

  const visibleProjects = filterProjects(sortProjects(projects), filter);
  const selectedProject = browserProjectId
    ? projects.find((project) => project.id === browserProjectId) ?? null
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
      selectBrowserProject(project.id);
    });
    setCreateOpen(false);
  };

  const hasNothing = projects.length === 0 && remoteProjects.length === 0;

  return (
    <div
      aria-label="Projects"
      className="absolute inset-0 z-40 flex flex-col bg-app"
      data-projects-browser="true"
      id="projects-browser"
      role="region"
    >
      <header className="flex items-center gap-3 border-b border-border bg-panel px-4 py-2.5">
        <FolderKanban aria-hidden="true" className="h-4 w-4 shrink-0 text-secondary" />
        <h2 className="text-[13px] font-semibold text-primary">Projects</h2>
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
          <button
            aria-label="Close projects"
            className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary"
            data-project-close="true"
            onClick={closeProjectsBrowser}
            type="button"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      </header>

      {selectedProject ? (
        <ProjectDetail
          onBack={() => selectBrowserProject(null)}
          onDialogOpenChange={setDetailDialogOpen}
          project={selectedProject}
        />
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
                    <ProjectCard key={project.id} onOpen={selectBrowserProject} project={project} />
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
