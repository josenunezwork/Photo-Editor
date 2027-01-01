/** The one page of `review` (askReviewServer.ts). All of it is here: it loads no script, no font and no style from anywhere, and asks only the server that gave it. */

const STYLE = `
:root{color-scheme:dark;font:15px/1.45 -apple-system,system-ui,sans-serif;color:#f2f2f0;background:#1f1f1e}
*{box-sizing:border-box}body{margin:0;height:100vh;display:grid;grid-template-rows:auto 1fr auto;overflow:hidden}
header,footer{display:flex;gap:18px;align-items:center;padding:10px 16px}header b{font-weight:600}header span{color:#bdbdb8}#left{margin-left:auto;font-variant-numeric:tabular-nums}
main{display:grid;grid-template-columns:1fr 1fr;gap:2px;min-height:0;background:#000}
.pane{position:relative;overflow:hidden;background:#808080;cursor:zoom-in}.close .pane{cursor:zoom-out}.pane img{position:absolute;left:0;top:0;max-width:none;transform-origin:0 0;user-select:none}
.pane>p{position:absolute;left:10px;top:8px;margin:0;padding:2px 8px;border-radius:4px;background:#1f1f1ecc;font-size:13px;z-index:3}
[data-back=white] .result{background:#fff}[data-back=black] .result{background:#000}[data-back=squares] .result{background:repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/22px 22px}
.mark{position:absolute;border:2px solid #ffd23e;box-shadow:0 0 0 1px #000,inset 0 0 0 1px #000;border-radius:3px;z-index:2;pointer-events:none}.mark.about{border-style:dashed}
.mark i{position:absolute;left:-2px;top:-24px;min-width:20px;padding:0 5px;text-align:center;font:600 13px/20px -apple-system,system-ui,sans-serif;background:#ffd23e;color:#1f1f1e;border-radius:3px}
.plain .mark{display:none}
footer{align-items:flex-start;min-height:104px;max-height:36vh;overflow:auto}#why{flex:1;min-width:0}#why ol,#why ul{margin:4px 0 0;padding:0;list-style:none}#why li{margin:0 0 3px;display:flex;gap:8px}#why li b{flex:none;min-width:20px;height:20px;padding:0 5px;text-align:center;font:600 13px/20px -apple-system,system-ui,sans-serif;background:#ffd23e;color:#1f1f1e;border-radius:3px}
#why li button{all:unset;cursor:pointer}#why li button:focus-visible{outline:2px solid #ffd23e;outline-offset:2px}#state{font-weight:600}
#does{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;max-width:660px}button,input{font:inherit;color:inherit}#does button{padding:5px 11px;border:1px solid #6b6b67;border-radius:6px;background:#343432;cursor:pointer;white-space:nowrap}#does button:hover{background:#454542}#does button:focus-visible,#words:focus-visible{outline:2px solid #ffd23e;outline-offset:1px}
#yes{border-color:#69b981!important}#no,#because{border-color:#e08a78!important}kbd{font:600 12px ui-monospace,monospace;color:#1f1f1e;background:#d9d9d4;border-radius:3px;padding:1px 5px;margin-left:6px}
#words{width:100%;padding:8px 10px;border:1px solid #6b6b67;border-radius:6px;background:#111}[hidden]{display:none!important}
#over{position:fixed;inset:0;display:grid;place-items:center;background:#1f1f1e;z-index:9;text-align:center}`;

const BODY = `<header><b id="name"></b><span id="state"></span><span id="at"></span><span id="left" role="status"></span></header>
<main id="panes"><section class="pane photo" aria-label="The photo"><p>Photo</p></section><section class="pane result" aria-label="What was made of it"><p id="which">Result</p></section></main>
<footer><div id="why"></div><div id="does">
<button id="yes">Yes<kbd>Y</kbd></button><button id="no">No<kbd>N</kbd></button><button id="because">No, because…<kbd>W</kbd></button>
<input id="words" hidden maxlength="400" placeholder="What is not right? Enter keeps it, Esc goes back." aria-label="What is not right?">
<button id="before">Before<kbd>←</kbd></button><button id="next">Next<kbd>→</kbd></button><button id="rim">Round its rim<kbd>R</kbd></button><button id="close">Close up<kbd>Z</kbd></button>
<button id="whole">Whole picture<kbd>F</kbd></button><button id="back">Ground<kbd>B</kbd></button><button id="size">Next size<kbd>S</kbd></button>
<button id="marks">Marks<kbd>M</kbd></button><button id="end">End</button></div></footer><div id="over" hidden></div>`;

