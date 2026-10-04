import type { AgentRunRecipeStorageStatus } from './agentRunRecipeHandoffTypes';

export const AGENT_RUN_RECIPE_HANDOFF_COPY = {
  save: 'Save Recipe & Open Automate Project',
  create: 'Save Recipe & Create Batch Project',
  pending: 'Saving Recipe & Opening Automate Project…',
  recovering: 'Recipe Handoff in Progress…',
  check: 'Check Saved Recipe',
  retry: 'Retry Saving This Recipe',
  continue: 'Continue to Automate Project',
  open: 'Open Automate Project',
  details: 'Recipe Details',
  working: 'The requested handoff stage is still settling.',
  unavailable: 'This run or workspace visit changed. Review the current result before saving a recipe.',
  tooLarge: 'This recipe exceeds the in-tab handoff size limit. No recipe was retained or saved.',
  unreadable: 'The recipe inventory could not be read completely. It has not been replaced. You can deliberately try reading it again.',
  projectLocked: 'This attempt keeps the chosen project and recipe identity. Opening a known project again does not add the photo again.',
  missingProject: 'Chosen project is unavailable',
  photoReturned: 'Photo addition returned, but Library does not provide a durable acknowledgement here. Inspect the project to confirm the photo is present.',
  photoUnconfirmed: 'Photo addition was issued but its outcome is unconfirmed. Inspect the project before adding the photo yourself.',
  photoNotIssued: 'Photo addition was not issued.',
  opened: 'Automate Project opened. Review targets, test one photo, and explicitly queue the recipe there.',
  navigationUnconfirmed: 'Automate Project opening is unconfirmed. Open the known project without saving another recipe or adding the photo again.',
  projectUnavailable: 'The known project is unavailable. Open the Hub to inspect your local projects; the recipe details remain here for this visit.',
  noProject: 'No project identity was obtained. Open the Hub to choose a local project and its automation; the recipe details remain here for this visit.',
} as const;

export const AGENT_RUN_RECIPE_STORAGE_COPY: Readonly<Record<AgentRunRecipeStorageStatus, string>> = {
  saved: 'The complete recipe was saved and read back from this device.',
  'already-readable': 'The exact recipe identity and complete content are readable on this device.',
  'rolled-back': 'Recipe saving failed and the exact prior inventory was restored. Check the saved recipe or deliberately retry this same identity.',
  uncertain: 'Recipe saving is unconfirmed. Check this exact recipe before deciding whether to retry.',
  unreadable: 'The recipe inventory is unreadable. Recovery will not replace it with an empty inventory.',
  drifted: 'The recipe inventory changed before saving. Check the saved recipe or deliberately retry against the current readable inventory.',
  conflict: 'This recipe identity contains different content. Recovery will not overwrite it or choose another identity.',
  refused: 'Recipe saving was refused because this handoff is no longer current.',
  absent: 'This exact recipe was not found in the complete readable inventory. You can deliberately retry saving this same identity.',
};

export function agentRunRecipeIdentitySentence(name: string, id: string): string {
  return `Recipe “${name}” · ID “${id}”`;
}

export function agentRunRecipeProjectIdentitySentence(id: string): string {
  return `Project ID “${id}”`;
}
