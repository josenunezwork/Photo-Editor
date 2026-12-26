/**
 * The top-bar Ask button and the composer, from three facts already on screen: a lit energy primitive is
 * mounted (`working`), a draft is on the photo (`draft`), and Ask's panel is showing (`askShowing`).
 *
 * Button: grey at rest; lit while Ask works; the small door on its spark when a draft waits and Ask's panel is not
 * showing, because then the button is the way back to something waiting. With the panel showing and a draft waiting
 * it is grey: Keep is the lit control.
 * Composer: carries the light while Ask works; steps back to a neutral focus line while a draft waits.
 *
 * Lives in the shell, with no imports, because the top-bar button is in the install-precached shell: reaching
 * it through Ask's lazy chunks would make the shell statically import a chunk that is never warmed at install.
 */
export type AskChromeEnergy = 'rest' | 'working' | 'waiting';
export function askButtonEnergy(input: Readonly<{ working: boolean; draft: boolean; askShowing: boolean }>): AskChromeEnergy {
  if (input.working) return 'working';
  return input.draft && !input.askShowing ? 'waiting' : 'rest';
}
export function askComposerEnergy(input: Readonly<{ working: boolean; draft: boolean }>): AskChromeEnergy {
  return input.working ? 'working' : input.draft ? 'waiting' : 'rest';
}
