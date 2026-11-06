/** No imported note or filename enters HTML, a URL, or executable code in this runtime. */
export const REVIEWER_SCRIPT = String.raw`
'use strict';
const c = data.copy;
const states = ['undecided', 'approve', 'revise', 'reject'];
const records = new Map(data.items.map(item => [item.id, { id: item.id, previewSha256: item.previewSha256, decision: 'undecided', note: '' }]));
let edited = false;
let exportRequested = false;
const cards = new Map();
const status = document.getElementById('save-status');
const filter = document.getElementById('filter');
const grid = document.getElementById('photos');
const dialog = document.getElementById('zoom');
const zoomImage = document.getElementById('zoom-image');
const zoomTitle = document.getElementById('zoom-title');
let zoomOpener = null;
function text(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}
function setStatus(message) {
  status.textContent = message;
  document.getElementById('compact-status').textContent = message;
}
function progress(applyFilter = false) {
  const totals = Object.fromEntries(states.map(state => [state, 0]));
  records.forEach(row => totals[row.decision]++);
  document.getElementById('progress').textContent = countNoun(records.size - totals.undecided, 'photo') + ' reviewed / ' + records.size + ' · ' + states.map(state => c[state] + ': ' + totals[state]).join(' · ');
  document.getElementById('compact-progress').textContent = countNoun(records.size - totals.undecided, 'photo') + ' reviewed / ' + records.size + ' · ' + c.undecided + ': ' + totals.undecided;
  let visible = 0;
  let stale = false;
  cards.forEach((card, id) => {
    const excluded = filter.value !== 'all' && records.get(id).decision !== filter.value;
    if (applyFilter) card.hidden = excluded;
    const retained = !card.hidden && excluded;
    card.querySelector('.retained').hidden = !retained;
    stale = stale || retained;
    if (!card.hidden) visible++;
  });
  document.getElementById('refresh-filter').hidden = !stale;
  document.getElementById('empty').hidden = visible !== 0;
  document.getElementById('shown').textContent = c.shown + ': ' + countNoun(visible, 'photo');
}
function changed() {
  edited = true;
  exportRequested = false;
  setStatus(c.unsaved);
  progress();
}
for (const [index, item] of data.items.entries()) {
  const card = text('article', '', 'card');
  card.dataset.id = item.id;
  const heading = text('h2', (index + 1) + '. ' + item.name);
  heading.id = 'title-' + item.id;
  card.setAttribute('aria-labelledby', heading.id);
  card.append(heading);
  const zoomButton = text('button', '', 'image-button');
  zoomButton.type = 'button';
  zoomButton.setAttribute('aria-label', c.zoom + ': ' + item.name);
  const img = document.createElement('img');
  img.alt = item.name;
  img.width = item.width;
  img.height = item.height;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.src = item.image;
  zoomButton.append(img, text('span', c.zoom));
  zoomButton.addEventListener('click', () => {
    zoomOpener = zoomButton;
    zoomTitle.textContent = item.name;
    zoomImage.src = item.image;
    zoomImage.alt = item.name;
    zoomImage.width = item.width;
    zoomImage.height = item.height;
    dialog.showModal();
  });
  card.append(zoomButton, text('p', c.preview + ': ' + dimensionText(item.width, item.height), 'muted'));
  const choices = document.createElement('fieldset');
  choices.append(text('legend', item.name));
  for (const state of states) {
    const label = text('label', '', 'choice');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'decision-' + item.id;
    radio.value = state;
    radio.checked = state === 'undecided';
    radio.addEventListener('change', () => {
      records.get(item.id).decision = state;
      changed();
    });
    label.append(radio, text('span', c[state]));
    choices.append(label);
  }
  const noteLabel = text('label', c.note, 'note-label');
  const note = document.createElement('textarea');
  note.id = 'note-' + item.id;
  noteLabel.htmlFor = note.id;
  note.maxLength = 2000;
  note.rows = 3;
  note.spellcheck = true;
  note.addEventListener('input', () => {
    records.get(item.id).note = note.value;
    changed();
  });
  const retained = text('p', c.retained, 'retained muted');
  retained.hidden = true;
  card.append(choices, noteLabel, note, retained);
  cards.set(item.id, card);
  grid.append(card);
}
document.getElementById('close-zoom').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => { zoomImage.removeAttribute('src'); if (zoomOpener) zoomOpener.focus(); });
filter.addEventListener('change', () => progress(true));
document.getElementById('refresh-filter').addEventListener('click', () => { progress(true); filter.focus(); });
window.addEventListener('beforeunload', event => {
  if (edited && !exportRequested) { event.preventDefault(); event.returnValue = ''; }
});
for (const id of ['download', 'download-footer']) document.getElementById(id).addEventListener('click', () => {
  let url;
  try {
    const payload = { schemaVersion: 1, kind: 'studio-decisions', edition: data.edition, items: [...records.values()] };
    const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' });
    if (blob.size > 4194304) throw new Error('size');
    url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'decisions-' + data.edition + '.json';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    exportRequested = true;
    setStatus(c.requested);
  } catch { setStatus(c.failedDownload); }
  // A delayed revocation lets file-scheme Chromium consume the Blob download.
  if (url) setTimeout(() => URL.revokeObjectURL(url), 60000);
});
function keys(value, expected) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) throw new Error('fields');
}
function loadReturn(value) {
  keys(value, ['schemaVersion', 'kind', 'edition', 'items']);
  if (value.schemaVersion !== 1 || value.kind !== 'studio-decisions' || value.edition !== data.edition || !Array.isArray(value.items) || value.items.length !== records.size) throw new Error('edition');
  const loaded = new Map();
  for (const row of value.items) {
    keys(row, ['id', 'previewSha256', 'decision', 'note']);
    const expected = records.get(row.id);
    if (!expected || loaded.has(row.id) || row.previewSha256 !== expected.previewSha256 || !states.includes(row.decision) || typeof row.note !== 'string' || row.note.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(row.note)) throw new Error('item');
    loaded.set(row.id, { id: row.id, previewSha256: row.previewSha256, decision: row.decision, note: row.note });
  }
  return loaded;
}
document.getElementById('load').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size < 1 || file.size > 4194304) throw new Error('size');
    const imported = loadReturn(parseJson(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())));
    if (edited && !window.confirm(c.replace)) return;
    imported.forEach((row, id) => {
      records.set(id, row);
      const card = cards.get(id);
      card.querySelectorAll('input[type="radio"]').forEach(radio => { radio.checked = radio.value === row.decision; });
      card.querySelector('textarea').value = row.note;
    });
    edited = false;
    exportRequested = false;
    setStatus(c.loaded);
    progress(true);
  } catch { setStatus(c.invalid); }
  finally { event.target.value = ''; }
});
const saveBar = document.querySelector('.save-bar');
function reserveSaveBar() {
  document.documentElement.style.setProperty('--save-bar-space', Math.ceil(saveBar.getBoundingClientRect().height + 20) + 'px');
}
new ResizeObserver(reserveSaveBar).observe(saveBar);
reserveSaveBar();
document.addEventListener('focusin', event => {
  if (event.target instanceof HTMLElement && event.target.closest('#photos')) {
    reserveSaveBar();
    event.target.scrollIntoView({ block: 'nearest' });
  }
});
progress(true);
for (const id of ['download', 'download-footer']) document.getElementById(id).disabled = false;
document.getElementById('unavailable').hidden = true;
`;

