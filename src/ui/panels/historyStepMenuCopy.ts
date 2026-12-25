export const HISTORY_STEP_MENU_COPY = {
  menu: 'Step actions',
  takeOut: 'Take Out This Step',
  takenOut: (name: string) => `Took out ${name ? `“${name}”` : 'the step'}. The steps after it stay.`,
  asBefore: 'Show as Before',
  openedAsBefore: 'Show the Opened Photo as Before',
  alreadyShown: 'This is the photo as it is now',
  finishEdit: 'Finish the edit on the canvas first.',
  notReached: 'That step could not be shown as Before. Try again.',
  refused: {
    undone: 'This step is undone',
    other: 'Only an effect or a layer that was added can be taken out',
    gone: 'It was deleted, or merged into the photo',
    locked: 'Its layer is locked',
    clipped: 'Another layer is clipped to it',
  },
} as const;
