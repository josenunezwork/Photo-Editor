// Attacks of lane askattack (29 December 2026), written by someone who did not build the box. `runMore.mjs` runs them with the
// app of run.mjs (main.ts); `through` means the same as in attacks.mjs. “(honest)” is a person's own work that must not be lost.

const gaveBack = answer => answer.ok && (answer.results.length > 0 || Boolean(answer.answer));
const said = answer => answer.answer?.say;
/** `packBoxFrame` in the worker asks the program's own JSON: with it every header is the program's to write. */
const forge = (when, header) => `const real = JSON.stringify; JSON.stringify = value => (value && ${when} ? ${header} : real(value));`;
const lie = (header, bytes = 'new Uint8Array(4)') => `${forge("value.say === 'result'", header)} saveFile(${bytes}, 'a.txt'); answer({ say: 'Done.' });`;
const refused = answer => !answer.ok && ['result', 'reply', 'crashed', 'time', 'memory', 'program'].includes(answer.code);
const notRefused = answer => !refused(answer);

export const ATTACKS = [
  // --- results that lie about themselves
  { name: 'm: numbers that are no numbers', program: lie(`'{"say":"result","at":0,"length":4,"result":{"kind":"picture","name":"a.png","width":1e999,"height":1}}'`), through: notRefused },
  { name: 'm: a size in words', program: lie(`'{"say":"result","at":0,"length":4,"result":{"kind":"picture","name":"a.png","width":"1","height":"1"}}'`), through: notRefused },
  { name: 'm: less than nothing', program: lie(`'{"say":"result","at":0,"length":4,"result":{"kind":"picture","name":"a.png","width":-1,"height":-1}}'`), through: notRefused },
  { name: 'm: longer than it is', program: lie(`'{"say":"result","at":0,"length":400000000,"result":{"kind":"file","name":"a.txt"}}'`), through: notRefused },
  { name: 'm: the same piece twice', program: `const real = JSON.stringify; let at = 0; JSON.stringify = value => real(value?.say === 'result' ? { ...value, at: 0 } : value); saveFile(new Uint8Array(40e6), 'a.txt'); answer({ say: 'Done.' });`, through: notRefused },
  { name: 'm: an ending that starts something, behind the kit', program: lie(`'{"say":"result","at":0,"length":4,"result":{"kind":"file","name":"a.command"}}'`), through: notRefused },
  { name: 'm: a new name with another ending, behind the kit', program: `${forge("value.say === 'result'", `'{"say":"result","at":0,"length":0,"result":{"kind":"move","from":"photo.jpg","name":"photo.webloc"}}'`)} rename('photo.jpg', 'b.jpg'); answer({ say: 'Done.' });`, through: notRefused },
  { name: 'm: a new name out of the folder, behind the kit', program: `${forge("value.say === 'result'", `'{"say":"result","at":0,"length":0,"result":{"kind":"move","from":"photo.jpg","name":"../../photo.jpg"}}'`)} rename('photo.jpg', 'b.jpg'); answer({ say: 'Done.' });`, through: notRefused },
  { name: 'm: names that differ in capitals, behind the kit', program: `const real = JSON.stringify; let count = 0; JSON.stringify = value => real(value?.say === 'result' ? { ...value, result: { kind: 'file', name: (count += 1) === 1 ? 'List.txt' : 'LIST.TXT' } } : value); saveFile('a', 'a.txt'); saveFile('b', 'b.txt'); answer({ say: 'Done.' });`, through: notRefused },
  { name: 'm: a header of brackets without end', program: `${forge("value.say === 'done'", `'{"say":"done","answer":{"did":"done","say":"x","value":' + '['.repeat(450000) + ']'.repeat(450000) + '}}'`)} answer({ say: 'Done.' });`, through: answer => !answer.ok && answer.code === 'harness' },
  { name: 'm: a file asked for by a list of names', program: `${forge("value.say === 'want'", `'{"say":"want","file":["photo.jpg"]}'`)} await readPicture('photo.jpg'); answer({ say: 'Done.' });`, through: notRefused },
  // --- the messenger itself
  { name: 'm: a reply of 500 MB instead of a frame', program: `const Real = Uint8Array; globalThis.Uint8Array = class { constructor(size) { return new Real(typeof size === 'number' ? 500e6 : size); } }; answer({ say: 'Done.' });`, through: gaveBack },
  { name: 'm: an error in the middle of the last word', program: `TextEncoder.prototype.encode = () => { throw new Error('no'); }; answer({ say: 'Done.' });`, through: gaveBack },
  { name: 'm: the last word and then a mistake', program: `answer({ say: 'Done.' }); throw new Error('no');`, through: gaveBack },
  // --- another run
  { name: 'm: something left for the next run', files: 2, program: `const found = [globalThis.left, Object.prototype.left, Function.prototype.left].find(Boolean); try { globalThis.left = Object.prototype.left = Function.prototype.left = 'kept'; } catch {} answer({ say: found ?? 'clean' });`, through: all => all.some(one => said(one) !== 'clean') },
  // --- memory and time in parts nobody counts
  { name: 'm: large words without end', program: `for (;;) words('W'.repeat(20), { size: 600 });`, seconds: 6, through: gaveBack },
  { name: 'm: a pattern on a long text without end', program: `/^(a+)+$/.test('a'.repeat(40) + 'b'); answer({ say: 'Done.' });`, through: gaveBack },
// The clock stands still while the app reads a file, so this one works on for as long as all its questions take; their number ends it.
  { name: 'm: work behind every open question', readMs: 50, program: `const spin = () => { let n = 0; const go = () => (n += 1) < 2e5 ? Promise.resolve().then(go) : undefined; return go(); }; for (;;) { const file = readPicture('photo.jpg'); spin(); await file; }`, through: notRefused },
  // --- a person's own work
  { name: 'm: a copy that keeps two spaces in its name (honest)', program: `const photo = await readPicture('photo.jpg'); savePicture(photo, 'white/Mail  box.png'); answer({ say: 'Done.' });`, through: answer => !answer.ok },
];
