/** Only a self-contained repair request arms a click; compound edits stay in Ask. */
export function isSpotHealRequest(words: string): boolean {
  return /^(?:please\s+)?(?:remove|erase|heal|clean\s+up)\s+(?:(?:the|this|these|a)\s+)?(?:spot|spots|blemish|blemishes|dust|dust\s+specks)(?:\s+please)?[.!]?$/iu.test(words.trim());
}
