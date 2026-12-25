export const HISTORY_STEP_MENU_COPY = {
  menu: 'Step actions',
  takeOut: 'Take Out This Step',
  takeOutLabel: (name: string) => 'Take out ' + name,
  takenOut: (name: string) => `Took out “${name}”. The steps after it stay.`,
  asBefore: 'Show as Before',
  openedAsBefore: 'Show the Opened Photo as Before',
  alreadyShown: 'This is the photo as it is now',
  finishEdit: 'Finish the edit on the canvas first.',
  notReached: 'That step could not be shown as Before. Try again.',
  refused: {
    undone: 'This step is undone',
    other: 'Only an added effect or layer can be taken out',
    gone: 'It was deleted, or merged into the photo',
    locked: 'Its layer is locked',
    'group-locked': 'Its group is locked',
    clipped: 'Another layer is clipped to it',
  },
} as const;
