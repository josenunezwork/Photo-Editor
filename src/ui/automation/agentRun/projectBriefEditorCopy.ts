import { countNoun } from '@/lib/shell/copyFormat';

export const PROJECT_BRIEF_EDITOR_COPY = {
  /** What `mapProjectBriefRules` recognises and what Ask does with every other line. */
  intro: 'A line here can protect two things: label colors and a white background. Ask shows every other line as a note and does not check it.',
  /** The rules guard Ask's own drafts only: neither a look run nor an engine result reads them. */
  scope: 'This covers drafts Ask makes on this device. Looks and engine results are not held to these lines.',
  effects: 'What Ask Does with These',
  protected: 'Protected',
  labels: 'Label colors. Ask refuses its drafts on this device, except crops.',
  white: 'White background. Ask refuses a draft when it cannot protect the background on this device.',
  noted: (count: number) => `${countNoun(count, 'line')} shown as ${count === 1 ? 'a note' : 'notes'}, not checked.`,
  nothingProtected: 'Nothing is protected yet.',
  /** Beside the lines still on offer: a press writes that line under Keep, as typing it would. */
  offer: 'Add to Keep:',
  /** Both must be lines the rule reader recognises under Keep; the editor's tests hold them to that. */
  whiteExample: 'Keep the background white',
  labelsExample: 'Keep label colors unchanged',
  offerFull: 'Keep is full. Remove a line first.',
  keepHelp: 'What should stay as it is',
  constraintsHelp: 'What to avoid or leave unchanged',
  checksHelp: 'What you will look for in the finished photo',
  /** No code outside this editor reads the decisions. */
  decisionsHelp: 'A record for you. Ask does not act on it.',
  decisionExample: 'Keep the soft shadow under the product',
  saving: 'Saving…',
  saved: 'Saved',
  /** The Clear Instructions button after it has cleared; it puts the same words back. */
  undoClear: 'Undo Clear',
  saveFailed: 'These instructions could not be saved on this device.',
  /** The same words as a failed note's button. */
  saveAgain: 'Save Again',
  unsaved: (reason: string) => `Not saved yet: ${reason} Your draft stays here when you switch projects.`,
  /** What is on screen is stored, but the next edit would be refused. */
  nextEditBlocked: (reason: string) => `New changes can’t be saved yet: ${reason}`,
} as const;
