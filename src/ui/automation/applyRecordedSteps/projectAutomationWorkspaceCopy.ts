import { APP_NAME } from '@/lib/brand';
import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_AUTOMATION_SCOPE_COPY = {
  retained: 'Each photo the steps change is saved as an editable version in this project. A photo that stays the same or needs a check gets no new version. Existing versions and original files stay available. A photo with no free version slots cannot be saved.',
};

export function projectAutomationDiscardLocalWorkCopy(options: {
  intent: boolean;
  localCleanup: boolean;
}): { body: string; confirmLabel: string; title: string } {
  if (options.intent && options.localCleanup) return {
    body: 'This discards the current local Project Intent draft, plan, reviewer work, treatment regions, proposals, and reviewed result. Nothing is queued or approved. Content already sent cannot be retracted.',
    confirmLabel: 'Discard Local Work',
    title: 'Discard Local Work?',
  };
  if (options.intent) return {
    body: 'This discards the current local Project Intent draft, plan, and reviewer work. Nothing is queued or approved. Content already sent for planning cannot be retracted.',
    confirmLabel: 'Discard Project Intent Work',
    title: 'Discard Project Intent Work?',
  };
  return {
    body: 'This discards the current local treatment regions, proposals, and reviewed result. Downloaded copies are unchanged. Content already sent for an optional suggestion cannot be retracted.',
    confirmLabel: 'Discard Local Work',
    title: 'Discard Local Work?',
  };
}

export const PROJECT_AUTOMATION_LOCAL_COPY = {
  title: 'Apply Recorded Steps',
  close: 'Close Apply Recorded Steps',
  description: 'Do the same steps on many photos.',
  opening: 'Choose steps, then the photos to apply them to.',
  projectUnavailable: 'Project unavailable',
  steps: 'Steps',
  stepsLabel: 'Choose steps',
  yourSteps: 'Your Steps',
  builtInSteps: 'Built In',
  noOwnSteps: 'To add your own, edit a photo, then choose Save These Steps… in the History panel’s ⋯ menu. Steps saved with Record are in this project’s ⋯ menu, under Run Automation…',
  stepsChanged: 'Steps changed.',
  values: 'Fill In',
  photos: 'Photos',
  selectAll: 'Select All',
  selectNone: 'Select None',
  choosePhotos: 'Choose at least one photo.',
  noPhotos: 'This project has no photos yet.',
  projectGone: 'This project is no longer available.',
  /** Beside the Apply button: only its press starts the run. */
  nothingYet: 'Nothing is opened or changed until you apply the steps.',
  queueing: 'Starting…',
  queueingStatus: 'One moment. This window can close once the run is added.',
  queued: 'Run Added',
  submitted: `You can close this window. The run continues while ${APP_NAME} stays open.`,
  queuedDescription: 'See progress and results in Activity.',
  queuedAnnouncement: 'Run added.',
  viewActivity: 'View Activity',
  existing: 'Already Added',
  existingStatus: (status: string) => `This run was already in Activity. Status: ${status}.`,
  matchingStatus: (status: string) => `This run was already added. Status: ${status}.`,
  preparing: 'Starting the run.',
  failed: 'Couldn’t start the run. Nothing was changed. Try again.',
  needsAttention: 'The run didn’t start.',
  another: 'Apply Other Steps',
};

export const PROJECT_AUTOMATION_APPLY_COPY = {
  action: (photos: number) => `Apply to ${countNoun(photos, 'Photo')}`,
  chosen: (chosen: number, total: number) => chosen === total ? countNoun(total, 'photo') : `${chosen} of ${countNoun(total, 'photo')}`,
  /** A selection made in the project grid is the starting scope; this widens it to the project. */
  allPhotos: (total: number) => `Use All ${countNoun(total, 'Photo')}`,
  downloads: (files: number) => `These steps also download ${countNoun(files, 'file')} for each photo.`,
  recordedHere: 'You recorded these steps on this photo.',
  /** The start of the description History used to store; it promised steps that no longer exist. */
  oldHistoryDescription: 'Recorded locally from selected editor history steps.',
  missingValue: (label: string) => `Fill in “${label}” first.`,
};
