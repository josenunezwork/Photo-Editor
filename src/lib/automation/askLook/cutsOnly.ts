/**
 * The last look at a picture that is nothing but cut-outs on a plain ground. Each of them was looked at with the wish already
 * (askRoad/fitsWish.ts), all round its edge, so what is left is the whole: is it what they asked for, does it stand, what did the laying
 * do. And a small fault begins nothing anew: the person gets the picture and reads of it.
 */

/** Kit commands that do more to a picture than cut, lay and save. What is not named here and is no command of the kit either changes no pixel. */
const MORE = /\b(?:recolor|fixLight|withLook|inLight|imagine|clear|traced|straight|maskOf|change|draw|words|fill|widen|variants|layers|layered|newFile|openFile|each|curve|blend|retouch|warp)\s*\(|\.data\b|\brough\s*:/u;
const plainOf = (program: string): string => program.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\.|\$(?!\{))*`/gu, '\'\'').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, '');
/** The same in a line: a thing is found by its words, which is a cut, and laid on a ground. One with a number was found before, and nobody has looked at that cut yet. */
const IN_A_LINE: ReadonlySet<string> = new Set(['find', 'ground', 'save', 'say', 'open']);
function isLineOfCuts(plain: string): boolean { const called = [...plain.matchAll(/([A-Za-z_$][\w$]*)\s*\(/gu)].map(([, name]) => name!); return ['find', 'ground'].every((name) => called.includes(name)) && called.every((name) => IN_A_LINE.has(name)) && !/\bfound\b/u.test(plain); }
/** Whether all that this program does is to cut things out and lay them on a new ground. In doubt it is not. */
export const isCutsOnly = (program: string): boolean => { const plain = plainOf(program); return isLineOfCuts(plain) || /\bcutOut\s*\(/u.test(plain) && /\bnewGround\s*\(/u.test(plain) && !MORE.test(plain); };

/** Added to the page of whoever decides. One word of a few: asked for a plain yes or no, the same thin strip was a yes in one run and a no in the next. */
export const AGAIN = `This picture is only things cut out of the photo and laid on a plain ground, and each cut was checked all round its edge. So for each of them say also "again", one word:
- "part": a part of the thing is missing that one looks for, like a handle, a foot, a corner or a strap, or a bite is out of its outline
- "other": a whole other object or a hand stands there. A strip or a corner of one that peeps out beside the thing is "no"
- "ground": a patch of the old ground is left that one sees at a glance in the whole picture
- "wish": it is not what they asked for
- "no": what one can live with: a sliver, a thin strip, a nick, a pale line, a crumb, a rough edge, a shadow that is a little off. The person gets the picture and reads of it.`;
const BIG: readonly unknown[] = ['part', 'other', 'ground', 'wish'];
/** Whether that answer names a reason to make the picture anew. Without one the person is told, and decides. */
export const isBig = (again: unknown): boolean => BIG.includes(again);
