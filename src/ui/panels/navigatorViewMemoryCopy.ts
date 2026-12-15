import { navigatorRememberedCentre, type NavigatorRememberedView } from './navigatorViewMemoryModel';

export const navigatorViewMemoryCopy = {
  title: 'Remembered View',
  remember: 'Remember View',
  replace: 'Replace',
  replaceName: 'Replace remembered view',
  return: 'Return to View',
  forget: 'Forget View',
  empty: 'Remember this view, explore, then return.',
  temporary: 'Forgotten when you leave Navigator.',
  rememberTooltip: 'Remember the current zoom and canvas centre',
  replaceTooltip: 'Replace the remembered view with the current zoom and canvas centre',
  returnTooltip: 'Return to the remembered zoom and document point',
  forgetTooltip: 'Forget the remembered view',
  forgetNoMemory: 'Nothing remembered to forget.',
  unavailableTooltip: 'Wait for the canvas to load, then remember a view',
  noMemoryTooltip: 'Remember a view to return to it',
  canvasUnavailableTooltip: 'Wait for the canvas to load, then return',
  noMemory: 'Remember a view before returning to it.',
  unavailable: 'The canvas view is unavailable. Remember a view when the canvas is ready in Navigator.',
  canvasUnavailable: 'The canvas is not ready yet. Try Return to View again in a moment.',
  retired: 'The remembered view was cleared because the document changed or Navigator was closed.',
  returned: 'Returned to the remembered view.',
  unconfirmed: 'Return could not be confirmed. Inspect the current view before returning again.',
  superseded: 'Navigation changed during Return to View. Inspect the current view before returning again.',
  forgotten: 'Forgot the remembered view.',
} as const;

function cameraNumber(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function navigatorRememberedDestination(memory: NavigatorRememberedView): string {
  const centre = navigatorRememberedCentre(memory);
  return cameraNumber(memory.zoom * 100) + '% · Centre: x ' + cameraNumber(centre.x)
    + ', y ' + cameraNumber(centre.y) + ' px';
}

export function navigatorRememberedNotice(replaced: boolean, memory: NavigatorRememberedView): string {
  return (replaced ? 'Replaced the remembered view: ' : 'Remembered view: ')
    + navigatorRememberedDestination(memory) + '.';
}