export const REVIEWER_CSS = `
:root{scroll-padding-bottom:var(--save-bar-space,230px);color-scheme:dark;font:15px/1.5 Inter,system-ui,sans-serif;background:#1f1f22;color:#ececf0}
*{box-sizing:border-box}body{margin:0}header,main{max-width:1500px;margin:auto;padding:24px}
h1{font-size:28px;margin:0 0 8px}h2{font-size:16px;margin:0 0 12px;overflow-wrap:anywhere}p{margin:8px 0}
.muted{color:#a6a6b0}.edition{font-size:12px;overflow-wrap:anywhere}.toolbar{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin:20px 0}
button,select,input,textarea{font:inherit}button,select,.load-label{min-height:44px;border:1px solid #80818c;border-radius:6px;background:#2e2e34;color:#ececf0;padding:8px 12px;cursor:pointer}
button:hover,.load-label:hover,select:hover{background:#34343c}button:active{background:#43434e}button:focus-visible,select:focus-visible,textarea:focus-visible,input:focus-visible{outline:3px solid #7aa8ff;outline-offset:3px}
#download,#download-footer{background:#245fc7;border-color:#7aa8ff}#download:hover,#download-footer:hover{background:#2b6ecb}.load-label{display:inline-block}#load{display:block;max-width:100%;margin-top:8px}
#progress,#save-status{padding:12px;border:1px solid #80818c;border-radius:6px;background:#26262b}#save-status{border-left:4px solid #3b82f6}
#photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,310px),1fr));gap:20px}.card{background:#26262b;border:1px solid #3a3a42;border-radius:6px;padding:16px;min-width:0}
.image-button{width:100%;padding:0;overflow:hidden;display:block}.image-button img{display:block;width:100%;height:220px;object-fit:contain;background:white}.image-button span{display:block;padding:8px}
fieldset{border:0;padding:0;margin:14px 0;display:grid;grid-template-columns:1fr 1fr;gap:6px}legend{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.choice{display:flex;align-items:center;gap:8px;padding:9px 8px;border:1px solid #80818c;border-radius:6px;min-height:44px;cursor:pointer}.choice:hover{background:#34343c}.choice:has(input:checked){border-color:#7aa8ff;background:#2a4d80}.choice input{width:18px;height:18px;flex:none;accent-color:#7aa8ff}
.note-label{display:block;font-size:13px;margin:12px 0 6px;color:#a6a6b0}textarea{width:100%;resize:vertical;min-height:80px;border:1px solid #80818c;border-radius:6px;background:#161618;color:#ececf0;padding:8px}
[hidden]{display:none!important}dialog{width:fit-content;max-width:95vw;max-height:95vh;padding:16px;border:1px solid #80818c;border-radius:6px;background:#26262b;color:#ececf0}dialog::backdrop{background:rgb(0 0 0 / .8)}dialog h2{max-width:960px}dialog img{display:block;max-width:100%;height:auto;max-height:75vh;object-fit:contain;background:#fff;margin:12px auto}
main{padding-bottom:calc(var(--save-bar-space,230px) + 32px)}.save-bar{position:fixed;bottom:0;left:0;right:0;z-index:5;background:#26262b;border-top:1px solid #80818c;padding:12px 24px;display:flex;gap:16px;align-items:center;justify-content:space-between}.save-bar p{margin:0}.save-bar button{flex:none}.save-detail{max-width:900px}#compact-status{font-size:12px;color:#a6a6b0;margin-top:4px}
@media(max-width:600px){.save-bar{padding:10px 16px;gap:8px;flex-wrap:wrap}.save-bar button{width:100%}.save-detail{width:100%}main{padding-bottom:calc(var(--save-bar-space,230px) + 32px)!important}}
@media(max-width:480px){header,main{padding:16px}.toolbar{align-items:stretch}.toolbar>*{width:100%}h1{font-size:24px}}
@media print{.save-bar{display:none}.toolbar,#save-status,textarea,.note-label{display:none}#photos{grid-template-columns:1fr 1fr}.card{break-inside:avoid}}
`;
