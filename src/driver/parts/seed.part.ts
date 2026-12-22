/**
 * `seed`: deterministic starting states from bytes the caller supplies. A project is made through
 * the same queue a folder dropped on the Project Hub uses (`requestDropProject`), then named and
 * labelled through the library store actions the Project options menu calls; a single photo opens
 * through the editor's own `openImageFile`, as a drop on the editor does. No storage, no network:
 * the drop path does the saving exactly as it does for a person.
 */
import { useLibraryStore } from '@/state/libraryStore';
import { requestDropProject } from '@/ui/hub/hubDropProject';
import { createSampleProductFiles } from '@/ui/hub/hubSampleProducts';
import { SAMPLE_PRODUCT_FOLDER_NAME } from '@/ui/hub/hubSampleProductSpecs';
import { useEditorStore } from '@/state/editorStore';

import type { ColorLabelId, DriverFile, DriverPart, DriverSeed } from '@/driver/driverApi';
import { requireCanvasActions, showProjects } from './navigate.part';

export const SEED_MAX_FILES = 200;
export const SEED_MAX_BYTES = 50 * 1024 * 1024;
export const SEED_PROJECT_TIMEOUT_MS = 120_000;
const DRIVER_IMAGE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp']);
const HELD_OUT_NAME = /holdout|heldout/i;
const PATH_SEPARATOR = /[/\\]/;

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function checkName(name: unknown, what: string): string {
  if (typeof name !== 'string' || name.trim() === '') throw new Error(`Driver seed refused: ${what} needs a name.`);
  if (PATH_SEPARATOR.test(name)) throw new Error(`Driver seed refused: ${what} name "${name}" contains a path separator.`);
  if (HELD_OUT_NAME.test(name)) throw new Error(`Driver seed refused: ${what} name "${name}" names held-out data.`);
  return name;
}

/**
 * Validates caller files and builds `File`s, refusing non-image types, path-like or held-out names,
 * more than {@link SEED_MAX_FILES} files or more than {@link SEED_MAX_BYTES} in all. Throws before
 * anything is requested.
 */
export function driverFilesToFiles(files: readonly DriverFile[]): File[] {
  if (!Array.isArray(files) || files.length === 0) throw new Error('Driver seed refused: no files.');
  if (files.length > SEED_MAX_FILES) throw new Error(`Driver seed refused: the file count ${files.length.toString()} is over the limit of ${SEED_MAX_FILES.toString()}.`);
  let total = 0;
  return files.map((file) => {
    const name = checkName(file.name, 'a file');
    if (!DRIVER_IMAGE_TYPES.has(file.type)) throw new Error(`Driver seed refused: "${name}" has type ${String(file.type)}; only PNG, JPEG and WebP.`);
    const bytes = typeof file.bytes === 'string' ? decodeBase64(file.bytes) : file.bytes;
    if (!(bytes instanceof Uint8Array)) throw new Error(`Driver seed refused: "${name}" has no bytes.`);
    total += bytes.byteLength;
    if (total > SEED_MAX_BYTES) throw new Error(`Driver seed refused: the total size is over the limit of ${SEED_MAX_BYTES.toString()} bytes.`);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new File([copy], name, { type: file.type });
  });
}

/**
 * Hands `files` to the drop queue as one folder named `folderName` and resolves with the id of the
 * project it creates. Shows Projects first, because the queue is read by the Projects section.
 */
export function dropAsProject(
  win: Window,
  files: readonly File[],
  folderName: string,
  openInTabs: () => void,
  timeoutMs = SEED_PROJECT_TIMEOUT_MS,
): Promise<{ projectId: string }> {
  const before = new Set(useLibraryStore.getState().projects.map((project) => project.id));
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (outcome: { projectId: string } | Error) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      win.clearTimeout(timer);
      if (outcome instanceof Error) reject(outcome);
      else resolve(outcome);
    };
    // Only the project this drop made: new, and named for this folder (or its " (n)" variant).
    const check = () => {
      const created = useLibraryStore.getState().projects.find((project) => !before.has(project.id)
        && project.deletedAt === undefined && isDropNameFor(project.name, folderName));
      if (created) finish({ projectId: created.id });
    };
    const unsubscribe = useLibraryStore.subscribe(check);
    const timer = win.setTimeout(() => {
      finish(new Error(`Driver seed timed out after ${timeoutMs.toString()} ms waiting for the project "${folderName}"; is the Projects screen showing?`));
    }, timeoutMs);
    showProjects();
    requestDropProject({
      files,
      handles: files.map(() => null),
      folderName,
      openInTabs: () => {
        openInTabs();
        finish(new Error(`Driver seed: the drop for "${folderName}" opened as editor tabs instead of a project.`));
      },
    });
    check();
  });
}

function isDropNameFor(name: string, folderName: string): boolean {
  if (name === folderName) return true;
  if (!name.startsWith(`${folderName} (`)) return false;
  return /^\(\d+\)$/.test(name.slice(folderName.length + 1));
}

// One driver seed at a time: an overlapping seed waits, so each sees only its own drop's project.
let seedChain: Promise<unknown> = Promise.resolve();
function serialized<T>(run: () => Promise<T>): Promise<T> {
  const next = seedChain.then(run, run);
  seedChain = next.catch(() => undefined);
  return next;
}

async function labelProject(projectId: string, name: string, colorLabel: ColorLabelId | undefined): Promise<void> {
  const library = useLibraryStore.getState();
  const project = library.projects.find((candidate) => candidate.id === projectId);
  // A name already in use gets a " (n)" suffix from the drop; rename it as the options menu does.
  if (project && project.name !== name) await library.renameProject(projectId, name);
  if (colorLabel !== undefined) await library.setProjectColor(projectId, colorLabel === 'none' ? null : colorLabel);
}

export function createSeed(win: Window): DriverSeed {
  const sampleProject = (): Promise<{ projectId: string }> => serialized(async () => {
    // The "Sample products" button: draw the photos, show Projects, queue them as one folder.
    const files = await createSampleProductFiles();
    return dropAsProject(win, files, SAMPLE_PRODUCT_FOLDER_NAME, () => {
      void requireCanvasActions().openFileList(files, {});
    });
  });
  return {
    sampleProject,
    project: async ({ name, files, colorLabel }) => {
      const projectName = checkName(name, 'the project').trim();
      const built = files === 'sample' ? null : driverFilesToFiles(files);
      return serialized(async () => {
        const made = await dropAsProject(win, built ?? await createSampleProductFiles(), projectName, () => undefined);
        await labelProject(made.projectId, projectName, colorLabel);
        return made;
      });
    },
    openImage: async (file, o) => {
      const [built] = driverFilesToFiles([file]);
      const mode = o?.as === 'layer' ? 'place' : 'open';
      if (mode === 'place' && !useEditorStore.getState().document) throw new Error('Driver seed: placing a layer needs an open document.');
      const opened = await requireCanvasActions().openImageFile(built!, mode);
      const documentId = useEditorStore.getState().document?.id;
      if (opened === false || !documentId) throw new Error(`Driver seed: "${built!.name}" did not open.`);
      return { documentId };
    },
  };
}

const part: DriverPart = {
  name: 'seed',
  install: (ctx) => ({ seed: createSeed(ctx.window) }),
};
export default part;
