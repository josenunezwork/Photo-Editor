// Scene parts, removal targets and scope words keep their own routes. A noun can refer to the
// photo's existing subject, but it cannot choose an object or supply the subject matte.
const reserved = [
  'background', 'backdrop', 'foreground', 'sky', 'horizon', 'floor', 'ground', 'wall', 'scene',
  'shadow', 'reflection', 'photo', 'image', 'picture', 'frame', 'canvas', 'edge', 'corner', 'border',
  'watermark', 'logo', 'label', 'tag', 'mark', 'barcode', 'decal', 'lettering', 'text', 'caption',
  'stamp', 'blemish', 'spot', 'dust',
  'scratch', 'wire', 'cable', 'clutter', 'distraction', 'face', 'hair', 'skin', 'eye', 'handle',
  'hardware', 'hinge', 'door', 'trim', 'badge', 'sticker', 'part', 'panel',
  'left', 'right', 'top', 'bottom', 'front', 'rear', 'first', 'second', 'third', 'middle', 'center',
  'centre', 'nearest', 'other',
  'both', 'all', 'each', 'only', 'just', 'one', 'two', 'three', 'another', 'selected', 'marked',
  'a', 'an', 'the', 'it', 'them', 'my', 'our', 'your', 'his', 'her',
  'its', 'their', 'this', 'that', 'these', 'those', 'and', 'or', 'but', 'then', 'plus', 'also',
  'as', 'on', 'in', 'at', 'to', 'with', 'without', 'for', 'from', 'of', 'by', 'under', 'beneath',
  'behind', 'near', 'next', 'except', 'instead', 'please', 'unchanged',
];
const word = `(?!(?:${reserved.join('|')})(?:s|es)?(?![\\p{L}\\p{N}'-]))\\p{Ll}[\\p{Ll}'-]*`;
const namedSubject = `(?:the|this|that|these|those|my|our|your) (?:${word} ){0,2}${word}`;

/** Regex source for a short reference to the existing subject in normalized wording. */
export const SUBJECT_PHRASE_V1 = `(?:it|them|(?:subject|person|people|portrait|product|item|shoes?|sneakers?|bottle|watch|bag)|${namedSubject})`;
