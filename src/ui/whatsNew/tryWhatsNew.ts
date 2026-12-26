import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { agentWorkspaceLeavesDockShown, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { SAMPLE_PHOTO, SECOND_SAMPLE_PHOTO, readSamplePhotoFile } from '@/ui/hub/samplePhoto';
import { personCommands } from '@/ui/layout/menuBar/personCommands';
import { WHATS_NEW_COPY } from '@/ui/layout/menuBar/whatsNewCopy';

/** How long a command may take to be ready after its photo opened. */
const READY_MS = 1500;

/** What Try It can do: open a photo, and run the commands a person has. It edits nothing by itself. */
export interface WhatsNewTry {
  readonly actions: CanvasActions;
  /** Shows the open photo, or opens the sample. A dusty sample has specks to clean. */
  readonly showPhoto: (sample?: 'clean' | 'dusty') => Promise<void>;
  /** As `showPhoto`, with a second photo open beside it. */
  readonly showTwoPhotos: () => Promise<void>;
  /** Puts Ask aside where it stands in the panels' place. */
  readonly showPanels: () => void;
  /** Opens a list of pictures in the options row, once its tool is in hand. */
  readonly openOptionsList: (list: 'text-styles') => Promise<void>;
  readonly canRun: (commandId: string) => Promise<boolean>;
  /** Runs a command, or says why it cannot run on this photo. */
  readonly run: (commandId: string) => Promise<boolean>;
}

const findCommand = (id: string) => personCommands.get().find((command) => command.id === id);

/** The command once it can run; after the wait, as it is. */
function readyCommand(id: string) {
  return new Promise<ReturnType<typeof findCommand>>((resolve) => {
    const settle = () => { window.clearTimeout(timer); off(); resolve(findCommand(id)); };
    const off = personCommands.subscribe(() => { if (findCommand(id)?.enabled) settle(); });
    const timer = window.setTimeout(settle, READY_MS);
    if (findCommand(id)?.enabled) settle();
  });
}

/** Specks in the sky and on the water that Find Specks rings at its first setting: fractions of the photo. */
const DUST = [[0.08, 0.1], [0.29, 0.06], [0.43, 0.18], [0.62, 0.05], [0.88, 0.13], [0.2, 0.38], [0.75, 0.18]] as const;

/** In the photo's pixels. A little wider, and a speck has the round core of a rivet or a printed dot, which the finder leaves alone in one browser and not in another. */
const SPECK_RADIUS = 2.2;

/** Small enough to show the specks at first sight. On a full-size photo specks this plain would have to be as large as buttons, and those the finder leaves alone. */
const DUSTY_WIDTH = 1280;

/** The sample as it might come off a dusty table, so that cleaning it shows something. */
async function dustySampleFile(): Promise<File> {
  const clean = await readSamplePhotoFile();
  const bitmap = await createImageBitmap(clean);
  const canvas = document.createElement('canvas');
  canvas.width = DUSTY_WIDTH;
  canvas.height = Math.round(DUSTY_WIDTH * bitmap.height / bitmap.width);
  const context = canvas.getContext('2d');
  if (!context) return clean;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  context.fillStyle = 'rgb(74, 52, 42)';
  for (const [x, y] of DUST) {
    context.beginPath();
    context.arc(x * canvas.width, y * canvas.height, SPECK_RADIUS, 0, Math.PI * 2);
    context.fill();
  }
  const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/png'); });
  // The sample's own name, so that Start does not count it as one of the person's recent files.
  return blob ? new File([blob], SAMPLE_PHOTO.fileName, { type: 'image/png' }) : clean;
}

async function openOptionsList(list: string): Promise<void> {
  const until = performance.now() + READY_MS;
  const seat = () => document.querySelector<HTMLElement>(`[data-tool-options-bar] [data-options-list="${list}"]`);
  while (!seat() && performance.now() < until) await new Promise(requestAnimationFrame);
  seat()?.click();
}

/** The editor as it arrives moves its panels and the keyboard, which would undo what a command did before that. */
async function editorShown(): Promise<void> {
  const until = performance.now() + READY_MS;
  while (!document.querySelector('[data-photo-drag-out]') && performance.now() < until) await new Promise(requestAnimationFrame);
  await new Promise((resolve) => { window.setTimeout(resolve, 300); });
  document.getElementById('canvas-workspace')?.focus();
}

export function whatsNewTry(actions: CanvasActions): WhatsNewTry {
  const openSample = async (file: Promise<File>) => {
    const result = await actions.openFileByMode(await file, 'open', { recordRecent: false });
    if (!result.opened) throw new Error('Sample not opened');
  };
  const showPhoto: WhatsNewTry['showPhoto'] = async (sample = 'clean') => {
    const { document: photo, hubOpen, setHubOpen } = useEditorStore.getState();
    if (!photo) await openSample(sample === 'dusty' ? dustySampleFile() : readSamplePhotoFile());
    else if (hubOpen) setHubOpen(false);
    else return;
    await editorShown();
  };
  return {
    actions,
    showPhoto,
    showTwoPhotos: async () => {
      await showPhoto();
      if (useDocumentTabsStore.getState().tabs.length > 1) return;
      await openSample(readSamplePhotoFile(SECOND_SAMPLE_PHOTO));
      await editorShown();
    },
    showPanels: () => {
      const ask = useAgentWorkspaceStore.getState();
      if (!agentWorkspaceLeavesDockShown(ask)) ask.showEditorPanels();
    },
    openOptionsList,
    canRun: async (id) => (await readyCommand(id))?.enabled === true,
    run: async (id) => {
      const command = await readyCommand(id);
      // Photo work waits for the full-size photo here as it does from the menus.
      const wait = command?.group === 'Layer' || command?.group === 'Select' ? fullResolutionBlockReason(useEditorStore.getState().document?.id) : null;
      if (!command?.enabled || wait) {
        actions.showToast(wait ?? command?.disabledReason ?? WHATS_NEW_COPY.notReady, 'info');
        return false;
      }
      await command.run();
      return true;
    },
  };
}
