/** What an image model reads. */
import { KEYS, type Key } from './keyed';

/** The person's own words first: they are what is wanted, and an image model understands them. On a picture that was worked on before, the wish would be done a second time: there only the words of the step count. */
export const drawWords = (wish: string, words: string, seesMore: boolean): string => `Edit ${seesMore ? 'the first photo; the others only show what is meant' : 'this photo'}. ${wish ? `The person who owns it says: “${wish}”\n${words}` : `${words}\nDo only this, and write nothing that is not named here.`}\nChange nothing that was not asked for: the same framing and size, the same camera, light, colors, sharpness and grain; what stays is not moved, not redrawn and not made prettier, and all lettering stays exactly as it is. Give back the whole ${seesMore ? 'first photo' : 'photo'}, without a border.`;

/** The thing stays, all else becomes one color. */
export const keyWords = (thing: string, key: Key): string => `Edit this photo. Keep ${thing}, exactly where it is and as large as it is, with every part that belongs to it, its colors, reflections and lettering unchanged. Everything else becomes one flat, pure ${key} (${KEYS[key]}): all that stands behind, beside, below or in front of it, what it stands on, its shadow, and the ground one sees through its openings. No shading, no texture and no shadow in the ${key}; the edge of the thing is clean and sharp, and no ${key} shines on it. The same framing and size. Give back the whole picture.`;
