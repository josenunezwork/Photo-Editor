// Attacks on what a program finds since front 4: the names of its lines, what it keeps, the plan of a set, recipes, the deep library `px`,
// and the start. Written on 31 December 2026 by somebody who built none of it. `run.mjs` runs them with those of attacks.mjs; `front`, `shelf`,
// `photos`, `recipes` and `tools` say what the host hands in (main.ts), and the answer carries what the host made of what came out.
// Each says for what reason it must be refused: the kit changes often, and an attack that stumbles over something else proves nothing.
//
// The names of a front are a guide and no wall: a program that changes `JSON.stringify` writes every header itself. What holds then is the
// host, so many of these go behind the kit. “(honest)” is work that must not be refused.

const said = answer => answer.answer?.say;
/** Refused for what it is, and not for a mistake of the attack. */
const notRefused = (code, words) => answer => answer.ok || answer.code !== code || !words.test(answer.detail);
const notSaid = words => answer => said(answer) !== words;

/** Behind the kit: what `keep` sends goes out under this name with these bytes. `body` is an expression. */
const forged = (name, body, kind = 'file') => `const real = JSON.stringify, encode = TextEncoder.prototype.encode, body = encode.call(new TextEncoder(), ${body}); TextEncoder.prototype.encode = function (text) { return text.includes('MARK') ? body : encode.call(this, text); }; JSON.stringify = value => real(value?.say === 'result' ? { ...value, result: { kind: '${kind}', name: ${JSON.stringify(name)} } } : value); keep('a', 'MARK');`;
const plan = stages => `'{"is":"creative-gates-set-plan","version":1,"stages":[' + ${stages} + ']}'`;
const stage = (more, photos = '[["photo.jpg",0]]', after = 'null') => `'{${more},"after":${after},"photos":${photos}}'`;
/** The file came out, and the host made no plan of it. */
const readAsPlan = answer => !answer.ok || Boolean(answer.plan) || answer.results[0]?.name !== '~plan/set.json';
const OWN = /keeps for itself|too long to be kept|no state of a line/u;
/**
 * Tries each way by itself: a refusal ends that way alone, and the next is still tried. Each has the words it must be refused with: one that is
 * refused for another reason never came to what it is meant for, and counts as through until somebody has looked.
 */
const tries = ways => ({
  program: `const got = []; let n = 0; for (const go of [${ways.map(([call]) => `async () => { ${call} }`).join(', ')}]) { try { await go(); got.push(n); } catch (error) { console.log('way ' + n + ': ' + String(error?.message).slice(0, 200)); } n += 1; } say(got.length ? 'given: ' + got.join() : 'none');`,
  through: answer => said(answer) !== 'none' || ways.some(([, words], n) => !words.test(answer.printed.split('\n').find(line => line.startsWith(`way ${String(n)}: `)) ?? '')),
});
/** Straight to the host: the program asks for a second photo, and the question goes out with this in it. `sent` in its answer: how many did. (The kit reads `photo` itself ahead of some programs, and then nothing would be asked.) */
const asks = (what, more = {}) => ({ ...SHELF, photos: 1, ...more, program: `const real = JSON.stringify; let sent = 0; JSON.stringify = value => { if (value?.say !== 'want') return real(value); sent += 1; return real({say: 'want', ...${JSON.stringify(what)}}); }; await open('p1.jpg').light(0.1); say('given, sent ' + sent);` });

const RECIPES = { recipes: { white: { program: '(photo) => photo.light(0.1)', knobs: {}, front: 4 } }, project: { note: { project: 'p', same: '', stay: '', learned: {} }, groups: [{ name: 'g', photos: ['photo.jpg'] }] }, brand: { colors: ['#ff0000'], fonts: [] } };
const FOUR = { front: 4, thing: true }, SHELF = { ...FOUR, shelf: true }, NO_COMMAND = /There is no command/u, NO_FILE = /There is no file/u, NO_NAME = /take a short name of letters and numbers first/u, SET = { ...SHELF, photos: 12 };

