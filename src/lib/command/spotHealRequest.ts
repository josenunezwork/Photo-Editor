import { stripConversationalEdgesV1 } from './requestNormalizer';

/** Only a self-contained repair request arms a click; compound edits stay in Ask. */
export function isSpotHealRequest(words: string): boolean {
  return /^(?:remove|erase|heal|clean\s+up)\s+(?:(?:the|this|these|a)\s+)?(?:spot|spots|blemish|blemishes|dust|dust\s+specks)$/iu.test(stripConversationalEdgesV1(words));
}
