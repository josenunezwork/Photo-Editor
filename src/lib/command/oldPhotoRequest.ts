/** Everyday words that Restore Old Photo answers: what is wrong with a print, never a look somebody wants. */

const PRINT = '(?:(?:old|vintage|family|wedding|faded|scanned) )*(?:print|snapshot|old (?:photo|picture|image)|(?:family|wedding) (?:photo|picture))';
const PHOTO = `(?:it|this|that|(?:(?:the|this|that|my|our) )?(?:photo|image|picture|pic|shot|${PRINT}))`;
const HAS_GONE = "(?:'s| is| has| looks| seems| went| got| turned)(?: (?:gone|become|got|turned|been|looking))?";
const DEGREE = '(?: (?:a (?:little |tiny )?(?:bit|little)|slightly|really|very|so|too|all|quite|pretty|rather|badly|still))*';
/** "It is faded" says what is wrong; "make it faded" and "a faded look" are wishes. Haze also looks washed out, so only a print is that by age. */
const AGED = new RegExp(`^(?:(?:${PHOTO}${HAS_GONE}|its|looks)${DEGREE} (?:faded|yellowed)|(?:the|this|my|our) ${PRINT}${HAS_GONE}${DEGREE} washed[- ]out)(?: (?:with (?:age|time)|over (?:time|the years)|from (?:the sun|age)))?$`, 'u');
const MEND = '(?:remove|erase|heal|clean(?: up)?|fix|repair|mend|retouch|get rid of|take out|smooth out)';
const LINES = '(?:scratches|creases|folds|fold (?:lines|marks)|cracks|tears)';
/** Several lines all over; one of them, or lines on a thing in the photo, are the Healing Brush's. */
const WORN = new RegExp(`^${MEND} (?:all )?(?:(?:the|these|those|my) )?(?:(?:small|tiny|fine|old|white|many) )*${LINES}(?:(?:,| and| or|, and) (?:(?:the|all) )*(?:${LINES}|dust|spots|stains))*(?: (?:in|on|from|of|across|all over) (?:it|(?:the|this|that|my|our) (?:whole )?(?:photo|image|picture|pic|${PRINT}|paper)))?$`, 'u');
const WORN_PRINT = new RegExp(`^${MEND} (?:the |this |that |a )?(?:scratch|crease|fold|crack|tear)(?: line| mark)? (?:in|on|from|across) (?:the|this|that|my|our) ${PRINT}$`, 'u');
const OUT_OF_PAGE = new RegExp(`^(?:crop|cut|take|get|lift|pull|separate|extract) (?:just |only )?(?:(?:the|this|that|my|our) )?(?:photo|picture|image|print|snapshot) (?:out of|from|off) (?:(?:the|this|that|its|my|our) )?(?:(?:photo |old |scanned |whole )*(?:album(?: page)?|page|scan|scanner bed))$`, 'u');
const LIKE_NEW = new RegExp(`^(?:make ${PHOTO} look(?: like)? new(?: again)?|bring ${PHOTO} back to life)$`, 'u');

/** `spoken` is the sentence in lower case without its polite edges (`stripConversationalEdgesV1`). */
export const isOldPhotoRequest = (spoken: string): boolean => [AGED, WORN, WORN_PRINT, OUT_OF_PAGE, LIKE_NEW].some(form => form.test(spoken));