/** Written as plain script: it runs in the browser as it stands. */
const SCRIPT = String.raw`
const $ = (id) => document.getElementById(id), panes = { photo: document.querySelector('.photo'), result: document.querySelector('.result') }, SAYS = { check: 'To look at', good: 'Good, says code', accepted: 'You said yes', left: 'You said no' }, BACKS = ['squares', 'white', 'black', 'gray'];
const items = new Map(), pictures = new Map();
let all = [], ofSet = [], at = 0, item = null, size = 0, view = { mode: 'thing', u: 0.5, v: 0.5 }, back = 0, isBusy = false;
const get = async (path) => { const got = await fetch(path); if (!got.ok) throw new Error(path); return got.json(); };
const itemOf = (n) => { if (!items.has(n)) items.set(n, get('item/' + n).catch(() => null)); return items.get(n); };
const pictureOf = (path) => { if (!pictures.has(path)) { const one = new Image(); one.alt = ''; one.draggable = false; one.src = path; pictures.set(path, one); } return pictures.get(path); };
const post = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const WHOLE = { left: 0, top: 0, right: 1, bottom: 1 };
/** Both sides show the same part of the thing at the same size, wherever it lies in either picture. */
function frameOf(shown, other) { return view.mode === 'whole' || !shown.thing || !other.thing ? WHOLE : shown.thing; }
function place(pane, picture, shown, other) {
  const box = frameOf(shown, other), wide = (box.right - box.left) * shown.width, high = (box.bottom - box.top) * shown.height, room = view.mode === 'close' ? 0.24 : box === WHOLE ? 1 : 1.16;
  const by = view.mode === 'close' ? Math.min(pane.clientWidth, pane.clientHeight) / (Math.max(wide, high) * room) : Math.min(pane.clientWidth / (wide * room), pane.clientHeight / (high * room));
  const x = pane.clientWidth / 2 - (box.left * shown.width + view.u * wide) * by, y = pane.clientHeight / 2 - (box.top * shown.height + view.v * high) * by;
  picture.style.width = shown.width + 'px'; picture.style.height = shown.height + 'px'; picture.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + by + ')';
  return { box, by, x, y, wide, high };
}
function mark(pane, seen, shown, box, number, isAbout) {
  const one = document.createElement('div'), label = document.createElement('i');
  one.className = isAbout ? 'mark about' : 'mark'; label.textContent = number; one.append(label); pane.append(one);
  one.style.left = seen.x + box.left * shown.width * seen.by + 'px'; one.style.top = seen.y + box.top * shown.height * seen.by + 'px';
  one.style.width = Math.max(14, (box.right - box.left) * shown.width * seen.by) + 'px'; one.style.height = Math.max(14, (box.bottom - box.top) * shown.height * seen.by) + 'px';
}
/** A place of the photo, in the result: the same place, or as far along the thing. */
function carried(box, from, to) {
  if (item.isSame) return box;
  if (!from.thing || !to.thing) return null;
  const across = (x) => to.thing.left + (x - from.thing.left) / (from.thing.right - from.thing.left) * (to.thing.right - to.thing.left), down = (y) => to.thing.top + (y - from.thing.top) / (from.thing.bottom - from.thing.top) * (to.thing.bottom - to.thing.top);
  return { left: across(box.left), right: across(box.right), top: down(box.top), bottom: down(box.bottom) };
}
function draw() {
  for (const pane of Object.values(panes)) for (const old of pane.querySelectorAll('img, .mark')) old.remove();
  document.body.className = view.mode === 'close' ? 'close' : ''; document.body.dataset.back = BACKS[back];
  if (!item) return;
  const made = item.results[size], photo = pictureOf('photo/' + at), result = pictureOf('result/' + at + '/' + size);
  panes.photo.append(photo); panes.result.append(result);
  const left = place(panes.photo, photo, item.photo, made), right = place(panes.result, result, made, item.photo);
  item.doubts.forEach(({ at: places }, n) => { for (const box of places) { mark(panes.photo, left, item.photo, box, n + 1, false); const there = carried(box, item.photo, made); if (there) mark(panes.result, right, made, there, n + 1, !item.isSame); } });
  $('rim').hidden = !item.rim.length;
  $('which').textContent = 'Result: ' + made.name; $('size').hidden = item.results.length < 2;
}
function tell() {
  const one = all[at], left = all.filter((row) => !row.isAnswered).length, why = $('why');
  $('name').textContent = one.name; $('state').textContent = SAYS[one.state]; $('at').textContent = (at + 1) + ' of ' + all.length; $('left').textContent = left ? left + ' left to answer' : 'All have an answer. End closes the page.';
  why.replaceChildren(...ofSet.map((words) => { const own = document.createElement('p'); own.style.margin = '0 0 3px'; own.textContent = 'Of all of them together: ' + words; return own; }));
  if (one.state === 'left') { const own = document.createElement('p'); own.style.margin = '0'; own.textContent = 'Not right: ' + one.why; why.append(own); }
  const list = document.createElement('ol');
  (item ? item.doubts : []).forEach((doubt, n) => {
    const line = document.createElement('li'), number = document.createElement('b'), go = document.createElement(doubt.at.length ? 'button' : 'span');
    number.textContent = doubt.at.length ? n + 1 : '–'; go.textContent = doubt.say + '.' + (doubt.at.length ? '' : ' (No one place: look at all of it.)');
    if (doubt.at.length) go.addEventListener('click', () => { jump(n); });
    line.append(number, go); list.append(line);
  });
  if (item && !item.doubts.length && !one.isAnswered) { const line = document.createElement('li'); line.textContent = 'Code found nothing against it. Look at its rims and at its color.'; list.append(line); }
  if (!item) { const line = document.createElement('li'); line.textContent = items.has(at) ? 'One moment…' : 'This one cannot be compared: a file of it is damaged or cannot be opened. The command says which when you press End.'; list.append(line); }
  why.append(list);
}
const steps = new Map();
function closeTo(x, y) { const thing = item.photo.thing ?? WHOLE; view = { mode: 'close', u: (x - thing.left) / (thing.right - thing.left), v: (y - thing.top) / (thing.bottom - thing.top) }; draw(); }
/** To a place of this doubt; pressed again, to its next one. */
function jump(n) {
  const places = item && item.doubts[n] && item.doubts[n].at;
  if (!places || !places.length) return;
  const step = steps.get(n) ?? 0, box = places[step % places.length];
  steps.set(n, step + 1);
  closeTo((box.left + box.right) / 2, (box.top + box.bottom) / 2);
}
async function show(n) {
  at = Math.max(0, Math.min(all.length - 1, n)); size = 0; item = null; steps.clear(); view = { mode: 'thing', u: 0.5, v: 0.5 };
  const mine = at, coming = itemOf(at);
  tell(); draw();
  const came = await coming;
  if (mine !== at) return;
  item = came; if (!came) items.delete(at);
  tell(); draw();
  // The next one is ready when it is asked for.
  if (at + 1 < all.length) { pictureOf('photo/' + (at + 1)); pictureOf('result/' + (at + 1) + '/0'); void itemOf(at + 1); }
  for (const path of pictures.keys()) if (Math.abs(Number(path.split('/')[1]) - at) > 3) pictures.delete(path);
}
const next = () => { for (let k = 1; k <= all.length; k += 1) { const n = (at + k) % all.length; if (!all[n].isAnswered) return n; } return Math.min(all.length - 1, at + 1); };
async function say(isYes, words) {
  if (isBusy) return;
  isBusy = true;
  try { const got = await post('say', { n: at, isYes, words }); if (!got.ok) throw new Error('say'); all = await got.json(); } catch { over('The answer was not kept: the command is not running any more. Start it again, and go on with what is left.'); return; } finally { isBusy = false; }
  await show(next());
}
function ask(isOpen) { const words = $('words'); words.hidden = !isOpen; words.value = ''; if (isOpen) words.focus(); else words.blur(); }
function over(text) { $('over').textContent = text; $('over').hidden = false; }
const DOES = {
  yes: () => say(true, ''), no: () => say(false, ''), because: () => { ask(true); }, before: () => show(at - 1), next: () => show(at + 1),
  rim: () => { if (item && item.rim.length) { const step = steps.get('rim') ?? 0, { x, y } = item.rim[step % item.rim.length]; steps.set('rim', step + 1); closeTo(x, y); } },
  close: () => { view = view.mode === 'close' ? { mode: 'thing', u: 0.5, v: 0.5 } : { ...view, mode: 'close' }; draw(); }, whole: () => { view = { mode: view.mode === 'whole' ? 'thing' : 'whole', u: 0.5, v: 0.5 }; draw(); },
  back: () => { back = (back + 1) % BACKS.length; draw(); }, size: () => { if (item) { size = (size + 1) % item.results.length; draw(); } }, marks: () => { $('panes').classList.toggle('plain'); },
  end: async () => { await post('end', {}).catch(() => null); over('This is over: the command has ended, and what you said is in the record of the run. You can close this page.'); },
};
for (const [id, does] of Object.entries(DOES)) $(id).addEventListener('click', () => { void does(); if (id !== 'because') document.activeElement.blur(); });
const KEYS = { y: 'yes', n: 'no', w: 'because', r: 'rim', ArrowLeft: 'before', ArrowRight: 'next', z: 'close', f: 'whole', b: 'back', s: 'size', m: 'marks' };
addEventListener('keydown', (event) => {
  if (event.target === $('words')) {
    if (event.key === 'Escape') ask(false);
    if (event.key === 'Enter' && !event.isComposing) { const words = event.target.value; ask(false); void say(false, words); }
    return;
  }
  if (event.metaKey || event.ctrlKey || event.altKey || !$('over').hidden) return;
  const does = KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  // A key that is held down gives one answer, not one to each photo that follows.
  if (does) { event.preventDefault(); if (!event.repeat || does === 'before' || does === 'next') void DOES[does](); } else if (/^[1-9]$/.test(event.key)) jump(Number(event.key) - 1);
});
for (const [name, pane] of Object.entries(panes)) pane.addEventListener('click', (event) => {
  if (!item) return;
  if (view.mode === 'close') { DOES.close(); return; }
  const made = item.results[size], shown = name === 'photo' ? item.photo : made, seen = place(pane, pane.querySelector('img'), shown, name === 'photo' ? made : item.photo), edge = pane.getBoundingClientRect();
  const u = ((event.clientX - edge.left - seen.x) / seen.by - seen.box.left * shown.width) / seen.wide, v = ((event.clientY - edge.top - seen.y) / seen.by - seen.box.top * shown.height) / seen.high;
  // From the whole picture to a place on the thing.
  const thing = shown.thing && (name === 'photo' ? made : item.photo).thing ? shown.thing : WHOLE;
  view = seen.box === WHOLE ? { mode: 'close', u: (u - thing.left) / (thing.right - thing.left), v: (v - thing.top) / (thing.bottom - thing.top) } : { mode: 'close', u, v };
  draw();
});
addEventListener('resize', draw);
get('list').then((got) => { all = got.all; ofSet = got.ofSet; document.title = 'Look through: ' + got.title; void show(0); }, () => { over('The run could not be read. Start the command again.'); });
`;

/** `once`: the word that lets this style and this script run, and no other. */
export const reviewPage = (once: string): string => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Look through a run</title><link rel="icon" href="data:,"><style nonce="${once}">${STYLE}</style><body>${BODY}<script type="module" nonce="${once}">${SCRIPT}</script></body></html>`;
