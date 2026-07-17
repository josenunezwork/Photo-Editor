import { useEffect, useState } from 'react';

import { FolderPlus, Pencil, Trash2 } from 'lucide-react';

import { useLibraryStore } from '@/state/libraryStore';
import { ConfirmDialog, Dialog, DialogButtons, Tooltip } from '@/ui/primitives';
import type { LibraryProject } from '@/lib/library/types';

/**
 * `ProjectPanel` — the Pro-only Projects dock surface (IMP6 Home & Library).
 * A durable, named collection of documents lives in {@link useLibraryStore};
 * this skeleton covers project metadata CRUD (create / rename / delete). The
 * per-document list, batch export, and open-into-tab hydration land in later
 * wave-2 items. It is lazy-loaded from {@link import('@/ui/layout/PanelDock')}
 * behind a fixed-size placeholder, mirroring the AutomationPanel precedent.
 */
export function ProjectPanel() {
  const hydrated = useLibraryStore((state) => state.hydrated);
  const projects = useLibraryStore((state) => state.projects);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const createProject = useLibraryStore((state) => state.createProject);
  const renameProject = useLibraryStore((state) => state.renameProject);
  const deleteProject = useLibraryStore((state) => state.deleteProject);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [renameTarget, setRenameTarget] = useState<LibraryProject | null>(null);
  const [renameName, setRenameName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<LibraryProject | null>(null);

  useEffect(() => {
    if (!hydrated) {
      void hydrateLibrary();
    }
  }, [hydrated, hydrateLibrary]);

  const trimmedCreateName = createName.trim();
  const trimmedRenameName = renameName.trim();
  const canCreate = trimmedCreateName.length > 0;
  const canRename = trimmedRenameName.length > 0 && trimmedRenameName !== renameTarget?.name;

  const openCreate = () => {
    setCreateName('');
    setCreateOpen(true);
  };
  const submitCreate = () => {
    if (!canCreate) {
      return;
    }
    void createProject(trimmedCreateName);
    setCreateOpen(false);
  };
  const openRename = (project: LibraryProject) => {
    setRenameTarget(project);
    setRenameName(project.name);
  };
  const submitRename = () => {
    if (!renameTarget || !canRename) {
      return;
    }
    void renameProject(renameTarget.id, trimmedRenameName);
    setRenameTarget(null);
  };
  const confirmDelete = () => {
    if (!deleteTarget) {
      return;
    }
    void deleteProject(deleteTarget.id);
    setDeleteTarget(null);
  };

  return (
    <div className="flex min-h-0 flex-col gap-3 p-3" data-project-panel="true" id="project-panel">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] leading-4 text-secondary">
          Durable, named collections of documents. Metadata is saved on this device.
        </p>
        <Tooltip content="Create a new project" side="left">
          <button
            className="focus-ring inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
            data-project-create="true"
            onClick={openCreate}
            type="button"
          >
            <FolderPlus aria-hidden="true" className="h-3.5 w-3.5" />
            New Project
          </button>
        </Tooltip>
      </div>

      {projects.length === 0 ? (
        <div
          className="rounded border border-dashed border-border bg-input px-3 py-6 text-center text-[12px] text-muted"
          data-project-empty="true"
        >
          {hydrated ? 'No projects yet. Create one to group related documents.' : 'Loading projects…'}
        </div>
      ) : (
        <ul className="space-y-1.5" data-project-list="true">
          {projects.map((project) => (
            <li
              className="flex items-center gap-2 rounded border border-border bg-panel-raised px-2.5 py-2"
              data-project-row={project.id}
              key={project.id}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-medium text-primary" data-project-name="true">
                  {project.name}
                </div>
                <div className="numeric text-[10px] text-muted">
                  {project.documents.length === 1
                    ? '1 document'
                    : project.documents.length.toString() + ' documents'}
                </div>
              </div>
              <Tooltip content={'Rename ' + project.name} side="left">
                <button
                  aria-label={'Rename project ' + project.name}
                  className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-border hover:bg-hover hover:text-primary"
                  data-project-rename={project.id}
                  onClick={() => openRename(project)}
                  type="button"
                >
                  <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
              <Tooltip content={'Delete ' + project.name} side="left">
                <button
                  aria-label={'Delete project ' + project.name}
                  className="focus-ring inline-flex h-7 w-7 items-center justify-center rounded border border-transparent text-secondary transition-colors duration-150 ease-pro hover:border-danger hover:bg-danger/10 hover:text-danger"
                  data-project-delete={project.id}
                  onClick={() => setDeleteTarget(project)}
                  type="button"
                >
                  <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            </li>
          ))}
        </ul>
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

      <Dialog
        onOpenChange={(open) => {
          if (!open) {
            setRenameTarget(null);
          }
        }}
        open={renameTarget !== null}
        title="Rename Project"
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submitRename();
          }}
        >
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <span className="text-[11px] text-muted">Name</span>
            <input
              autoFocus
              className="focus-ring h-8 rounded border border-border bg-input px-2 text-[12px] text-primary"
              data-project-rename-name="true"
              onChange={(event) => setRenameName(event.currentTarget.value)}
              value={renameName}
            />
          </div>
          <DialogButtons actionLabel="Rename" disabled={!canRename} onCancel={() => setRenameTarget(null)} />
        </form>
      </Dialog>

      <ConfirmDialog
        body={deleteTarget
          ? 'Delete the project “' + deleteTarget.name + '”? Its ' + (deleteTarget.documents.length === 1
            ? '1 document reference'
            : deleteTarget.documents.length.toString() + ' document references')
            + ' will be removed. The original files stay on your device.'
          : ''}
        confirmLabel="Delete Project"
        onConfirm={confirmDelete}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
        open={deleteTarget !== null}
        title="Delete Project"
      />
    </div>
  );
}
