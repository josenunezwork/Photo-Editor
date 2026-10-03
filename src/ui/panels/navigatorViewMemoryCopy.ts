import { navigatorRememberedCentre, type NavigatorRememberedView } from './navigatorViewMemoryModel';

export const navigatorViewMemoryCopy = {
  title: 'Remembered View',
  remember: 'Remember View',
  replace: 'Replace Remembered View',
  return: 'Return to View',
  forget: 'Forget View',
  empty: 'Remember this view, explore, then return.',
  temporary: 'Temporary for this Navigator visit. Remembers coordinates; edits can change the content there.',
  rememberTooltip: 'Remember the current zoom and canvas centre',
  replaceTooltip: 'Replace the remembered destination with the current view',
  returnTooltip: 'Return to the remembered zoom and document point',
  forgetTooltip: 'Forget the temporary destination',
  unavailableTooltip: 'Use a measured canvas in the open Navigator panel to remember a view',
  noMemoryTooltip: 'Remember a view to return to it',
  canvasUnavailableTooltip: 'Use a measured canvas to return to the remembered view',
  noMemory: 'Remember a view before returning to it.',
  unavailable: 'The canvas view is unavailable. Remember a view when the canvas is ready in Navigator.',
  canvasUnavailable: 'The canvas is not measured. Return to View is available when the canvas is ready.',
  retired: 'The remembered view was forgotten because its document or Navigator visit changed.',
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
