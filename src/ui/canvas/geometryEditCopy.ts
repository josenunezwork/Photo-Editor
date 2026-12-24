
export const geometryEditNotReadyMessage = 'The editor isn’t ready for that change yet. Your photo is unchanged. Try again in a moment.';
export const geometryEditUnrepresentableMessage = 'This change could not be applied safely. Your photo is unchanged.';
export const geometryEditResourceLimitMessage = 'This change is too large for this device. Your photo is unchanged.';
export const geometryEditDocumentChangedMessage = 'The photo changed before this edit could start, so it was not applied. Try again.';
export function geometryEditCanvasLimitMessage(limit: number): string {
  return `The canvas is too large for this device. Your photo is unchanged. Choose up to ${limit.toLocaleString('en-US')} px per side.`;
}

export const geometryEditRotate180Label = 'Rotate 180°';

export const geometryEditProgressTitle = 'Changing Image';

