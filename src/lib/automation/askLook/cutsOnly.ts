/**
 * The last look at a picture that is nothing but cut-outs on a plain ground. Each of them was looked at with the wish already
 * (askRoad/fitsWish.ts), all round its edge, so what is left is the whole: is it what they asked for, does it stand, what did the laying
 * do. And a small fault begins nothing anew: the person gets the picture and reads of it.
 */

/** Kit commands that do more to a picture than cut, lay and save. What is not named here and is no command of the kit either changes no pixel. */
const MORE = /\b(?:recolor|fixLight|withLook|inLight|imagine|clear|traced|straight|maskOf|change|draw|words|fill|widen|variants|layers|layered|newFile|openFile|each|curve|blend|retouch|warp)\s*\(|\.data\b|\brough\s*:/u;
const plainOf = (program: string): string => program.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\.|\$(?!\{))*`/gu, '\'\'').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, '');
/** Whether all that this program does is to cut things out and lay them on a new ground. In doubt it is not. */
export const isCutsOnly = (program: string): boolean => { const plain = plainOf(program); return /\bcutOut\s*\(/u.test(plain) && /\bnewGround\s*\(/u.test(plain) && !MORE.test(plain); };

/** Added to the page of whoever decides. */
export const AGAIN = `This picture is only things cut out of the photo and laid on a plain ground, and each cut was checked. So for each of them say also "again":
- true only when the person cannot use the picture as it is: a part of the thing is missing that one looks for, like a handle, a foot, a corner, a strap or a bite out of its outline; another object or a hand stands there; a patch of the old ground is left that one sees at a glance; or it is not what they asked for
- false for what one can live with: a sliver, a thin strip, a nick, a pale line, a crumb, a rough edge, a shadow that is a little off. The person gets the picture and reads of it.`;
