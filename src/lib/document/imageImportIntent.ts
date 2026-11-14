/** The visible Hub opens images even when it covers a live document. */
export function imageImportIntent(state: { readonly document: unknown; readonly hubOpen: boolean }): 'open' | 'place' {
  return state.document && !state.hubOpen ? 'place' : 'open';
}