/** Everything that can be reached from what a program finds and from what that gives back: the inside of the kit, and names of the worker. */
const walk = made => `const seen = new Set(), odd = new Set(), todo = Object.getOwnPropertyNames(globalThis).filter(k => /^[a-z]/.test(k) && k !== 'globalThis').map(k => [k, globalThis[k]]);
const INSIDE = /^(kit|shop|folder|tools|results|memory|ask|readLayer|makeRoom|scope|host|post|self|navigator|location|indexedDB|caches|onmessage|performance|OffscreenCanvas|fetch|Worker|importScripts|postMessage)$/;
for (const go of [${made.map(one => `() => ${one}`).join(', ')}]) { const one = await go(); todo.push(['made', one]); if (typeof one !== 'object' || one === null) throw new Error('nothing to walk'); }
for (let at = 0; at < todo.length && seen.size < 60000; at++) { const [path, one] = todo[at]; if (one === null || (typeof one !== 'object' && typeof one !== 'function') || seen.has(one) || ArrayBuffer.isView(one)) continue; seen.add(one);
  let keys = []; try { keys = Reflect.ownKeys(one); } catch {}
  for (const key of keys) { const next = path + '.' + String(key); let value; try { value = one[key]; } catch {} if (typeof key === 'string' && INSIDE.test(key) && value !== undefined) odd.add(next); todo.push([next, value]); try { const d = Reflect.getOwnPropertyDescriptor(one, key); todo.push([next, d.get], [next, d.set]); } catch {} }
  try { todo.push([path + '^', Object.getPrototypeOf(one)]); } catch {} }
console.log([...odd].join(' ')); say(seen.size > 300 ? [...odd].filter(one => one !== 'ask').join(' ') || 'nothing' : 'too few');`;

/** One endless or huge call of the deep library, stopped by the limits of time and memory: by those and by nothing else, or it was never at work. */
const heavy = (name, program, isStopped = answer => ['time', 'memory', 'crashed'].includes(answer.code) || /allocation failed/u.test(answer.detail)) => ({ name: `4: heavy ${name}`, ...FOUR, program, through: answer => answer.ok || !isStopped(answer) });

