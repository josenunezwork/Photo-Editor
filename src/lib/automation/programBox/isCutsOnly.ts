/** Kit commands that do more to a picture than cut, lay and save. What is not named here and is no command of the kit either changes no pixel. */
const MORE = /\b(?:recolor|fixLight|withLook|inLight|imagine|clear|traced|straight|maskOf|change|draw|words|fill|widen|variants|layers|layered|newFile|openFile|each|curve|blend|retouch|warp)\s*\(|\.data\b|\brough\s*:/u;
const plainOf = (program: string): string => program.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\.|\$(?!\{))*`/gu, '\'\'').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/gu, '');
/** The same in a line: a thing is found by its words, which is a cut, and laid on a ground. One with a number was found before, and nobody has looked at that cut yet. */
const IN_A_LINE: ReadonlySet<string> = new Set(['find', 'ground', 'save', 'say', 'open']);
function isLineOfCuts(plain: string): boolean { const called = [...plain.matchAll(/([A-Za-z_$][\w$]*)\s*\(/gu)].map(([, name]) => name!); return ['find', 'ground'].every((name) => called.includes(name)) && called.every((name) => IN_A_LINE.has(name)) && !/\bfound\b/u.test(plain); }
/** Whether all that this program does is to cut things out and lay them on a new ground. In doubt it is not. */
export const isCutsOnly = (program: string): boolean => { const plain = plainOf(program); return isLineOfCuts(plain) || /\bcutOut\s*\(/u.test(plain) && /\bnewGround\s*\(/u.test(plain) && !MORE.test(plain); };
