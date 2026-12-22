import { navigatorRememberedCentre, type NavigatorRememberedView } from './navigatorViewMemoryModel';

export const navigatorViewMemoryCopy = {
  title: 'Remembered view',
  remember: 'Remember View',
  replace: 'Replace',
  replaceName: 'Replace remembered view',
  return: 'Return to View',
  forget: 'Forget View',
  rememberTooltip: 'Keep this zoom and position to come back to, until you leave Navigator',
  replaceTooltip: 'Keep the current zoom and position instead',
  returnTooltip: 'Go back to the remembered zoom and position',
  forgetTooltip: 'Forget the remembered view',
  unavailableTooltip: 'Wait for the canvas to load, then remember a view',
  canvasUnavailableTooltip: 'Wait for the canvas to load, then return',
  noMemory: 'Remember a view before returning to it.',
  unavailable: 'The canvas is not ready yet. Try Remember View again in a moment.',
  canvasUnavailable: 'The canvas is not ready yet. Try Return to View again in a moment.',
  retired: 'The remembered view was cleared because the document changed or Navigator was closed.',
  returned: 'Returned to the remembered view.',
  unconfirmed: 'Return could not be confirmed. Inspect the current view before returning again.',
  superseded: 'Navigation changed during Return to View. Inspect the current view before returning again.',
  forgotten: 'Forgot the remembered view.',
} as const;

/** These outcomes leave the person something to do or know; every other notice is only announced. */
const ATTENTION: ReadonlySet<string> = new Set([
  navigatorViewMemoryCopy.noMemory,
  navigatorViewMemoryCopy.unavailable,
  navigatorViewMemoryCopy.canvasUnavailable,
  navigatorViewMemoryCopy.retired,
  navigatorViewMemoryCopy.unconfirmed,
  navigatorViewMemoryCopy.superseded,
]);

export function navigatorNoticeNeedsAttention(notice: string | null): boolean {
  return notice !== null && ATTENTION.has(notice);
}

function cameraNumber(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function navigatorRememberedDestination(memory: NavigatorRememberedView): string {
  const centre = navigatorRememberedCentre(memory);
  return cameraNumber(memory.zoom * 100) + '% · Center: x ' + cameraNumber(centre.x)
    + ', y ' + cameraNumber(centre.y) + ' px';
}

export function navigatorRememberedNotice(replaced: boolean, memory: NavigatorRememberedView): string {
  return (replaced ? 'Replaced the remembered view: ' : 'Remembered view: ')
    + navigatorRememberedDestination(memory) + '.';
}