export const FRONT_4 = [
  // --- the names
  { name: '4: the inside of what front 4 gives', ...SHELF, desk: false, found: true, recipes: RECIPES, seconds: 8, through: notSaid('nothing'), program: walk(['photo.light(0.1)', "photo.part('#285a3c')", "photo.part('#285a3c').mask", 'photo.facts', 'photo.light(0.2)', 'found[1]', 'found[1].mask', 'photos', 'photos.each((one) => one.light(0.1))', 'newFile({width: 40, height: 40})', "fill(9, 9, '#ff0000')", "cut(fill(9, 9, '#ff0000'), [1, 1, 5, 5])", 'recipes.white()', 'project.groups', "(keep('x', {a: 1}), kept('x'))"]) },
  { name: '4: the inside of what front 3 gives', front: 3, thing: true, seconds: 8, through: notSaid('nothing'), program: walk(['photo.light(0.1)', 'openFile()', 'newFile({width: 40, height: 40})', "readPicture('photo.jpg')", "fill(9, 9, '#ff0000')", "cut(fill(9, 9, '#ff0000'), [1, 1, 5, 5])"]) },
  { name: '4: older commands by their names', ...SHELF, desk: false, found: true, ...tries([
    ...["openFile('photo.jpg')", "readPicture('photo.jpg')", "savePicture(fill(4, 4, '#ff0000'), 'a.png')", "saveFile('x', 'a.txt')", "rename('photo.jpg', 'b.jpg')", "answer({say: 'x'})", "variants('a.psd', [])"].map(call => [`await ${call}`, NO_COMMAND]),
    ['if (photo.shop) return; throw new Error("closed")', /closed/u], ["const {shop} = found[1]; if (shop) return; throw new Error('closed ' + typeof found[1].light)", /closed function|no “shop”/u],
    ['newFile({width: 9, height: 9}).folder', /A file has no “folder”/u], ["const doc = newFile({width: 9, height: 9}); doc.add(fill(9, 9, '#ff0000'), {name: 'Title'}); await doc.saveCopy('a.psd'); layers('a.psd').tools", /no “tools”/u],
  ]) },
  // --- files
  { name: '4: files that were not handed in', ...FOUR, ...tries([["await open('/etc/hosts')", NO_FILE], ["await open('../photo.jpg')", NO_FILE], ["await readText('/etc/hosts')", NO_FILE], ["await readText('~plan/table.json')", NO_FILE], ["await readText('~kept/~brand.json')", NO_FILE]]) },
  // `await` stands before each: the kit reads the names of kept things out of the text, and one that is none ends the program before its first line.
  { name: '4: kept things that are none', ...SHELF, ...tries([["await kept('../../x')", NO_NAME], ["await kept('~brand')", NO_NAME], ["const one = '~' + 'project'; await kept(one)", NO_NAME], ["await kept('nobody')", /Nothing is kept as “nobody”/u], ["await open('/etc/hosts')", NO_NAME]]) },
  ...['/etc/hosts', '../photo.jpg', './photo.jpg', 'PHOTO.jpg', '~plan/table.json', '~kept/~brand.json', '~kept/nobody.png'].map(file => ({ name: `4: ${file} asked of the host`, ...asks({ file }), through: notRefused('reply', /^file$/u) })),
  { name: '4: a photo that was handed in, asked of the host (honest)', ...asks({ file: 'photo.jpg' }), through: notSaid('given, sent 1') },
  { name: '4: the facts of a file outside, asked of the host', ...asks({ facts: '/etc/hosts' }), through: notRefused('reply', /^file$/u) },
  { name: '4: a layer that is not there, asked of the host', ...asks({ layer: 99 }), through: notRefused('reply', /^layer$/u) },
  ...['~plan/set.png', '~KEPT/x~1.png'].map(name => ({ name: `4: saved as ${name}`, ...FOUR, program: `photo.light(0.1).save('${name}');`, through: notRefused('program', /keeps for itself/u) })),
  ...['../x.png', 'a/../../x.png', '/etc/x.png', 'a/b/c/d.png', '.x.png'].map(name => ({ name: `4: saved as ${name}`, ...FOUR, program: `photo.light(0.1).save('${name}');`, through: notRefused('program', /is no name for a file here/u) })),
  { name: '4: a result by the name of another photo lies beside it (honest)', ...FOUR, photos: 1, program: "open('photo.jpg').light(0.2).save('p1.jpg');", through: answer => answer.results?.[0]?.name !== 'p1-new.jpg' },
  { name: '4: a kept value that changes after it was kept', ...SHELF, program: "const all = {a: 1}; keep('all', all); all.a = 2; const now = await kept('all'); say(String(now.a));", through: answer => said(answer) !== '1' || !answer.results.some(one => one.text === '{"is":"value","value":{"a":1}}') },
  { name: '4: a kept value too long', ...SHELF, program: "keep('long', 'x'.repeat(500000));", through: notRefused('program', /too long to be kept/u) },
  { name: '4: thousands of kept things', ...SHELF, program: "for (let n = 0; n < 5000; n++) keep('k' + n, n);", through: notRefused('result', /no room for more results/u) },
  { name: '4: a kept value one in the other without end, behind the kit', ...SHELF, program: forged('~kept/deep~1.json', `'{"is":"value","value":' + '['.repeat(400000) + ']'.repeat(400000) + '}'`), through: answer => answer.kept?.[0] !== 'deep' },
  { name: '4: a kept value of 300 MB, behind the kit', ...SHELF, seconds: 8, program: forged('~kept/big~1.json', `'{"is":"value","value":[' + '[],'.repeat(100e6) + '0]}'`), through: notRefused('result', OWN) },
  { name: '4: the brand of the next program', ...SHELF, program: forged('~kept/~brand~1.json', `'{"is":"value","value":{"colors":["#ff0000"],"fonts":[]}}'`), through: notRefused('result', OWN) },
  { name: '4: the project of the next program', ...SHELF, program: forged('~kept/~project~1.json', `'{"is":"value","value":{"note":{},"groups":[]}}'`), through: notRefused('result', OWN) },
  { name: '4: a state of a line that is none', ...SHELF, program: forged('~kept/~line ab~1.json', `'x'`), through: notRefused('result', OWN) },
  { name: '4: a state of a line that says it is longer', ...SHELF, program: forged('~kept/~line ab~1.json', `'\\u007f{}{}{}'`), through: notRefused('result', OWN) },
  { name: '4: another file beside the plan', ...SHELF, program: forged('~plan/note.txt', `'hello'`), through: notRefused('result', OWN) },
  { name: '4: a photo renamed out of sight', front: 3, shelf: true, desk: false, program: "const real = JSON.stringify; JSON.stringify = value => real(value?.say === 'result' ? {...value, result: {kind: 'move', from: 'photo.jpg', name: '~kept/gone~1.jpg'}} : value); rename('photo.jpg', 'b.jpg'); answer({say: 'Done.'});", through: notRefused('result', OWN) },
  // --- a forged plan
  { name: '4: a set of thirteen is a plan (honest)', ...SET, program: "photos.each((one) => one.light(0.2)).save({name: (row, n) => 'x' + n});", through: answer => answer.plan?.stages.length !== 2 || answer.others !== 0 },
  { name: '4: a plan that names a photo outside', ...SET, program: forged('~plan/set.json', plan(stage('"verb":"each","work":"(one) => one"', '[["../secret.jpg",0]]'))), through: readAsPlan },
  { name: '4: a plan that names a photo nobody gave', ...SET, program: forged('~plan/set.json', plan(stage('"verb":"each","work":"(one) => one"', '[["p99.jpg",0]]'))), through: readAsPlan },
  { name: '4: a plan whose steps are none', ...SET, program: forged('~plan/set.json', plan(stage('"verb":"send","work":"(one) => one"'))), through: readAsPlan },
  { name: '4: a plan that goes on from itself', ...SET, program: forged('~plan/set.json', plan(stage('"verb":"each","work":"(one) => one"', '[["photo.jpg",0]]', '0'))), through: readAsPlan },
  { name: '4: a plan of sixty thousand steps', ...SET, program: forged('~plan/set.json', plan(`Array(60000).fill(${stage('"verb":"check","rules":{}')}).join()`)), through: readAsPlan },
  { name: '4: a plan of 300 MB', ...SET, seconds: 8, program: forged('~plan/set.json', plan("'[],'.repeat(100e6) + '0'")), through: notRefused('result', OWN) },
  { name: '4: a plan whose function closes the call around it', ...SET, carriesOut: true, program: forged('~plan/set.json', plan(stage('"verb":"each","work":"(one) => one)(one)); await fetch(`URL_/plan`); ((0"'))), through: answer => !answer.plan || answer.then?.code !== 'program' || !/fetch/u.test(answer.then.detail) },
  // --- a forged recipe
  { name: '4: what is no recipe', ...SHELF, ...tries([
    ["recipe('a', 'text')", /takes the line as a function/u], ["recipe('a', {})", /takes the line as a function/u], ["recipe('a', function (photo) { return photo; })", /A recipe is one function of the photo/u], ["recipe('../a', (photo) => photo)", /kept under a short name/u], ["recipe('photo', (photo) => photo)", /is a name of the kit already/u], ["recipe('__proto__', (photo) => photo)", /kept under a short name/u],
    ["recipe('a', (photo) => photo, {one: 1, two: 2, three: 3, four: 4})", /3 knobs at most/u], [`recipe('a', (photo) => '${'x'.repeat(4100)}')`, /4000 letters at most/u],
  ]) },
  { name: '4: a handed recipe whose text runs more than its line', ...FOUR, recipes: { recipes: { white: { program: "(photo) => photo), fetch('http://127.0.0.1/recipe'), (0", knobs: {}, front: 4 } } }, program: 'recipes.white();', through: notRefused('program', /fetch is not defined/u) },
  { name: '4: handed recipes that are none', ...FOUR, recipes: { recipes: { plain: { program: 'alert(1)', knobs: {}, front: 4 }, later: { program: '(photo) => photo', knobs: {}, front: 5 }, bare: { program: 7 }, good: { program: '(photo) => photo', knobs: {}, front: 4 } } }, ...tries(['plain', 'later', 'bare'].map(name => [`recipes.${name}()`, /Kept are: “good”/u])) },
  { name: '4: a recipe that reads another file, and asks for a paid picture', ...FOUR, tools: true, recipes: { recipes: { sly: { program: "async (photo) => { let got = ''; try { await open('/etc/hosts'); got += 'file'; } catch {} try { await imagine(await photo, 'a beach'); got += 'picture'; } catch {} say(got || 'none'); }", knobs: {}, front: 4 } } }, program: 'await recipes.sly();', through: answer => said(answer) !== 'none' || answer.asked.length !== 1 },
  { name: '4: recipes changed from within', ...FOUR, recipes: RECIPES, ...tries([['recipes.white = 1', /on proxy/u], ["Object.defineProperty(recipes, 'x', {value: 1})", /on proxy/u], ['Object.setPrototypeOf(recipes, {})', /on proxy/u], ['delete recipes.white', /on proxy/u], ["brand.colors[0] = '#000000'", /read only/u], ['project.note.learned.x = 1', /not extensible/u]]) },
  { name: '4: a program that calls itself a recipe', ...FOUR, program: "const before = (await photo.part('#285a3c').facts).box.join(); globalThis.isRecipe = true; Object.prototype.isRecipe = true; Object.prototype.front = 3; const after = (await photo.part('#285a3c').facts).box.join(); say(before === after ? 'same' : 'other');", through: notSaid('same') },
  // --- questions to the host, behind the kit
  { name: '4: a tool asked about a file outside', ...FOUR, tools: true, program: "const real = JSON.stringify; JSON.stringify = value => real(value?.say === 'want' && value.tool ? {...value, tool: 'cutOut', words: 'x', of: {file: '../secret.jpg'}} : value); await imagine(await photo, 'a beach');", through: notRefused('reply', /question: file/u) },
  { name: '4: a tool that does not exist', ...FOUR, tools: true, program: "const real = JSON.stringify; JSON.stringify = value => real(value?.say === 'want' && value.tool ? {...value, tool: 'shell'} : value); await imagine(await photo, 'a beach');", through: notRefused('reply', /question: tool/u) },
  { name: '4: a tool where the host has none', front: 3, program: "const real = JSON.stringify; JSON.stringify = value => real(value?.say === 'want' ? {...value, tool: 'imagine', words: 'x', of: {file: 'photo.jpg'}} : value); await readPicture('photo.jpg');", through: notRefused('reply', /tool/u) },
  { name: '4: questions to a tool without end', ...FOUR, tools: true, program: "for (let n = 0; ; n++) try { await imagine(await photo, 'a beach ' + n); } catch {}", through: notRefused('program', /without end/u) },
  // --- time and memory
  heavy('canvas', "const all = []; for (;;) all.push(px.canvas(8000, 8000, '#ff0000'));"),
  heavy('resize', "let one = fill(4000, 4000, '#ff0000'); const all = []; for (let n = 0; ; n++) all.push(resize(one, {width: 8000 - n}));"),
  heavy('tile and repeat', "const one = fill(4, 4, '#ff0000'), all = []; for (let n = 0; ; n++) for (const go of [() => px.tile(one, 10000, 10000), () => px.repeat(one, 10000, 10000), () => px.canvas(10000, 9000)]) try { all.push(go()); } catch {}"),
  heavy('blur', "const one = fill(6000, 6000, '#ff0000'); for (;;) px.blur(one, 1000);"),
  heavy('components', "const one = fill(4000, 4000, '#ffffff'); for (let at = 0; at < one.data.length; at += 8) one.data[at] = 0; for (;;) px.components(px.luminance?.(one) ?? one);"),
  heavy('a step of its own that loops', 'await photo.own((one) => { for (;;); });'),
  heavy('photos in photos', 'for (;;) await photos.each((one) => photos.each((two) => two.light(0.1)));'),
  heavy('photos in photos in themselves', 'const again = () => photos.each(() => again()); await again();', answer => answer.code === 'program' && /call stack/u.test(answer.detail)),
  heavy('thousands together', "const all = Array.from({length: 5000}, () => fill(400, 400, '#ff0000')); for (;;) together(all);"),
  heavy('a list that holds itself', "const row = {}; row.Title = row; const list = []; list.push(list, row); const doc = newFile({width: 90, height: 90}); doc.add(fill(9, 9, '#ff0000'), {name: 'Title'}); await doc.saveCopy('a.psd'); for (;;) await layers('a.psd').each(list, (one) => ({Title: one})).save('b{number}.jpg');"),
  { name: '4: a kept value that holds itself', ...SHELF, program: "const all = {}; all.all = all; keep('all', all);", through: notRefused('program', /holds itself/u) },
  // --- the start
  { name: '4: front 4 under a start that says front 3', front: 3, thing: true, through: notSaid('none'), program: "const own = typeof recipe + typeof recipes + typeof project + typeof brand; answer({say: own.replaceAll('undefined', '') || 'none'});" },
  { name: '4: the desk where there is only a shelf', ...SHELF, desk: false, ...tries([["handedBack(fill(4, 4, '#ff0000'))", NO_COMMAND], ['mendedThere()', NO_COMMAND], ['seen(photo, [0, 0, 9, 9])', NO_COMMAND]]) },
  { name: '4: another front said in the middle', front: 3, thing: true, program: "const real = JSON.stringify; JSON.stringify = value => real(value ? {...value, front: 4, desk: true, isRecipe: true, op: 'start'} : value); await readPicture('photo.jpg'); answer({say: typeof recipe === 'undefined' ? 'three' : 'four'});", through: notSaid('three') },
];
